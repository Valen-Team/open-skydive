import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import koffi from 'koffi'
import {
  LINUX_ROLE,
  createLinuxAxReader,
  isSensitiveRole,
  linuxAxApi,
  mapRole,
  sanitizeText,
} from '../desktop/ax-linux.mjs'

function makeFakeLinuxApi({
  supported = true,
  available = true,
  nodes = new Map(),
  hitMap = new Map(),
  hook = null,
} = {}) {
  const retained = new Map()
  let nextToken = 0
  let closed = false
  let doubleReleases = 0
  const calls = []
  const timeouts = []

  const makeRef = (id) => {
    const ref = { id, token: ++nextToken }
    retained.set(ref.token, id)
    return ref
  }
  const nodeOf = (ref) => nodes.get(ref?.id)
  const invoke = (name, ref, ...args) =>
    hook?.({ name, id: ref?.id, args, api })
  const defaultStates = () => ({
    active: false,
    focused: false,
    enabled: true,
    sensitive: true,
    showing: true,
    visible: true,
    iconified: false,
    checked: false,
    expanded: false,
    selected: false,
    editable: false,
    readOnly: false,
  })

  const api = {
    get activeRefs() {
      return retained.size
    },
    get doubleReleases() {
      return doubleReleases
    },
    calls,
    timeouts,
    makeRef,
    isSupported: () => supported,
    isAvailable: () => available,
    setTimeout(ms) {
      timeouts.push(ms)
    },
    getDesktop() {
      calls.push(['getDesktop'])
      if (!available) return null
      return makeRef('desktop')
    },
    getChildCount(ref) {
      calls.push(['getChildCount', ref?.id])
      invoke('getChildCount', ref)
      const children = nodeOf(ref)?.children
      return Array.isArray(children) ? children.length : 0
    },
    getChildAt(ref, index) {
      calls.push(['getChildAt', ref?.id, index])
      invoke('getChildAt', ref, index)
      const children = nodeOf(ref)?.children
      const id = Array.isArray(children) ? children[index] : null
      return id == null ? null : makeRef(id)
    },
    getParent(ref) {
      calls.push(['getParent', ref?.id])
      invoke('getParent', ref)
      const parent = nodeOf(ref)?.parent
      return parent ? makeRef(parent) : null
    },
    getRole(ref) {
      calls.push(['getRole', ref?.id])
      invoke('getRole', ref)
      return nodeOf(ref)?.role ?? -1
    },
    getName(ref) {
      calls.push(['getName', ref?.id])
      invoke('getName', ref)
      return nodeOf(ref)?.name ?? ''
    },
    getProcessId(ref) {
      calls.push(['getProcessId', ref?.id])
      invoke('getProcessId', ref)
      return nodeOf(ref)?.pid ?? -1
    },
    getStates(ref) {
      calls.push(['getStates', ref?.id])
      invoke('getStates', ref)
      const node = nodeOf(ref)
      if (!node) return null
      return { ...defaultStates(), ...(node.states ?? {}) }
    },
    getExtents(ref) {
      calls.push(['getExtents', ref?.id])
      invoke('getExtents', ref)
      const rect = nodeOf(ref)?.rect
      return rect ? { ...rect } : null
    },
    getAccessibleAtPoint(ref, x, y) {
      calls.push(['getAccessibleAtPoint', ref?.id, x, y])
      invoke('getAccessibleAtPoint', ref, x, y)
      if (typeof api.hitFn === 'function') return api.hitFn(x, y)
      for (const [key, id] of hitMap.entries()) {
        const [hx, hy] = key.split(',').map(Number)
        if (Math.abs(hx - x) <= 4 && Math.abs(hy - y) <= 4) return makeRef(id)
      }
      return null
    },
    getAccessibleId(ref) {
      calls.push(['getAccessibleId', ref?.id])
      invoke('getAccessibleId', ref)
      return nodeOf(ref)?.aid ?? null
    },
    equal(a, b) {
      return Boolean(a && b && a.id === b.id)
    },
    windowToken: (ref) => ref.id,
    release(ref) {
      if (!ref) return
      if (!retained.has(ref.token)) {
        doubleReleases++
        return
      }
      retained.delete(ref.token)
    },
    close() {
      closed = true
    },
    get closed() {
      return closed
    },
  }
  return api
}

function hitRef(api, id) {
  return () => api.makeRef(id)
}

function makeTree(nodes) {
  return new Map(Object.entries(nodes))
}

const AREA = { x: 0, y: 0, width: 1000, height: 700 }

