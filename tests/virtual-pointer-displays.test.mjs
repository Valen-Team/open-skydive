import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { devNull } from 'node:os'
import { Control } from '../desktop/control.mjs'
import { selectDisplaySource, snapshotWithMeta, visualEvidence } from '../desktop/capture.mjs'
import { loadConfig } from '../desktop/config.mjs'
import { executionSettings } from '../desktop/native-route.mjs'
import {
  JitterFilter,
  createOverlayCaptureGuard,
  isSyntheticMove,
  listDisplays,
  resolveDisplay,
  shouldTakeOver,
  withOverlayHidden,
} from '../desktop/virtual-pointer.mjs'
import { ocrTarget } from '../src/actions.mjs'
import { clearPanelPosition, rectsOverlap, viewport } from '../src/viewport.mjs'

function makeHarness(t, overrides = {}) {
  const primary = overrides.primary ?? {
    id: 1,
    label: 'Built-in Retina',
    scaleFactor: 2,
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 25, width: 1440, height: 875 },
    size: { width: 1440, height: 900 },
  }
  const displays = overrides.displays ?? [primary]
  const state = {
    displays: displays.map((d) => ({ ...d, bounds: { ...d.bounds }, workArea: { ...(d.workArea ?? d.bounds) } })),
    sample: { x: 200, y: 200, esc: false, typing: false, buttons: 0, ...overrides.sample },
    foreground: overrides.foreground ?? 10,
    panelBounds: overrides.panelBounds ?? { x: 900, y: 20, width: 200, height: 80 },
    panelFocused: overrides.panelFocused ?? false,
    events: [],
    overlays: [],
    escapes: 0,
    takes: [],
    closed: 0,
  }
  const driver = {
    sample: () => ({ ...state.sample }),
    foreground: () => state.foreground,
    activate: (id) => {
      state.foreground = id
      state.events.push(['activate', id])
    },
    move: (pos, dragging = false) => {
      state.sample = { ...state.sample, x: pos.x, y: pos.y }
      state.events.push(['move', pos.x, pos.y, dragging])
    },
    button: (which, down, pos, count) => {
      state.events.push(['button', which, down, pos.x, pos.y, count])
    },
    wheel: (dy, dx = 0) => state.events.push(['wheel', dy, dx]),
    key: (name) => state.events.push(['key', name]),
    type: async (text) => state.events.push(['type', text]),
    close: () => state.closed++,
    ...overrides.driver,
  }
  const panel = {
    getBounds: () => ({ ...state.panelBounds }),
    isFocused: () => state.panelFocused,
    blur: () => {
      state.panelFocused = false
    },
  }
  const screen = {
    getPrimaryDisplay: () => state.displays[0],
    getAllDisplays: () => state.displays,
  }
  const control = new Control(
    { screen },
    panel,
    {
      displayId: overrides.displayId,
      region: overrides.region,
      overlay: (a) => state.overlays.push(a),
      escape: () => state.escapes++,
      user: (info) => state.takes.push(info),
      fault: (msg) => state.events.push(['fault', msg]),
      ...overrides.callbacks,
    },
    () => driver,
    overrides.os ?? 'darwin',
  )
  t.after(() => control.close())
  return { state, control, driver, screen }
}

