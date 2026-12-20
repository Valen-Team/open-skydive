#!/usr/bin/env node
// Explicit read-only macOS AX probe & synthetic scenario runner.
// Never invokes a model, moves the mouse, modifies AXManualAccessibility,
// or prints raw UI text, window titles, or page content.
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createAxCollector, createLocalAxAccess, isEligibleAxPlan } from '../desktop/ax.mjs'
import { createMacAxReader, macAxApi } from '../desktop/ax-macos.mjs'
import { LINUX_ROLE, createLinuxAxReader } from '../desktop/ax-linux.mjs'
import { WIN_CONTROL_TYPE, createWindowsAxReader, dipPointToPhysical, physicalRectToDip } from '../desktop/ax-windows.mjs'
import { executionSettings } from '../desktop/native-route.mjs'
import { loadConfig } from '../desktop/config.mjs'
import { makeFakeAxApi } from './ax-test-helpers.mjs'

function parseArgs(argv) {
  const opts = {
    syntheticOnly: false,
    liveOnly: false,
    apps: ['Google Chrome', 'Finder', 'System Settings'],
    pid: null,
    runs: 5,
    budgetMs: 150,
    allowMainWindow: true,
    verifyHitTest: true,
    expectTargets: [],
    sentinel: '',
    contentTopOffset: 0,
    area: null,
    saveBinding: '',
    checkBinding: '',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--synthetic-only') opts.syntheticOnly = true
    else if (a === '--live-only') opts.liveOnly = true
    else if (a === '--no-hit-test') opts.verifyHitTest = false
    else if (a === '--strict-focused-only') opts.allowMainWindow = false
    else if (a === '--pid') {
      opts.pid = Number(argv[++i])
      if (!Number.isSafeInteger(opts.pid) || opts.pid <= 0) throw Error('Expected --pid <positive integer>')
    } else if (a === '--apps' && argv[i + 1]) opts.apps = argv[++i].split(',').map((s) => s.trim()).filter(Boolean)
    else if (a === '--runs' && argv[i + 1]) opts.runs = Math.max(1, Number(argv[++i]))
    else if (a === '--budget' && argv[i + 1]) opts.budgetMs = Math.max(15, Number(argv[++i]))
    else if (a === '--area') {
      const parts = (argv[++i] ?? '').split(',').map((s) => s.trim() ? Number(s) : NaN)
      const [x, y, width, height] = parts
      if (parts.length !== 4 || !parts.every(Number.isFinite) || width <= 0 || height <= 0)
        throw Error('Expected --area x,y,width,height')
      opts.area = { x, y, width, height }
    } else if (a === '--expect-targets' && argv[i + 1]) {
      opts.expectTargets = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    } else if (a === '--sentinel' && argv[i + 1]) opts.sentinel = argv[++i]
    else if (a === '--content-top-offset' && argv[i + 1]) opts.contentTopOffset = Math.max(0, Number(argv[++i]))
    else if (a === '--save-binding' && argv[i + 1]) opts.saveBinding = argv[++i]
    else if (a === '--check-binding' && argv[i + 1]) opts.checkBinding = argv[++i]
    else throw Error('Unknown probe option or missing argument')
  }
  return opts
}

function percentile(values, p) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Math.round(sorted[idx] * 100) / 100
}