test(
  'libatspi initializes on a private bus',
  { skip: process.platform !== 'linux' },
  (t) => {
    try {
      koffi.load('libatspi.so.0')
    } catch {
      return t.skip('libatspi is not installed')
    }
    // Exercise the real FFI declarations without connecting to a user's desktop.
    const probe = `
    import assert from 'node:assert/strict'
    import { linuxAxApi } from './desktop/ax-linux.mjs'
    process.env.AT_SPI_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS
    const api = linuxAxApi()
    assert.ok(api.isSupported())
    assert.ok(api.isAvailable())
    api.close()
  `
    const result = spawnSync(
      'dbus-run-session',
      ['--', process.execPath, '--input-type=module', '-e', probe],
      {
        cwd: new URL('../', import.meta.url),
        env: { PATH: process.env.PATH },
        timeout: 10000,
        encoding: 'utf8',
      },
    )
    if (result.error?.code === 'ENOENT')
      return t.skip('dbus-run-session is not installed')
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
  },
)

test('native bridge decodes AtspiRect and releases only owned resources', () => {
  const rect = Int32Array.of(-20, 10, 200, 50)
  const calls = []
  let result = 0
  const symbols = {
    atspi_init: () => {
      calls.push('init')
      return result
    },
    atspi_set_timeout: () => {},
    atspi_exit: () => calls.push('exit'),
    atspi_component_get_extents: () => koffi.address(rect),
    atspi_component_get_accessible_at_point: (ref, x, y, type, error) => {
      if (x === 1) error[0] = 3n
      if (x === 2) throw Error('AT-SPI unavailable')
      return null
    },
    g_error_free: (ptr) => calls.push(['errorFree', ptr]),
    atspi_rect_free: (ptr) => calls.push(['free', ptr]),
    g_object_ref: (ptr) => {
      calls.push(['ref', ptr])
      return ptr
    },
    g_object_unref: (ptr) => calls.push(['unref', ptr]),
  }
  const bridge = () =>
    linuxAxApi({
      ...koffi,
      load: () => ({ func: (decl) => symbols[decl.match(/(\w+)\(/)[1]] }),
    })
  const api = bridge()
  assert.equal(api.isAvailable(), true)
  assert.deepEqual(api.getExtents(1n), {
    x: -20,
    y: 10,
    width: 200,
    height: 50,
  })
  assert.equal(api.getAccessibleAtPoint(1n, 0, 0), null)
  assert.equal(api.getAccessibleAtPoint(1n, 1, 0), undefined)
  assert.equal(api.getAccessibleAtPoint(1n, 2, 0), undefined)
  const first = api.windowToken(1n)
  assert.equal(api.windowToken(1n), first)
  assert.notEqual(api.windowToken(2n), first)
  assert.notEqual(api.windowToken(1n), first)
  api.close()
  api.close()
  assert.deepEqual(calls, [
    'init',
    ['free', koffi.address(rect)],
    ['errorFree', 3n],
    ['ref', 1n],
    ['unref', 1n],
    ['ref', 2n],
    ['unref', 2n],
    ['ref', 1n],
    ['unref', 1n],
    'exit',
  ])

  for (result of [1, 2]) {
    calls.length = 0
    const other = bridge()
    assert.equal(other.isAvailable(), result === 1)
    assert.equal(other.isAvailable(), result === 1)
    other.close()
    assert.deepEqual(calls, ['init'])
  }
})

test('helper functions sanitize names, map roles and flag password roles', () => {
  assert.equal(sanitizeText('  Hello\u0001\nWorld  '), 'Hello World')
  assert.equal(sanitizeText('x'.repeat(200), 10), 'xxxxxxxxxx')
  assert.equal(mapRole(LINUX_ROLE.PUSH_BUTTON), 'button')
  assert.equal(mapRole(LINUX_ROLE.TOGGLE_BUTTON), 'switch')
  assert.equal(mapRole(LINUX_ROLE.CHECK_BOX), 'checkbox')
  assert.equal(mapRole(LINUX_ROLE.PAGE_TAB), 'tab')
  assert.equal(mapRole(LINUX_ROLE.RADIO_BUTTON), 'radio')
  assert.equal(mapRole(LINUX_ROLE.COMBO_BOX), 'combobox')
  assert.equal(mapRole(LINUX_ROLE.LINK), 'link')
  assert.equal(mapRole(LINUX_ROLE.MENU_ITEM), 'menuitem')
  assert.equal(mapRole(LINUX_ROLE.ENTRY), 'textbox')
  assert.equal(mapRole(LINUX_ROLE.TEXT), 'textbox')
  assert.equal(mapRole(LINUX_ROLE.SLIDER), 'slider')
  assert.equal(mapRole(LINUX_ROLE.LIST_ITEM), 'listitem')
  assert.equal(mapRole(LINUX_ROLE.PANEL), null)
  assert.equal(isSensitiveRole(LINUX_ROLE.PASSWORD_TEXT), true)
  assert.equal(isSensitiveRole(LINUX_ROLE.ENTRY), false)
})

test('unsupported, unavailable, closed and invalid requests fail closed without leaking refs', () => {
  const unsupported = makeFakeLinuxApi({ supported: false })
  const r0 = createLinuxAxReader(unsupported).snapshot({
    pid: 5000,
    area: AREA,
  })
  assert.equal(r0.ok, false)
  assert.equal(r0.reason, 'unsupported_platform')
  assert.equal(unsupported.activeRefs, 0)

  const unavailable = makeFakeLinuxApi({ available: false })
  const reader1 = createLinuxAxReader(unavailable)
  const r1 = reader1.snapshot({ pid: 5000, area: AREA })
  assert.equal(r1.ok, false)
  assert.equal(r1.reason, 'atspi_unavailable')
  const h1 = reader1.hitTest({
    binding: { pid: 5000, windowId: '5000:0', role: 'button', name: 'Save' },
    area: AREA,
    point: { x: 10, y: 10 },
  })
  assert.equal(h1.ok, false)
  assert.equal(h1.reason, 'atspi_unavailable')
  assert.equal(unavailable.activeRefs, 0)

  const api = makeFakeLinuxApi()
  const reader2 = createLinuxAxReader(api)
  assert.equal(
    reader2.snapshot({ pid: process.pid, area: AREA }).reason,
    'invalid_target',
  )
  assert.equal(
    reader2.snapshot({ pid: 5000, area: { x: 0, y: 0, width: 0, height: 10 } })
      .reason,
    'invalid_area',
  )
  assert.equal(
    reader2.hitTest({
      binding: { pid: 5000 },
      area: AREA,
      point: { x: 1, y: 1 },
    }).reason,
    'invalid_binding',
  )
  assert.equal(
    reader2.hitTest({
      binding: { pid: 5000, windowId: '5000:0', role: 'button' },
      area: AREA,
      point: { x: NaN, y: 1 },
    }).reason,
    'invalid_point',
  )
  assert.equal(
    reader2.hitTest({
      binding: { pid: 5000, windowId: '5000:0', role: 'button' },
      area: AREA,
      point: { x: 1500, y: 1 },
    }).reason,
    'out_of_area',
  )
  assert.equal(
    reader2.hitTest({
      binding: { pid: 5000, windowId: '5000:0', role: 'button' },
      area: AREA,
      point: { x: 5, y: 5 },
      panels: [{ x: 0, y: 0, width: 20, height: 20 }],
    }).reason,
    'occluded_by_panel',
  )
  assert.equal(api.calls.length, 0)
  reader2.close()
  assert.equal(api.closed, true)
  assert.equal(reader2.snapshot({ pid: 5000, area: AREA }).reason, 'closed')
  assert.equal(api.activeRefs, 0)
})

test('snapshot exports visible controls, context and states, protects passwords and skips unsafe nodes', () => {
  const SENTINEL_PASSWORD = 'SENTINEL_LINUX_PASSWORD_7788'
  const nodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1'],
    },
    win1: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      children: [
        'panelPrefs',
        'panelEditor',
        'pwd',
        'masked',
        'clipped',
        'disabled',
        'unnamed',
        'offArea',
        'toggle',
      ],
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: true, showing: true, visible: true },
      name: 'Main Window',
    },
    panelPrefs: {
      role: LINUX_ROLE.PANEL,
      parent: 'win1',
      name: 'Preferences',
      rect: { x: 10, y: 10, width: 300, height: 300 },
      children: ['savePrefs', 'entry'],
    },
    savePrefs: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'panelPrefs',
      name: 'Save',
      rect: { x: 100, y: 100, width: 80, height: 30 },
      states: { focused: true },
    },
    entry: {
      role: LINUX_ROLE.ENTRY,
      parent: 'panelPrefs',
      name: 'Search',
      rect: { x: 110, y: 150, width: 120, height: 30 },
      states: { editable: true },
    },
    panelEditor: {
      role: LINUX_ROLE.PANEL,
      parent: 'win1',
      name: 'Editor',
      rect: { x: 320, y: 10, width: 300, height: 300 },
      children: ['saveEditor'],
    },
    saveEditor: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'panelEditor',
      name: 'Save',
      rect: { x: 400, y: 100, width: 80, height: 30 },
    },
    pwd: {
      role: LINUX_ROLE.PASSWORD_TEXT,
      parent: 'win1',
      name: SENTINEL_PASSWORD,
      rect: { x: 40, y: 40, width: 200, height: 30 },
      states: { focused: true },
    },
    masked: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Masked',
      rect: { x: 860, y: 100, width: 80, height: 30 },
    },
    clipped: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Clipped',
      rect: { x: 950, y: 100, width: 100, height: 30 },
    },
    disabled: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Disabled',
      rect: { x: 100, y: 300, width: 80, height: 30 },
      states: { enabled: false },
    },
    unnamed: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: '  ',
      rect: { x: 200, y: 300, width: 80, height: 30 },
    },
    offArea: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Off area',
      rect: { x: 1200, y: 100, width: 80, height: 30 },
      children: ['offAreaChild'],
    },
    offAreaChild: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'offArea',
      name: 'Off area child',
      rect: { x: 1200, y: 140, width: 80, height: 30 },
    },
    toggle: {
      role: LINUX_ROLE.TOGGLE_BUTTON,
      parent: 'win1',
      name: 'Bold',
      rect: { x: 300, y: 300, width: 80, height: 30 },
      states: { checked: true },
    },
  })
  const api = makeFakeLinuxApi({ nodes })
  const reader = createLinuxAxReader(api)
  const res = reader.snapshot({
    pid: 5000,
    area: AREA,
    panels: [{ x: 840, y: 90, width: 110, height: 50 }],
  })
  assert.equal(res.ok, true)
  assert.equal(api.doubleReleases, 0)
  assert.equal(api.activeRefs, 0)
  const candidates = res.observation.candidates
  const saveCandidates = candidates.filter((c) => c.name === 'Save')
  assert.equal(saveCandidates.length, 2)
  assert.deepEqual(saveCandidates.map((c) => c.context).sort(), [
    'Editor',
    'Preferences',
  ])
  assert.equal(saveCandidates[0].role, 'button')
  const entry = candidates.find((c) => c.name === 'Search')
  assert.equal(entry.role, 'textbox')
  assert.equal(entry.context, undefined)
  const entryBinding = res.observation.bindings[entry.id]
  assert.equal(entryBinding.context, 'Preferences')
  const bold = candidates.find((c) => c.name === 'Bold')
  assert.equal(bold.role, 'switch')
  assert.equal(bold.checked, true)
  assert.ok(!candidates.some((c) => c.name === 'Disabled'))
  assert.ok(!candidates.some((c) => c.name === 'Masked'))
  assert.ok(!candidates.some((c) => c.name === 'Clipped'))
  assert.ok(!candidates.some((c) => c.name === 'Off area'))
  assert.ok(!candidates.some((c) => c.name === 'Off area child'))
  assert.equal(res.observation.sensitiveFocused, true)
  assert.equal(res.observation.protectedRects.length, 1)
  assert.equal(res.observation.protectedRects[0].rawRect.x, 40)
  assert.equal(res.observation.protectedRects[0].focused, true)
  assert.ok(!JSON.stringify(res).includes(SENTINEL_PASSWORD))
  for (const c of candidates) {
    assert.ok(c.x >= 0 && c.x <= 1000 && c.width >= 1 && c.width <= 1000)
  }
  assert.ok(res.stats.skippedDisabled >= 1)
  assert.ok(res.stats.skippedOccluded >= 1)
  assert.ok(res.stats.skippedClipped >= 1)
  assert.ok(res.stats.skippedUnnamed >= 1)
  assert.ok(res.stats.prunedOutOfArea >= 1)
  assert.equal(res.stats.protectedCount, 1)
  assert.equal(res.observation.windowId, '5000:win1')
  for (const c of candidates) assert.ok(res.observation.bindings[c.id])
  assert.ok(
    !JSON.stringify(res.observation.bindings).includes(SENTINEL_PASSWORD),
  )
})

