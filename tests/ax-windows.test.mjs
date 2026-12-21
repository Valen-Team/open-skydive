import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createAxContext, modelAction } from '../src/actions.mjs'
import { requestText, systemInstructions, uiControlsFor } from '../desktop/vision.mjs'
import { runAxWorker } from '../desktop/ax-worker.mjs'
import { createAxCollector } from '../desktop/ax.mjs'
import {
  WIN_CONTROL_TYPE,
  createWindowsAxReader,
  dipPointToPhysical,
  isSensitiveControl,
  mapRole,
  physicalRectToDip,
  sanitizeText,
  winAxApi,
} from '../desktop/ax-windows.mjs'

function makeFakeWinApi({
  supported = true,
  available = true,
  foregroundHwnd = '1001',
  windows = [],
  nodes = new Map(),
  hitMap = new Map(),
  handleToRoot = new Map([['1001', 'win1']]),
  accessDeniedHandles = new Set(),
  hook = null,
} = {}) {
  const retained = new Map()
  let nextToken = 0
  let closed = false
  let doubleReleases = 0
  const calls = []

  const makeRef = (id) => {
    const ref = { id, token: ++nextToken }
    retained.set(ref.token, id)
    return ref
  }
  const nodeOf = (ref) => nodes.get(ref?.id)
  const invoke = (name, ref, ...args) => hook?.({ name, id: ref?.id, args, api })

  const api = {
    get activeRefs() {
      return retained.size
    },
    get doubleReleases() {
      return doubleReleases
    },
    get closed() {
      return closed
    },
    calls,
    foregroundHwnd,
    windows,
    makeRef,
    isSupported: () => supported,
    isAvailable: () => available,
    getForegroundWindow() {
      calls.push(['getForegroundWindow'])
      invoke('getForegroundWindow')
      return api.foregroundHwnd
    },
    onScreenWindows() {
      calls.push(['onScreenWindows'])
      invoke('onScreenWindows')
      return api.windows.map((w) => ({ ...w, rect: w.rect ? { ...w.rect } : null }))
    },
    elementFromHandle(hwnd) {
      calls.push(['elementFromHandle', String(hwnd)])
      invoke('elementFromHandle', null, hwnd)
      if (accessDeniedHandles.has(String(hwnd))) return { ref: null, accessDenied: true }
      const rootId = handleToRoot.get(String(hwnd))
      return rootId && nodes.has(rootId) ? { ref: makeRef(rootId) } : { ref: null }
    },
    elementFromPoint(x, y) {
      calls.push(['elementFromPoint', x, y])
      invoke('elementFromPoint', null, x, y)
      if (typeof api.hitFn === 'function') return api.hitFn(x, y)
      for (const [key, id] of hitMap.entries()) {
        const [hx, hy] = key.split(',').map(Number)
        if (Math.abs(hx - x) <= 4 && Math.abs(hy - y) <= 4) {
          if (id === '__ACCESS_DENIED__') return { ref: null, accessDenied: true }
          return { ref: makeRef(id) }
        }
      }
      return { ref: null }
    },
    getFirstChild(ref) {
      calls.push(['getFirstChild', ref?.id])
      invoke('getFirstChild', ref)
      const children = nodeOf(ref)?.children
      return Array.isArray(children) && children.length > 0 ? makeRef(children[0]) : null
    },
    getNextSibling(ref) {
      calls.push(['getNextSibling', ref?.id])
      invoke('getNextSibling', ref)
      const node = nodeOf(ref)
      if (!node?.parent) return null
      const siblings = nodes.get(node.parent)?.children
      if (!Array.isArray(siblings)) return null
      const idx = siblings.indexOf(ref.id)
      return idx >= 0 && idx + 1 < siblings.length ? makeRef(siblings[idx + 1]) : null
    },
    getParent(ref) {
      calls.push(['getParent', ref?.id])
      invoke('getParent', ref)
      const parent = nodeOf(ref)?.parent
      return parent ? makeRef(parent) : null
    },
    getElementInfo(ref) {
      calls.push(['getElementInfo', ref?.id])
      invoke('getElementInfo', ref)
      const node = nodeOf(ref)
      if (!node) return null
      if (node.accessDenied) return { accessDenied: true }
      return {
        controlType: node.controlType,
        processId: node.pid ?? 5000,
        isPassword: node.isPassword === true,
        hasKeyboardFocus: node.focused === true,
        isEnabled: node.enabled !== false,
        isOffscreen: node.offscreen === true,
        nativeWindowHandle: node.hwnd ?? null,
        rect: node.rect ? { ...node.rect } : null,
        className: node.className ?? '',
        ariaRole: node.ariaRole ?? '',
        localizedControlType: node.localizedControlType ?? '',
      }
    },
    getName(ref) {
      calls.push(['getName', ref?.id])
      invoke('getName', ref)
      return nodeOf(ref)?.name ?? ''
    },
    getAutomationId(ref) {
      calls.push(['getAutomationId', ref?.id])
      invoke('getAutomationId', ref)
      return nodeOf(ref)?.automationId ?? ''
    },
    getLabeledBy(ref) {
      calls.push(['getLabeledBy', ref?.id])
      invoke('getLabeledBy', ref)
      const id = nodeOf(ref)?.labeledBy
      return id ? makeRef(id) : null
    },
    getToggleState(ref) {
      return nodeOf(ref)?.toggleState ?? null
    },
    getIsSelected(ref) {
      return nodeOf(ref)?.selected ?? null
    },
    getExpandedState(ref) {
      return nodeOf(ref)?.expanded ?? null
    },
    equal(a, b) {
      return Boolean(a && b && a.id === b.id)
    },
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
  }
  return api
}

