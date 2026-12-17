import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { Control } from '../desktop/control.mjs'
import { createMacAxReader } from '../desktop/ax-macos.mjs'
import { makeFakeAxApi } from '../tools/ax-test-helpers.mjs'
import { Session, defaults } from '../src/session.mjs'
import { createAxContext, modelAction, observedLabel, ocrTarget, toPoint } from '../src/actions.mjs'

function harness(t, overrides = {}) {
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1000, height: 1000 } }
  const state = {
    sample: { x: 200, y: 200, esc: false, typing: false, buttons: 0 },
    foreground: 10,
    panelBounds: { x: 400, y: 10, width: 200, height: 80 },
    panelFocused: false,
    events: [],
    escapes: 0,
    takes: [],
    closed: 0,
    activated: [],
  }
  const driver = {
    sample: () => ({ ...state.sample }),
    foreground: () => state.foreground,
    activate: (id) => state.activated.push(id),
    move: (pos) => {
      state.sample = { ...state.sample, x: pos.x, y: pos.y }
      state.events.push(['move', pos.x, pos.y])
    },
    button: (which, down, pos, count) => state.events.push(['button', which, down, pos.x, pos.y, count]),
    wheel: (dy) => state.events.push(['wheel', dy]),
    key: (name) => state.events.push(['key', name]),
    type: async (text) => state.events.push(['type', text]),
    close: () => state.closed++,
    ...overrides.driver,
  }
  const panel = {
    getBounds: () => state.panelBounds,
    isFocused: () => state.panelFocused,
    blur: () => {
      state.panelFocused = false
    },
    ...overrides.panel,
  }
  const control = new Control(
    { screen: { getPrimaryDisplay: () => display } },
    panel,
    {
      overlay: (a) => state.events.push(['overlay', a]),
      escape: () => state.escapes++,
      user: (info) => state.takes.push(info),
      fault: (msg) => state.events.push(['fault', msg]),
      ...overrides.callbacks,
    },
    () => driver,
    overrides.os,
  )
  t.after(() => control.close())
  return { state, control, driver }
}

test('Control closes the driver if constructor sampling fails or release throws on close', () => {
  let closed = 0
  assert.throws(
    () =>
      new Control(
        {
          screen: {
            getPrimaryDisplay: () => ({
              id: 1,
              scaleFactor: 1,
              bounds: { x: 0, y: 0, width: 1000, height: 1000 },
            }),
          },
        },
        { getBounds: () => ({ x: 0, y: 0, width: 10, height: 10 }), isFocused: () => false },
        { fault() {} },
        () => ({
          sample() {
            throw Error('sample boom')
          },
          close() {
            closed++
          },
        }),
      ),
    /sample boom/,
  )
  assert.equal(closed, 1)

  let closed2 = 0
  const ctrl = new Control(
    {
      screen: {
        getPrimaryDisplay: () => ({
          id: 1,
          scaleFactor: 1,
          bounds: { x: 0, y: 0, width: 1000, height: 1000 },
        }),
      },
    },
    { getBounds: () => ({ x: 0, y: 0, width: 10, height: 10 }), isFocused: () => false },
    { fault() {} },
    () => ({
      sample: () => ({ x: 0, y: 0, esc: false, typing: false, buttons: 0 }),
      foreground: () => 1,
      button() {
        throw Error('release boom')
      },
      close() {
        closed2++
      },
    }),
  )
  ctrl.held = { button: 'left', count: 1 }
  assert.throws(() => ctrl.close(), /release boom/)
  assert.equal(closed2, 1)
})

test('Control enforces panel occlusion, region bounds, guide mode, and restores focus for keys', async (t) => {
  const { state, control } = harness(t)
  await assert.rejects(
    control.perform(
      { name: 'click', x: 500, y: 50 },
      { guide: false, speed: 'fast' },
      new AbortController().signal,
    ),
    /遮挡/,
  )
  await assert.rejects(
    control.perform(
      { name: 'click', x: 500, y: 500 },
      { guide: true, speed: 'fast' },
      new AbortController().signal,
    ),
    /仅标注/,
  )
  await control.perform(
    { name: 'mark', x: 500, y: 500 },
    { guide: true, speed: 'fast' },
    new AbortController().signal,
  )
  assert.equal(state.events[0][0], 'overlay')

  state.panelFocused = true
  await control.perform(
    { name: 'key', key: 'enter' },
    { guide: false, speed: 'fast' },
    new AbortController().signal,
  )
  assert.deepEqual(state.activated, [10])
  assert.deepEqual(state.events.at(-1), ['key', 'enter'])
})