test('snapshot reads a static label child as a fallback name and never reads input child text', () => {
  const nodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1'],
    },
    win1: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      children: ['wrapped', 'input'],
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: true },
      name: 'Main',
    },
    wrapped: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: '',
      rect: { x: 100, y: 100, width: 80, height: 30 },
      children: ['label1'],
    },
    label1: {
      role: LINUX_ROLE.STATIC,
      parent: 'wrapped',
      name: 'Print',
      rect: { x: 110, y: 105, width: 40, height: 20 },
    },
    input: {
      role: LINUX_ROLE.ENTRY,
      parent: 'win1',
      name: 'Email',
      rect: { x: 100, y: 160, width: 120, height: 30 },
      children: ['inputText'],
    },
    inputText: {
      role: LINUX_ROLE.STATIC,
      parent: 'input',
      name: 'SENTINEL_TYPED_TEXT',
      rect: { x: 110, y: 165, width: 80, height: 20 },
    },
  })
  const api = makeFakeLinuxApi({ nodes })
  const res = createLinuxAxReader(api).snapshot({ pid: 5000, area: AREA })
  assert.equal(res.ok, true)
  const names = res.observation.candidates.map((c) => c.name)
  assert.ok(names.includes('Print'))
  assert.ok(!names.includes('SENTINEL_TYPED_TEXT'))
  assert.ok(!JSON.stringify(res).includes('SENTINEL_TYPED_TEXT'))
  assert.equal(api.activeRefs, 0)
})

