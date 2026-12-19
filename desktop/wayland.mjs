import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { untilAbort } from '../src/planning-turn.mjs'

export const PORTAL_DEVICE_KEYBOARD = 1
export const PORTAL_DEVICE_POINTER = 2
export const PORTAL_SOURCE_MONITOR = 1

export const LINUX_BTN_LEFT = 272
export const LINUX_BTN_RIGHT = 273

const REVOKED_MESSAGE = 'Wayland Portal 授权已撤销或连接已断开，已停止采集与输入'
const NO_FOCUS_KEYBOARD_MESSAGE = 'Wayland 会话无法确认目标窗口焦点归属，已禁用键盘输入与快捷键注入'
const GUIDE_ONLY_MESSAGE = '当前 Wayland 会话无法保证紧急停止或输入接管，已降级为仅标注模式，禁止鼠标和键盘控制'

export function isWaylandSession(env = process.env) {
  return env?.XDG_SESSION_TYPE === 'wayland' || Boolean(env?.WAYLAND_DISPLAY)
}

export function isWaylandPortalDisabled(env = process.env) {
  const value = String(env?.SKYDIVE_WAYLAND_PORTAL ?? '')
    .trim()
    .toLowerCase()
  return value === '0' || value === 'false' || value === 'off' || value === 'no'
}

export function waylandPortalHelperPath() {
  return fileURLToPath(new URL('./wayland-portal.py', import.meta.url))
}

// Pass only minimal session variables to helper subprocesses, never API keys.
export function waylandProbeEnv(env = process.env) {
  const out = {}
  for (const key of [
    'PATH',
    'HOME',
    'USER',
    'LANG',
    'LC_ALL',
    'DBUS_SESSION_BUS_ADDRESS',
    'XDG_RUNTIME_DIR',
    'XDG_SESSION_TYPE',
    'XDG_CURRENT_DESKTOP',
    'WAYLAND_DISPLAY',
    'PYTHONUNBUFFERED',
  ]) {
    if (env?.[key] !== undefined) out[key] = env[key]
  }
  out.PYTHONUNBUFFERED = '1'
  return out
}

export function mapPointToStream(pos, displayBounds, stream) {
  if (
    !pos ||
    !displayBounds ||
    !stream ||
    ![pos.x, pos.y, displayBounds.x, displayBounds.y, displayBounds.width, displayBounds.height, stream.width, stream.height].every(
      Number.isFinite,
    ) ||
    displayBounds.width <= 0 ||
    displayBounds.height <= 0 ||
    stream.width <= 0 ||
    stream.height <= 0
  ) {
    throw Error('无效的 Wayland 流坐标映射参数')
  }
  const relX = pos.x - displayBounds.x
  const relY = pos.y - displayBounds.y
  if (relX < 0 || relY < 0 || relX >= displayBounds.width || relY >= displayBounds.height) {
    throw Error('目标坐标超出 Wayland 授权流范围')
  }
  const sx = stream.width / displayBounds.width
  const sy = stream.height / displayBounds.height
  return {
    x: Number((relX * sx).toFixed(3)),
    y: Number((relY * sy).toFixed(3)),
  }
}

function sameAspect(stream, bounds) {
  if (!(stream?.width > 0 && stream?.height > 0 && bounds?.width > 0 && bounds?.height > 0)) return false
  return Math.abs(stream.width / stream.height / (bounds.width / bounds.height) - 1) < 0.01
}

function positionMatches(stream, bounds) {
  return !stream.hasPosition || (stream.x === bounds.x && stream.y === bounds.y)
}