test('Control observes physical mouse button pressed during doubleClick inter-click gap', async (t) => {
  const { state, control } = harness(t)
  let clicks = 0
  const origButton = control.driver.button
  control.driver.button = (which, down, pos, count) => {
    origButton(which, down, pos, count)
    if (!down && ++clicks === 1) state.sample.buttons = 1
  }
  await assert.rejects(
    control.perform(
      { name: 'doubleClick', x: 300, y: 300 },
      { guide: false, speed: 'fast' },
      new AbortController().signal,
    ),
    /松开鼠标/,
  )
  assert.equal(state.events.filter((e) => e[0] === 'button' && e[2] === true).length, 1)
})

test('a double click stops if the pointer enters a protected field between presses', async (t) => {
  const { state, control } = harness(t)
  const button = control.driver.button
  control.driver.button = (which, down, pos, count) => {
    button(which, down, pos, count)
    if (!down) state.sample.x++
  }
  await assert.rejects(
    control.perform(
      { name: 'doubleClick', x: 300, y: 300 },
      { speed: 'fast' },
      new AbortController().signal,
      undefined,
      undefined,
      { checkProtected: (p) => p.x >= 301 },
    ),
    /受保护区域/,
  )
  assert.deepEqual(state.events.filter(([kind]) => kind === 'button').map((e) => e[2]), [true, false])
})

test('Control.restore activates target before blurring panel on win32', async (t) => {
  const calls = []
  const { state, control } = harness(t, {
    os: 'win32',
    driver: {
      activate(id) {
        assert.equal(state.panelFocused, true)
        calls.push(['activate', id])
        state.foreground = id
      },
    },
    panel: {
      blur() {
        calls.push(['blur'])
        state.panelFocused = false
      },
    },
  })
  state.panelFocused = true
  state.foreground = null
  await control.restore(new AbortController().signal)
  assert.deepEqual(calls, [['activate', 10], ['blur']])

  // When SetForegroundWindow synchronously deactivates the panel, skip redundant blur().
  const syncCalls = []
  const sync = harness(t, {
    os: 'win32',
    driver: {
      activate(id) {
        assert.equal(sync.state.panelFocused, true)
        syncCalls.push(['activate', id])
        sync.state.panelFocused = false
        sync.state.foreground = id
      },
    },
    panel: {
      blur() {
        syncCalls.push(['blur'])
        sync.state.panelFocused = false
      },
    },
  })
  sync.state.panelFocused = true
  sync.state.foreground = null
  await sync.control.restore(new AbortController().signal)
  assert.deepEqual(syncCalls, [['activate', 10]])
})

test('Control.restore preserves blur-before-activate order on non-win32 platforms', async (t) => {
  for (const os of ['darwin', 'linux']) {
    const calls = []
    const { state, control } = harness(t, {
      os,
      driver: {
        activate(id) {
          assert.equal(state.panelFocused, false)
          calls.push(['activate', id])
          state.foreground = id
        },
      },
      panel: {
        blur() {
          calls.push(['blur'])
          state.panelFocused = false
        },
      },
    })
    state.panelFocused = true
    state.foreground = null
    await control.restore(new AbortController().signal)
    assert.deepEqual(calls, [['blur'], ['activate', 10]])
  }
})