const AREA = { x: 0, y: 0, width: 1000, height: 700 }

test('winAxApi never loads Windows DLLs on non-Windows platforms', () => {
  if (process.platform === 'win32') return
  const api = winAxApi()
  assert.equal(api.isSupported(), false)
  assert.equal(api.isAvailable(), false)
  const res = createWindowsAxReader(api).snapshot({ pid: 5000, area: AREA })
  assert.equal(res.ok, false)
  assert.equal(res.reason, 'unsupported_platform')
})

test('Windows UIA helpers sanitize text, map roles, and detect password controls', () => {
  assert.equal(sanitizeText('  Save\t\u0000Now\n ', 8), 'Save Now')
  assert.equal(mapRole(WIN_CONTROL_TYPE.BUTTON), 'button')
  assert.equal(mapRole(WIN_CONTROL_TYPE.BUTTON, 'switch'), 'switch')
  assert.equal(mapRole(WIN_CONTROL_TYPE.CHECK_BOX), 'checkbox')
  assert.equal(mapRole(WIN_CONTROL_TYPE.CHECK_BOX, 'switch'), 'switch')
  assert.equal(mapRole(WIN_CONTROL_TYPE.EDIT), 'textbox')
  assert.equal(mapRole(WIN_CONTROL_TYPE.TAB_ITEM), 'tab')
  assert.equal(mapRole(WIN_CONTROL_TYPE.HYPERLINK), 'link')
  assert.equal(mapRole(WIN_CONTROL_TYPE.TEXT), null)

  assert.equal(isSensitiveControl({ isPassword: true }), true)
  assert.equal(isSensitiveControl({ className: 'PasswordBox' }), true)
  assert.equal(isSensitiveControl({ ariaRole: 'password' }), true)
  assert.equal(isSensitiveControl({ localizedControlType: 'secure edit' }), true)
  assert.equal(isSensitiveControl({ className: 'Button', isPassword: false }), false)
})