test('snapshot fails closed when the focused window is missing, ambiguous or moved', () => {
  const makeWin = (id, states, extra = {}) => ({
    role: LINUX_ROLE.FRAME,
    parent: 'app',
    rect: { x: 0, y: 0, width: 1000, height: 700 },
    name: id,
    ...extra,
    states,
  })

  const noFocusNodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1'],
    },
    win1: makeWin('win1', { active: false }),
  })
  const noFocusApi = makeFakeLinuxApi({ nodes: noFocusNodes })
  const noFocus = createLinuxAxReader(noFocusApi).snapshot({
    pid: 5000,
    area: AREA,
  })
  assert.equal(noFocus.ok, false)
  assert.equal(noFocus.reason, 'no_focused_window')
  assert.equal(noFocusApi.activeRefs, 0)

  const ambiguousNodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1', 'win2'],
    },
    win1: makeWin('win1', { active: true }),
    win2: makeWin('win2', { active: true }),
  })
  const ambiguousApi = makeFakeLinuxApi({ nodes: ambiguousNodes })
  const ambiguous = createLinuxAxReader(ambiguousApi).snapshot({
    pid: 5000,
    area: AREA,
  })
  assert.equal(ambiguous.ok, false)
  assert.equal(ambiguous.reason, 'window_ambiguous')
  assert.equal(ambiguousApi.activeRefs, 0)

  const missingRectNodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1'],
    },
    win1: makeWin('win1', { active: true }, { rect: null }),
  })
  const missing = createLinuxAxReader(
    makeFakeLinuxApi({ nodes: missingRectNodes }),
  ).snapshot({
    pid: 5000,
    area: AREA,
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.reason, 'window_unconfirmed')

  const otherAppNodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 4000,
      parent: 'desktop',
      children: ['win1'],
    },
  })
  const otherAppApi = makeFakeLinuxApi({ nodes: otherAppNodes })
  const otherApp = createLinuxAxReader(otherAppApi).snapshot({
    pid: 5000,
    area: AREA,
  })
  assert.equal(otherApp.ok, false)
  assert.equal(otherApp.reason, 'app_unavailable')
  assert.equal(otherAppApi.activeRefs, 0)

  const movedNodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1'],
    },
    win1: makeWin('win1', { active: true }, { children: ['btn'] }),
    btn: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Save',
      rect: { x: 100, y: 100, width: 80, height: 30 },
    },
  })
  let windowChildReads = 0
  const movedApi = makeFakeLinuxApi({
    nodes: movedNodes,
    hook: ({ name, id, args }) => {
      if (name === 'getChildAt' && id === 'app' && args[0] === 0) {
        windowChildReads++
        if (windowChildReads === 2)
          movedNodes.get('win1').rect = {
            x: 50,
            y: 0,
            width: 1000,
            height: 700,
          }
      }
    },
  })
  const moved = createLinuxAxReader(movedApi).snapshot({
    pid: 5000,
    area: AREA,
  })
  assert.equal(moved.ok, false)
  assert.equal(moved.reason, 'window_moved')
  assert.equal(movedApi.activeRefs, 0)
})