test('Control.restore handles unfocused panel, missing target, and activation failure safely', async (t) => {
  const calls = []
  const { state, control } = harness(t, {
    os: 'win32',
    driver: {
      activate(id) {
        calls.push(['activate', id])
      },
    },
    panel: {
      blur() {
        calls.push(['blur'])
        state.panelFocused = false
      },
    },
  })

  // Unfocused/hidden panel returns immediately without touching target, blur, or activate.
  state.panelFocused = false
  control.target = null
  await control.restore(new AbortController().signal)
  assert.deepEqual(calls, [])

  // Focused panel with missing target rejects before blur or activate.
  state.panelFocused = true
  await assert.rejects(control.restore(new AbortController().signal), /请先切换到需要操作的窗口/)
  assert.deepEqual(calls, [])
  assert.equal(state.panelFocused, true)

  // Activation failure on win32 propagates without blurring the panel.
  const failCalls = []
  const failing = harness(t, {
    os: 'win32',
    driver: {
      activate(id) {
        failCalls.push(['activate', id])
        throw Error('无法确认目标窗口，已取消输入')
      },
    },
    panel: {
      blur() {
        failCalls.push(['blur'])
        failing.state.panelFocused = false
      },
    },
  })
  failing.state.panelFocused = true
  await assert.rejects(failing.control.restore(new AbortController().signal), /无法确认目标窗口/)
  assert.deepEqual(failCalls, [['activate', 10]])
  assert.equal(failing.state.panelFocused, true)

  // Foreground mismatch after activation rejects cleanly.
  const mismatch = harness(t, {
    os: 'win32',
    driver: {
      activate() {
        mismatch.state.foreground = 99
      },
    },
  })
  mismatch.state.panelFocused = true
  await assert.rejects(mismatch.control.restore(new AbortController().signal), /无法确认目标窗口/)
})

