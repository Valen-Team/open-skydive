import test from 'node:test'
import assert from 'node:assert/strict'
import { Control } from '../desktop/control.mjs'
import {
  clampPanelLayout,
  createCursorDisplayTracker,
  displayAtCursor,
  displayById,
  displayForPanel,
  displayScopeInfo,
  panelBoundsForDisplay,
} from '../desktop/display.mjs'

const primary = {
  id: 1,
  scaleFactor: 2,
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  workArea: { x: 0, y: 25, width: 1440, height: 830 },
}

const external = {
  id: 2,
  scaleFactor: 1,
  bounds: { x: 1440, y: -180, width: 2560, height: 1440 },
  workArea: { x: 1440, y: -155, width: 2560, height: 1415 },
}

const leftMonitor = {
  id: 3,
  scaleFactor: 1,
  bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
  workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
}

function makeScreen(displays = [primary, external], cursor = { x: 200, y: 200 }) {
  const screen = {
    cursor,
    displays,
    getPrimaryDisplay: () => screen.displays[0],
    getAllDisplays: () => screen.displays,
    getCursorScreenPoint: () => ({ ...screen.cursor }),
    getDisplayNearestPoint: (pt) =>
      screen.displays.find((d) => pt.x >= d.bounds.x && pt.x < d.bounds.x + d.bounds.width) ?? screen.displays[0],
    getDisplayMatching: (rect) =>
      screen.displays.find((d) => rect.x >= d.bounds.x && rect.x < d.bounds.x + d.bounds.width) ?? screen.displays[0],
  }
  return screen
}

test('resolves cursor and panel displays across offset and scaled monitors', () => {
  const screen = makeScreen([primary, external, leftMonitor], { x: 2100, y: 300 })
  assert.equal(displayAtCursor(screen).id, 2)
  screen.cursor = { x: -400, y: 400 }
  assert.equal(displayAtCursor(screen).id, 3)
  assert.equal(displayById(screen, 2), external)

  const panelOnExternal = panelBoundsForDisplay(external.workArea)
  assert.deepEqual(panelOnExternal, { x: 2465, y: -141, width: 510, height: 144 })
  assert.equal(displayForPanel(screen, panelOnExternal).id, 2)

  // Expanding panel height on an external monitor clamps to that monitor's workArea, never primary.
  const expanded = clampPanelLayout(external.workArea, panelOnExternal, 300)
  assert.equal(expanded.x, 2465)
  assert.equal(expanded.y, -141)
  assert.equal(expanded.height, 300)

  assert.deepEqual(displayScopeInfo(screen, primary), { id: 1, isPrimary: true, index: 1, total: 3 })
  assert.deepEqual(displayScopeInfo(screen, external), { id: 2, isPrimary: false, index: 2, total: 3 })
})

test('cursor display tracker follows the pointer only while idle and locks during active tasks', () => {
  const screen = makeScreen([primary, external], { x: 300, y: 300 })
  let phase = 'idle'
  let selecting = false
  let hasRegion = false
  let panel = panelBoundsForDisplay(primary.workArea)
  const switches = []

  const tracker = createCursorDisplayTracker({
    screen,
    initialDisplay: primary,
    getPhase: () => phase,
    isSelecting: () => selecting,
    getPanelBounds: () => panel,
    hasRegion: () => hasRegion,
    onSwitch: (next, opts) => {
      switches.push([next.id, opts])
      if (opts.movePanel) panel = panelBoundsForDisplay(next.workArea, panel)
    },
  })

  // Stays on primary while cursor stays on primary.
  assert.equal(tracker.tick(), false)
  assert.deepEqual(switches, [])

  // Locks during thinking/review/running or region selection.
  screen.cursor = { x: 2000, y: 200 }
  for (const blockedPhase of ['thinking', 'review', 'running', 'paused']) {
    phase = blockedPhase
    assert.equal(tracker.tick(), false)
  }
  phase = 'idle'
  selecting = true
  assert.equal(tracker.tick(), false)
  selecting = false

  // Moves panel and switches control display when idle on Monitor 2.
  assert.equal(tracker.tick(), true)
  assert.deepEqual(switches, [[2, { movePanel: true, syncControl: true }]])
  assert.equal(panel.x, 2465)

  // With a cropped region locked on Monitor 1, panel still follows cursor without moving control.area.
  hasRegion = true
  screen.cursor = { x: 400, y: 400 }
  assert.equal(tracker.tick(), true)
  assert.deepEqual(switches.at(-1), [1, { movePanel: true, syncControl: false }])

  // Manual panel drag to Monitor 2 syncs control without overriding panel coordinates.
  hasRegion = false
  panel = { x: 1800, y: 100, width: 510, height: 144 }
  assert.equal(tracker.onPanelMoved(), true)
  assert.deepEqual(switches.at(-1), [2, { movePanel: false, syncControl: true }])
})

test('Control switches displays cleanly with setDisplay and validates the bound monitor', (t) => {
  const screen = makeScreen([primary, external], { x: 200, y: 200 })
  const driver = {
    sample: () => ({ x: 200, y: 200, esc: false, typing: false, buttons: 0 }),
    foreground: () => 10,
    activate() {},
    move() {},
    button() {},
    wheel() {},
    key() {},
    async type() {},
    close() {},
  }
  const control = new Control(
    { screen },
    { getBounds: () => panelBoundsForDisplay(primary.workArea), isFocused: () => false, blur() {} },
    { display: primary, region: null, overlay() {}, escape() {}, user() {}, fault() {} },
    () => driver,
  )
  t.after(() => control.close())

  control.assertDisplay()
  assert.deepEqual(control.area, primary.bounds)

  control.setDisplay(external, null)
  control.assertDisplay()
  assert.deepEqual(control.area, external.bounds)

  // Changing the bound external monitor resolution fails assertDisplay cleanly.
  screen.displays = [primary, { ...external, bounds: { ...external.bounds, width: 1920 } }]
  assert.throws(() => control.assertDisplay(), /显示器已变化/)
})