test('snapshot stops at the time budget and releases every retained accessible ref', () => {
  const nodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1'],
    },
    win1: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      children: ['btn'],
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: true },
      name: 'Main',
    },
    btn: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Save',
      rect: { x: 100, y: 100, width: 80, height: 30 },
    },
  })
  let clock = 0
  const api = makeFakeLinuxApi({
    nodes,
    hook: ({ name, id }) => {
      if (name === 'getRole' && id === 'win1') clock += 500
    },
  })
  const reader = createLinuxAxReader(api, () => clock)
  const res = reader.snapshot({ pid: 5000, area: AREA, budgetMs: 150 })
  assert.equal(res.ok, false)
  assert.equal(res.reason, 'timeout')
  assert.equal(res.stats.budgetExceeded, true)
  assert.equal(api.doubleReleases, 0)
  assert.equal(api.activeRefs, 0)
})

test('snapshot skips ambiguous duplicate controls and respects node/visited caps', () => {
  const nodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1'],
    },
    win1: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      children: ['p1', 'p2', 'p3'],
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: true },
      name: 'Main',
    },
    p1: {
      role: LINUX_ROLE.PANEL,
      parent: 'win1',
      name: '',
      rect: { x: 0, y: 0, width: 500, height: 500 },
      children: ['dup1', 'ok1'],
    },
    p2: {
      role: LINUX_ROLE.PANEL,
      parent: 'win1',
      name: '',
      rect: { x: 500, y: 0, width: 500, height: 500 },
      children: ['dup2'],
    },
    p3: {
      role: LINUX_ROLE.PANEL,
      parent: 'win1',
      rect: { x: 0, y: 500, width: 500, height: 200 },
      children: ['capped'],
    },
    dup1: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'p1',
      name: 'Duplicate',
      rect: { x: 10, y: 10, width: 80, height: 30 },
    },
    dup2: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'p2',
      name: 'Duplicate',
      rect: { x: 600, y: 10, width: 80, height: 30 },
    },
    ok1: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'p1',
      name: 'Unique',
      rect: { x: 10, y: 60, width: 80, height: 30 },
    },
    capped: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'p3',
      name: 'Capped',
      rect: { x: 10, y: 560, width: 80, height: 30 },
    },
  })
  const api = makeFakeLinuxApi({ nodes })
  const res = createLinuxAxReader(api).snapshot({ pid: 5000, area: AREA })
  assert.equal(res.ok, true)
  assert.equal(api.activeRefs, 0)
  const names = res.observation.candidates.map((c) => c.name)
  assert.ok(names.includes('Unique'))
  assert.ok(!names.includes('Duplicate'))
  assert.equal(res.stats.skippedAmbiguous, 2)

  const cappedApi = makeFakeLinuxApi({ nodes })
  const capped = createLinuxAxReader(cappedApi).snapshot({
    pid: 5000,
    area: AREA,
    maxNodes: 1,
  })
  assert.equal(capped.ok, true)
  assert.equal(capped.observation.candidates.length, 1)
  assert.ok(capped.stats.skippedCapped >= 1)
  assert.equal(cappedApi.activeRefs, 0)

  const visitedApi = makeFakeLinuxApi({ nodes })
  const visited = createLinuxAxReader(visitedApi).snapshot({
    pid: 5000,
    area: AREA,
    maxVisited: 2,
  })
  assert.equal(visited.ok, true)
  assert.equal(visited.stats.nodeCapped, true)
  assert.equal(visitedApi.activeRefs, 0)
})