test('virtual pointer overlay renders aim, click pulse, clear, and capture visibility without touching DOM annotations', async () => {
  const prevLocation = globalThis.location
  const prevStorage = globalThis.localStorage
  globalThis.location = { search: '?lang=zh' }
  globalThis.localStorage = { getItem: () => null }
  let applyOverlayAction, clearVirtualPointer
  try {
    ;({ applyOverlayAction, clearVirtualPointer } = await import('../ui/overlay.mjs'))
  } finally {
    if (prevLocation === undefined) delete globalThis.location
    else globalThis.location = prevLocation
    if (prevStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prevStorage
  }
  const draws = []
  const pointerEl = {
    hidden: true,
    style: {},
    dataset: {},
    offsetWidth: 28,
  }
  const body = { style: {} }
  const layer = {}
  const draw = (_l, action) => draws.push(action)

  applyOverlayAction(layer, pointerEl, { name: 'pointer', state: 'aim', x: 425, y: 610 }, { draw, body })
  assert.equal(pointerEl.hidden, false)
  assert.equal(pointerEl.dataset.state, 'aim')
  assert.equal(pointerEl.style.left, '42.5%')
  assert.equal(pointerEl.style.top, '61%')
  assert.equal(draws.length, 0)

  applyOverlayAction(
    layer,
    pointerEl,
    { name: 'pointer', state: 'click', x: 425, y: 610, button: 'right', count: 2 },
    { draw, body, clickFadeMs: 0 },
  )
  assert.equal(pointerEl.hidden, false)
  assert.equal(pointerEl.dataset.state, 'click')
  assert.equal(pointerEl.dataset.button, 'right')
  assert.equal(pointerEl.dataset.count, '2')

  applyOverlayAction(layer, pointerEl, { name: 'overlayVisibility', hidden: true }, { draw, body })
  assert.equal(body.style.visibility, 'hidden')
  applyOverlayAction(layer, pointerEl, { name: 'overlayVisibility', hidden: false }, { draw, body })
  assert.equal(body.style.visibility, '')

  applyOverlayAction(layer, pointerEl, { name: 'clearPreview' }, { draw, body })
  assert.equal(pointerEl.hidden, true)
  assert.equal(pointerEl.dataset.state, undefined)
  assert.deepEqual(draws, [{ name: 'clearPreview' }])

  clearVirtualPointer(pointerEl)
  assert.equal(pointerEl.hidden, true)
})

test('Control aims virtually without moving OS cursor during beforePress, borrows for click/doubleClick/rightClick, and returns safely', async (t) => {
  const { state, control } = makeHarness(t, { sample: { x: 180, y: 240 } })
  let cursorDuringBeforePress = null
  let overlayStatesDuringBeforePress = null
  await control.perform(
    { name: 'click', x: 500, y: 500 },
    { guide: false, speed: 'fast' },
    new AbortController().signal,
    () => {},
    async () => {
      cursorDuringBeforePress = { x: state.sample.x, y: state.sample.y }
      overlayStatesDuringBeforePress = state.overlays.map((o) => o.state)
    },
  )
  // Real cursor MUST stay at origin during aiming & beforePress (no OS hover triggered).
  assert.deepEqual(cursorDuringBeforePress, { x: 180, y: 240 })
  assert.deepEqual(overlayStatesDuringBeforePress, ['aim', 'clear'])
  // Real cursor borrowed to target, clicked, and returned to origin.
  assert.deepEqual({ x: state.sample.x, y: state.sample.y }, { x: 180, y: 240 })
  assert.equal(state.events.filter((e) => e[0] === 'button' && e[2] === true).length, 1)
  assert.equal(control.lastBorrowMetrics.returned, true)
  assert.ok(control.lastBorrowMetrics.borrowMs >= 0 && control.lastBorrowMetrics.totalMs >= control.lastBorrowMetrics.borrowMs)
  assert.equal(state.overlays.at(-1).state, 'click')

  // Double-click and right-click also borrow and return cleanly.
  state.events.length = 0
  await control.perform({ name: 'doubleClick', x: 300, y: 400 }, { guide: false, speed: 'fast' }, new AbortController().signal)
  assert.deepEqual({ x: state.sample.x, y: state.sample.y }, { x: 180, y: 240 })
  assert.equal(state.events.filter((e) => e[0] === 'button' && e[2] === true).length, 2)
  assert.equal(control.lastBorrowMetrics.returned, true)

  state.events.length = 0
  await control.perform({ name: 'rightClick', x: 350, y: 450 }, { guide: false, speed: 'fast' }, new AbortController().signal)
  assert.deepEqual({ x: state.sample.x, y: state.sample.y }, { x: 180, y: 240 })
  assert.deepEqual(
    state.events.filter((e) => e[0] === 'button').map((e) => [e[1], e[2]]),
    [
      ['right', true],
      ['right', false],
    ],
  )
  assert.equal(control.lastBorrowMetrics.returned, true)
})

test('Control keeps move, scroll, and drag on native driver path without returning cursor', async (t) => {
  const { state, control } = makeHarness(t, { sample: { x: 100, y: 100 } })
  const ac = new AbortController()
  await control.perform({ name: 'move', x: 400, y: 400 }, { guide: false, speed: 'fast' }, ac.signal)
  assert.notEqual(state.sample.x, 100)

  await control.perform({ name: 'scroll', x: 500, y: 500, dy: 200 }, { guide: false, speed: 'fast' }, ac.signal)
  assert.equal(state.events.filter((e) => e[0] === 'wheel').length, 1)
  assert.equal(state.sample.x, Math.round(0.5 * 1439))

  state.events.length = 0
  await control.perform(
    { name: 'drag', x: 200, y: 200, x2: 350, y2: 350 },
    { guide: false, speed: 'fast' },
    ac.signal,
  )
  const expectedEnd = { x: Math.round(0.35 * 1439), y: Math.round(0.35 * 899) }
  assert.deepEqual({ x: state.sample.x, y: state.sample.y }, expectedEnd)
  assert.deepEqual(
    state.events.filter((e) => e[0] === 'button').map((e) => e[2]),
    [true, false],
  )
})

test('Borrow safety: busy user yields, mid-borrow user input cancels immediately without blanket lock and NEVER yanks cursor back', async (t) => {
  // 1. User already holding mouse button before borrow -> yields control with 0 moves and 0 presses.
  {
    const { state, control } = makeHarness(t, { sample: { x: 120, y: 120, buttons: 1 } })
    await assert.rejects(
      control.perform({ name: 'click', x: 500, y: 500 }, { guide: false, speed: 'fast' }, new AbortController().signal),
      /松开鼠标/,
    )
    assert.equal(state.events.length, 0)
    assert.deepEqual({ x: state.sample.x, y: state.sample.y }, { x: 120, y: 120 })
  }

  // 2. User moves mouse to another coordinate right after borrow move -> detected via exact synthetic matcher, 0 presses, cursor NOT yanked back!
  {
    let movedToTarget = false
    const { state, control } = makeHarness(t, {
      sample: { x: 120, y: 120 },
      driver: {
        move(pos) {
          state.events.push(['move', pos.x, pos.y])
          if (!movedToTarget) {
            movedToTarget = true
            // Simulate user physically grabbing mouse to (600, 600) right as driver moved to target.
            state.sample = { ...state.sample, x: 600, y: 600 }
          } else {
            state.sample = { ...state.sample, x: pos.x, y: pos.y }
          }
        },
      },
    })
    await assert.rejects(
      control.perform({ name: 'click', x: 400, y: 400 }, { guide: false, speed: 'fast' }, new AbortController().signal),
      /手动输入|偏离目标/,
    )
    assert.equal(state.events.filter((e) => e[0] === 'button').length, 0)
    // Cursor MUST stay where user moved it (600, 600), NEVER yanked back to (120, 120)!
    assert.deepEqual({ x: state.sample.x, y: state.sample.y }, { x: 600, y: 600 })
    assert.equal(control.lastBorrowMetrics.returned, false)
    assert.ok(state.takes.some((u) => u.duringInput === true))
  }

  // 3. User presses keyboard or Esc during borrow hold -> releases ONLY assistant button, does NOT yank cursor back!
  {
    const ac = new AbortController()
    let releaseSeen = false
    const { state, control } = makeHarness(t, {
      sample: { x: 120, y: 120 },
      callbacks: {
        escape() {
          state.escapes++
          ac.abort(Error('esc'))
        },
      },
      driver: {
        button(which, down, pos, count) {
          state.events.push(['button', which, down, pos.x, pos.y, count])
          if (down) {
            // User hits Esc and nudges mouse while button is held.
            state.sample = { ...state.sample, esc: true, x: pos.x + 25 }
            control.observe()
          } else {
            releaseSeen = true
          }
        },
      },
    })
    await assert.rejects(control.perform({ name: 'click', x: 400, y: 400 }, { guide: false, speed: 'fast' }, ac.signal))
    assert.equal(releaseSeen, true)
    assert.equal(state.escapes, 1)
    assert.equal(control.lastBorrowMetrics.returned, false)
    assert.notEqual(state.sample.x, 120)
  }

  // 4. Non-user error during borrow (driver.button throws) while cursor still at target -> returns cursor safely to origin.
  {
    const { state, control } = makeHarness(t, {
      sample: { x: 150, y: 170 },
      driver: {
        button() {
          throw Error('synthetic button fault')
        },
      },
    })
    await assert.rejects(
      control.perform({ name: 'click', x: 400, y: 400 }, { guide: false, speed: 'fast' }, new AbortController().signal),
      /synthetic button fault/,
    )
    assert.deepEqual({ x: state.sample.x, y: state.sample.y }, { x: 150, y: 170 })
    assert.equal(control.lastBorrowMetrics.returned, true)
    assert.equal(state.overlays.at(-1).state, 'clear')
  }
})

test('Anti-jitter takeover strategy: default allows planning movement, moveTakeover filters optical micro-jitter, and active input stays strict', () => {
  const filter = new JitterFilter({ maxStep: 4, maxDrift: 12, windowMs: 350 })
  let t = 1000
  // Optical sensor jitter oscillating +-2px around (300, 300).
  const j1 = filter.classify({ x: 300, y: 300 }, { x: 302, y: 301 }, (t += 16))
  const j2 = filter.classify({ x: 302, y: 301 }, { x: 301, y: 303 }, (t += 16))
  const j3 = filter.classify({ x: 301, y: 303 }, { x: 303, y: 302 }, (t += 16))
  assert.equal(j1.jitter, true)
  assert.equal(j2.jitter, true)
  assert.equal(j3.jitter, true)

  // Purposeful user swipe (>12px drift or >4px step).
  const real = filter.classify({ x: 303, y: 302 }, { x: 325, y: 310 }, (t += 16))
  assert.equal(real.jitter, false)

  // Default (moveTakeover: false): moving mouse while thinking/waiting does NOT stop the task.
  assert.equal(shouldTakeOver({ phase: 'thinking', moveTakeover: false, jitter: false }), false)
  assert.equal(shouldTakeOver({ phase: 'running', moveTakeover: false, duringInput: false, jitter: false }), false)
  // Physical clicks/typing and active press/drag ALWAYS take over.
  assert.equal(shouldTakeOver({ phase: 'thinking', moveTakeover: false, changedFocus: true, jitter: true }), true)
  assert.equal(shouldTakeOver({ phase: 'running', moveTakeover: false, duringInput: true, jitter: true }), true)

  // Opt-in (moveTakeover: true): micro-jitter is filtered; real mouse movement takes over immediately.
  assert.equal(shouldTakeOver({ phase: 'thinking', moveTakeover: true, jitter: true }), false)
  assert.equal(shouldTakeOver({ phase: 'thinking', moveTakeover: true, jitter: false }), true)
  assert.equal(shouldTakeOver({ phase: 'running', moveTakeover: true, duringInput: false, jitter: false }), true)
  // On panel movement without click does not take over.
  assert.equal(shouldTakeOver({ phase: 'thinking', moveTakeover: true, onPanel: true, jitter: false }), false)
  // Countdown review cancels on purposeful move, ignores micro-jitter.
  assert.equal(shouldTakeOver({ phase: 'review', countdownMs: 2000, moveTakeover: false, jitter: true }), false)
  assert.equal(shouldTakeOver({ phase: 'review', countdownMs: 2000, moveTakeover: false, jitter: false }), true)

  // Synthetic matcher only matches narrow window & radius, never arbitrary coordinates.
  const synth = [{ x: 500, y: 500, time: 1000 }]
  assert.equal(isSyntheticMove(synth, { x: 501, y: 499 }, 1050), true)
  assert.equal(isSyntheticMove(synth, { x: 510, y: 500 }, 1050), false)
  assert.equal(isSyntheticMove(synth, { x: 500, y: 500 }, 1150), false)
})

test('Overlay capture guard hides visible overlay before desktopCapturer so screenshots and visualEvidence contain zero overlay pollution', async () => {
  const display = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 200, height: 120 },
    size: { width: 200, height: 120 },
  }
  let overlayVisible = true
  const timeline = []
  const overlayGuard = {
    async hideForCapture() {
      timeline.push('hide')
      overlayVisible = false
      return true
    },
    restoreAfterCapture() {
      timeline.push('restore')
      overlayVisible = true
    },
  }
  const buildFrame = () => {
    const buf = Buffer.alloc(200 * 120 * 4)
    for (let i = 0; i < 200 * 120; i++) {
      // Clean scene is uniform warm paper (BGR 210, 220, 230).
      // If overlay was NOT hidden, paint bright virtual pointer blue (#235bff -> BGR 255, 91, 35) at center!
      const x = i % 200
      const y = Math.floor(i / 200)
      const blueSpot = overlayVisible && x >= 95 && x <= 105 && y >= 55 && y <= 65
      buf[i * 4] = blueSpot ? 255 : 210
      buf[i * 4 + 1] = blueSpot ? 91 : 220
      buf[i * 4 + 2] = blueSpot ? 35 : 230
      buf[i * 4 + 3] = 255
    }
    return buf
  }
  let capturedBitmap
  const platform = {
    desktopCapturer: {
      async getSources() {
        timeline.push('capture:' + (overlayVisible ? 'dirty' : 'clean'))
        const buf = buildFrame()
        return [
          {
            display_id: '1',
            thumbnail: {
              isEmpty: () => false,
              getSize: () => ({ width: 200, height: 120 }),
              crop: () => ({ toBitmap: () => buf }),
              toBitmap: () => buf,
            },
          },
        ]
      },
    },
    nativeImage: {
      createFromBitmap(pixels, { width, height }) {
        capturedBitmap = Buffer.from(pixels)
        return {
          isEmpty: () => false,
          getSize: () => ({ width, height }),
          resize: () => ({ toBitmap: () => capturedBitmap }),
          toBitmap: () => capturedBitmap,
          toJPEG: () => Buffer.from('clean-jpeg'),
        }
      },
      createFromDataURL() {
        return {
          isEmpty: () => false,
          getSize: () => ({ width: 200, height: 120 }),
          resize: () => ({ toBitmap: () => capturedBitmap }),
          toBitmap: () => capturedBitmap,
        }
      },
    },
    screen: { getAllDisplays: () => [display] },
  }

  const res = await snapshotWithMeta(
    platform,
    { display, assertDisplay() {} },
    { getBounds: () => ({ x: 500, y: 500, width: 100, height: 40 }) },
    null,
    new AbortController().signal,
    false,
    { overlay: overlayGuard },
  )
  assert.deepEqual(timeline, ['hide', 'capture:clean', 'restore'])
  assert.equal(overlayVisible, true)
  // Center pixel at (100, 60) must have zero virtual-pointer blue pollution!
  const off = (60 * 200 + 100) * 4
  assert.deepEqual([capturedBitmap[off], capturedBitmap[off + 1], capturedBitmap[off + 2]], [210, 220, 230])
  assert.ok(visualEvidence(platform.nativeImage, res.frame))

  // Restore still runs in finally if capture throws.
  let restoredOnError = false
  await assert.rejects(
    withOverlayHidden(
      {
        hideForCapture: async () => true,
        restoreAfterCapture: () => {
          restoredOnError = true
        },
      },
      async () => {
        throw Error('capture boom')
      },
      new AbortController().signal,
    ),
    /capture boom/,
  )
  assert.equal(restoredOnError, true)
})