test('disambiguates two Save buttons by parent panel context, filters disabled/clipped/occluded controls, and enforces password redaction', () => {
  const SECRET = 'WIN_SECRET_PASSWORD_7788'
  const nodes = new Map([
    [
      'win1',
      {
        controlType: WIN_CONTROL_TYPE.WINDOW,
        hwnd: '1001',
        pid: 5000,
        rect: AREA,
        children: ['grpProfile', 'grpBilling', 'pwd', 'disabledBtn', 'clippedBtn', 'panelBtn', 'occludedBtn'],
      },
    ],
    [
      'grpProfile',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.GROUP,
        name: 'Profile',
        rect: { x: 20, y: 20, width: 320, height: 110 },
        children: ['save1'],
      },
    ],
    [
      'save1',
      {
        parent: 'grpProfile',
        controlType: WIN_CONTROL_TYPE.BUTTON,
        name: 'Save',
        automationId: 'profile-save',
        rect: { x: 40, y: 50, width: 80, height: 30 },
      },
    ],
    [
      'grpBilling',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.GROUP,
        name: 'Billing',
        rect: { x: 20, y: 150, width: 320, height: 110 },
        children: ['save2'],
      },
    ],
    [
      'save2',
      {
        parent: 'grpBilling',
        controlType: WIN_CONTROL_TYPE.BUTTON,
        name: 'Save',
        rect: { x: 40, y: 180, width: 80, height: 30 },
      },
    ],
    [
      'pwd',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.EDIT,
        isPassword: true,
        focused: true,
        name: SECRET,
        automationId: SECRET,
        rect: { x: 40, y: 300, width: 220, height: 32 },
      },
    ],
    [
      'disabledBtn',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.BUTTON,
        name: 'Apply',
        enabled: false,
        rect: { x: 40, y: 360, width: 80, height: 30 },
      },
    ],
    [
      'clippedBtn',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.BUTTON,
        name: 'Overflow',
        rect: { x: 960, y: 50, width: 80, height: 30 },
      },
    ],
    [
      'panelBtn',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.BUTTON,
        name: 'UnderPanel',
        rect: { x: 420, y: 40, width: 90, height: 30 },
      },
    ],
    [
      'occludedBtn',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.BUTTON,
        name: 'UnderOtherWin',
        rect: { x: 640, y: 200, width: 100, height: 30 },
      },
    ],
  ])

  const windows = [
    // Own panel window above target must be ignored as a foreign occluder (panel handled via panels[]).
    { hwnd: '9001', pid: process.pid, rect: { x: 400, y: 20, width: 140, height: 70 } },
    // Higher-Z-order foreign window covering occludedBtn.
    { hwnd: '2002', pid: 7777, rect: { x: 600, y: 160, width: 200, height: 120 } },
    // Target foreground window.
    { hwnd: '1001', pid: 5000, rect: AREA },
  ]
  const hitMap = new Map([
    ['80,65', 'save1'],
    ['80,195', 'save2'],
    ['690,215', 'occludedBtn'],
  ])
  const api = makeFakeWinApi({ windows, nodes, hitMap })
  const reader = createWindowsAxReader(api)

  const snap = reader.snapshot({
    pid: 5000,
    area: AREA,
    panels: [{ x: 400, y: 20, width: 140, height: 70 }],
  })
  assert.equal(snap.ok, true)
  assert.equal(snap.observation.windowId, '5000:1001')
  assert.equal(snap.observation.candidates.length, 2)
  assert.deepEqual(
    snap.observation.candidates.map((c) => [c.name, c.context]),
    [
      ['Save', 'Profile'],
      ['Save', 'Billing'],
    ],
  )
  assert.equal(snap.observation.sensitiveFocused, true)
  assert.equal(snap.observation.protectedRects.length, 1)
  assert.equal(snap.observation.protectedRects[0].focused, true)
  assert.equal(snap.stats.occluderCount, 1)
  assert.equal(snap.stats.skippedDisabled, 1)
  assert.equal(snap.stats.skippedClipped, 1)
  assert.equal(snap.stats.skippedOccluded, 2)
  assert.equal(JSON.stringify(snap).includes(SECRET), false)
  assert.equal(
    api.calls.some(([fn, id]) => id === 'pwd' && (fn === 'getName' || fn === 'getAutomationId')),
    false,
  )

  const hit1 = reader.hitTest({
    binding: snap.observation.bindings.c1,
    point: { x: 80, y: 65 },
    area: AREA,
  })
  assert.equal(hit1.ok, true)
  assert.equal(hit1.matched, true)
  assert.equal(hit1.stats.matchedBy, 'nativeId_context')

  // Moving higher-Z-order foreign window over Save #1 causes hitTest to fail closed.
  api.windows[1].rect = { x: 30, y: 40, width: 150, height: 80 }
  const hitOccluded = reader.hitTest({
    binding: snap.observation.bindings.c1,
    point: { x: 80, y: 65 },
    area: AREA,
  })
  assert.equal(hitOccluded.ok, false)
  assert.equal(hitOccluded.reason, 'occluded_by_window')

  // Restore occluder, mutate Profile panel title -> context mismatch even with matching AutomationId.
  api.windows[1].rect = { x: 600, y: 160, width: 200, height: 120 }
  nodes.get('grpProfile').name = 'Other'
  const hitCtx = reader.hitTest({
    binding: snap.observation.bindings.c1,
    point: { x: 80, y: 65 },
    area: AREA,
  })
  assert.equal(hitCtx.ok, false)
  assert.equal(hitCtx.reason, 'context_mismatch')

  assert.equal(api.activeRefs, 0)
  assert.equal(api.doubleReleases, 0)
})