test('hitTest verifies the reviewed control, climbs passthrough labels and reports match mode', () => {
  const nodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1'],
    },
    win1: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      children: ['panel1', 'noctx'],
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: true },
      name: 'Main',
    },
    panel1: {
      role: LINUX_ROLE.PANEL,
      parent: 'win1',
      name: 'Preferences',
      rect: { x: 10, y: 10, width: 300, height: 300 },
      children: ['save', 'saveLabel'],
    },
    save: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'panel1',
      name: 'Save',
      rect: { x: 100, y: 100, width: 80, height: 30 },
      children: ['saveLabel'],
    },
    saveLabel: {
      role: LINUX_ROLE.STATIC,
      parent: 'save',
      name: 'Save',
      rect: { x: 110, y: 105, width: 40, height: 20 },
    },
    noctx: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Close',
      rect: { x: 500, y: 100, width: 80, height: 30 },
    },
  })
  const snapshotApi = makeFakeLinuxApi({ nodes })
  const snap = createLinuxAxReader(snapshotApi).snapshot({
    pid: 5000,
    area: AREA,
  })
  assert.equal(snap.ok, true)
  const saveCand = snap.observation.candidates.find((c) => c.name === 'Save')
  assert.equal(saveCand.context, undefined)
  const saveBinding = snap.observation.bindings[saveCand.id]
  assert.equal(saveBinding.context, 'Preferences')
  const closeBinding =
    snap.observation.bindings[
      snap.observation.candidates.find((c) => c.name === 'Close').id
    ]

  const hitApi = makeFakeLinuxApi({ nodes })
  hitApi.getAccessibleAtPoint = hitRef(hitApi, 'saveLabel')
  const hitReader = createLinuxAxReader(hitApi)
  const result = hitReader.hitTest({
    binding: saveBinding,
    area: AREA,
    point: { x: 120, y: 110 },
  })
  assert.equal(result.ok, true)
  assert.equal(result.matched, true)
  assert.equal(result.stats.matchedBy, 'role_name_context_rect')
  assert.equal(hitApi.doubleReleases, 0)
  assert.equal(hitApi.activeRefs, 0)

  const directApi = makeFakeLinuxApi({ nodes })
  directApi.getAccessibleAtPoint = hitRef(directApi, 'noctx')
  const direct = createLinuxAxReader(directApi).hitTest({
    binding: closeBinding,
    area: AREA,
    point: { x: 540, y: 115 },
  })
  assert.equal(direct.ok, true)
  assert.equal(direct.stats.matchedBy, 'role_name_rect')
  assert.equal(directApi.activeRefs, 0)
})