test('Multi-display: negative-origin left/top monitors, mixed DPI, live scale/unplug detection, and panel dodge', async (t) => {
  const primary = {
    id: 10,
    label: 'Primary 2x',
    scaleFactor: 2,
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 25, width: 1440, height: 875 },
    size: { width: 1440, height: 900 },
  }
  const leftSecondary = {
    id: 20,
    label: 'Left 1x',
    scaleFactor: 1,
    bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
    workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
  }
  const topSecondary = {
    id: 30,
    label: 'Top 1.25x',
    scaleFactor: 1.25,
    bounds: { x: 0, y: -1080, width: 1536, height: 864 },
    workArea: { x: 0, y: -1080, width: 1536, height: 824 },
    size: { width: 1536, height: 864 },
  }

  // Display list keeps primary first and sorts secondary displays left-to-right.
  const screen = { getPrimaryDisplay: () => primary, getAllDisplays: () => [topSecondary, leftSecondary, primary] }
  assert.deepEqual(
    listDisplays(screen).map((d) => d.id),
    [10, 20, 30],
  )
  assert.equal(resolveDisplay(screen, null).id, 10)
  assert.equal(resolveDisplay(screen, 20).id, 20)
  // Missing explicit displayId MUST fail closed, never fall back to primary!
  assert.throws(() => resolveDisplay(screen, 999), /所选显示器不可用/)

  // executionSettings validates displayId + region consistency and moveTakeover.
  const cfg = loadConfig(devNull, { DEEPSEEK_API_KEY: 'key-test' })
  const s = executionSettings(
    { mode: 'vision', desktop: true, displayId: 20, region: { x: 100, y: 50, width: 800, height: 600, displayId: 20 }, moveTakeover: true },
    cfg,
  )
  assert.equal(s.displayId, 20)
  assert.equal(s.moveTakeover, true)
  assert.throws(
    () =>
      executionSettings(
        { mode: 'vision', desktop: true, displayId: 10, region: { x: 0, y: 0, width: 400, height: 300, displayId: 20 } },
        cfg,
      ),
    /不属于当前显示器/,
  )

  // Control bound to left negative-origin secondary monitor with cropped region:
  // cursor starts on primary (500, 300), borrows to negative secondary coord, clicks, and returns to primary (500, 300).
  const region = { x: 100, y: 80, width: 800, height: 600, displayId: 20 }
  const { state, control } = makeHarness(t, {
    displays: [primary, leftSecondary, topSecondary],
    displayId: 20,
    region,
    sample: { x: 500, y: 300 },
    panelBounds: { x: -500, y: 20, width: 400, height: 100 },
  })
  assert.deepEqual(control.area, { x: -1820, y: 80, width: 800, height: 600 })
  await control.perform({ name: 'click', x: 500, y: 500 }, { guide: false, speed: 'fast' }, new AbortController().signal)
  const down = state.events.find((e) => e[0] === 'button' && e[2] === true)
  assert.ok(down[3] < -1400 && down[3] > -1450)
  assert.deepEqual({ x: state.sample.x, y: state.sample.y }, { x: 500, y: 300 })

  // Runtime DPI scaleFactor change on bound secondary display invalidates control immediately.
  state.displays[1].scaleFactor = 1.5
  assert.throws(() => control.assertDisplay(), /显示器已变化/)
  state.displays[1].scaleFactor = 1

  // Unplugging bound secondary display invalidates control immediately (never silently rebinds to primary!).
  state.displays.splice(1, 1)
  assert.throws(() => control.assertDisplay(), /显示器已变化/)

  // clearPanelPosition relocates panel cleanly inside negative-origin secondary workArea.
  const panelOnLeft = { x: -526, y: 14, width: 510, height: 144 }
  const dodged = clearPanelPosition(panelOnLeft, [{ x: -300, y: 80 }], leftSecondary.workArea)
  assert.ok(dodged)
  assert.ok(dodged.x >= leftSecondary.workArea.x && dodged.x + panelOnLeft.width <= 0)
  assert.equal(clearPanelPosition({ ...panelOnLeft, ...dodged }, [{ x: -300, y: 80 }], leftSecondary.workArea), null)

  // Negative top secondary display viewport & capture mask.
  assert.deepEqual(viewport(topSecondary.bounds, { x: 50, y: 40, width: 400, height: 300 }), {
    x: 50,
    y: -1040,
    width: 400,
    height: 300,
  })
})

