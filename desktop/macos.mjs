import { createRequire } from 'node:module'
import { delay, keys } from '../src/actions.mjs'

const codes = {
  a: 0,
  s: 1,
  f: 3,
  z: 6,
  x: 7,
  c: 8,
  b: 11,
  t: 17,
  i: 34,
  u: 32,
  l: 37,
  k: 40,
  n: 45,
  enter: 36,
  tab: 48,
  space: 49,
  backspace: 51,
  escape: 53,
  home: 115,
  pageup: 116,
  delete: 117,
  end: 119,
  pagedown: 121,
  left: 123,
  right: 124,
  down: 125,
  up: 126,
}
const modifiers = [54, 55, 56, 58, 59, 60, 61, 62]
const inputError = 'Mac 未接受输入，请检查窗口和权限'

// Use private synthetic events at the session tap. The HID activity poll sees
// only input presence, pointer position and Esc. No persistent global key hook.
function macApi({ systemPreferences }) {
  if (process.platform !== 'darwin') throw Error('此系统暂不支持控制桌面')
  if (!systemPreferences.isTrustedAccessibilityClient(true)) {
    throw Error('请在“隐私与安全性 → 辅助功能”中授权当前应用，然后重试')
  }
  const koffi = createRequire(import.meta.url)('koffi')
  const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
  const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
  koffi.load('/System/Library/Frameworks/AppKit.framework/AppKit')
  const objc = koffi.load('/usr/lib/libobjc.A.dylib')
  const point = koffi.struct({ x: 'double', y: 'double' })
  const release = cf.func('void CFRelease(void *)')
  const source = cg.func('void *CGEventSourceCreate(int)')(-1)
  if (!source) throw Error('无法创建控制事件源')
  const mouse = cg.func('CGEventCreateMouseEvent', 'void *', ['void *', 'uint32_t', point, 'uint32_t'])
  const keyboard = cg.func('void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)')
  const unicode = cg.func('void CGEventKeyboardSetUnicodeString(void *, size_t, const void *)')
  const setFlags = cg.func('void CGEventSetFlags(void *, uint64_t)')
  const setValue = cg.func('void CGEventSetIntegerValueField(void *, uint32_t, int64_t)')
  const wheel = cg.func(
    'void *CGEventCreateScrollWheelEvent2(void *, uint32_t, uint32_t, int32_t, int32_t, int32_t)',
  )
  const post = cg.func('void CGEventPost(uint32_t, void *)')
  const pressed = cg.func('bool CGEventSourceKeyState(int, uint16_t)')
  const held = cg.func('bool CGEventSourceButtonState(int, uint32_t)')
  const counter = cg.func('uint32_t CGEventSourceCounterForEventType(int, uint32_t)')
  const cls = objc.func('void *objc_getClass(const char *)')
  const sel = objc.func('void *sel_registerName(const char *)')
  const object = objc.func('objc_msgSend', 'void *', ['void *', 'void *'])
  const utf8 = objc.func('objc_msgSend', 'str', ['void *', 'void *'])
  const pid = objc.func('objc_msgSend', 'int', ['void *', 'void *'])
  const boolMsg = objc.func('objc_msgSend', 'bool', ['void *', 'void *'])
  const lookup = objc.func('objc_msgSend', 'void *', ['void *', 'void *', 'int'])
  const activate = objc.func('objc_msgSend', 'bool', ['void *', 'void *', 'unsigned long'])
  const workspace = object(cls('NSWorkspace'), sel('sharedWorkspace'))
  const runningApp = cls('NSRunningApplication')
  const frontSel = sel('frontmostApplication')
  const pidSel = sel('processIdentifier')
  const terminatedSel = sel('isTerminated')
  const lookupSel = sel('runningApplicationWithProcessIdentifier:')
  const unhideSel = sel('unhide')
  const activateSel = sel('activateWithOptions:')
  function emit(event, configure) {
    if (!event) throw Error('无法生成系统事件')
    try {
      configure?.(event)
      post(1, event)
    } finally {
      release(event)
    }
  }
  return {
    close: () => release(source),
    foreground() {
      const current = workspace && object(workspace, frontSel)
      return (current && pid(current, pidSel)) || 0
    },
    focusName(id) {
      const target = runningApp && lookup(runningApp, lookupSel, id)
      const name = target && !boolMsg(target, terminatedSel) && object(target, sel('localizedName'))
      return name && utf8(name, sel('UTF8String'))
    },
    exists(id) {
      const target = runningApp && lookup(runningApp, lookupSel, id)
      return Boolean(target && !boolMsg(target, terminatedSel))
    },
    activate(id) {
      const target = runningApp && lookup(runningApp, lookupSel, id)
      if (!target || boolMsg(target, terminatedSel)) return false
      boolMsg(target, unhideSel)
      return Boolean(activate(target, activateSel, 3))
    },
    // Read physical key downs from HID, independently of the private event source above.
    counter: () => counter(1, 10),
    pressed: (code) => pressed(1, code),
    held: (btn) => held(1, btn),
    move(pos, type, btn) {
      emit(mouse(source, type, pos, btn))
    },
    button(type, pos, btn, count) {
      emit(mouse(source, type, pos, btn), (e) => setValue(e, 1, count))
    },
    wheel(dy, dx = 0) {
      emit(wheel(source, 0, dx ? 2 : 1, -dy, -dx, 0))
    },
    key(code, down, flags) {
      emit(keyboard(source, code, down), (e) => setFlags(e, flags))
    },
    unicode(utf16, length, down) {
      emit(keyboard(source, 0, down), (e) => {
        setFlags(e, 0)
        unicode(e, length, utf16)
      })
    },
  }
}