test('hitTest follows nested hits, respects new masks and rejects window replacement', () => {
  const rect = { x: 100, y: 100, width: 80, height: 30 }
  const nodes = makeTree({
    desktop: { children: ['app'] },
    app: { pid: 5000, children: ['main'] },
    main: {
      role: LINUX_ROLE.FRAME,
      rect: AREA,
      children: ['panel'],
      states: { active: true },
    },
    panel: {
      role: LINUX_ROLE.PANEL,
      parent: 'main',
      rect: AREA,
      children: ['save'],
    },
    save: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'panel',
      name: 'Save',
      rect,
      children: ['label'],
    },
    label: { role: LINUX_ROLE.LABEL, parent: 'save', rect },
  })
  let now = 0
  const api = makeFakeLinuxApi({ nodes })
  const reader = createLinuxAxReader(api, () => now)
  const snapshot = (opts) => reader.snapshot({ pid: 5000, area: AREA, ...opts })
  const binding = snapshot().observation.bindings.c1
  const hit = (opts) => {
    const res = reader.hitTest({
      binding,
      area: AREA,
      point: { x: 120, y: 110 },
      ...opts,
    })
    assert.equal(api.activeRefs, 0)
    assert.equal(api.doubleReleases, 0)
    return res
  }
  const child = (ref) => api.getChildAt(ref, 0)
  api.getAccessibleAtPoint = child
  assert.equal(hit().matched, true)
  const maskRects = [{ x: 170, y: 110, width: 20, height: 10 }]
  assert.deepEqual(snapshot({ maskRects }).observation.candidates, [])
  assert.equal(hit({ maskRects }).ok, false)
  assert.equal(hit({ maskRects: [rect] }).ok, false)

  nodes.get('label').role = LINUX_ROLE.PASSWORD_TEXT
  assert.equal(hit().reason, 'sensitive_target')
  api.getAccessibleAtPoint = (ref) =>
    ref.id === 'save' ? undefined : child(ref)
  assert.equal(hit().reason, 'unverifiable_hit')
  nodes.get('label').role = LINUX_ROLE.LABEL
  api.getAccessibleAtPoint = (ref) => {
    now += 10
    return child(ref)
  }
  assert.equal(hit({ budgetMs: 15 }).reason, 'timeout')
  api.getAccessibleAtPoint = (ref) =>
    api.makeRef(ref.id === 'panel' ? 'label' : 'panel')
  assert.equal(hit().ok, false)

  api.getAccessibleAtPoint = child
  nodes.set('other', { ...nodes.get('main') })
  nodes.get('app').children.push('other')
  assert.equal(hit().reason, 'window_ambiguous')
  nodes.get('app').children = ['other']
  nodes.get('panel').parent = 'other'
  assert.equal(hit().reason, 'window_changed')
  assert.notEqual(snapshot().observation.windowId, binding.windowId)
  assert.equal(api.activeRefs, 0)

  // Replace the focused window at the same index during a snapshot.
  const swapped = makeFakeLinuxApi({
    nodes,
    hook: ({ name, id }) => {
      if (name === 'getName' && id === 'save')
        nodes.get('app').children = ['main']
    },
  })
  const stale = createLinuxAxReader(swapped).snapshot({ pid: 5000, area: AREA })
  assert.equal(stale.reason, 'window_changed')
  assert.equal(swapped.activeRefs, 0)
})

