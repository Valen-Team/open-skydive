import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Control, TARGET_OUTSIDE_AREA_MESSAGE, applyControlCapabilitiesToSettings, createDryRunDriver } from '../desktop/control.mjs'
import { executionSettings } from '../desktop/native-route.mjs'
import { loadConfig } from '../desktop/config.mjs'
import { Session, defaults } from '../src/session.mjs'
import { planLocal } from '../src/local.mjs'
import { evaluateApproval } from '../src/safety-floor.mjs'
import {
  SUPPORTED_LOCAL_COMMANDS,
  isPermissionErrorMessage,
  isTargetAreaErrorMessage,
  permissionRecoverySteps,
  trialExampleCommand,
} from '../ui/desktop-trial.mjs'

function makeHarness(t, { dryRun = true, driver: driverOverrides = {}, callbacks = {}, panel: panelOverrides = {}, powerMonitor } = {}) {
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1200, height: 800 }, workArea: { x: 0, y: 0, width: 1200, height: 800 } }
  const state = {
    sample: { x: 300, y: 300, esc: false, typing: false, buttons: 0 },
    foreground: 42,
    windowBounds: { x: 100, y: 100, width: 800, height: 600 },
    panelBounds: { x: 700, y: 14, width: 480, height: 140 },
    panelFocused: false,
    driverCalls: [],
    overlayEvents: [],
    clipboardWrites: [],
    openAddressCalls: [],
    displayLost: [],
    closed: 0,
  }
  const driver = {
    sample: () => ({ ...state.sample }),
    foreground: () => state.foreground,
    focusName: (id) => (id === 42 ? 'Notes' : ''),
    windowBounds: (id) => (id === 42 ? state.windowBounds : null),
    activate: (id) => state.driverCalls.push(['activate', id]),
    move: (pos, dragging) => {
      state.sample = { ...state.sample, x: pos.x, y: pos.y }
      state.driverCalls.push(['move', pos.x, pos.y, Boolean(dragging)])
    },
    button: (which, down, pos, count) => state.driverCalls.push(['button', which, down, pos?.x, pos?.y, count]),
    wheel: (dy, dx = 0) => state.driverCalls.push(['wheel', dy, dx]),
    key: (name) => state.driverCalls.push(['key', name]),
    type: async (text) => state.driverCalls.push(['type', text]),
    close: () => {
      state.closed++
    },
    ...driverOverrides,
  }
  const panel = {
    getBounds: () => state.panelBounds,
    isFocused: () => state.panelFocused,
    isDestroyed: () => false,
    blur: () => {
      state.panelFocused = false
    },
    setPosition: (x, y) => {
      state.panelBounds = { ...state.panelBounds, x, y }
    },
    ...panelOverrides,
  }
  const clipboard = {
    writeText: (value) => state.clipboardWrites.push(['writeText', value]),
    write: (value) => state.clipboardWrites.push(['write', value]),
  }
  const control = new Control(
    {
      screen: {
        getPrimaryDisplay: () => display,
        getAllDisplays: () => [display],
        getCursorScreenPoint: () => ({ x: state.sample.x, y: state.sample.y }),
      },
      powerMonitor,
      clipboard,
    },
    panel,
    {
      dryRun,
      overlay: (action) => state.overlayEvents.push(action),
      escape: () => {},
      user: () => {},
      fault: () => {},
      displayLost: (msg) => state.displayLost.push(msg),
      ...callbacks,
    },
    () => driver,
    'darwin',
  )
  t.after(() => control.close())
  return { state, control, driver, display, clipboard }
}