test('multi-monitor mixed-DPI physical pixel <-> DIP coordinate conversion works across negative origins', () => {
  // Primary monitor: (0,0) 1920x1080 @ 100% (physical 0..1920, 0..1080)
  // Secondary monitor on left: DIP (-1280, 0) 1280x720 @ 150% (physical -1920..0, 0..1080)
  const displays = [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      scaleFactor: 1,
      physicalOrigin: { x: 0, y: 0 },
    },
    {
      id: 2,
      bounds: { x: -1280, y: 0, width: 1280, height: 720 },
      scaleFactor: 1.5,
      physicalOrigin: { x: -1920, y: 0 },
    },
  ]
  const secDisplay = displays[1]

  // Physical rect on secondary monitor: x=-1770 (150px right of -1920 -> 100 DIP right of -1280 = -1180),
  // y=150 (100 DIP), width=180 (120 DIP), height=60 (40 DIP).
  const dip = physicalRectToDip({ x: -1770, y: 150, width: 180, height: 60 }, { display: secDisplay, displays })
  assert.deepEqual(dip, { x: -1180, y: 100, width: 120, height: 40 })

  // Reverse DIP center (-1120, 120) -> physical (-1680, 180)
  const phys = dipPointToPhysical({ x: -1120, y: 120 }, { display: secDisplay, displays })
  assert.deepEqual(phys, { x: -1680, y: 180 })

  // Full snapshot + hitTest round-trip on secondary 150% monitor.
  const secArea = { x: -1280, y: 0, width: 1280, height: 720 }
  const nodes = new Map([
    [
      'winSec',
      {
        controlType: WIN_CONTROL_TYPE.WINDOW,
        hwnd: '2001',
        pid: 5000,
        rect: { x: -1920, y: 0, width: 1920, height: 1080 },
        children: ['btnRun'],
      },
    ],
    [
      'btnRun',
      {
        parent: 'winSec',
        controlType: WIN_CONTROL_TYPE.BUTTON,
        name: 'Run',
        rect: { x: -1770, y: 150, width: 180, height: 60 },
      },
    ],
  ])
  const api = makeFakeWinApi({
    foregroundHwnd: '2001',
    handleToRoot: new Map([['2001', 'winSec']]),
    windows: [{ hwnd: '2001', pid: 5000, rect: { x: -1920, y: 0, width: 1920, height: 1080 } }],
    nodes,
    hitMap: new Map([['-1680,180', 'btnRun']]),
  })
  const reader = createWindowsAxReader(api)
  const snap = reader.snapshot({ pid: 5000, area: secArea, display: secDisplay, displays })
  assert.equal(snap.ok, true)
  assert.equal(snap.observation.candidates.length, 1)
  assert.deepEqual(snap.observation.bindings.c1.rawRect, { x: -1180, y: 100, width: 120, height: 40 })

  const hit = reader.hitTest({
    binding: snap.observation.bindings.c1,
    point: { x: -1120, y: 120 },
    area: secArea,
    display: secDisplay,
    displays,
  })
  assert.equal(hit.ok, true)
  assert.equal(hit.matched, true)
  // Confirm ElementFromPoint received physical pixel coordinates (-1680, 180).
  assert.ok(api.calls.some(([fn, x, y]) => fn === 'elementFromPoint' && x === -1680 && y === 180))
  assert.equal(api.activeRefs, 0)
})