// Unambiguously map a Portal ScreenCast stream to an Electron Display (for both PipeWire and Electron capture).
export function resolveStreamDisplay(stream, fallbackDisplay, allDisplays = [], { expectedDisplayId } = {}) {
  if (!stream || !(stream.width > 0 && stream.height > 0)) return null
  const displays =
    Array.isArray(allDisplays) && allDisplays.length
      ? allDisplays.filter((d) => d?.bounds?.width > 0 && d?.bounds?.height > 0)
      : fallbackDisplay?.bounds?.width > 0 && fallbackDisplay?.bounds?.height > 0
        ? [fallbackDisplay]
        : []
  if (!displays.length) return null

  // Portal id and mapping_id are opaque and unrelated to Electron display IDs.
  if (stream.sourceType != null && stream.sourceType !== PORTAL_SOURCE_MONITOR) return null
  if (!stream.hasPosition && displays.length !== 1) return null
  const matches = displays.filter((d) => sameAspect(stream, d.bounds) && positionMatches(stream, d.bounds))
  if (matches.length !== 1) return null
  const [matched] = matches
  if (expectedDisplayId != null && String(matched.id) !== String(expectedDisplayId)) return null
  return matched
}

// Reuse Electron desktopCapturer ONLY when 1:1 identity with BOTH the target display and the authorized Portal stream is proven.
export function verifyStreamCaptureMatch(stream, display, source, allDisplays = []) {
  if (!stream || !display?.bounds || !source) return false
  if (display.id == null || String(source.display_id ?? '') !== String(display.id)) return false
  return Boolean(resolveStreamDisplay(stream, display, allDisplays, { expectedDisplayId: display.id }))
}

// On Wayland with XWayland active, Electron's globalShortcut.register() uses X11 XGrabKey
// which returns true yet fails to fire when any native Wayland window is focused.
// Only treat emergency stop as verified when explicitly confirmed on native Wayland.
export function hasVerifiedWaylandEmergencyStop(env = process.env, shortcutRegistered = false) {
  if (!shortcutRegistered) return false
  return env?.SKYDIVE_WAYLAND_VERIFIED_GLOBAL_STOP === '1'
}

// Grade capabilities strictly from proven runtime signals. Never assume X11 parity.
export function evaluateWaylandCapabilities(
  auth,
  { emergencyStopAvailable = false, verifiedElectronCapture = false } = {},
) {
  // The stdio driver cannot observe physical input or foreground ownership.
  const emergencyStop = Boolean(emergencyStopAvailable)
  const stream = auth?.streams?.[0] ?? null
  const validStream = Boolean(stream && stream.width > 0 && stream.height > 0 && Number.isInteger(stream.nodeId))
  const captureSource = !validStream
    ? 'none'
    : auth?.pipewireCaptureAvailable
      ? 'portal-pipewire'
      : verifiedElectronCapture
        ? 'verified-electron'
        : 'none'

  const devices = Number(auth?.devices ?? 0)
  const pointerGranted = Boolean(validStream && (devices & PORTAL_DEVICE_POINTER))
  const keyboardGranted = Boolean(validStream && (devices & PORTAL_DEVICE_KEYBOARD))

  let mode = 'unavailable'
  if (captureSource !== 'none') {
    if (!emergencyStop || !pointerGranted) mode = 'guide-only'
    else mode = 'pointer-only'
  }

  const pointerInject = mode === 'pointer-only'
  const restoreTokenSupported = Number(auth?.portal?.remoteDesktopVersion ?? 0) >= 2

  const warnings = []
  if (mode === 'guide-only') {
    warnings.push(
      !emergencyStop
        ? 'Wayland 会话无法保证紧急停止，已降级为仅查看与标注（Guide-only）模式'
        : 'Wayland Portal 未授予指针控制权限，已降级为仅查看与标注（Guide-only）模式',
    )
  } else if (mode === 'pointer-only') {
    warnings.push('Wayland 无法读取全局物理指针位置，已禁用虚拟指针借还归位与移动接管检测')
    warnings.push('Wayland 无法确认目标窗口焦点归属，已禁用键盘输入与快捷键注入')
  }

  return Object.freeze({
    backend: 'wayland-portal',
    mode,
    captureSource,
    pointerSample: false,
    pointerButtons: false,
    keyState: false,
    emergencyStop,
    takeoverDetection: false,
    pointerBorrowReturn: false,
    focusTracking: false,
    windowActivation: false,
    pointerGranted,
    keyboardGranted,
    pointerInject,
    keyboardInject: false,
    restoreTokenSupported,
    warnings: Object.freeze(warnings),
  })
}