test('Same-resolution dual displays fail closed when desktopCapturer source cannot be uniquely disambiguated', async () => {
  const dispA = {
    id: 100,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    size: { width: 1920, height: 1080 },
  }
  const dispB = {
    id: 200,
    scaleFactor: 1,
    bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
    size: { width: 1920, height: 1080 },
  }
  const makeThumb = () => ({
    isEmpty: () => false,
    getSize: () => ({ width: 1920, height: 1080 }),
    crop: ({ width, height }) => ({ toBitmap: () => Buffer.alloc(width * height * 4, 55) }),
    resize: ({ width, height }) => ({ toBitmap: () => Buffer.alloc(width * height * 4, 55) }),
    toBitmap: () => Buffer.alloc(1920 * 1080 * 4, 55),
  })

  // 1. Two identical 1920x1080 displays with empty display_id -> MUST return null and throw!
  assert.equal(
    selectDisplaySource(
      [
        { id: 'screen:0:0', display_id: '', thumbnail: makeThumb() },
        { id: 'screen:1:0', display_id: '', thumbnail: makeThumb() },
      ],
      dispB,
      () => [dispA, dispB],
    ),
    null,
  )

  // 2. Requesting secondary dispB when only primary dispA source exists -> MUST throw, NEVER fall back to dispA!
  const platformMissingSecondary = {
    desktopCapturer: {
      getSources: async () => [{ id: 'screen:0:0', display_id: '100', thumbnail: makeThumb() }],
    },
    nativeImage: { createFromBitmap: () => ({ toJPEG: () => Buffer.from('x') }) },
    screen: { getAllDisplays: () => [dispA, dispB], getPrimaryDisplay: () => dispA },
  }
  await assert.rejects(
    snapshotWithMeta(
      platformMissingSecondary,
      { display: dispB, assertDisplay() {} },
      { getBounds: () => ({ x: 0, y: 0, width: 100, height: 40 }) },
      null,
      new AbortController().signal,
    ),
    /无法唯一确定所选显示器|不会回退到主屏/,
  )

  // 3. Exact match on secondary dispB succeeds and maps negative bounds accurately!
  const platformExactSecondary = {
    desktopCapturer: {
      getSources: async () => [
        { id: 'screen:0:0', display_id: '100', thumbnail: makeThumb() },
        { id: 'screen:1:0', display_id: '200', thumbnail: makeThumb() },
      ],
    },
    nativeImage: { createFromBitmap: () => ({ toJPEG: () => Buffer.from('sec-b') }) },
    screen: { getAllDisplays: () => [dispA, dispB], getPrimaryDisplay: () => dispA },
  }
  const meta = await snapshotWithMeta(
    platformExactSecondary,
    { display: dispB, assertDisplay() {} },
    { getBounds: () => ({ x: 100, y: 20, width: 300, height: 80 }) }, // panel is on primary dispA!
    { x: 100, y: 50, width: 600, height: 400 },
    new AbortController().signal,
  )
  assert.deepEqual(meta.area, { x: -1820, y: 50, width: 600, height: 400 })
  assert.deepEqual(meta.maskRects, []) // panel on primary does not mask secondary capture
})