test('a window spanning displays shields controls even when its center is on another monitor', () => {
  const displays = [
    { bounds: { x: 0, y: 0, width: 1000, height: 800 }, scaleFactor: 2, physicalOrigin: { x: 0, y: 0 } },
    { bounds: { x: 1000, y: 0, width: 1500, height: 1600 }, scaleFactor: 1, physicalOrigin: { x: 2000, y: 0 } },
  ]
  const display = displays[1]
  const target = { hwnd: '1001', pid: 5000, rect: { x: 2000, y: 0, width: 1100, height: 1100 } }
  const popup = { hwnd: '1002', pid: 5001, rect: { x: 1800, y: 500, width: 300, height: 300 } }
  const api = makeFakeWinApi({
    windows: [target],
    nodes: new Map([
      ['win1', { controlType: WIN_CONTROL_TYPE.WINDOW, hwnd: target.hwnd, rect: target.rect, children: ['save'] }],
      ['save', { controlType: WIN_CONTROL_TYPE.BUTTON, parent: 'win1', name: 'Save',
        rect: { x: 2050, y: 610, width: 40, height: 40 } }],
    ]),
  })
  const reader = createWindowsAxReader(api)
  const scope = { area: display.bounds, display, displays }
  const snap = reader.snapshot({ pid: target.pid, ...scope })
  assert.equal(snap.observation.candidates.length, 1)
  const binding = snap.observation.bindings.c1
  api.windows.unshift(popup)
  const covered = reader.snapshot({ pid: target.pid, ...scope })
  assert.equal(covered.stats.skippedOccluded, 1)
  assert.deepEqual(covered.observation.candidates, [])
  const hit = reader.hitTest({ binding, point: { x: 1070, y: 630 }, ...scope })
  assert.equal(hit.reason, 'occluded_by_window')
  assert.equal(api.activeRefs, 0)
})