export function openMac(platform, _display, api = macApi(platform)) {
  const { screen } = platform
  let closed = false
  let held = null
  let keysCounter = api.counter()
  const available = () => {
    if (closed || modifiers.some((c) => api.pressed(c)) || api.pressed(codes.escape)) throw Error(inputError)
  }
  const foreground = () => {
    if (closed) return null
    const id = api.foreground()
    return id && id !== process.pid ? id : null
  }
  const guardFocus = (target) => {
    available()
    if (!target || foreground() !== target) throw Error('无法确认目标窗口，已取消输入')
    // Only sample() consumes the counter. Do not erase a real keystroke
    // between polls or during an injected key down/up pair.
    if (api.counter() !== keysCounter) throw Error('检测到手动按键，已取消输入')
  }

  function button(which, down, pos = screen.getCursorScreenPoint(), count = 1) {
    const right = which === 'right'
    if (down) {
      available()
      if (held || api.held(0) || api.held(1)) throw Error('请先松开鼠标按键')
      api.button(right ? 3 : 1, pos, right ? 1 : 0, count)
      held = { which, pos, count }
    } else if (held?.which === which) {
      const current = held
      held = null
      api.button(right ? 4 : 2, pos ?? current.pos, right ? 1 : 0, count ?? current.count)
    }
  }

  return {
    foreground,
    focusName: (id) => !closed && api.focusName?.(id),
    activate(id) {
      if (
        closed ||
        !Number.isInteger(id) ||
        id <= 0 ||
        id === process.pid ||
        !api.exists(id) ||
        (foreground() !== id && !api.activate(id))
      ) {
        throw Error('无法确认目标窗口，已取消输入')
      }
    },
    sample() {
      if (closed) throw Error(inputError)
      const pos = screen.getCursorScreenPoint()
      const esc = Boolean(api.pressed(codes.escape))
      const n = api.counter()
      const typing = n !== keysCounter && !esc
      keysCounter = n
      return {
        ...pos,
        esc,
        typing,
        buttons: Number(Boolean(api.held(0))) | (Number(Boolean(api.held(1))) << 2),
      }
    },
    move(pos, dragging) {
      available()
      const right = held?.which === 'right'
      api.move(pos, dragging ? (right ? 7 : 6) : 5, dragging && right ? 1 : 0)
      if (held) held = { ...held, pos }
    },
    button,
    wheel(dy, dx = 0) {
      available()
      if (dx) api.wheel(dy, dx)
      else api.wheel(dy)
    },
    key(name) {
      if (!keys.has(name)) throw Error('不支持这个按键组合')
      const code = codes[name.split('+').at(-1)]
      if (code == null) throw Error('不支持的 Mac 按键')
      guardFocus(foreground())
      const flags = (name.includes('primary+') ? 1 << 20 : 0) | (name.includes('shift+') ? 1 << 17 : 0)
      try {
        api.key(code, true, flags)
      } finally {
        api.key(code, false, flags)
      }
    },
    async type(text, signal, assertFocus) {
      const target = foreground()
      // Chunk on Unicode code points, never between surrogate pairs.
      const chars = Array.from(text)
      while (chars.length) {
        signal.throwIfAborted()
        guardFocus(target)
        assertFocus?.()
        const chunk = chars.splice(0, 10).join('')
        const utf16 = Buffer.from(chunk, 'utf16le')
        try {
          api.unicode(utf16, chunk.length, true)
        } finally {
          api.unicode(utf16, chunk.length, false)
        }
        if (chars.length) await delay(18, signal)
      }
    },
    close() {
      if (closed) return
      try {
        if (held) button(held.which, false, held.pos, held.count)
      } finally {
        closed = true
        api.close()
      }
    },
  }
}