test('Regression 1: createOverlayCaptureGuard handles mid-settle abort without leaking, shares settle across concurrent captures, and avoids sticky pointer state while honoring clearGraceMs', async (t) => {
  const { timers } = t.mock
  timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  let hides = 0
  let restores = 0
  let clearedPointers = 0
  const timeline = []
  const guard = createOverlayCaptureGuard({
    isAlive: () => true,
    clearPointer() {
      clearedPointers++
      guard.noteMark({ name: 'pointer', state: 'clear', preview: true })
    },
    hideWindow() {
      hides++
      timeline.push('hide:' + hides)
    },
    restoreWindow() {
      restores++
      timeline.push('restore:' + restores)
    },
    settleMs: 30,
    clearGraceMs: 40,
    now: () => Date.now(),
  })

  // 1a. Abort during 30ms settle wait rolls back depth and restores overlay cleanly (no permanent black-out).
  guard.noteMark({ name: 'mark', x: 100, y: 100 })
  const ac1 = new AbortController()
  const p1 = withOverlayHidden(
    guard,
    async () => {
      timeline.push('capture1')
      return 'should-not-run'
    },
    ac1.signal,
  )
  timers.tick(8)
  assert.equal(guard.status().settling, true)
  ac1.abort(Error('aborted-during-settle'))
  await assert.rejects(p1, /aborted-during-settle/)
  assert.deepEqual(timeline, ['hide:1', 'restore:1'])
  assert.equal(hides, 1)
  assert.equal(restores, 1)
  assert.deepEqual(guard.status(), {
    annotations: true,
    preview: false,
    pointerVisible: false,
    depth: 0,
    hidden: false,
    settling: false,
  })

  // 1b. Concurrent capture B waits for the SAME settlePromise; even if A aborts mid-settle, B stays hidden until settled and restores after capture.
  timeline.length = 0
  const acA = new AbortController()
  const acB = new AbortController()
  const pA = withOverlayHidden(
    guard,
    async () => {
      timeline.push('captureA')
    },
    acA.signal,
  )
  timers.tick(6)
  const pB = withOverlayHidden(
    guard,
    async () => {
      timeline.push('captureB')
      return 'okB'
    },
    acB.signal,
  )
  timers.tick(6)
  assert.equal(guard.status().depth, 2)
  acA.abort(Error('abortA'))
  await assert.rejects(pA, /abortA/)
  // Overlay MUST still be hidden while B is settling/capturing!
  assert.equal(guard.status().hidden, true)
  assert.equal(guard.status().depth, 1)
  // B shares A's 30 ms deadline, even on runners with coarse system timers.
  timers.tick(17)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(timeline, ['hide:2'])
  assert.equal(guard.status().settling, true)
  timers.tick(1)
  assert.equal(await pB, 'okB')
  assert.deepEqual(timeline, ['hide:2', 'captureB', 'restore:2'])
  assert.equal(guard.status().hidden, false)
  assert.equal(guard.status().depth, 0)
  assert.equal(hides, 2)
  assert.equal(restores, 2)

  // 1c. Pointer clear does NOT stick preview state; immediate 0ms capture honors clearGraceMs, then empty captures skip hide completely.
  guard.noteMark({ name: 'clear' })
  timers.tick(100)
  guard.noteMark({ name: 'pointer', state: 'aim', x: 500, y: 500, preview: true })
  assert.equal(guard.status().pointerVisible, true)
  assert.equal(guard.status().preview, false)
  guard.noteMark({ name: 'pointer', state: 'clear', preview: true })
  assert.equal(guard.status().pointerVisible, false)
  assert.equal(guard.status().preview, false)

  // Immediate capture within clearGraceMs (0ms later) STILL hides & settles so cleared compositor frame can't leak.
  const hidesBeforeGrace = hides
  const grace = withOverlayHidden(guard, async () => 'grace', new AbortController().signal)
  assert.equal(guard.status().settling, true)
  timers.tick(30)
  assert.equal(await grace, 'grace')
  assert.equal(hides, hidesBeforeGrace + 1)

  // After clearGraceMs expires with nothing visible, capture does NOT hide or wait at all!
  timers.tick(100)
  const hidesBeforeEmpty = hides
  const empty = withOverlayHidden(guard, async () => 'empty', new AbortController().signal)
  assert.equal(guard.status().settling, false)
  assert.equal(await empty, 'empty')
  assert.equal(hides, hidesBeforeEmpty)

  // 1d. clearPreview followed immediately by 0ms capture also honors clearGraceMs.
  guard.noteMark({ name: 'mark', x: 300, y: 300, preview: true })
  guard.noteMark({ name: 'clearPreview' })
  assert.equal(guard.status().preview, false)
  const hidesBeforePreviewGrace = hides
  const preview = withOverlayHidden(guard, async () => 'after-clearPreview', new AbortController().signal)
  assert.equal(guard.status().settling, true)
  timers.tick(30)
  assert.equal(await preview, 'after-clearPreview')
  assert.equal(hides, hidesBeforePreviewGrace + 1)
  assert.equal(clearedPointers, 0)
})

test('Regression 2: post-hold observe catches stateful keystrokes and mid-hold movement without swallowing driver.sample() or letting batch continue', async (t) => {
  // 2a. Stateful read-once typing counter (like macOS keysCounter / Windows lastInput): typing during 16ms hold fires takeover and aborts perform().
  {
    const ac = new AbortController()
    let pendingKeystroke = false
    let typingObservedCount = 0
    const { state, control, driver } = makeHarness(t, {
      sample: { x: 150, y: 150 },
      callbacks: {
        user(info) {
          state.takes.push(info)
          if (info.changedFocus) {
            typingObservedCount++
            ac.abort(Error('keyboard-takeover'))
          }
        },
      },
    })
    driver.sample = () => {
      // Stateful read-once keystroke counter: reading typing clears it for the next call!
      const typing = pendingKeystroke
      pendingKeystroke = false
      return { ...state.sample, typing }
    }
    driver.button = (which, down, pos, count) => {
      state.events.push(['button', which, down, pos.x, pos.y, count])
      if (down) pendingKeystroke = true
    }
    await assert.rejects(
      control.perform({ name: 'click', x: 400, y: 400 }, { guide: false, speed: 'fast' }, ac.signal),
      /keyboard-takeover/,
    )
    assert.equal(typingObservedCount, 1)
    assert.equal(control.lastBorrowMetrics.returned, false)
    assert.equal(state.overlays.at(-1).state, 'clear')
  }

  // 2b. User moves mouse during 16ms click hold while moveTakeover=false -> observed with duringInput=true -> pauses/aborts and does NOT yank cursor back!
  {
    const ac = new AbortController()
    const { state, control } = makeHarness(t, {
      sample: { x: 150, y: 150 },
      callbacks: {
        user(info) {
          state.takes.push(info)
          if (shouldTakeOver({ phase: 'running', moveTakeover: false, ...info })) {
            ac.abort(Error('mid-hold-move-takeover'))
          }
        },
      },
      driver: {
        button(which, down, pos, count) {
          state.events.push(['button', which, down, pos.x, pos.y, count])
          if (down) {
            state.sample = { ...state.sample, x: pos.x + 60, y: pos.y + 40 }
          }
        },
      },
    })
    await assert.rejects(
      control.perform({ name: 'click', x: 400, y: 400 }, { guide: false, speed: 'fast' }, ac.signal),
      /mid-hold-move-takeover/,
    )
    assert.ok(state.takes.some((u) => u.duringInput === true))
    assert.equal(control.lastBorrowMetrics.returned, false)
    assert.notEqual(state.sample.x, 150)
  }
})