test('a failed UIA IsPassword read protects the field without querying its name', () => {
  // Exercise the HRESULT conversion in the actual COM adapter.
  const fns = {
    CoInitializeEx: () => 0,
    CoCreateInstance: (...args) => { args.at(-1)[0] = 'uia'; return 0 },
    CoUninitialize() {},
  }
  const native = winAxApi({
    load: () => ({ func: (decl) => fns[decl.match(/(\w+)\(/)[1]] }),
    struct: () => ({}),
    proto: () => ({}),
    decode(ptr, type, count) {
      if (count) return Array.from({ length: count }, (_, slot) => slot)
      if (type === 'void *') return ptr
      return (_self, out) => {
        if (ptr === 2) return 0
        if (ptr === 35) return -2147024891 // E_ACCESSDENIED
        if (ptr === 43) [40, 44, 260, 80].forEach((v, i) => out.writeInt32LE(v, i * 4))
        else out[0] = ({ 14: 'walker', 20: 5000, 21: WIN_CONTROL_TYPE.EDIT, 26: 1, 28: 1 })[ptr] ?? 0
        return 0
      }
    },
  })
  const api = makeFakeWinApi({
    windows: [{ hwnd: '1001', pid: 5000, rect: AREA }],
    nodes: new Map([
      ['win1', { controlType: WIN_CONTROL_TYPE.WINDOW, hwnd: '1001', rect: AREA, children: ['field'] }],
      ['field', { parent: 'win1', name: 'Private field' }],
    ]),
  })
  const info = api.getElementInfo
  api.getElementInfo = (ref) => ref.id === 'field' ? native.getElementInfo(ref) : info(ref)
  const snap = createWindowsAxReader(api).snapshot({ pid: 5000, area: AREA })
  native.close()
  assert.equal(snap.observation.sensitiveFocused, true)
  assert.equal(snap.observation.protectedRects.length, 1)
  assert.deepEqual(snap.observation.candidates, [])
  assert.equal(api.calls.some(([op, id]) => op === 'getName' && id === 'field'), false)
})

test('unknown sensitive control bounds block blind targeting and cover the window in protectedRects', () => {
  const SECRET = 'UNKNOWN_RECT_PASSWORD_999'
  const nodes = new Map([
    [
      'win1',
      {
        controlType: WIN_CONTROL_TYPE.WINDOW,
        hwnd: '1001',
        pid: 5000,
        rect: AREA,
        children: ['btnOk', 'pwdNoRect'],
      },
    ],
    [
      'btnOk',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.BUTTON,
        name: 'Continue',
        rect: { x: 100, y: 100, width: 90, height: 32 },
      },
    ],
    [
      'pwdNoRect',
      {
        parent: 'win1',
        controlType: WIN_CONTROL_TYPE.EDIT,
        isPassword: true,
        name: SECRET,
        rect: null, // Unreadable/zero bounds!
      },
    ],
  ])
  const api = makeFakeWinApi({
    windows: [{ hwnd: '1001', pid: 5000, rect: AREA }],
    nodes,
  })
  const snap = createWindowsAxReader(api).snapshot({ pid: 5000, area: AREA })
  assert.equal(snap.ok, true)
  assert.equal(snap.observation.sensitiveBoundaryUnknown, true)
  assert.equal(snap.observation.sensitiveFocused, true)
  assert.equal(snap.observation.candidates.length, 0)
  assert.equal(snap.observation.protectedRects.length, 1)
  assert.equal(snap.observation.protectedRects[0].boundaryUnknown, true)
  assert.equal(JSON.stringify(snap).includes(SECRET), false)

  // createAxContext treats any point in that window as protected and sensitiveFocused = true.
  const ctx = createAxContext(snap.observation)
  assert.equal(ctx.sensitiveBoundaryUnknown, true)
  assert.equal(ctx.sensitiveFocused, true)
  assert.equal(ctx.hitsProtected({ x: 145, y: 116 }), true)
  assert.equal(api.activeRefs, 0)
})