test('executionSettings enforces dryRun boolean and disables autonomous/real-input flags', () => {
  const cfg = loadConfig('__missing__.env', {})
  const dry = executionSettings(
    {
      desktop: true,
      mode: 'local',
      dryRun: true,
      moveTakeover: true,
      askPolicy: 'turbo',
      fastClicks: true,
      taskReview: true,
      countdown: true,
    },
    cfg,
    true,
    true,
    { platform: 'darwin', env: {} },
  )
  assert.equal(dry.dryRun, true)
  assert.equal(dry.guide, false)
  assert.equal(dry.desktop, true)
  assert.equal(dry.mode, 'local')
  assert.equal(dry.moveTakeover, false)
  assert.equal(dry.fastDecision, false)
  assert.equal(dry.autoOrdinary, false)
  assert.equal(dry.turbo, false)
  assert.equal(dry.turboAutoSend, false)
  assert.equal(dry.continuous, false)
  assert.equal(dry.prelocate, false)
  assert.equal(dry.fastClicks, false)
  assert.equal(dry.taskReview, false)
  assert.equal(dry.countdown, false)

  const normal = executionSettings({ desktop: true, mode: 'local' }, cfg)
  assert.equal(normal.dryRun, false)

  const applied = applyControlCapabilitiesToSettings(normal, { mode: 'dry-run' })
  assert.equal(applied.dryRun, true)
  assert.equal(applied.guide, false)
  assert.equal(applied.turbo, false)
})

test('Control with dryRun: true opens dry-run driver without requiring macOS Accessibility permission', (t) => {
  let accessibilityChecked = 0
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1200, height: 800 } }
  const overlays = []
  const control = new Control(
    {
      screen: {
        getPrimaryDisplay: () => display,
        getAllDisplays: () => [display],
        getCursorScreenPoint: () => ({ x: 400, y: 400 }),
      },
      systemPreferences: {
        isTrustedAccessibilityClient() {
          accessibilityChecked++
          return false
        },
      },
      powerMonitor: { getSystemIdleState: () => 'active' },
    },
    { getBounds: () => ({ x: 700, y: 10, width: 480, height: 120 }), isFocused: () => false, isDestroyed: () => false },
    {
      dryRun: true,
      overlay: (a) => overlays.push(a),
      escape: () => {},
      user: () => {},
      fault: () => {},
    },
    undefined,
    'darwin',
  )
  t.after(() => control.close())
  assert.equal(accessibilityChecked, 0)
  assert.equal(control.capabilities.mode, 'dry-run')
  assert.equal(control.capabilities.pointerInject, false)
  assert.equal(control.capabilities.keyboardInject, false)
  assert.equal(control.capabilities.windowActivation, false)
  assert.throws(() => control.driver.wheel(200), /预演模式下禁止真实系统输入/)
  assert.throws(() => control.driver.key('enter'), /预演模式下禁止真实系统输入/)
})

test('dryRun: true produces zero driver input, zero clipboard writes, zero openAddress and renders overlay + virtual pointer for all action types', async (t) => {
  const { state, control } = makeHarness(t, { dryRun: true })
  const phases = []
  const session = new Session(
    {
      focusToken: () => state.foreground,
      focusName: () => 'Notes',
      openAddress: async (target) => {
        state.openAddressCalls.push(target)
      },
      previewAnnotation: (a) => state.overlayEvents.push(a),
      perform: (a, cfg, signal, assertFocus, beforePress, verifyAx) =>
        control.perform(a, cfg, signal, assertFocus, beforePress, verifyAx),
      cancel: () => state.overlayEvents.push({ name: 'clearPreview' }),
    },
    (next) => phases.push(next),
  )
  session.config = { ...defaults, desktop: true, mode: 'local', dryRun: true, quick: true }

  const commands = [
    'scroll down a little',
    'scroll up a little',
    'click 450,520',
    'double click 300,400',
    'right click 250,350',
    'drag 200,300 to 600,500',
    'type Hello dry run',
    'press enter',
    'open https://example.com',
    'mark 500,500 Target note',
    'clear marks',
  ]

  for (const cmd of commands) {
    await session.submit(cmd)
    assert.equal(session.state.phase, 'done', `expected done for "${cmd}", got ${session.state.phase}: ${session.state.text}`)
    assert.equal(session.state.dryRun, true, `expected dryRun=true for "${cmd}"`)
    assert.equal(session.state.executed, false, `expected executed=false for "${cmd}"`)
  }

  assert.deepEqual(state.driverCalls, [], 'dryRun must never invoke any native driver input')
  assert.deepEqual(state.clipboardWrites, [], 'dryRun must never write to clipboard')
  assert.deepEqual(state.openAddressCalls, [], 'dryRun must never open external URLs or apps')

  // Verify overlay annotations and blue virtual pointer events were emitted.
  assert(state.overlayEvents.some((e) => e.name === 'pointer' && e.state === 'aim'))
  assert(state.overlayEvents.some((e) => e.name === 'pointer' && e.state === 'click'))
  assert(state.overlayEvents.some((e) => e.name === 'arrow' && e.preview === true))
  assert(state.overlayEvents.some((e) => e.name === 'mark' && e.preview === true && String(e.label).includes('预演')))
  assert(state.overlayEvents.some((e) => e.name === 'clear'))

  // Approval evaluator never blocks dry-run previews with a confirmation prompt.
  const decision = evaluateApproval({ name: 'click', x: 500, y: 500 }, { desktop: true, dryRun: true, askPolicy: 'always' })
  assert.equal(decision.requiresReview, false)
})