test('OCR click rechecks the label after hover and releases the cursor without pressing a changed target', async (t) => {
  const { state, control } = makeHarness(t, {
    callbacks: {
      async locate() {
        if (state.events.some(([name]) => name === 'move')) throw Error('Save replaced by popup')
        return { x: 500, y: 500 }
      },
    },
  })
  await assert.rejects(
    control.perform({ name: 'click', x: 500, y: 500, [ocrTarget]: 'Save' }, { speed: 'fast' }, new AbortController().signal),
    /Save replaced by popup/,
  )
  assert.deepEqual(state.events.map(([name]) => name), ['move', 'move'])
  assert.equal(control.lastBorrowMetrics.returned, true)
})

test('Regression 3: async pre-checks (OCR / macOS activate) cancel if user moves cursor, and macOS heldMask never masks physical left button', async (t) => {
  // 3a. Large cursor movement during verifyOcrClick cancels click BEFORE borrowing cursor (0 moves, 0 presses).
  {
    const { state, control } = makeHarness(t, {
      sample: { x: 150, y: 150 },
      callbacks: {
        async locate() {
          // User actively moves mouse across screen while OCR is running.
          state.sample = { ...state.sample, x: 420, y: 310 }
          control.observe()
          return { name: 'click', x: 500, y: 500 }
        },
      },
    })
    const click = { name: 'click', x: 500, y: 500, [ocrTarget]: 'Save' }
    await assert.rejects(
      control.perform(click, { guide: false, speed: 'fast' }, new AbortController().signal),
      /检测到鼠标移动/,
    )
    assert.equal(state.events.filter((e) => e[0] === 'move' || e[0] === 'button').length, 0)
  }

  // 3b. Large cursor movement during macOS activate(ownerAtTarget) cancels click BEFORE borrowing cursor.
  {
    const { state, control } = makeHarness(t, {
      os: 'darwin',
      sample: { x: 150, y: 150 },
      panelFocused: true,
      foreground: null,
      driver: {
        windowOwnerAt: () => 77,
        activate(id) {
          state.foreground = id
          state.events.push(['activate', id])
          // User moves mouse while window activation settles.
          state.sample = { ...state.sample, x: 350, y: 260 }
        },
      },
    })
    await assert.rejects(
      control.perform({ name: 'click', x: 500, y: 500 }, { guide: false, speed: 'fast' }, new AbortController().signal),
      /检测到鼠标移动/,
    )
    assert.equal(state.events.filter((e) => e[0] === 'move' || e[0] === 'button').length, 0)
  }

  // 3c. macOS heldMask is 0: physical left mouse button press while assistant holds synthetic left button is NEVER masked!
  {
    const { state, control } = makeHarness(t, { os: 'darwin', sample: { x: 200, y: 200, buttons: 0 } })
    control.held = { button: 'left', count: 1 }
    state.sample = { ...state.sample, buttons: 1 }
    control.observe()
    assert.equal(state.takes.length, 1)
    assert.equal(state.takes[0].changedFocus, true)
    control.held = null
  }
})

test('Regression 4: ui/app.mjs surfaces error banner on #launchError when #launch overlay is visible', () => {
  const src = readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8')
  const match = /case 'error':[\s\S]*?break/.exec(src)
  assert.ok(match, 'expected error event handler in ui/app.mjs')
  assert.match(match[0], /!\$\('launch'\)\.hidden/)
  assert.match(match[0], /\$\('launchError'\)\.textContent\s*=\s*t\(data\)/)
  assert.match(match[0], /\$\('launchError'\)\.hidden\s*=\s*false/)
})

test('rectsOverlap requires positive intersection area and ignores edge-touching rectangles', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 }
  assert.equal(rectsOverlap(a, { x: 50, y: 50, width: 100, height: 100 }), true)
  assert.equal(rectsOverlap(a, { x: 100, y: 0, width: 100, height: 100 }), false)
  assert.equal(rectsOverlap(a, { x: 0, y: 100, width: 100, height: 100 }), false)
  assert.equal(rectsOverlap(a, { x: 10, y: 10, width: 0, height: 10 }), false)
  assert.equal(rectsOverlap(a, null), false)
})

test('moving the target window across mixed-DPI displays blocks stale clicks and asks for reselection', async (t) => {
  const primary = {
    id: 1,
    scaleFactor: 2,
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 0, width: 1440, height: 900 },
  }
  const secondary = {
    id: 2,
    scaleFactor: 1,
    bounds: { x: 1440, y: 0, width: 1920, height: 1080 },
    workArea: { x: 1440, y: 0, width: 1920, height: 1080 },
  }
  const lost = []
  let windowRect = { x: 100, y: 100, width: 600, height: 400 }
  const { state, control } = makeHarness(t, {
    displays: [primary, secondary],
    displayId: 1,
    callbacks: { displayLost: (message) => lost.push(message) },
    driver: { windowBounds: () => windowRect },
  })
  assert.doesNotThrow(() => control.assertDisplay())
  // Partially overlapping the shared display is still usable.
  windowRect = { x: 1300, y: 100, width: 400, height: 300 }
  assert.doesNotThrow(() => control.assertDisplay())

  // The window is dragged entirely onto the second display (different scale).
  windowRect = { x: 1500, y: 100, width: 600, height: 400 }
  assert.throws(() => control.assertDisplay(), /目标窗口已移动到其他显示器或共享区域外/)
  assert.deepEqual(lost, ['目标窗口已移动到其他显示器或共享区域外，已退出桌面控制，请重新选择屏幕'])

  // No stale/out-of-area input is dispatched after the move.
  const before = state.events.length
  await assert.rejects(
    control.perform({ name: 'click', x: 500, y: 500 }, { guide: false, speed: 'fast' }, new AbortController().signal),
    /目标窗口已移动到其他显示器或共享区域外/,
  )
  assert.equal(state.events.length, before)

  // The reselection notice is emitted once per target, not on every guard check.
  assert.throws(() => control.assertDisplay(), /目标窗口已移动到其他显示器或共享区域外/)
  assert.equal(lost.length, 1)
})