test('elevated UIPI access_denied, uia_unavailable, canvas-only, window_moved, and timeout degrade cleanly', () => {
  // 1. UIPI elevated window access denied
  {
    const api = makeFakeWinApi({
      windows: [{ hwnd: '1001', pid: 5000, rect: AREA }],
      accessDeniedHandles: new Set(['1001']),
    })
    const res = createWindowsAxReader(api).snapshot({ pid: 5000, area: AREA })
    assert.equal(res.ok, false)
    assert.equal(res.reason, 'access_denied')
    assert.equal(api.activeRefs, 0)
  }

  // 2. UIA service unavailable
  {
    const api = makeFakeWinApi({ available: false })
    const res = createWindowsAxReader(api).snapshot({ pid: 5000, area: AREA })
    assert.equal(res.ok, false)
    assert.equal(res.reason, 'uia_unavailable')
  }

  // 3. Canvas-only window (no controls)
  {
    const nodes = new Map([
      ['win1', { controlType: WIN_CONTROL_TYPE.WINDOW, hwnd: '1001', pid: 5000, rect: AREA, children: ['img'] }],
      ['img', { parent: 'win1', controlType: WIN_CONTROL_TYPE.IMAGE, rect: AREA }],
    ])
    const api = makeFakeWinApi({ windows: [{ hwnd: '1001', pid: 5000, rect: AREA }], nodes })
    const res = createWindowsAxReader(api).snapshot({ pid: 5000, area: AREA })
    assert.equal(res.ok, true)
    assert.equal(res.observation.candidates.length, 0)
    assert.equal(api.activeRefs, 0)
  }

  // 4. Window moved between traversal and recheck
  {
    let stackCalls = 0
    const nodes = new Map([
      ['win1', { controlType: WIN_CONTROL_TYPE.WINDOW, hwnd: '1001', pid: 5000, rect: AREA, children: ['btn'] }],
      ['btn', { parent: 'win1', controlType: WIN_CONTROL_TYPE.BUTTON, name: 'OK', rect: { x: 40, y: 40, width: 80, height: 30 } }],
    ])
    const api = makeFakeWinApi({
      windows: [{ hwnd: '1001', pid: 5000, rect: AREA }],
      nodes,
      hook({ name }) {
        if (name === 'onScreenWindows') {
          stackCalls++
          if (stackCalls === 2) api.windows[0].rect = { x: 80, y: 0, width: 1000, height: 700 }
        }
      },
    })
    const res = createWindowsAxReader(api).snapshot({ pid: 5000, area: AREA })
    assert.equal(res.ok, false)
    assert.equal(res.reason, 'window_moved')
    assert.equal(api.activeRefs, 0)
  }

  // 5. Budget timeout mid-traversal releases all refs cleanly
  {
    let clock = 0
    const nodes = new Map([
      ['win1', { controlType: WIN_CONTROL_TYPE.WINDOW, hwnd: '1001', pid: 5000, rect: AREA, children: ['b1', 'b2'] }],
      ['b1', { parent: 'win1', controlType: WIN_CONTROL_TYPE.BUTTON, name: 'One', rect: { x: 40, y: 40, width: 80, height: 30 } }],
      ['b2', { parent: 'win1', controlType: WIN_CONTROL_TYPE.BUTTON, name: 'Two', rect: { x: 40, y: 90, width: 80, height: 30 } }],
    ])
    const api = makeFakeWinApi({
      windows: [{ hwnd: '1001', pid: 5000, rect: AREA }],
      nodes,
      hook() {
        clock += 50
      },
    })
    const reader = createWindowsAxReader(api, () => clock)
    const res = reader.snapshot({ pid: 5000, area: AREA, budgetMs: 150 })
    assert.equal(res.ok, false)
    assert.equal(res.reason, 'timeout')
    assert.equal(res.stats.budgetExceeded, true)
    assert.equal(api.activeRefs, 0)
    reader.close()
    assert.equal(api.closed, true)
    assert.equal(reader.snapshot({ pid: 5000, area: AREA }).reason, 'closed')
  }
})

test('ax-worker selects win32 backend and closes cleanly', async () => {
  const port = new EventEmitter()
  const replies = []
  let closedBackend = false
  let selectedPlatform = null
  port.postMessage = (m) => replies.push(m)
  port.close = () => {}

  runAxWorker(port, { platform: 'win32' }, (plat) => {
    selectedPlatform = plat
    return {
      snapshot: () => ({ ok: true, observation: { observationId: 'win-obs', candidates: [] }, stats: { elapsedMs: 3 } }),
      hitTest: () => ({ ok: true, matched: true, stats: { elapsedMs: 1 } }),
      close() {
        closedBackend = true
      },
    }
  })

  port.emit('message', { type: 'warmup' })
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(selectedPlatform, 'win32')
  assert.deepEqual(replies[0], { type: 'ready', ok: true })

  port.emit('message', { id: 1, type: 'snapshot', request: { budgetMs: 150, sentAt: Date.now() } })
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(replies[1].result.ok, true)

  port.emit('message', { type: 'close' })
  assert.equal(closedBackend, true)
})

