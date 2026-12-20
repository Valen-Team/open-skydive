import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { openX11 } from '../desktop/x11.mjs'

test('importing x11.mjs and control.mjs does not eagerly load koffi', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { createRequire, register } from 'node:module'
    register('data:text/javascript,' + encodeURIComponent(\`
      export async function resolve(specifier, context, next) {
        if (specifier === 'koffi') throw Error('eager koffi import')
        return next(specifier, context)
      }
    \`))
    const { openX11 } = await import('./desktop/x11.mjs')
    const { Control } = await import('./desktop/control.mjs')
    assert.equal(typeof openX11, 'function')
    assert.equal(typeof Control, 'function')
    const loaded = Object.keys(createRequire(import.meta.url).cache)
    assert.equal(loaded.some((p) => /koffi/i.test(p)), false)
  `
  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: new URL('..', import.meta.url),
    stdio: 'pipe',
  })
})

test('openX11 rejects missing DISPLAY and Wayland sessions before loading koffi', () => {
  const display = process.env.DISPLAY
  const sessionType = process.env.XDG_SESSION_TYPE
  try {
    delete process.env.DISPLAY
    delete process.env.XDG_SESSION_TYPE
    assert.throws(() => openX11({}, { scaleFactor: 1 }), /X11 会话/)

    process.env.DISPLAY = ':0'
    process.env.XDG_SESSION_TYPE = 'wayland'
    assert.throws(() => openX11({}, { scaleFactor: 1 }), /X11 会话/)

    const loaded = Object.keys(createRequire(import.meta.url).cache)
    assert.equal(
      loaded.some((p) => /koffi/i.test(p)),
      false,
    )
  } finally {
    if (display === undefined) delete process.env.DISPLAY
    else process.env.DISPLAY = display
    if (sessionType === undefined) delete process.env.XDG_SESSION_TYPE
    else process.env.XDG_SESSION_TYPE = sessionType
  }
})

test('openX11 uses screen DIP/physical mapping for negative-origin and mixed-DPI multi-monitor setups', () => {
  const moves = []
  let phys = { x: 2420, y: 300 } // primary starts at physical x=1920, left monitor at physical [0..1920)
  const api = {
    scanCode: (name) => (name === 'escape' ? 9 : 0),
    foreground: () => 42,
    activate() {},
    pointer: () => ({ x: phys.x, y: phys.y, buttons: 0 }),
    keymap: () => Buffer.alloc(32),
    move(x, y) {
      phys = { x, y }
      moves.push([x, y])
    },
    button() {},
    key() {},
    flush() {},
    close() {},
  }
  // Left monitor: DIP [-1920..0) @ 1x -> physical [0..1920); Primary: DIP [0..1440) @ 2x -> physical [1920..4800)
  const screen = {
    dipToScreenPoint({ x, y }) {
      return x < 0 ? { x: x + 1920, y } : { x: 1920 + x * 2, y: y * 2 }
    },
    screenToDipPoint({ x, y }) {
      return x < 1920 ? { x: x - 1920, y } : { x: Math.round((x - 1920) / 2), y: Math.round(y / 2) }
    },
  }
  const driver = openX11(
    { clipboard: {}, screen },
    { id: 2, scaleFactor: 1, bounds: { x: -1920, y: 0, width: 1920, height: 1080 } },
    api,
  )
  assert.deepEqual(driver.sample(), { x: 250, y: 150, esc: false, typing: false, buttons: 0 })
  // Move to negative-origin secondary monitor (-1000, 400) -> X11 physical (920, 400)
  driver.move({ x: -1000, y: 400 })
  assert.deepEqual(moves.at(-1), [920, 400])
  assert.deepEqual(driver.sample(), { x: -1000, y: 400, esc: false, typing: false, buttons: 0 })
  // Return to primary monitor (250, 150) @ 2x -> X11 physical (2420, 300)
  driver.move({ x: 250, y: 150 })
  assert.deepEqual(moves.at(-1), [2420, 300])
  assert.deepEqual(driver.sample(), { x: 250, y: 150, esc: false, typing: false, buttons: 0 })
  driver.close()
})

test('openX11 windowBounds maps physical window geometry to DIPs across mixed-DPI monitors', () => {
  const api = {
    scanCode: (name) => (name === 'escape' ? 9 : 0),
    foreground: () => 42,
    activate() {},
    pointer: () => ({ x: 0, y: 0, buttons: 0 }),
    keymap: () => Buffer.alloc(32),
    move() {},
    button() {},
    key() {},
    flush() {},
    close() {},
    windowRect: (id) => (id === 42 ? { x: 2420, y: 300, width: 400, height: 200 } : null),
  }
  const screen = {
    dipToScreenPoint({ x, y }) {
      return x < 0 ? { x: x + 1920, y } : { x: 1920 + x * 2, y: y * 2 }
    },
    screenToDipPoint({ x, y }) {
      return x < 1920 ? { x: x - 1920, y } : { x: Math.round((x - 1920) / 2), y: Math.round(y / 2) }
    },
  }
  const driver = openX11(
    { clipboard: {}, screen },
    { id: 2, scaleFactor: 1, bounds: { x: -1920, y: 0, width: 1920, height: 1080 } },
    api,
  )
  const right = openX11(
    { clipboard: {}, screen },
    { id: 1, scaleFactor: 2, bounds: { x: 0, y: 0, width: 1440, height: 900 } },
    api,
  )
  assert.deepEqual(right.windowBounds(42), { x: 250, y: 150, width: 200, height: 100 })
  api.windowAt = ({ x, y }, id) => x === 2420 && y === 300 ? id : null
  assert.equal(right.trialWindowAt({ x: 250, y: 150 }, 42), 42)
  assert.equal(right.trialWindowAt({ x: 249, y: 150 }, 42), null)
  assert.deepEqual(driver.windowBounds(42), { x: 500, y: 300, width: 400, height: 200 })
  api.windowRect = () => ({ x: 1800, y: 500, width: 400, height: 400 })
  assert.deepEqual(right.windowBounds(42), { x: -60, y: 250, width: 200, height: 200 })
  assert.deepEqual(driver.windowBounds(42), { x: -120, y: 500, width: 400, height: 400 })
  right.close()
  // The right edge touches the 2x screen. Its scale must not shrink the height to zero.
  api.windowRect = () => ({ x: 1420, y: 500, width: 500, height: 400 })
  assert.deepEqual(driver.windowBounds(42), { x: -500, y: 500, width: 500, height: 400 })
  api.windowRect = () => null
  assert.equal(driver.windowBounds(42), null)
  assert.equal(driver.windowBounds(1), null)
  assert.equal(driver.windowBounds(0), null)
  driver.close()
  assert.equal(driver.windowBounds(42), null)
})