test('dryRun respects AbortSignal cancellation and produces zero late actions after stop', async (t) => {
  const { state, control } = makeHarness(t, { dryRun: true })
  const session = new Session(
    {
      perform: (a, cfg, signal) => control.perform(a, cfg, signal),
      cancel: () => state.overlayEvents.push({ name: 'clearPreview' }),
    },
    () => {},
  )
  session.config = { ...defaults, desktop: true, mode: 'local', dryRun: true }

  const pending = session.submit('wait 1500; scroll down a little')
  await new Promise((r) => setTimeout(r, 30))
  const eventsBeforeStop = state.overlayEvents.length
  session.stop()
  await pending
  await new Promise((r) => setTimeout(r, 60))

  assert.equal(session.state.phase, 'idle')
  assert.deepEqual(state.driverCalls, [])
  // Only the cancel clearPreview may be emitted; never the scroll arrow after stop.
  const afterStop = state.overlayEvents.slice(eventsBeforeStop)
  assert.equal(afterStop.some((e) => e.name === 'arrow'), false)
})

test('verifyTargetInArea enforces #143 target window bounds check, avoids panel overlap, and real scroll supports reversible up/down', async (t) => {
  const { state, control } = makeHarness(t, { dryRun: false })
  // Target window inside shared area; panel overlaps top-right.
  const verified = control.verifyTargetInArea()
  assert.equal(verified.ok, true)
  assert.equal(verified.targetId, 42)
  assert.equal(verified.targetName, 'Notes')
  assert(verified.point.x >= 0 && verified.point.x <= 1000)
  assert(verified.point.y >= 0 && verified.point.y <= 1000)

  // Real scroll down and reversible scroll up invoke wheel with zero leftover actions on stop.
  const session = new Session(
    {
      focusToken: () => state.foreground,
      focusName: () => 'Notes',
      perform: (a, cfg, signal, assertFocus, beforePress, verifyAx) =>
        control.perform(a, cfg, signal, assertFocus, beforePress, verifyAx),
      cancel: () => {},
    },
    () => {},
  )
  session.config = { ...defaults, desktop: true, mode: 'local', dryRun: false, speed: 'fast' }
  await session.submitActions([{ name: 'scroll', dy: 200, x: verified.point.x, y: verified.point.y }], '向下滚动一点')
  assert.equal(session.state.phase, 'done')
  await session.submitActions([{ name: 'scroll', dy: -200, x: verified.point.x, y: verified.point.y }], '向上滚动一点')
  assert.equal(session.state.phase, 'done')

  const wheelEvents = state.driverCalls.filter(([kind]) => kind === 'wheel')
  assert.deepEqual(wheelEvents, [
    ['wheel', 200, 0],
    ['wheel', -200, 0],
  ])

  // Move target window outside the shared area -> #143 blocks real execution cleanly.
  state.windowBounds = { x: 1400, y: 100, width: 600, height: 500 }
  assert.throws(() => control.verifyTargetInArea(), new RegExp(TARGET_OUTSIDE_AREA_MESSAGE))
  assert.equal(state.displayLost.length, 1)
})