export function createPortalClient({
  python = 'python3',
  helperPath = waylandPortalHelperPath(),
  env = process.env,
  spawnProcess = spawn,
  killGraceMs = 500,
  onEvent,
} = {}) {
  const child = spawnProcess(python, ['-B', helperPath, '--stdio'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: waylandProbeEnv(env),
    windowsHide: true,
  })

  let nextId = 1
  let closed = false
  let revoked = false
  let revokeReason = ''
  let killTimer = null
  let stderrTail = ''
  const pending = new Map()
  const revokedListeners = new Set()

  // Drain stderr continuously into a bounded buffer so GStreamer/GLib warnings
  // can never fill the 64KB OS pipe buffer and deadlock the helper process.
  child.stderr?.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4096)
  })

  const forceKillOnParentExit = () => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill('SIGKILL')
      } catch {
        // Ignore ESRCH.
      }
    }
  }
  process.once('exit', forceKillOnParentExit)

  const detachExitGuard = () => {
    process.off('exit', forceKillOnParentExit)
  }

  const emitRevoked = (reason) => {
    if (revoked) return
    revoked = true
    revokeReason = reason || REVOKED_MESSAGE
    const err = Error(revokeReason)
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.signal?.removeEventListener('abort', entry.onAbort)
      entry.reject(err)
    }
    pending.clear()
    for (const fn of revokedListeners) {
      try {
        fn(revokeReason)
      } catch {
        // Ignore listener errors during shutdown.
      }
    }
  }

  child.stdin.on('error', () => {
    if (!closed) {
      emitRevoked(REVOKED_MESSAGE)
      terminate()
    }
  })
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg
    try {
      msg = JSON.parse(trimmed)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    if (msg.type === 'event') {
      onEvent?.(msg)
      if (msg.event === 'revoked' || msg.event === 'disconnected') {
        emitRevoked(REVOKED_MESSAGE)
        terminate()
      }
      return
    }
    if (msg.id != null && pending.has(msg.id)) {
      const entry = pending.get(msg.id)
      pending.delete(msg.id)
      clearTimeout(entry.timer)
      entry.signal?.removeEventListener('abort', entry.onAbort)
      if (msg.ok) {
        entry.resolve(msg.result)
      } else {
        const err = Error(msg.message || 'Wayland Portal 请求失败')
        err.code = msg.code || 'portal_error'
        if (err.code === 'revoked') emitRevoked(REVOKED_MESSAGE)
        entry.reject(err)
      }
    }
  })

  const onExit = (code, sig) => {
    detachExitGuard()
    if (killTimer) {
      clearTimeout(killTimer)
      killTimer = null
    }
    rl.close()
    if (!closed) {
      const detail = sig ? `signal ${sig}` : `code ${code}`
      emitRevoked(`Wayland Portal 辅助进程意外退出（${detail}），已停止控制`)
    }
  }
  child.once('exit', onExit)
  child.once('error', (err) => {
    detachExitGuard()
    if (killTimer) {
      clearTimeout(killTimer)
      killTimer = null
    }
    rl.close()
    if (!closed) {
      emitRevoked(`Wayland Portal 辅助进程启动失败：${err.message}`)
    }
  })

  function terminate(graceful = false) {
    if (closed) return
    closed = true
    try {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
        child.stdin.write(JSON.stringify({ id: nextId++, op: 'close' }) + '\n')
        child.stdin.end()
      }
    } catch {
      // Ignore write failures when child already exited.
    }
    const alive = child.exitCode === null && child.signalCode === null && !child.killed
    if (alive) {
      // A healthy helper releases held buttons on close. SIGTERM skips its cleanup.
      if (!graceful || killGraceMs <= 0) {
        try {
          child.kill('SIGTERM')
        } catch {
          // Ignore ESRCH.
        }
      }
      if (killGraceMs > 0) {
        killTimer = setTimeout(() => {
          killTimer = null
          if (child.exitCode === null && child.signalCode === null) {
            try {
              child.kill('SIGKILL')
            } catch {
              // Ignore ESRCH.
            }
          }
        }, killGraceMs)
        killTimer.unref?.()
      }
    }
  }

  function request(op, params = {}, { signal, timeoutMs = 15000 } = {}) {
    if (closed || revoked) {
      return Promise.reject(Error(revokeReason || REVOKED_MESSAGE))
    }
    if (signal?.aborted) {
      return Promise.reject(signal.reason instanceof Error ? signal.reason : Error('操作已取消'))
    }
    if (!child.stdin || child.stdin.destroyed || !child.stdin.writable) {
      emitRevoked(REVOKED_MESSAGE)
      return Promise.reject(Error(revokeReason || REVOKED_MESSAGE))
    }
    const id = nextId++
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        pending.delete(id)
        clearTimeout(timer)
        reject(signal.reason instanceof Error ? signal.reason : Error('操作已取消'))
      }
      const timer = setTimeout(() => {
        pending.delete(id)
        signal?.removeEventListener('abort', onAbort)
        reject(Error(`Wayland Portal 请求超时 (${op})`))
      }, timeoutMs)
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })
      pending.set(id, { resolve, reject, timer, signal, onAbort })
      try {
        child.stdin.write(JSON.stringify({ id, op, ...params }) + '\n')
      } catch (err) {
        pending.delete(id)
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        emitRevoked(REVOKED_MESSAGE)
        reject(err)
      }
    })
  }

  return {
    child,
    request,
    getStderrTail: () => stderrTail,
    isActive: () => !closed && !revoked,
    onRevoked(fn) {
      revokedListeners.add(fn)
      return () => revokedListeners.delete(fn)
    },
    close({ graceful = false } = {}) {
      const err = Error('Wayland Portal 会话已关闭')
      for (const entry of pending.values()) {
        clearTimeout(entry.timer)
        entry.signal?.removeEventListener('abort', entry.onAbort)
        entry.reject(err)
      }
      pending.clear()
      terminate(graceful)
    },
  }
}