test('cropped region blocks a target window that leaves the shared area on the same display', (t) => {
  const primary = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 0, width: 1440, height: 900 },
  }
  const lost = []
  let windowRect = { x: 150, y: 150, width: 300, height: 200 }
  const { control } = makeHarness(t, {
    displays: [primary],
    displayId: 1,
    region: { x: 100, y: 100, width: 600, height: 400, displayId: 1 },
    callbacks: { displayLost: (message) => lost.push(message) },
    driver: { windowBounds: () => windowRect },
  })
  assert.deepEqual(control.area, { x: 100, y: 100, width: 600, height: 400 })
  assert.doesNotThrow(() => control.assertDisplay())
  windowRect = { x: 650, y: 300, width: 200, height: 150 }
  assert.doesNotThrow(() => control.assertDisplay())
  windowRect = { x: 900, y: 100, width: 300, height: 200 }
  assert.throws(() => control.assertDisplay(), /目标窗口已移动到其他显示器或共享区域外/)
  assert.equal(lost.length, 1)
})

test('a reviewed click cannot follow a moved window even when it still overlaps the selected display', async (t) => {
  const rect = { x: 200, y: 100, width: 800, height: 600 }
  const { control, state } = makeHarness(t, { driver: { windowBounds: () => rect } })
  const click = { name: 'click', x: 500, y: 500 }
  control.rememberTarget(click)
  rect.x = 1400
  await assert.rejects(control.perform(click, { speed: 'fast' }), /目标已变化/)
  assert.deepEqual(state.events, [])
  // A new action in the visible part of that same window remains valid.
  await control.perform({ name: 'click', x: 990, y: 500 }, { speed: 'fast' })
  assert.equal(state.events.filter(([op]) => op === 'button').length, 2)
})

test('the final click check detects window motion during asynchronous verification', async (t) => {
  let x = 200
  const { control, state } = makeHarness(t, {
    driver: { windowBounds: () => ({ x, y: 100, width: 800, height: 600 }) },
  })
  await assert.rejects(
    control.perform({ name: 'click', x: 500, y: 500 }, { speed: 'fast' }, null, null, async () => { x = 1300 }),
    /目标已变化/,
  )
  assert.deepEqual(state.events, [])
})

test('keys check the restored foreground and text checks each native dispatch', async (t) => {
  const inside = { x: 100, y: 100, width: 500, height: 300 }
  const outside = { ...inside, x: 1500 }
  let bounds = inside
  const lost = []
  const { control, state, driver } = makeHarness(t, {
    callbacks: { displayLost: (message) => lost.push(message) },
    driver: { windowBounds: () => bounds },
  })
  state.panelFocused = true
  driver.activate = () => { bounds = outside }
  await assert.rejects(control.perform({ name: 'key', key: 'enter' }, {}), /目标窗口已移动/)
  bounds = inside
  driver.type = async (text, signal, check) => {
    bounds = outside
    check?.()
    state.events.push(['paste', text])
  }
  await assert.rejects(control.perform({ name: 'type', text: 'Hello' }, {}), /目标窗口已移动/)
  assert.deepEqual(state.events, [])
  assert.equal(lost.length, 2)
})

test('an initially unrelated foreground window does not end capture or receive keyboard input', async (t) => {
  const lost = []
  const { control, state } = makeHarness(t, {
    callbacks: { displayLost: (message) => lost.push(message) },
    driver: { windowBounds: () => ({ x: 1500, y: 100, width: 500, height: 300 }) },
  })
  assert.doesNotThrow(() => control.assertDisplay())
  await assert.rejects(control.perform({ name: 'type', text: 'test' }, {}), /目标窗口不在共享区域/)
  assert.deepEqual(state.events, [])
  await control.perform({ name: 'click', x: 500, y: 500 }, { speed: 'fast' })
  assert.equal(state.events.filter(([op]) => op === 'button').length, 2)
  assert.deepEqual(lost, [])
})

test('a foreground change before the next poll uses the live window for keyboard safety', async (t) => {
  const { control, state } = makeHarness(t, {
    driver: { windowBounds: (id) => ({ x: id === 10 ? 100 : 1500, y: 100, width: 500, height: 300 }) },
  })
  state.foreground = 20
  await assert.rejects(control.perform({ name: 'key', key: 'enter' }, {}), /目标窗口不在共享区域/)
  assert.deepEqual(state.events, [])
})

test('a window leaving the selected display during a drag releases the button before further motion', async (t) => {
  let x = 200
  const { control, state, driver } = makeHarness(t, {
    driver: { windowBounds: () => ({ x, y: 100, width: 800, height: 600 }) },
  })
  const button = driver.button
  driver.button = (...args) => {
    button(...args)
    if (args[1]) x = 1500
  }
  await assert.rejects(
    control.perform({ name: 'drag', x: 500, y: 500, x2: 700, y2: 700 }, { speed: 'fast' }),
    /目标窗口已移动/,
  )
  assert.deepEqual(state.events.slice(-2).map((event) => event.slice(0, 3)), [
    ['button', 'left', true], ['button', 'left', false],
  ])
})

test('missing or invalid window bounds fall back to the existing capture-based target recheck', (t) => {
  const primary = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 0, width: 1440, height: 900 },
  }
  for (const windowBounds of [undefined, () => null, () => ({ x: 0, y: 0, width: 0, height: 10 })]) {
    const { control } = makeHarness(t, { displays: [primary], displayId: 1, driver: { windowBounds } })
    assert.equal(control.targetWindowBounds(), null)
    assert.doesNotThrow(() => control.assertDisplay())
  }
})