function findPidByName(name) {
  try {
    const out = execFileSync('pgrep', ['-x', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    const first = Number(out.split('\n')[0])
    return Number.isInteger(first) && first > 0 ? first : null
  } catch {
    return null
  }
}

function readAppVersion(pid) {
  try {
    const comm = execFileSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' }).trim()
    const idx = comm.indexOf('.app/')
    if (idx < 0) return null
    const plist = comm.slice(0, idx + 4) + '/Contents/Info.plist'
    const shortVer = execFileSync('defaults', ['read', plist, 'CFBundleShortVersionString'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return shortVer || null
  } catch {
    return null
  }
}

async function runSyntheticSuite() {
  const results = []
  const SENTINEL = 'SENTINEL_SECRET_9911'

  // 1. Permission denied
  {
    const api = makeFakeAxApi({ trusted: false, pid: 4242 })
    const r = createMacAxReader(api).snapshot({ pid: 4242, area: { x: 0, y: 0, width: 1000, height: 700 } })
    results.push({
      scenario: 'permission_denied',
      passed: !r.ok && r.reason === 'permission_denied' && api.activeRefs === 0,
      reason: r.reason,
      elapsedMs: r.stats.elapsedMs,
    })
  }

  // 2. Password subrole, half-clipped, moving panel, duplicate rows, same-PID two windows
  {
    const nodes = new Map([
      ['app', { AXRole: 'AXApplication' }],
      [
        'win1',
        {
          cgWinId: 101,
          AXRole: 'AXWindow',
          rect: { x: 0, y: 0, width: 1000, height: 700 },
          children: ['grpProfile', 'grpBilling', 'pwd', 'halfClipped', 'panelCovered', 'dupRowA', 'dupRowB'],
        },
      ],
      ['grpProfile', { parent: 'win1', window: 'win1', AXRole: 'AXGroup', AXTitle: 'Profile', rect: { x: 20, y: 20, width: 400, height: 120 }, children: ['btnSave1'] }],
      ['btnSave1', { parent: 'grpProfile', window: 'win1', AXRole: 'AXButton', AXTitle: 'Save', AXIdentifier: 'save-btn', AXEnabled: true, rect: { x: 40, y: 50, width: 80, height: 30 } }],
      ['grpBilling', { parent: 'win1', window: 'win1', AXRole: 'AXGroup', AXTitle: 'Billing', rect: { x: 20, y: 160, width: 400, height: 120 }, children: ['btnSave2'] }],
      ['btnSave2', { parent: 'grpBilling', window: 'win1', AXRole: 'AXButton', AXTitle: 'Save', AXEnabled: true, rect: { x: 40, y: 190, width: 80, height: 30 } }],
      ['pwd', { parent: 'win1', window: 'win1', AXRole: 'AXTextField', AXSubrole: 'AXSecureTextField', AXTitle: SENTINEL, AXValue: SENTINEL, AXEnabled: true, rect: { x: 40, y: 300, width: 200, height: 30 } }],
      ['halfClipped', { parent: 'win1', window: 'win1', AXRole: 'AXButton', AXTitle: SENTINEL + '_CLIPPED', AXEnabled: true, rect: { x: 960, y: 50, width: 80, height: 30 } }],
      ['panelCovered', { parent: 'win1', window: 'win1', AXRole: 'AXButton', AXTitle: SENTINEL + '_PANEL', AXEnabled: true, rect: { x: 500, y: 50, width: 80, height: 30 } }],
      ['dupRowA', { parent: 'win1', window: 'win1', AXRole: 'AXButton', AXTitle: 'Delete', AXEnabled: true, rect: { x: 40, y: 400, width: 80, height: 30 } }],
      ['dupRowB', { parent: 'win1', window: 'win1', AXRole: 'AXButton', AXTitle: 'Delete', AXEnabled: true, rect: { x: 40, y: 450, width: 80, height: 30 } }],
    ])
    const windows = [
      { id: 101, pid: 4242, layer: 0, alpha: 1, rect: { x: 0, y: 0, width: 1000, height: 700 } },
      { id: 102, pid: 4242, layer: 0, alpha: 1, rect: { x: 100, y: 100, width: 800, height: 500 } },
    ]
    const hitMap = new Map([
      ['80,65', 'btnSave1'],
      ['80,205', 'btnSave2'],
    ])
    const api = makeFakeAxApi({ pid: 4242, windows, nodes, rootId: 'win1', hitMap })
    const reader = createMacAxReader(api)
    const snap = reader.snapshot({
      pid: 4242,
      area: { x: 0, y: 0, width: 1000, height: 700 },
      panels: [
        { x: 480, y: 40, width: 120, height: 50 },
        { x: 520, y: 40, width: 120, height: 50 },
      ],
    })
    const serialized = JSON.stringify(snap)
    const hit1 = snap.ok
      ? reader.hitTest({
          binding: snap.observation.bindings.c1,
          point: { x: 80, y: 65 },
          area: { x: 0, y: 0, width: 1000, height: 700 },
        })
      : { ok: false }
    // Verify same nativeId fails if parent context changes.
    nodes.get('grpProfile').AXTitle = 'Other'
    const hitCtxChanged = snap.ok
      ? reader.hitTest({
          binding: snap.observation.bindings.c1,
          point: { x: 80, y: 65 },
          area: { x: 0, y: 0, width: 1000, height: 700 },
        })
      : { ok: true }
    results.push({
      scenario: 'core_filters_and_same_pid_two_windows',
      passed:
        snap.ok &&
        snap.observation.windowId === '4242:101' &&
        snap.observation.candidates.length === 2 &&
        snap.observation.protectedRects.length === 1 &&
        snap.stats.skippedClipped === 1 &&
        snap.stats.skippedOccluded === 1 &&
        snap.stats.skippedAmbiguous === 2 &&
        !serialized.includes(SENTINEL) &&
        hit1.ok &&
        !hitCtxChanged.ok &&
        hitCtxChanged.reason === 'context_mismatch' &&
        api.activeRefs === 0,
      exported: snap.stats.exported,
      protectedCount: snap.stats.protectedCount,
      skippedAmbiguous: snap.stats.skippedAmbiguous,
      elapsedMs: snap.stats.elapsedMs,
    })
  }

  // 3. Canvas-only window (no actionable AX controls)
  {
    const nodes = new Map([
      ['app', { AXRole: 'AXApplication' }],
      ['win1', { cgWinId: 201, AXRole: 'AXWindow', rect: { x: 0, y: 0, width: 800, height: 600 }, children: ['cvs'] }],
      ['cvs', { parent: 'win1', window: 'win1', AXRole: 'AXImage', rect: { x: 0, y: 0, width: 800, height: 600 } }],
    ])
    const api = makeFakeAxApi({
      pid: 4242,
      windows: [{ id: 201, pid: 4242, layer: 0, alpha: 1, rect: { x: 0, y: 0, width: 800, height: 600 } }],
      nodes,
      rootId: 'win1',
    })
    const snap = createMacAxReader(api).snapshot({ pid: 4242, area: { x: 0, y: 0, width: 800, height: 600 } })
    results.push({
      scenario: 'canvas_no_ax',
      passed: snap.ok && snap.observation.candidates.length === 0 && api.activeRefs === 0,
      exported: snap.stats.exported,
      elapsedMs: snap.stats.elapsedMs,
    })
  }

  // 4. Worker timeout, stall-skip, late-drop, recovery & clean close
  {
    let spawned = 0
    class FakeWorker extends EventEmitter {
      constructor() {
        super()
        spawned++
      }
      postMessage(msg) {
        if (msg.type === 'close') {
          setImmediate(() => this.emit('exit', 0))
          return
        }
        const delay = msg.request?.slow ? 80 : 5
        setTimeout(() => {
          this.emit('message', {
            id: msg.id,
            result: { ok: true, observation: { observationId: 'obs-' + msg.id, candidates: [] }, stats: { elapsedMs: delay } },
          })
        }, delay)
      }
      terminate() {
        this.emit('exit', 0)
        return Promise.resolve(0)
      }
    }
    const collector = createAxCollector({ platform: 'darwin', WorkerType: FakeWorker, defaultBudgetMs: 30 })
    const rTimeout = await collector.snapshot({ slow: true, budgetMs: 25 })
    const rStalled = await collector.snapshot({ slow: false, budgetMs: 50 })
    await new Promise((r) => setTimeout(r, 90))
    const rRecovered = await collector.snapshot({ slow: false, budgetMs: 50 })
    const ac = new AbortController()
    const pAbort = collector.snapshot({ slow: true, budgetMs: 100 }, ac.signal)
    ac.abort()
    const rAbort = await pAbort
    await collector.close()
    results.push({
      scenario: 'worker_timeout_stall_recovery_abort_exit',
      passed:
        !rTimeout.ok &&
        rTimeout.reason === 'timeout' &&
        !rStalled.ok &&
        rStalled.reason === 'collector_stalled' &&
        rRecovered.ok &&
        !rAbort.ok &&
        rAbort.reason === 'aborted' &&
        spawned === 1 &&
        collector.status().closed,
      spawnedWorkers: spawned,
    })
  }

  // 5. Authorization isolation: localAx vs axTree across darwin/win32/linux & keyless local mode
  {
    const keyless = loadConfig('/missing', {})
    const vision = loadConfig('/missing', { OPENAI_API_KEY: 'sk-test', SKYDIVE_MODEL: 'gpt-6.1-terra' })
    const platforms = ['darwin', 'win32', 'linux']
    let allOk = true
    for (const platform of platforms) {
      const rt = { platform, env: {} }
      const localOnly = executionSettings({ desktop: true, mode: 'local', localAx: true }, keyless, false, false, rt)
      const visionLocal = executionSettings(
        { desktop: true, mode: 'vision', modelSlot: 'primary', brain: 'single', localAx: true },
        vision,
        false,
        false,
        rt,
      )
      const modelShared = executionSettings(
        { desktop: true, mode: 'vision', modelSlot: 'primary', brain: 'single', axTree: true },
        vision,
        false,
        false,
        rt,
      )
      const envOff = executionSettings(
        { desktop: true, mode: 'vision', modelSlot: 'primary', brain: 'single', localAx: true, axTree: true },
        vision,
        false,
        false,
        { platform, env: { SKYDIVE_AX_TREE: '0' } },
      )
      if (
        !localOnly.localAx ||
        localOnly.axTree ||
        !visionLocal.localAx ||
        visionLocal.axTree ||
        isEligibleAxPlan({ config: visionLocal }, { textOnly: false }) ||
        !modelShared.axTree ||
        modelShared.localAx ||
        !isEligibleAxPlan({ config: modelShared }, { textOnly: false }) ||
        envOff.localAx ||
        envOff.axTree
      ) {
        allOk = false
      }
    }
    // Verify localAx snapshot/numbering clears immediately when disabled.
    const area = { x: 0, y: 0, width: 800, height: 600 }
    const nodes = new Map([
      ['app', { AXRole: 'AXApplication' }],
      ['win1', { cgWinId: 501, AXRole: 'AXWindow', rect: area, children: ['btn'] }],
      ['btn', { parent: 'win1', window: 'win1', AXRole: 'AXButton', AXTitle: 'Open', AXEnabled: true, rect: { x: 40, y: 40, width: 80, height: 30 } }],
    ])
    const api = makeFakeAxApi({ pid: 4242, windows: [{ id: 501, pid: 4242, layer: 0, alpha: 1, rect: area }], nodes, rootId: 'win1' })
    const reader = createMacAxReader(api)
    let activeCfg = { desktop: true, mode: 'local', localAx: true, axTree: false }
    const localAx = createLocalAxAccess({
      getConfig: () => activeCfg,
      hasControl: () => true,
      getFocusToken: () => 4242,
      getArea: () => area,
      getPanels: () => [],
      getDisplay: () => ({ id: 1, bounds: area, scaleFactor: 1 }),
      getCollector: () => ({
        snapshot: (req) => Promise.resolve(reader.snapshot(req)),
        hitTest: (req) => Promise.resolve(reader.hitTest(req)),
      }),
      runtime: { platform: 'darwin', env: {} },
    })
    const localSnap = await localAx.snapshot()
    activeCfg = { ...activeCfg, localAx: false }
    const afterOff = localAx.getCached()
    const afterBlocked = await localAx.snapshot()
    results.push({
      scenario: 'auth_isolation_local_vs_model_sharing',
      passed:
        allOk &&
        localSnap.ok &&
        localSnap.numbered.length === 1 &&
        localSnap.numbered[0].number === 1 &&
        afterOff === null &&
        !afterBlocked.ok &&
        afterBlocked.reason === 'local_ax_disabled' &&
        api.activeRefs === 0,
    })
  }

  // 6. Linux AT-SPI X11 occlusion, dual Save disambiguation, password redaction, bus unavailable & Wayland read-only
  {
    const area = { x: 0, y: 0, width: 1000, height: 700 }
    const makeLinuxApi = (nodes, { sessionType = 'x11', stack = null, available = true, hitMap = new Map() } = {}) => {
      const retained = new Set()
      let seq = 0
      const makeRef = (id) => {
        const ref = { id, token: ++seq }
        retained.add(ref.token)
        return ref
      }
      const defStates = {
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
      }
      return {
        get activeRefs() {
          return retained.size
        },
        isSupported: () => true,
        isAvailable: () => available,
        sessionType: () => sessionType,
        onScreenWindows: () => (stack ? stack.map((w) => ({ ...w, rect: { ...w.rect } })) : null),
        setTimeout() {},
        getDesktop: () => (available ? makeRef('desktop') : null),
        getChildCount: (r) => nodes.get(r?.id)?.children?.length ?? 0,
        getChildAt: (r, i) => {
          const cid = nodes.get(r?.id)?.children?.[i]
          return cid ? makeRef(cid) : null
        },
        getParent: (r) => {
          const pid = nodes.get(r?.id)?.parent
          return pid ? makeRef(pid) : null
        },
        getRole: (r) => nodes.get(r?.id)?.role ?? -1,
        getName: (r) => nodes.get(r?.id)?.name ?? '',
        getProcessId: (r) => nodes.get(r?.id)?.pid ?? -1,
        getStates: (r) => (nodes.has(r?.id) ? { ...defStates, ...(nodes.get(r.id).states ?? {}) } : null),
        getExtents: (r) => (nodes.get(r?.id)?.rect ? { ...nodes.get(r.id).rect } : null),
        getAccessibleAtPoint: (_r, x, y) => {
          for (const [k, id] of hitMap.entries()) {
            const [hx, hy] = k.split(',').map(Number)
            if (Math.abs(hx - x) <= 4 && Math.abs(hy - y) <= 4) return makeRef(id)
          }
          return null
        },
        getAccessibleId: () => null,
        equal: (a, b) => Boolean(a && b && a.id === b.id),
        windowToken: (r) => r.id,
        release: (r) => {
          if (r) retained.delete(r.token)
        },
        close() {},
      }
    }
    const nodes = new Map([
      ['desktop', { role: LINUX_ROLE.APPLICATION, children: ['app'] }],
      ['app', { role: LINUX_ROLE.APPLICATION, pid: 6100, children: ['win1'] }],
      ['win1', { role: LINUX_ROLE.FRAME, parent: 'app', rect: area, states: { active: true }, children: ['p1', 'p2', 'covered', 'pwd'] }],
      ['p1', { role: LINUX_ROLE.PANEL, parent: 'win1', name: 'Profile', rect: { x: 20, y: 20, width: 300, height: 100 }, children: ['s1'] }],
      ['s1', { role: LINUX_ROLE.PUSH_BUTTON, parent: 'p1', name: 'Save', rect: { x: 40, y: 45, width: 80, height: 30 } }],
      ['p2', { role: LINUX_ROLE.PANEL, parent: 'win1', name: 'Billing', rect: { x: 20, y: 140, width: 300, height: 100 }, children: ['s2'] }],
      ['s2', { role: LINUX_ROLE.PUSH_BUTTON, parent: 'p2', name: 'Save', rect: { x: 40, y: 165, width: 80, height: 30 } }],
      ['covered', { role: LINUX_ROLE.PUSH_BUTTON, parent: 'win1', name: 'HiddenByWin', rect: { x: 640, y: 200, width: 100, height: 30 } }],
      ['pwd', { role: LINUX_ROLE.PASSWORD_TEXT, parent: 'win1', name: SENTINEL, states: { focused: true }, rect: { x: 40, y: 300, width: 200, height: 30 } }],
    ])
    const stack = [
      { id: 2002, pid: 9999, rect: { x: 600, y: 160, width: 220, height: 120 }, visible: true },
      { id: 1001, pid: 6100, rect: area, visible: true },
    ]
    const x11Api = makeLinuxApi(nodes, { sessionType: 'x11', stack, hitMap: new Map([['80,60', 's1']]) })
    const x11Reader = createLinuxAxReader(x11Api)
    const x11Snap = x11Reader.snapshot({ pid: 6100, xid: 1001, area })
    const x11Hit = x11Snap.ok
      ? x11Reader.hitTest({ binding: x11Snap.observation.bindings.c1, xid: 1001, point: { x: 80, y: 60 }, area })
      : { ok: false }
    stack[0].rect = { x: 20, y: 20, width: 150, height: 90 }
    const x11OccludedHit = x11Snap.ok
      ? x11Reader.hitTest({ binding: x11Snap.observation.bindings.c1, xid: 1001, point: { x: 80, y: 60 }, area })
      : { ok: true }
    const waylandApi = makeLinuxApi(nodes, { sessionType: 'wayland', hitMap: new Map([['80,60', 's1']]) })
    const waylandReader = createLinuxAxReader(waylandApi)
    const waylandSnap = waylandReader.snapshot({ pid: null, area, sessionType: 'wayland' })
    const waylandHit = waylandSnap.ok
      ? waylandReader.hitTest({ binding: waylandSnap.observation.bindings.c1, point: { x: 80, y: 60 }, area, sessionType: 'wayland' })
      : { ok: true }
    const busDown = createLinuxAxReader(makeLinuxApi(nodes, { available: false })).snapshot({ pid: 6100, area })

    results.push({
      scenario: 'linux_x11_occlusion_and_wayland_readonly',
      passed:
        x11Snap.ok &&
        x11Snap.observation.candidates.length === 2 &&
        x11Snap.observation.candidates[0].context === 'Profile' &&
        x11Snap.observation.candidates[1].context === 'Billing' &&
        x11Snap.stats.skippedOccluded === 1 &&
        x11Snap.observation.protectedRects.length === 1 &&
        !JSON.stringify(x11Snap).includes(SENTINEL) &&
        x11Hit.ok &&
        !x11OccludedHit.ok &&
        x11OccludedHit.reason === 'occluded_by_window' &&
        waylandSnap.ok &&
        waylandSnap.observation.readOnly === true &&
        waylandSnap.observation.occlusionVerified === false &&
        waylandSnap.observation.protectedRects.length === 1 &&
        waylandSnap.observation.sensitiveFocused === true &&
        !waylandHit.ok &&
        waylandHit.reason === 'wayland_occlusion_unverified' &&
        !busDown.ok &&
        busDown.reason === 'atspi_unavailable' &&
        x11Api.activeRefs === 0 &&
        waylandApi.activeRefs === 0,
    })
  }

  // 7. Windows UIA mixed-DPI, dual Save disambiguation, top-level occlusion, password boundary unknown & UIPI fallback
  {
    const displays = [
      { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, physicalOrigin: { x: 0, y: 0 } },
      { id: 2, bounds: { x: -1280, y: 0, width: 1280, height: 720 }, scaleFactor: 1.5, physicalOrigin: { x: -1920, y: 0 } },
    ]
    const secDisplay = displays[1]
    const secArea = { x: -1280, y: 0, width: 1280, height: 720 }
    const dipCheck = physicalRectToDip({ x: -1770, y: 150, width: 180, height: 60 }, { display: secDisplay, displays })
    const physCheck = dipPointToPhysical({ x: -1120, y: 120 }, { display: secDisplay, displays })

    const makeWinApi = (nodes, windows, { fg = '2001', hitMap = new Map(), accessDenied = false, available = true } = {}) => {
      const retained = new Set()
      let seq = 0
      const makeRef = (id) => {
        const ref = { id, token: ++seq }
        retained.add(ref.token)
        return ref
      }
      return {
        get activeRefs() {
          return retained.size
        },
        isSupported: () => true,
        isAvailable: () => available,
        getForegroundWindow: () => fg,
        onScreenWindows: () => windows.map((w) => ({ ...w, rect: { ...w.rect } })),
        elementFromHandle: (hwnd) =>
          accessDenied ? { ref: null, accessDenied: true } : String(hwnd) === fg ? { ref: makeRef('win1') } : { ref: null },
        elementFromPoint: (x, y) => {
          for (const [k, id] of hitMap.entries()) {
            const [hx, hy] = k.split(',').map(Number)
            if (Math.abs(hx - x) <= 4 && Math.abs(hy - y) <= 4) return { ref: makeRef(id) }
          }
          return { ref: null }
        },
        getFirstChild: (r) => {
          const c = nodes.get(r?.id)?.children?.[0]
          return c ? makeRef(c) : null
        },
        getNextSibling: (r) => {
          const p = nodes.get(r?.id)?.parent
          const list = p ? nodes.get(p)?.children : null
          const idx = Array.isArray(list) ? list.indexOf(r.id) : -1
          return idx >= 0 && idx + 1 < list.length ? makeRef(list[idx + 1]) : null
        },
        getParent: (r) => {
          const p = nodes.get(r?.id)?.parent
          return p ? makeRef(p) : null
        },
        getElementInfo: (r) => {
          const n = nodes.get(r?.id)
          if (!n) return null
          return {
            controlType: n.controlType,
            processId: n.pid ?? 7100,
            isPassword: n.isPassword === true,
            hasKeyboardFocus: n.focused === true,
            isEnabled: n.enabled !== false,
            isOffscreen: n.offscreen === true,
            nativeWindowHandle: n.hwnd ?? null,
            rect: n.rect ? { ...n.rect } : null,
            className: n.className ?? '',
            ariaRole: n.ariaRole ?? '',
            localizedControlType: '',
          }
        },
        getName: (r) => nodes.get(r?.id)?.name ?? '',
        getAutomationId: (r) => nodes.get(r?.id)?.automationId ?? '',
        equal: (a, b) => Boolean(a && b && a.id === b.id),
        release: (r) => {
          if (r) retained.delete(r.token)
        },
        close() {},
      }
    }

    const nodes = new Map([
      ['win1', { controlType: WIN_CONTROL_TYPE.WINDOW, hwnd: '2001', pid: 7100, rect: { x: -1920, y: 0, width: 1920, height: 1080 }, children: ['g1', 'g2', 'occ', 'pwd'] }],
      ['g1', { parent: 'win1', controlType: WIN_CONTROL_TYPE.GROUP, name: 'Profile', rect: { x: -1860, y: 90, width: 450, height: 180 }, children: ['s1'] }],
      ['s1', { parent: 'g1', controlType: WIN_CONTROL_TYPE.BUTTON, name: 'Save', rect: { x: -1770, y: 150, width: 180, height: 60 } }],
      ['g2', { parent: 'win1', controlType: WIN_CONTROL_TYPE.GROUP, name: 'Billing', rect: { x: -1860, y: 300, width: 450, height: 180 }, children: ['s2'] }],
      ['s2', { parent: 'g2', controlType: WIN_CONTROL_TYPE.BUTTON, name: 'Save', rect: { x: -1770, y: 360, width: 180, height: 60 } }],
      ['occ', { parent: 'win1', controlType: WIN_CONTROL_TYPE.BUTTON, name: 'Occluded', rect: { x: -600, y: 300, width: 180, height: 60 } }],
      ['pwd', { parent: 'win1', controlType: WIN_CONTROL_TYPE.EDIT, isPassword: true, focused: true, name: SENTINEL, rect: { x: -1770, y: 540, width: 300, height: 45 } }],
    ])
    const windows = [
      { hwnd: '3001', pid: 9999, rect: { x: -660, y: 240, width: 300, height: 180 } },
      { hwnd: '2001', pid: 7100, rect: { x: -1920, y: 0, width: 1920, height: 1080 } },
    ]
    const winApi = makeWinApi(nodes, windows, { hitMap: new Map([['-1680,180', 's1']]) })
    const winReader = createWindowsAxReader(winApi)
    const winSnap = winReader.snapshot({ pid: 7100, area: secArea, display: secDisplay, displays })
    const winHit = winSnap.ok
      ? winReader.hitTest({ binding: winSnap.observation.bindings.c1, point: { x: -1120, y: 120 }, area: secArea, display: secDisplay, displays })
      : { ok: false }

    // Unknown password bounds -> blocks blind targeting (0 candidates, window in protectedRects).
    const nodesUnknownPwd = new Map(nodes)
    nodesUnknownPwd.set('pwd', { parent: 'win1', controlType: WIN_CONTROL_TYPE.EDIT, isPassword: true, name: SENTINEL, rect: null })
    const unknownPwdApi = makeWinApi(nodesUnknownPwd, windows)
    const unknownPwdSnap = createWindowsAxReader(unknownPwdApi).snapshot({ pid: 7100, area: secArea, display: secDisplay, displays })

    // UIPI access denied & UIA unavailable fallback
    const uipiDenied = createWindowsAxReader(makeWinApi(nodes, windows, { accessDenied: true })).snapshot({ pid: 7100, area: secArea, display: secDisplay, displays })
    const uiaDown = createWindowsAxReader(makeWinApi(nodes, windows, { available: false })).snapshot({ pid: 7100, area: secArea })

    results.push({
      scenario: 'windows_uia_mixed_dpi_occlusion_privacy_and_uipi',
      passed:
        dipCheck.x === -1180 &&
        dipCheck.y === 100 &&
        physCheck.x === -1680 &&
        physCheck.y === 180 &&
        winSnap.ok &&
        winSnap.observation.candidates.length === 2 &&
        winSnap.observation.candidates[0].context === 'Profile' &&
        winSnap.observation.candidates[1].context === 'Billing' &&
        winSnap.stats.skippedOccluded === 1 &&
        winSnap.observation.protectedRects.length === 1 &&
        winSnap.observation.sensitiveFocused === true &&
        !JSON.stringify(winSnap).includes(SENTINEL) &&
        winHit.ok &&
        unknownPwdSnap.ok &&
        unknownPwdSnap.observation.sensitiveBoundaryUnknown === true &&
        unknownPwdSnap.observation.candidates.length === 0 &&
        unknownPwdSnap.observation.protectedRects[0].boundaryUnknown === true &&
        !uipiDenied.ok &&
        uipiDenied.reason === 'access_denied' &&
        !uiaDown.ok &&
        uiaDown.reason === 'uia_unavailable' &&
        winApi.activeRefs === 0 &&
        unknownPwdApi.activeRefs === 0,
    })
  }

  return results
}

async function probeLiveApp({ name, pid, api, collector, opts }) {
  if (!pid) return { app: name, running: false, ok: false, reason: 'not_running' }
  const appVersion = readAppVersion(pid)
  const onScreen = api.onScreenWindows()
  const normalWins = onScreen.filter((w) => w.layer === 0 && w.alpha > 0.05 && w.rect.width >= 50 && w.rect.height >= 50)
  const frontmostLayer0 = normalWins[0] ?? null
  const wins = normalWins.filter((w) => w.pid === pid)
  if (!wins.length) {
    return { app: name, appVersion, running: true, onScreenWindows: 0, ok: false, reason: 'no_onscreen_window' }
  }
  const targetWin = wins[0]
  const area = opts.area ?? targetWin.rect
  const isFrontmost = frontmostLayer0?.pid === pid && frontmostLayer0?.id === targetWin.id

  const timings = []
  let last = null
  let sentinelLeaked = opts.sentinel ? false : undefined
  let okCount = 0
  const reasons = {}

  for (let i = 0; i < opts.runs; i++) {
    const res = await collector.snapshot({
      pid,
      excludePid: process.pid,
      area,
      budgetMs: opts.budgetMs,
      allowMainWindow: opts.allowMainWindow,
    })
    if (opts.sentinel && JSON.stringify(res).includes(opts.sentinel)) sentinelLeaked = true
    last = res
    timings.push(res.stats?.totalMs ?? res.stats?.elapsedMs ?? 0)
    if (res.ok) okCount++
    else reasons[res.reason] = (reasons[res.reason] ?? 0) + 1
  }

  const bindings = last?.ok ? last.observation.bindings : {}
  const candidates = last?.ok ? last.observation.candidates : []

  // Anonymous hit-test over ALL exported candidates (no raw text emitted).
  let hitChecked = 0
  let hitMatched = 0
  const hitFailReasons = {}
  const hitMatchedIds = new Set()
  if (opts.verifyHitTest && candidates.length > 0) {
    for (const c of candidates) {
      const binding = bindings[c.id]
      const pt = {
        x: Math.round(binding.rawRect.x + binding.rawRect.width / 2),
        y: Math.round(binding.rawRect.y + binding.rawRect.height / 2),
      }
      const ht = await collector.hitTest({ binding, point: pt, area, budgetMs: opts.budgetMs })
      hitChecked++
      if (ht.ok && ht.matched) {
        hitMatched++
        hitMatchedIds.add(c.id)
      } else {
        hitFailReasons[ht.reason] = (hitFailReasons[ht.reason] ?? 0) + 1
      }
    }
  }

  // Optional predetermined target check (anonymous counts only, never prints labels).
  let expectedCheck
  if (opts.expectTargets.length > 0) {
    let found = 0
    let matched = 0
    for (const expected of opts.expectTargets) {
      const hit = candidates.find((c) => c.name.toLowerCase().includes(expected))
      if (hit) {
        found++
        if (hitMatchedIds.has(hit.id)) matched++
      }
    }
    expectedCheck = { expectedCount: opts.expectTargets.length, foundCount: found, hitMatchedCount: matched }
  }

  // Optional toolbar vs content split for browser windows.
  let regionSplit
  if (opts.contentTopOffset > 0 && last?.ok) {
    const splitY = area.y + opts.contentTopOffset
    let toolbarExported = 0
    let toolbarHit = 0
    let contentExported = 0
    let contentHit = 0
    for (const c of candidates) {
      const cy = bindings[c.id].rawRect.y + bindings[c.id].rawRect.height / 2
      if (cy < splitY) {
        toolbarExported++
        if (hitMatchedIds.has(c.id)) toolbarHit++
      } else {
        contentExported++
        if (hitMatchedIds.has(c.id)) contentHit++
      }
    }
    regionSplit = {
      contentTopOffset: opts.contentTopOffset,
      toolbar: { exported: toolbarExported, hitMatched: toolbarHit },
      content: { exported: contentExported, hitMatched: contentHit },
    }
  }

  // Optional save/cross-window verification of a binding to a local temp file (never printed).
  if (opts.saveBinding && last?.ok && candidates.length > 0) {
    const chosenId = candidates.find((c) => hitMatchedIds.has(c.id))?.id ?? candidates[0].id
    const chosen = bindings[chosenId]
    writeFileSync(
      opts.saveBinding,
      JSON.stringify({
        windowId: last.observation.windowId,
        binding: chosen,
        area,
        preSwitchHitMatched: hitMatchedIds.has(chosenId),
      }),
      { mode: 0o600, flag: 'wx' },
    )
  }
  let crossWindowCheck
  if (opts.checkBinding) {
    const saved = JSON.parse(readFileSync(opts.checkBinding, 'utf8'))
    const pt = {
      x: Math.round(saved.binding.rawRect.x + saved.binding.rawRect.width / 2),
      y: Math.round(saved.binding.rawRect.y + saved.binding.rawRect.height / 2),
    }
    // Always revalidate against the binding's original authorized area (never widen scope or substitute B's rect).
    const ht = await collector.hitTest({ binding: saved.binding, point: pt, area: saved.area, budgetMs: opts.budgetMs })
    crossWindowCheck = {
      distinctWindowId: Boolean(last?.ok && last.observation.windowId !== saved.windowId),
      preSwitchHitMatched: Boolean(saved.preSwitchHitMatched),
      oldBindingRejected: !ht.ok,
      oldBindingReason: ht.reason ?? null,
      rejectedByFocusChange: !ht.ok && ht.reason === 'window_changed',
    }
  }

  // Anonymous role breakdown (counts only).
  const roleCounts = {}
  for (const c of candidates) roleCounts[c.role] = (roleCounts[c.role] ?? 0) + 1

  return {
    app: name,
    appVersion,
    running: true,
    isFrontmost,
    onScreenWindows: wins.length,
    samePidMultiWindow: wins.length > 1,
    runs: opts.runs,
    okCount,
    coldMs: timings[0] ?? null,
    warmP50Ms: percentile(timings.slice(1), 50),
    warmP95Ms: percentile(timings.slice(1), 95),
    windowIdPresent: Boolean(last?.observation?.windowId),
    roleCounts,
    stats: last?.stats ?? null,
    hitTest: opts.verifyHitTest ? { checked: hitChecked, matched: hitMatched, failReasons: hitFailReasons } : undefined,
    expectedCheck,
    regionSplit,
    sentinelLeaked,
    crossWindowCheck,
    reasons: Object.keys(reasons).length ? reasons : undefined,
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const report = { platform: process.platform, arch: process.arch, budgetMs: opts.budgetMs }

  if (!opts.liveOnly) {
    report.synthetic = await runSyntheticSuite()
  }

  if (!opts.syntheticOnly) {
    if (process.platform !== 'darwin') {
      report.live = { skipped: true, reason: 'requires_darwin' }
    } else {
      const api = macAxApi()
      const trusted = api.isTrusted()
      const collector = createAxCollector({ platform: 'darwin', defaultBudgetMs: opts.budgetMs })
      try {
        report.live = { trusted, targets: [] }
        if (!trusted) {
          report.live.reason = 'permission_denied'
        } else if (opts.pid) {
          report.live.targets.push(await probeLiveApp({ name: `pid:${opts.pid}`, pid: opts.pid, api, collector, opts }))
        } else {
          for (const app of opts.apps) {
            const pid = findPidByName(app)
            report.live.targets.push(await probeLiveApp({ name: app, pid, api, collector, opts }))
          }
        }
      } finally {
        await collector.close()
        api.close()
      }
    }
  }

  console.log(JSON.stringify(report, null, 2))
  if (report.synthetic?.some((s) => !s.passed)) process.exitCode = 1
}

main().catch((err) => {
  console.error(err?.message || String(err))
  process.exitCode = 1
})