test('Windows snapshots get a longer default budget while hitTest stays bounded', async () => {
  const sent = []
  class BudgetWorker extends EventEmitter {
    postMessage(msg) {
      if (msg.type === 'close') {
        setImmediate(() => this.emit('exit', 0))
        return
      }
      sent.push(msg)
      setImmediate(() => this.emit('message', { id: msg.id, result: { ok: true, stats: { elapsedMs: 1 } } }))
    }
    terminate() {
      this.emit('exit', 0)
      return Promise.resolve(0)
    }
  }
  const collector = createAxCollector({ platform: 'win32', WorkerType: BudgetWorker })
  try {
    await collector.snapshot({ pid: 123 })
    assert.equal(sent.at(-1).request.budgetMs, 850)
    await collector.snapshot({ pid: 123 })
    assert.equal(sent.at(-1).request.budgetMs, 500)
    await collector.hitTest({ pid: 123 })
    assert.equal(sent.at(-1).request.budgetMs, 150)
    await collector.snapshot({ pid: 123, budgetMs: 75 })
    assert.equal(sent.at(-1).request.budgetMs, 75)
  } finally { await collector.close() }

  const custom = createAxCollector({
    platform: 'win32',
    WorkerType: BudgetWorker,
    defaultBudgetMs: 60,
    coldStartGraceMs: 0,
  })
  try {
    await custom.snapshot({ pid: 123 })
    assert.equal(sent.at(-1).request.budgetMs, 60)
  } finally { await custom.close() }
})

test('modelAction and vision prompts withhold uiControls when sensitiveBoundaryUnknown is set', () => {
  const ctx = createAxContext({
    observationId: 'obs-sec',
    windowId: '5000:1001',
    scope: { area: AREA, panels: [] },
    candidates: [{ id: 'c1', role: 'button', name: 'Send', x: 100, y: 100, width: 80, height: 30 }],
    bindings: { c1: { id: 'c1', pid: 5000, windowId: '5000:1001', rawRect: { x: 60, y: 85, width: 80, height: 30 } } },
    protectedRects: [{ rawRect: AREA, boundaryUnknown: true, focused: true }],
    sensitiveFocused: true,
    sensitiveBoundaryUnknown: true,
  })
  assert.equal(ctx.lock('c1'), false)
  assert.equal(ctx.promptControls(), null)
  assert.equal(ctx.promptControls({ allowReadOnly: true }), null)
  for (const guide of [false, true]) {
    const task = {
      goal: 'Click Send',
      config: { desktop: true, mode: 'vision', guide, axTree: true },
      history: [],
      memory: [],
      rounds: 1,
      axContext: ctx,
    }
    assert.equal(uiControlsFor(task), null)
    assert.doesNotMatch(systemInstructions('BASE', task), /uiControls/)
    assert.equal(JSON.parse(requestText(task)).uiControls, undefined)
  }
  assert.throws(() => modelAction({ name: 'click', target: 'c1', observationId: 'obs-sec' }, null, ctx), /敏感控件边界未确认/)
})

test('winAxApi balances CoUninitialize immediately when CoCreateInstance fails after CoInitializeEx', () => {
  const calls = []
  const fakeFns = {
    CoInitializeEx: () => {
      calls.push('CoInitializeEx')
      return 0 // S_OK
    },
    CoUninitialize: () => calls.push('CoUninitialize'),
    CoCreateInstance: () => {
      calls.push('CoCreateInstance')
      return -2147467259 // E_FAIL
    },
    SysFreeString: () => {},
    SysStringLen: () => 0,
    VariantClear: () => 0,
    GetForegroundWindow: () => 0n,
    GetTopWindow: () => 0n,
    GetWindow: () => 0n,
    IsWindowVisible: () => 0,
    IsIconic: () => 0,
    GetWindowRect: () => 0,
    GetWindowThreadProcessId: () => 0,
    GetWindowLongW: () => 0,
    GetLayeredWindowAttributes: () => 0,
    DwmGetWindowAttribute: () => -1,
  }
  const fakeKoffi = {
    load: () => ({ func: (decl) => fakeFns[decl.match(/(\w+)\(/)[1]] }),
    struct: () => ({}),
    proto: () => ({}),
    decode: () => 0,
  }
  const api = winAxApi(fakeKoffi)
  assert.equal(api.isAvailable(), false)
  api.close()
  assert.deepEqual(calls, ['CoInitializeEx', 'CoCreateInstance', 'CoUninitialize'])
})