test('createOverlayCaptureGuard resolves pending settle on reset or early restore without hanging', async (t) => {
  const { timers } = t.mock
  timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  let hides = 0
  let restores = 0
  const guard = createOverlayCaptureGuard({
    isAlive: () => true,
    hideWindow: () => hides++,
    restoreWindow: () => restores++,
    settleMs: 30,
    clearGraceMs: 0,
    now: () => Date.now(),
  })

  // Calling reset() while hideForCapture() is awaiting settle must resolve to false rather than hanging.
  guard.noteMark({ name: 'mark', x: 100, y: 100 })
  const pendingNoSignal = guard.hideForCapture()
  const ac = new AbortController()
  const pendingWithSignal = guard.hideForCapture(ac.signal)
  assert.equal(guard.status().depth, 2)
  assert.equal(guard.status().settling, true)

  guard.reset()
  const outcomeNoSignal = await Promise.race([
    pendingNoSignal,
    new Promise((resolve) => setImmediate(() => resolve('HUNG'))),
  ])
  const outcomeWithSignal = await Promise.race([
    pendingWithSignal,
    new Promise((resolve) => setImmediate(() => resolve('HUNG'))),
  ])
  assert.equal(outcomeNoSignal, false)
  assert.equal(outcomeWithSignal, false)
  assert.equal(guard.status().depth, 0)
  assert.equal(guard.status().hidden, false)
  assert.equal(guard.status().settling, false)

  // Manual restoreAfterCapture() dropping depth to 0 during settle must also unblock the waiter.
  guard.noteMark({ name: 'mark', x: 120, y: 120 })
  const pendingManual = guard.hideForCapture()
  assert.equal(guard.status().depth, 1)
  guard.restoreAfterCapture()
  const outcomeManual = await Promise.race([
    pendingManual,
    new Promise((resolve) => setImmediate(() => resolve('HUNG'))),
  ])
  assert.equal(outcomeManual, false)
  assert.equal(hides, 2)
  assert.equal(restores, 1)
  assert.equal(guard.status().depth, 0)
  assert.equal(guard.status().hidden, false)
})

test('createOverlayCaptureGuard isolates stale captures after reset from restoring a newer capture', async (t) => {
  const { timers } = t.mock
  timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  let hides = 0
  let restores = 0
  const guard = createOverlayCaptureGuard({
    isAlive: () => true,
    hideWindow: () => hides++,
    restoreWindow: () => restores++,
    settleMs: 20,
    clearGraceMs: 0,
    now: () => Date.now(),
  })

  // Case 1: Capture A is inside captureFn() when reset() runs and Capture B starts.
  // Capture A finishing must NOT decrement Capture B's hide depth or call restoreWindow() early.
  guard.noteMark({ name: 'mark', x: 100, y: 100 })
  const releaseCaptureA = Promise.withResolvers()
  const captureA = withOverlayHidden(guard, async () => {
    await releaseCaptureA.promise
    return 'A'
  })
  timers.tick(20)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(guard.status().depth, 1)
  assert.equal(guard.status().hidden, true)

  guard.reset()
  guard.noteMark({ name: 'mark', x: 200, y: 200 })
  const releaseCaptureB = Promise.withResolvers()
  const captureB = withOverlayHidden(guard, async () => {
    await releaseCaptureB.promise
    return 'B'
  })
  timers.tick(20)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(guard.status().depth, 1)
  assert.equal(guard.status().hidden, true)
  assert.equal(hides, 2)
  assert.equal(restores, 0)

  // Stale Capture A finishes while Capture B is still active.
  releaseCaptureA.resolve()
  assert.equal(await captureA, 'A')
  assert.equal(guard.status().depth, 1)
  assert.equal(guard.status().hidden, true)
  assert.equal(restores, 0)

  // Now Capture B finishes and restores normally.
  releaseCaptureB.resolve()
  assert.equal(await captureB, 'B')
  assert.equal(guard.status().depth, 0)
  assert.equal(guard.status().hidden, false)
  assert.equal(restores, 1)

  // Case 2: Capture C aborts after reset() while Capture D is active in the new epoch.
  guard.noteMark({ name: 'mark', x: 150, y: 150 })
  const acC = new AbortController()
  const captureC = guard.hideForCapture(acC.signal)
  guard.reset()
  guard.noteMark({ name: 'mark', x: 250, y: 250 })
  const captureD = guard.hideForCapture()
  acC.abort(Error('stale-abort'))
  await assert.rejects(captureC, /stale-abort/)
  assert.equal(guard.status().depth, 1)
  assert.equal(guard.status().hidden, true)
  assert.equal(restores, 1)

  timers.tick(20)
  assert.equal(await captureD, true)
  guard.restoreAfterCapture()
  assert.equal(guard.status().depth, 0)
  assert.equal(guard.status().hidden, false)
  assert.equal(restores, 2)

  // Case 3: withOverlayHidden settling when reset() runs must not hang or restore a newer capture.
  guard.noteMark({ name: 'mark', x: 180, y: 180 })
  const releaseCaptureE = Promise.withResolvers()
  const captureE = withOverlayHidden(guard, async () => {
    await releaseCaptureE.promise
    return 'E'
  })
  guard.reset()
  guard.noteMark({ name: 'mark', x: 260, y: 260 })
  const releaseCaptureF = Promise.withResolvers()
  const captureF = withOverlayHidden(guard, async () => {
    await releaseCaptureF.promise
    return 'F'
  })
  timers.tick(20)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(guard.status().depth, 1)
  assert.equal(guard.status().hidden, true)

  releaseCaptureE.resolve()
  assert.equal(await captureE, 'E')
  assert.equal(guard.status().depth, 1)
  assert.equal(guard.status().hidden, true)
  assert.equal(restores, 2)

  releaseCaptureF.resolve()
  assert.equal(await captureF, 'F')
  assert.equal(guard.status().depth, 0)
  assert.equal(guard.status().hidden, false)
  assert.equal(restores, 3)
})

test('createOverlayCaptureGuard rolls back depth and hidden state if hideWindow throws', async () => {
  let shouldThrow = true
  let hides = 0
  let restores = 0
  const guard = createOverlayCaptureGuard({
    isAlive: () => true,
    hideWindow() {
      hides++
      if (shouldThrow) throw Error('overlay destroyed')
    },
    restoreWindow: () => restores++,
    settleMs: 0,
    clearGraceMs: 0,
  })

  guard.noteMark({ name: 'mark', x: 50, y: 50 })
  await assert.rejects(
    withOverlayHidden(guard, async () => 'unreachable'),
    /overlay destroyed/,
  )
  assert.equal(hides, 1)
  assert.equal(restores, 0)
  assert.equal(guard.status().depth, 0)
  assert.equal(guard.status().hidden, false)
  assert.equal(guard.status().settling, false)

  // Subsequent capture after recovery still hides and restores cleanly.
  shouldThrow = false
  assert.equal(
    await withOverlayHidden(guard, async () => {
      assert.equal(guard.status().hidden, true)
      assert.equal(guard.status().depth, 1)
      return 'recovered'
    }),
    'recovered',
  )
  assert.equal(hides, 2)
  assert.equal(restores, 1)
  assert.equal(guard.status().depth, 0)
  assert.equal(guard.status().hidden, false)
})