test('E2E Session -> PlanningTurn -> Control -> macOS AX hitTest -> driver.button: approved Profile Save delivers 1 press+release and 0 keys, all vetoes deliver 0 presses', async (t) => {
  // Non-zero viewport origin and odd dimensions to verify area offset + rounding end-to-end.
  const display = { id: 7, scaleFactor: 2, bounds: { x: 100, y: 50, width: 1001, height: 501 } }

  function runScenario(mode) {
    const timeline = []
    const driverState = {
      sample: { x: 150, y: 120, esc: false, typing: false, buttons: 0 },
      foreground: 42,
      panelBounds: { x: 900, y: 60, width: 180, height: 60 },
      panelFocused: false,
      presses: 0,
      releases: 0,
      keys: 0,
    }

    // Build Window A (with Profile row -> Save button) and side-by-side Window B (same PID 42).
    let focusedWinId = 'win-A'
    const nodes = new Map([
      ['app', { AXRole: 'AXApplication', children: ['win-A', 'win-B'] }],
      [
        'win-A',
        {
          AXRole: 'AXWindow',
          AXTitle: 'Window A',
          cgWinId: 101,
          rect: { x: 120, y: 70, width: 420, height: 400 },
          children: ['row-profile', 'row-billing'],
        },
      ],
      [
        'win-B',
        {
          AXRole: 'AXWindow',
          AXTitle: 'Window B',
          cgWinId: 202,
          rect: { x: 560, y: 70, width: 420, height: 400 },
          children: [],
        },
      ],
      [
        'row-profile',
        {
          AXRole: 'AXRow',
          AXTitle: 'Profile',
          AXEnabled: true,
          parent: 'win-A',
          window: 'win-A',
          rect: { x: 200, y: 190, width: 220, height: 50 },
          children: ['btn-save'],
        },
      ],
      [
        'btn-save',
        {
          AXRole: 'AXButton',
          AXTitle: 'Save',
          AXIdentifier: 'profile-save-btn',
          AXEnabled: true,
          parent: 'row-profile',
          window: 'win-A',
          rect: { x: 300, y: 200, width: 80, height: 30 }, // center (340, 215)
        },
      ],
      [
        'row-billing',
        {
          AXRole: 'AXRow',
          AXTitle: 'Billing',
          AXEnabled: true,
          parent: 'win-A',
          window: 'win-A',
          rect: { x: 200, y: 310, width: 220, height: 50 },
          children: ['btn-save-billing'],
        },
      ],
      [
        'btn-save-billing',
        {
          AXRole: 'AXButton',
          AXTitle: 'Save',
          AXIdentifier: 'billing-save-btn',
          AXEnabled: true,
          parent: 'row-billing',
          window: 'win-A',
          rect: { x: 300, y: 320, width: 80, height: 30 },
        },
      ],
    ])
    const hitMap = new Map([['340,215', 'btn-save']])
    const fakeAx = makeFakeAxApi({
      trusted: true,
      pid: 42,
      windows: [
        { id: 101, pid: 42, layer: 0, alpha: 1, rect: { x: 120, y: 70, width: 420, height: 400 } },
        { id: 202, pid: 42, layer: 0, alpha: 1, rect: { x: 560, y: 70, width: 420, height: 400 } },
      ],
      nodes,
      rootId: 'win-A',
      hitMap,
      onRead(id, attr) {
        if (id === 'app' && attr === 'AXFocusedWindow' && focusedWinId !== 'win-A') {
          return { err: 0, kind: 'element', ref: { id: focusedWinId, token: Symbol(focusedWinId) } }
        }
      },
    })
    const reader = createMacAxReader(fakeAx)
    const collected = reader.snapshot({
      pid: 42,
      area: display.bounds,
      panels: [driverState.panelBounds],
      excludePid: 999,
    })
    assert.equal(collected.ok, true)
    const obs = collected.observation
    const saveCandidate = obs.candidates.find((c) => c.name === 'Save' && c.context === 'Profile')
    assert.ok(saveCandidate)
    const expectedScreenPt = toPoint(saveCandidate, display.bounds)

    const hitGate = Promise.withResolvers()
    const hitEntered = Promise.withResolvers()
    const streamTail = Promise.withResolvers()
    let streamNotify = null
    let streamCtx = null
    let planningTask
    let reviewId = null
    let buttonDownEntered = Promise.withResolvers()
    let hitTestPointSeen = null
    let driftOnNextSample = false

    const driver = {
      sample() {
        if (driftOnNextSample) {
          driftOnNextSample = false
          driverState.sample = { ...driverState.sample, x: driverState.sample.x + 1 }
          timeline.push('finalSample:drift+1px')
        } else if (timeline.includes('hitTest:done') && !timeline.includes('finalSample')) {
          timeline.push('finalSample')
        }
        return { ...driverState.sample }
      },
      foreground: () => driverState.foreground,
      activate() {},
      move(pos) {
        driverState.sample = { ...driverState.sample, x: pos.x, y: pos.y }
        timeline.push('move')
      },
      button(which, down, pos, count) {
        if (down) {
          driverState.presses++
          timeline.push(`button:${which}:down`)
          buttonDownEntered.resolve()
        } else {
          driverState.releases++
          timeline.push(`button:${which}:up`)
        }
      },
      wheel() {},
      key() {
        driverState.keys++
      },
      type() {
        driverState.keys++
      },
      close() {},
    }

    const panel = {
      getBounds: () => driverState.panelBounds,
      isFocused: () => driverState.panelFocused,
      blur() {
        driverState.panelFocused = false
      },
    }

    let session
    const control = new Control(
      { screen: { getPrimaryDisplay: () => display } },
      panel,
      {
        overlay() {},
        escape() {
          session.stop('esc')
        },
        user() {
          session.takeOver('user')
        },
        fault() {},
      },
      () => driver,
      'darwin',
    )
    t.after(() => control.close())

    session = new Session(
      {
        focusToken: () => (panel.isFocused() ? control.target : control.driver.foreground()),
        plan(task, signal) {
          task.observe({ hash: 'h-' + task.rounds })
          task.recordEvidence({ frame: task.rounds })
          if (task.rounds > 1) return [{ name: 'done', text: 'Done' }]
          streamCtx = task.recordObservation({
            observationId: 'obs-e2e-' + mode,
            windowId: obs.windowId,
            scope: obs.scope,
            candidates: obs.candidates,
            bindings: obs.bindings,
            protectedRects: obs.protectedRects,
          })
          planningTask = task
          return task.streamActions((notify) => {
            streamNotify = (item, idx) => notify(item, idx)
            return streamTail.promise
          }, signal)
        },
        preview() {
          timeline.push('preview')
        },
        clearPreview() {
          timeline.push('clearPreview')
        },
        recheck() {
          timeline.push('recheck')
        },
        async hitTest(req) {
          hitTestPointSeen = { ...req.point }
          timeline.push('hitTest:start')
          if (mode === 'hover-popup') {
            nodes.set('btn-popup', {
              AXRole: 'AXButton',
              AXTitle: 'Delete',
              AXIdentifier: 'hover-delete-btn',
              AXEnabled: true,
              parent: 'win-A',
              window: 'win-A',
              rect: { x: 300, y: 200, width: 80, height: 30 },
            })
            hitMap.set(`${req.point.x},${req.point.y}`, 'btn-popup')
          } else if (mode === 'window-switch') {
            // Same-PID switch to Window B while panel is focused so focusToken still reports 42!
            driverState.panelFocused = true
            focusedWinId = 'win-B'
          } else if (mode === 'moving-panel') {
            driverState.panelBounds = { x: req.point.x - 10, y: req.point.y - 10, width: 100, height: 60 }
          } else if (mode === 'partial-panel') {
            // The right edge of Save is covered, but its centre (340, 215) is clear.
            driverState.panelBounds = { x: 350, y: 202, width: 90, height: 40 }
          } else if (mode === 'resized-area') {
            control.area = { ...control.area, width: control.area.width - 1 }
          } else if (mode === 'late-hit-after-stop' || mode === 'takeover-during-hit') {
            hitEntered.resolve()
            await hitGate.promise
          }
          const res = reader.hitTest({
            binding: req.binding,
            point: req.point,
            area: req.area,
            panels: req.panels,
            excludePid: 999,
          })
          if (mode === 'drift-1px') driftOnNextSample = true
          timeline.push('hitTest:done')
          return res
        },
        perform(a, cfg, signal, assertFocus, beforePress, verifyAx) {
          const wrappedBefore = async () => {
            timeline.push('beforePress')
            if (beforePress) await beforePress()
          }
          return control.perform(a, cfg, signal, assertFocus, wrappedBefore, verifyAx)
        },
      },
      (state) => {
        if (state.phase === 'review') reviewId = state.id
      },
    )
    session.config = { ...defaults, mode: 'vision', desktop: true, speed: 'fast', quick: false, countdown: false }

    const run = session.submit('Click Save in Profile row of Window A')
    return {
      session,
      run,
      driverState,
      timeline,
      expectedScreenPt,
      saveCandidate,
      streamTail,
      getStreamNotify: () => streamNotify,
      getStreamCtx: () => streamCtx,
      getPlanningTask: () => planningTask,
      getReviewId: () => reviewId,
      getHitPoint: () => hitTestPointSeen,
      hitEntered,
      hitGate,
      buttonDownEntered,
    }
  }

  // 1. Success path: exact ordering + exactly 1 press, 1 release, 0 keys.
  {
    const s = runScenario('success')
    await flush()
    const fullBatch = [
      modelAction({ name: 'click', target: s.saveCandidate.id }, null, s.getStreamCtx()),
      { name: 'key', key: 'primary+a' },
      { name: 'type', text: 'must-not-run' },
      { name: 'done', text: 'early' },
    ]
    s.getStreamNotify()(fullBatch[0], 0)
    await flush()
    assert.ok(s.getReviewId() != null)
    s.timeline.push('approve')
    s.session.review(s.getReviewId(), true)
    await flush()
    assert.equal(s.driverState.presses, 0)
    s.timeline.push('turnFinish')
    s.getStreamNotify()(fullBatch[1], 1)
    s.getStreamNotify()(fullBatch[2], 2)
    s.getStreamNotify()(fullBatch[3], 3)
    s.streamTail.resolve(fullBatch)
    await s.run
    assert.equal(s.session.state.phase, 'done', s.session.state.text)
    assert.equal(s.driverState.presses, 1)
    assert.equal(s.driverState.releases, 1)
    assert.equal(s.driverState.keys, 0)
    assert.deepEqual(s.getHitPoint(), s.expectedScreenPt)
    assert.deepEqual(s.timeline, [
      'preview',
      'approve',
      'turnFinish',
      'clearPreview',
      'recheck',
      'move',
      'beforePress',
      'hitTest:start',
      'hitTest:done',
      'finalSample',
      'button:left:down',
      'button:left:up',
    ])
  }

  // 2. All pre-press veto & cancellation scenarios -> 0 presses, 0 releases, 0 keys.
  for (const mode of [
    'hover-popup',
    'window-switch',
    'moving-panel',
    'partial-panel',
    'resized-area',
    'panel-during-review',
    'replaced-frame',
    'replaced-evidence',
    'drift-1px',
    'late-hit-after-stop',
    'takeover-during-hit',
    'stop-before-finish',
  ]) {
    const s = runScenario(mode)
    await flush()
    const clickItem = modelAction({ name: 'click', target: s.saveCandidate.id }, null, s.getStreamCtx())
    s.getStreamNotify()(clickItem, 0)
    await flush()
    if (mode === 'stop-before-finish') {
      s.session.stop('cancel')
      s.streamTail.resolve([clickItem])
      await s.run
    } else {
      if (mode === 'panel-during-review') s.driverState.panelBounds.x++
      s.session.review(s.getReviewId(), true)
      if (mode === 'replaced-frame') s.getPlanningTask().observe({ hash: 'new-frame' })
      if (mode === 'replaced-evidence') s.getPlanningTask().recordEvidence({ frame: 2 })
      s.streamTail.resolve([clickItem])
      if (mode === 'late-hit-after-stop') {
        await s.hitEntered.promise
        s.session.stop('stop')
        // Session must abort promptly via untilAbort even before hitTest resolves; then late resolution is ignored.
        await s.run
        s.hitGate.resolve()
        await flush()
      } else if (mode === 'takeover-during-hit') {
        await s.hitEntered.promise
        s.session.takeOver('takeover')
        await s.run
        s.hitGate.resolve()
        await flush()
      } else {
        await s.run
      }
    }
    assert.equal(s.driverState.presses, 0, mode)
    if (mode === 'panel-during-review') assert.ok(!s.timeline.includes('move'))
    assert.equal(s.driverState.releases, 0, mode)
    assert.equal(s.driverState.keys, 0, mode)
  }

  // 3. Abort AFTER mouse-down during button hold -> paired release in finally, no second press.
  {
    const s = runScenario('abort-after-down')
    await flush()
    const clickItem = modelAction({ name: 'click', target: s.saveCandidate.id }, null, s.getStreamCtx())
    s.getStreamNotify()(clickItem, 0)
    await flush()
    s.session.review(s.getReviewId(), true)
    s.streamTail.resolve([clickItem])
    await s.buttonDownEntered.promise
    s.session.stop('abort-while-held')
    await s.run
    assert.equal(s.driverState.presses, 1)
    assert.equal(s.driverState.releases, 1)
    assert.equal(s.driverState.keys, 0)
  }
})