test('verifyTargetInArea fails closed on windowless foreground apps and falls back to topWindowInArea only when panel is focused', (t) => {
  let topCalls = 0
  let topResult = { ownerPid: 77, bounds: { x: 120, y: 120, width: 640, height: 480 } }
  const { state, control } = makeHarness(t, {
    dryRun: false,
    driver: {
      focusName: (id) => (id === 77 ? 'Browser' : id === 42 ? 'Finder' : ''),
      windowBounds: (id) => (id === 77 ? { x: 120, y: 120, width: 640, height: 480 } : null),
      topWindowInArea: () => {
        topCalls++
        return topResult
      },
    },
  })

  // Foreground external app 42 has no window (bounds === null), panel is NOT focused -> fail closed without topWindowInArea fallback.
  state.panelFocused = false
  state.foreground = 42
  assert.throws(() => control.verifyTargetInArea(), /请先点击共享区域内一个可滚动的普通窗口/)
  assert.equal(topCalls, 0)

  // Panel IS focused and previous target is windowless -> safely falls back to topWindowInArea(this.area).
  state.panelFocused = true
  const resolved = control.verifyTargetInArea()
  assert.equal(topCalls, 1)
  assert.equal(resolved.targetId, 77)
  assert.equal(resolved.targetName, 'Browser')
  assert.deepEqual(resolved.bounds, { x: 120, y: 120, width: 640, height: 480 })
  assert.equal(control.target, 77)

  // Panel IS focused, target is windowless, and topWindowInArea finds no window (empty desktop) -> fail closed.
  control.target = null
  topResult = null
  assert.throws(() => control.verifyTargetInArea(), /请先点击共享区域内一个可滚动的普通窗口/)
})

test('verifyTargetInArea skips points occluded by another app and fails closed when fully occluded', (t) => {
  let occluder = { x: 350, y: 250, width: 300, height: 300 }
  const inRect = (r, p) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height
  const { control } = makeHarness(t, {
    dryRun: false,
    driver: {
      windowOwnerAt: (pt) => (occluder && inRect(occluder, pt) ? 99 : 42),
    },
  })

  // Center of target window (500, 400) is occluded by app 99 -> picks an unoccluded candidate owned by 42.
  const partial = control.verifyTargetInArea()
  assert.equal(partial.targetId, 42)
  assert.equal(inRect(occluder, partial.screenPoint), false)

  // Entire target window occluded by app 99 -> fails closed instead of scrolling app 99.
  occluder = { x: 0, y: 0, width: 1200, height: 800 }
  assert.throws(() => control.verifyTargetInArea(), /目标窗口被其他窗口遮挡/)
})

test('desktop-trial helpers support bilingual deterministic local commands, permission recovery copy, and packaging manifests', () => {
  for (const item of SUPPORTED_LOCAL_COMMANDS) {
    const zhPlan = planLocal(item.zh, null, { voice: false })
    const enPlan = planLocal(item.en, null, { voice: false })
    assert(zhPlan.length >= 2)
    assert(enPlan.length >= 2)
    assert.equal(zhPlan.some((a) => a.name === 'locate'), false)
    assert.equal(enPlan.some((a) => a.name === 'locate'), false)
  }
  assert.equal(trialExampleCommand('scroll-down', false), '向下滚动一点')
  assert.equal(trialExampleCommand('scroll-down', true), 'scroll down a little')
  assert.equal(isPermissionErrorMessage('请在“隐私与安全性 → 辅助功能”中授权当前应用，然后重试'), true)
  assert.equal(isTargetAreaErrorMessage(TARGET_OUTSIDE_AREA_MESSAGE), true)
  assert.match(permissionRecoverySteps('darwin', '', false), /辅助功能/)
  assert.match(permissionRecoverySteps('darwin', '', true), /Accessibility/)
  assert.match(permissionRecoverySteps('win32', '', true), /privilege level/)
  assert.match(permissionRecoverySteps('linux', '', false), /X11/)

  const stageSrc = readFileSync(new URL('../tools/stage-app.mjs', import.meta.url), 'utf8')
  const demoSrc = readFileSync(new URL('../tools/demo.mjs', import.meta.url), 'utf8')
  assert(stageSrc.includes("'desktop-trial.mjs'"))
  assert(demoSrc.includes('desktop-trial'))

  // Sanity check standalone createDryRunDriver refuses every mutating call.
  const dryDriver = createDryRunDriver({}, { bounds: { x: 0, y: 0, width: 800, height: 600 } })
  assert.equal(dryDriver.capabilities.mode, 'dry-run')
  for (const fn of ['activate', 'move', 'button', 'wheel', 'key', 'type']) {
    assert.throws(() => dryDriver[fn](), /预演模式下禁止真实系统输入/)
  }
  dryDriver.close()
})
