import { delay, ocrTarget, toPoint, tween, visibleOnly } from '../src/actions.mjs'
import { verifyOcrClick } from './ocr.mjs'
import { viewport } from '../src/viewport.mjs'
import { openX11 } from './x11.mjs'
import { openMac } from './macos.mjs'
import { openWindows } from './windows.mjs'

function contains(rect, p) {
  return p.x >= rect.x && p.x < rect.x + rect.width && p.y >= rect.y && p.y < rect.y + rect.height
}
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

export class Control {
  constructor(platform, panel, callbacks, adapter, os = process.platform) {
    this.panel = panel
    this.events = callbacks
    this.os = os
    this.screen = platform.screen
    this.display = callbacks.display ?? this.screen.getPrimaryDisplay()
    this.area = viewport(this.display.bounds, callbacks.region)
    const open = adapter ?? { darwin: openMac, linux: openX11, win32: openWindows }[os]
    if (!open) throw Error('此系统暂不支持控制桌面')
    this.driver = open(platform, this.display)
    try {
      this.sample = this.driver.sample()
      this.target = this.driver.foreground()
    } catch (e) {
      this.driver.close()
      throw e
    }
    this.timer = setInterval(() => {
      try {
        this.observe()
      } catch {
        callbacks.fault('无法监测本机输入，已停止控制')
      }
    }, 16)
  }

  observe() {
    if (this.closed) return
    const current = this.driver.sample()
    const prior = this.sample
    this.sample = current
    if (current.esc && !prior.esc) {
      this.events.escape()
      return
    }
    if (current.esc) return
    const onPanel = contains(this.panel.getBounds(), current)
    if (!this.panel.isFocused()) {
      const id = this.driver.foreground()
      if (id) this.target = id
    }
    const unexpected =
      distance(current, prior) > 1 &&
      !this.synthetic?.some((p) => performance.now() - p.time < 100 && distance(p, current) <= 2)
    const down = current.buttons && !prior.buttons && !this.held
    const typing = current.typing && !this.panel.isFocused()
    if (unexpected || (down && !onPanel) || typing) {
      this.events.user({ onPanel, changedFocus: (down && !onPanel) || typing })
    }
  }

  setDisplay(display, region = this.events.region ?? null) {
    if (!display?.bounds) throw Error('显示器已变化，请重新打开电脑控制')
    this.display = display
    this.events.region = region
    this.area = viewport(display.bounds, region)
  }

  assertDisplay() {
    const all = this.screen.getAllDisplays?.()
    const d = (Array.isArray(all) && all.find((item) => item?.id === this.display.id)) || this.screen.getPrimaryDisplay()
    if (
      this.closed ||
      !d ||
      d.id !== this.display.id ||
      d.scaleFactor !== this.display.scaleFactor ||
      ['width', 'height', 'x', 'y'].some((k) => d.bounds[k] !== this.display.bounds[k])
    ) {
      throw Error('显示器已变化，请重新打开电脑控制')
    }
  }

  async restore(signal) {
    if (!this.panel.isFocused()) return
    const target = this.target
    if (!target) throw Error('请先切换到需要操作的窗口')
    if (this.os === 'win32') {
      // Activate while the panel still holds Win32 foreground rights; calling
      // blur() first triggers the foreground lock and rejects SetForegroundWindow.
      this.driver.activate(target)
      if (this.panel.isFocused()) this.panel.blur()
    } else {
      this.panel.blur()
      this.driver.activate(target)
    }
    for (let i = 0; i < 20; i++) {
      await delay(25, signal)
      if (!this.panel.isFocused() && this.driver.foreground() === target) return
    }
    throw Error('无法确认目标窗口，已取消输入')
  }

  release() {
    const { held } = this
    if (held) {
      this.held = null
      this.driver.button(held.button, false, this.sample, held.count)
    }
  }

  async perform(a, cfg, signal, assertFocus, beforePress) {
    signal.throwIfAborted()
    this.assertDisplay()
    if (visibleOnly.has(a.name)) {
      this.events.overlay(a)
      return
    }
    if (cfg.guide) throw Error('仅标注模式不能控制鼠标和键盘')
    if (a.name === 'key' || a.name === 'type') {
      await this.restore(signal)
      signal.throwIfAborted()
      if (this.panel.isFocused() || !this.driver.foreground()) throw Error('无法确认输入焦点')
      assertFocus?.()
      if (a.name === 'key') this.driver.key(a.key)
      else await this.driver.type(a.text, signal, assertFocus)
      return
    }
    const guard = (p) => {
      if (contains(this.panel.getBounds(), p)) throw Error('操作位置被控制条遮挡，请拖动控制条后重试')
      if (!contains(this.area, p)) throw Error('请将鼠标移回工作区')
    }
    const fastSingle =
      this.os === 'linux' && cfg.speed === 'fast' && a.name === 'click' && !a[ocrTarget]
    const move = async (dest, dragging) => {
      const end = toPoint(dest, this.area)
      guard(end)
      const emit = (p) => {
        this.observe()
        signal.throwIfAborted()
        if (dragging) guard(p)
        this.synthetic = [...(this.synthetic ?? []).slice(-5), { ...p, time: performance.now() }]
        this.driver.move(p, dragging)
      }
      const direct = cfg.speed === 'fast' && a.name !== 'drag'
      if (direct) emit(end)
      else await tween(this.sample, end, cfg.speed, signal, emit)
      // Fast X11 single clicks still verify actual pointer position before mouse-down.
      await delay(fastSingle ? 8 : direct && !a[ocrTarget] ? 18 : 36, signal)
      this.observe()
      signal.throwIfAborted()
      if (distance(end, this.sample) > 3) throw Error('指针偏离目标，已停止')
    }
    if (a.x != null) await move(a, false)
    if (a.name === 'move') return
    if (a.name === 'click' && beforePress) {
      await beforePress()
      signal.throwIfAborted()
      this.observe()
      if (distance(toPoint(a, this.area), this.sample) > 3) throw Error('指针偏离目标，已停止')
    }
    if (a[ocrTarget]) {
      // The preview was cleared before the pointer animation. Re-read after
      // hover and settling, then check for takeover during the OCR pass.
      await verifyOcrClick(a, this.events.locate, signal)
      this.observe()
      signal.throwIfAborted()
      if (distance(toPoint(a, this.area), this.sample) > 3) throw Error('指针偏离目标，已停止')
    }
    signal.throwIfAborted()
    this.assertDisplay()
    guard(this.sample)
    // Pointer travel, OCR and a second click can outlive the approved
    // foreground window. Recheck immediately before sending each event.
    if (a.name === 'scroll') {
      assertFocus?.()
      return this.driver.wheel(a.dy)
    }
    const button = a.name === 'rightClick' ? 'right' : 'left'
    for (let count = 1; count <= (a.name === 'doubleClick' ? 2 : 1); count++) {
      signal.throwIfAborted()
      if (this.sample.buttons) throw Error('请先松开鼠标按键')
      assertFocus?.()
      this.held = { button, count }
      try {
        this.driver.button(button, true, this.sample, count)
        if (a.name === 'drag') await move({ x: a.x2, y: a.y2 }, true)
        else await delay(fastSingle ? 16 : 38, signal)
      } finally {
        this.release()
      }
      if (a.name === 'doubleClick' && count === 1) {
        await delay(55, signal)
        this.observe()
        signal.throwIfAborted()
      }
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    clearInterval(this.timer)
    try {
      this.release()
    } finally {
      this.driver.close()
    }
  }
}