export async function openWaylandPortal(platform, display, options = {}) {
  const env = options.env ?? process.env
  if (isWaylandPortalDisabled(env)) {
    throw Error('已通过 SKYDIVE_WAYLAND_PORTAL=0 关闭 Wayland Portal 控制；如需使用请取消该变量，或切换至 X11 会话')
  }
  if (!isWaylandSession(env)) {
    throw Error('当前不是 Wayland 会话，请使用 X11 驱动')
  }

  const client =
    options.client ??
    createPortalClient({
      python: options.python,
      helperPath: options.helperPath,
      env,
      spawnProcess: options.spawnProcess,
      killGraceMs: options.killGraceMs,
    })

  let auth
  try {
    const authReq = {
      devices: options.emergencyStopAvailable && !options.guide ? PORTAL_DEVICE_POINTER : 0,
      sourceTypes: options.sourceTypes ?? PORTAL_SOURCE_MONITOR,
      cursorMode: options.cursorMode ?? 1,
      parentWindow: options.parentWindow ?? '',
    }
    if (options.persistMode !== undefined) authReq.persistMode = options.persistMode
    if (options.restoreToken) authReq.restoreToken = options.restoreToken
    auth = await client.request('authorize', authReq, {
      signal: options.signal,
      timeoutMs: options.authorizeTimeoutMs ?? 180000,
    })
  } catch (err) {
    client.close()
    if (err?.code === 'user_denied') throw Error('已取消或拒绝 Wayland Portal 授权')
    throw err
  }

  const stream = auth?.streams?.[0]
  if (auth?.streams?.length !== 1 || !(stream.width > 0 && stream.height > 0)) {
    client.close()
    throw Error('Wayland Portal 未返回有效的授权屏幕流')
  }

  // Always resolve the authorized Portal stream 1:1 to a concrete Electron Display
  // (for BOTH PipeWire and Electron capture) so panel masking, occlusion guard, and overlay align.
  const allDisplays =
    typeof platform?.screen?.getAllDisplays === 'function'
      ? platform.screen.getAllDisplays()
      : display
        ? [display]
        : []
  const expectedDisplayId = options.expectedDisplayId ?? options.region?.displayId ?? null
  const matchedDisplay = resolveStreamDisplay(stream, display, allDisplays)
  if (!matchedDisplay) {
    client.close()
    throw Error('无法将 Wayland Portal 授权流唯一映射到具体显示器，请重新选择共享屏幕')
  }
  if (expectedDisplayId != null && String(matchedDisplay.id) !== String(expectedDisplayId)) {
    client.close()
    throw Error('Wayland Portal 授权的屏幕与所选区域或显示器不一致，请重新选择')
  }

  // Check whether Electron capture can be proven 1:1 if PipeWire frame capture is unavailable.
  let verifiedElectronCapture = false
  if (!auth.pipewireCaptureAvailable && platform?.desktopCapturer?.getSources) {
    try {
      const capture = platform.desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1, height: 1 },
        fetchWindowIcons: false,
      })
      const sources = await (options.signal ? untilAbort(capture, options.signal) : capture)
      const matches = sources.filter((s) => verifyStreamCaptureMatch(stream, matchedDisplay, s, allDisplays))
      verifiedElectronCapture = matches.length === 1
    } catch {
      verifiedElectronCapture = false
    }
  }

  const capabilities = evaluateWaylandCapabilities(auth, {
    emergencyStopAvailable: Boolean(options.emergencyStopAvailable && !options.guide),
    verifiedElectronCapture,
  })

  if (options.signal?.aborted || !client.isActive()) {
    client.close()
    options.signal?.throwIfAborted()
    throw Error(REVOKED_MESSAGE)
  }
  if (capabilities.captureSource === 'none') {
    client.close()
    throw Error('无法从 Wayland Portal 授权流获取一致画面（缺少 PipeWire 抓帧且无法证实屏幕源一致），已停止控制')
  }

  // Bind effectiveDisplay strictly to the verified matched Electron Display.
  const bounds = { ...matchedDisplay.bounds }
  const effectiveDisplay = {
    id: matchedDisplay.id,
    scaleFactor: matchedDisplay.scaleFactor ?? 1,
    bounds,
    size: { width: bounds.width, height: bounds.height },
    workArea: matchedDisplay.workArea ? { ...matchedDisplay.workArea } : { ...bounds },
    stream: Object.freeze({ ...stream }),
  }

  let closed = false
  let revoked = false
  let held = null
  let queue = Promise.resolve()
  const revokeListeners = new Set()

  const handleRevoked = (reason) => {
    if (revoked) return
    revoked = true
    held = null
    for (const fn of revokeListeners) {
      try {
        fn(reason)
      } catch {
        // Ignore listener errors.
      }
    }
  }
  client.onRevoked(handleRevoked)

  const assertActive = () => {
    if (closed || revoked || !client.isActive()) throw Error(REVOKED_MESSAGE)
  }

  // Serialize portal input commands and stop dispatching immediately upon revocation.
  const enqueue = (fn) => {
    assertActive()
    const next = queue.then(() => {
      assertActive()
      return fn()
    })
    queue = next.catch(() => {})
    return next
  }

  const assertPointerControl = () => {
    assertActive()
    if (capabilities.mode === 'guide-only') throw Error(GUIDE_ONLY_MESSAGE)
    if (!capabilities.pointerInject) throw Error('当前 Wayland 会话未获指针控制权限')
  }

  const assertKeyboardControl = () => {
    assertActive()
    if (capabilities.mode === 'guide-only') throw Error(GUIDE_ONLY_MESSAGE)
    throw Error(NO_FOCUS_KEYBOARD_MESSAGE)
  }

  const driver = {
    capabilities,
    display: effectiveDisplay,
    stream: effectiveDisplay.stream,
    restoreToken: auth.restoreToken ?? null,
    assertActive,
    onRevoked(fn) {
      revokeListeners.add(fn)
      return () => revokeListeners.delete(fn)
    },
    // Honestly report unknown global pointer/key/button state — NEVER fabricate X11 values.
    sample() {
      assertActive()
      return {
        x: null,
        y: null,
        esc: null,
        typing: null,
        buttons: null,
        unknown: true,
        trusted: false,
      }
    },
    foreground() {
      return null
    },
    activate() {
      assertActive()
      throw Error('Wayland 会话无法确认或切换目标窗口焦点')
    },
    verifyCaptureSource(source, disp, allDisplays) {
      return verifyStreamCaptureMatch(stream, disp ?? effectiveDisplay, source, allDisplays)
    },
    ...(capabilities.captureSource === 'portal-pipewire'
      ? {
          async captureFrame(signal) {
            assertActive()
            const frame = await client.request('capture', { timeoutMs: 4000 }, { signal, timeoutMs: 5000 })
            assertActive()
            if (frame.nodeId !== stream.nodeId) {
              throw Error('捕获帧来源与 Wayland 授权流不一致，已停止控制')
            }
            const bitmap = Buffer.from(frame.dataBase64, 'base64')
            if (!sameAspect(frame, stream) || bitmap.length !== frame.width * frame.height * 4) {
              throw Error('Wayland PipeWire 画面尺寸无效')
            }
            return { width: frame.width, height: frame.height, bitmap, nodeId: frame.nodeId }
          },
        }
      : {}),
    move(pos) {
      assertPointerControl()
      const mapped = mapPointToStream(pos, effectiveDisplay.bounds, stream)
      return enqueue(() =>
        client.request('pointer_motion_absolute', {
          stream: stream.nodeId,
          x: mapped.x,
          y: mapped.y,
        }),
      )
    },
    button(which, down) {
      const kind = which === 'right' ? 'right' : 'left'
      const code = kind === 'right' ? LINUX_BTN_RIGHT : LINUX_BTN_LEFT
      if (down) {
        assertPointerControl()
        if (held) throw Error('请先松开鼠标按键')
        held = kind
        return enqueue(() => client.request('pointer_button', { button: code, down: true }))
      }
      if (held === kind) {
        if (closed || revoked || !client.isActive()) return
        return enqueue(async () => {
          try {
            await client.request('pointer_button', { button: code, down: false })
            held = null
          } catch (err) {
            if (!closed) {
              handleRevoked('Wayland 无法确认鼠标按键已松开，已停止控制')
              driver.close()
            }
            throw err
          }
        })
      }
    },
    wheel(dy, dx = 0) {
      assertPointerControl()
      const stepsY = dy ? Math.sign(dy) * Math.max(1, Math.round(Math.abs(dy) / 90)) : 0
      const stepsX = dx ? Math.sign(dx) * Math.max(1, Math.round(Math.abs(dx) / 90)) : 0
      if (!stepsY && !stepsX) return
      return enqueue(() => client.request('pointer_axis', { dy: stepsY, dx: stepsX }))
    },
    key() {
      assertKeyboardControl()
    },
    async type() {
      assertKeyboardControl()
    },
    close() {
      if (closed) return
      closed = true
      held = null
      client.close({ graceful: client.isActive() })
    },
  }

  return driver
}