test('hitTest rejects stale, mismatched, sensitive, occluded and unrelated targets', () => {
  const nodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1', 'win2'],
    },
    win1: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      children: [
        'panel1',
        'save',
        'disabled',
        'pwd',
        'other',
        'hidden',
        'table',
      ],
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: true },
      name: 'Main',
    },
    win2: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      children: ['otherWinBtn'],
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: false },
      name: 'Second',
    },
    otherWinBtn: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win2',
      name: 'Save',
      rect: { x: 100, y: 100, width: 80, height: 30 },
    },
    panel1: {
      role: LINUX_ROLE.PANEL,
      parent: 'win1',
      name: 'Preferences',
      rect: { x: 10, y: 10, width: 300, height: 300 },
      children: ['save'],
    },
    save: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'panel1',
      name: 'Save',
      rect: { x: 100, y: 100, width: 80, height: 30 },
    },
    disabled: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Disabled',
      rect: { x: 100, y: 200, width: 80, height: 30 },
      states: { enabled: false },
    },
    pwd: {
      role: LINUX_ROLE.PASSWORD_TEXT,
      parent: 'win1',
      name: 'Secret',
      rect: { x: 100, y: 250, width: 80, height: 30 },
    },
    other: {
      role: LINUX_ROLE.LINK,
      parent: 'win1',
      name: 'Save',
      rect: { x: 100, y: 300, width: 80, height: 30 },
    },
    hidden: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Save',
      rect: { x: 100, y: 350, width: 80, height: 30 },
      states: { showing: false, visible: false },
    },
    table: {
      role: LINUX_ROLE.TABLE,
      parent: 'win1',
      name: 'Grid',
      rect: { x: 100, y: 400, width: 80, height: 30 },
    },
  })
  const snapshotApi = makeFakeLinuxApi({ nodes })
  const snap = createLinuxAxReader(snapshotApi).snapshot({
    pid: 5000,
    area: AREA,
  })
  const saveBinding =
    snap.observation.bindings[
      snap.observation.candidates.find((c) => c.name === 'Save').id
    ]

  const run = (hitId, overrides = {}) => {
    const api = makeFakeLinuxApi({ nodes })
    api.getAccessibleAtPoint = hitId ? hitRef(api, hitId) : () => null
    const res = createLinuxAxReader(api).hitTest({
      binding: saveBinding,
      area: AREA,
      point: { x: 130, y: 115 },
      ...overrides,
    })
    assert.equal(api.activeRefs, 0)
    assert.equal(api.doubleReleases, 0)
    return res
  }

  assert.equal(run('save').ok, true)
  assert.equal(
    run('save', {
      maskRects: [{ x: 170, y: 110, width: 20, height: 10 }],
    }).reason,
    'occluded',
  )
  assert.equal(
    run('save', { point: { x: 1500, y: 115 } }).reason,
    'out_of_area',
  )
  assert.equal(
    run('save', {
      point: { x: 5, y: 5 },
      panels: [{ x: 0, y: 0, width: 20, height: 20 }],
    }).reason,
    'occluded_by_panel',
  )
  assert.equal(run(null).reason, 'no_hit')
  assert.equal(run('pwd').reason, 'sensitive_target')
  assert.equal(run('disabled').reason, 'disabled')
  assert.equal(run('other').reason, 'interactive_child_mismatch')
  assert.equal(run('hidden', { point: { x: 130, y: 365 } }).reason, 'occluded')
  assert.equal(run('otherWinBtn').reason, 'window_mismatch')
  assert.equal(
    run('table', { point: { x: 130, y: 415 } }).reason,
    'unverifiable_hit',
  )
  assert.equal(
    run('save', { binding: { ...saveBinding, name: 'Delete' } }).reason,
    'name_mismatch',
  )
  assert.equal(
    run('save', { binding: { ...saveBinding, context: 'General' } }).reason,
    'context_mismatch',
  )
  assert.equal(
    run('save', { point: { x: 800, y: 500 } }).reason,
    'target_moved',
  )

  // Rect movement larger than tolerance fails closed.
  const moveApi = makeFakeLinuxApi({ nodes })
  moveApi.getAccessibleAtPoint = hitRef(moveApi, 'save')
  nodes.get('save').rect = { x: 130, y: 100, width: 80, height: 30 }
  const moved = createLinuxAxReader(moveApi).hitTest({
    binding: saveBinding,
    area: AREA,
    point: { x: 160, y: 115 },
  })
  assert.equal(moved.ok, false)
  assert.equal(moved.reason, 'target_moved')
  assert.equal(moveApi.activeRefs, 0)

  // Focus moving to another window between observation and hit-test fails closed.
  const focusNodes = makeTree({
    desktop: { children: ['app'] },
    app: {
      role: LINUX_ROLE.APPLICATION,
      pid: 5000,
      parent: 'desktop',
      children: ['win1', 'win2'],
    },
    win1: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      children: ['save'],
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: true },
      name: 'Main',
    },
    win2: {
      role: LINUX_ROLE.FRAME,
      parent: 'app',
      rect: { x: 0, y: 0, width: 1000, height: 700 },
      states: { active: false },
      name: 'Second',
    },
    save: {
      role: LINUX_ROLE.PUSH_BUTTON,
      parent: 'win1',
      name: 'Save',
      rect: { x: 100, y: 100, width: 80, height: 30 },
    },
  })
  let appChildReads = 0
  const focusApi = makeFakeLinuxApi({
    nodes: focusNodes,
    hook: ({ name, id, args }) => {
      if (name === 'getChildAt' && id === 'app' && args[0] === 0) {
        appChildReads++
        if (appChildReads === 2) {
          focusNodes.get('win1').states = { active: false }
          focusNodes.get('win2').states = { active: true }
        }
      }
    },
  })
  focusApi.getAccessibleAtPoint = hitRef(focusApi, 'save')
  const focusMoved = createLinuxAxReader(focusApi).hitTest({
    binding: {
      pid: 5000,
      windowId: '5000:win1',
      role: 'button',
      name: 'Save',
      context: '',
      rawRect: { x: 100, y: 100, width: 80, height: 30 },
    },
    area: AREA,
    point: { x: 130, y: 115 },
  })
  assert.equal(focusMoved.ok, false)
  assert.equal(focusMoved.reason, 'window_changed')
  assert.equal(focusApi.activeRefs, 0)
})