test('Control.perform runs verifyOcrClick before AX hitTest and cancels unconfirmed pure-coordinate clicks landing in protectedRects', async (t) => {
  // 1. OCR check runs before AX hitTest when both apply.
  const order = []
  const ctx = createAxContext({
    observationId: 'obs-ocr-ax',
    windowId: 'pid:10:win:1',
    scope: { area: { x: 0, y: 0, width: 1000, height: 1000 } },
    candidates: [{ id: 'c1', role: 'button', name: 'Save', x: 300, y: 300, width: 80, height: 30 }],
    bindings: { c1: { id: 'c1', windowId: 'pid:10:win:1', rawRect: { x: 260, y: 285, width: 80, height: 30 } } },
    protectedRects: [],
  })
  const axClick = modelAction({ name: 'click', target: 'c1' }, null, ctx)
  axClick[ocrTarget] = 'Save'
  const { state, control } = harness(t, {
    callbacks: {
      async locate() {
        order.push('ocr')
        return { name: 'click', x: 300, y: 300 }
      },
    },
  })
  await control.perform(
    axClick,
    { guide: false, speed: 'fast' },
    new AbortController().signal,
    () => {},
    async () => {
      order.push('beforePress')
    },
    {
      binding: ctx.bindingFor('c1'),
      assertBinding() {},
      async hitTest() {
        order.push('hitTest')
        return { ok: true, matched: true }
      },
    },
  )
  assert.deepEqual(order, ['beforePress', 'ocr', 'hitTest'])
  assert.equal(state.events.filter((e) => e[0] === 'button' && e[2] === true).length, 1)

  // 2. Pure-coordinate click landing inside protectedRects after move is cancelled with 0 presses.
  const prot = harness(t)
  await assert.rejects(
    prot.control.perform(
      { name: 'click', x: 300, y: 300 },
      { guide: false, speed: 'fast' },
      new AbortController().signal,
      () => {},
      undefined,
      { checkProtected: (pt) => pt.x >= 290 && pt.x <= 310 && pt.y >= 290 && pt.y <= 310 },
    ),
    /受保护区域/,
  )
  assert.equal(prot.state.events.filter((e) => e[0] === 'button').length, 0)
})

test('Control.perform skips verifyOcrClick for advisory observedLabel clicks', async (t) => {
  let locateCalls = 0
  const { state, control } = harness(t, {
    callbacks: {
      async locate() {
        locateCalls++
        return { name: 'click', x: 300, y: 300 }
      },
    },
  })
  await control.perform(
    { name: 'click', x: 315, y: 300, [observedLabel]: 'Save' },
    { guide: false, speed: 'fast' },
    new AbortController().signal,
  )
  assert.equal(locateCalls, 0)
  assert.equal(state.events.filter((e) => e[0] === 'button' && e[2] === true).length, 1)
})
