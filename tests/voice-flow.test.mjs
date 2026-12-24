import assert from 'node:assert/strict'
import test from 'node:test'
import { createAxContext, isAxClick, modelAction, resolveAxBinding } from '../src/actions.mjs'
import { SpeechTurns } from '../desktop/duplex.mjs'
import {
  awaitingReplacement,
  literalClicks,
  VoiceFlow,
  amendSpeech,
  splitSpeech,
  supportsFlow,
  voiceUnit,
} from '../desktop/voice-flow.mjs'

const deepseek = { incremental: true, speed: 'fast', mode: 'vision', modelSlot: 'deepseek' }
const dual = { ...deepseek, brain: 'dual' }
const two = 'Click Sunset then click Forest'
const three = two + ' then click Inbox'
const click = () => ({ name: 'click', x: 150, y: 300 })
const signal = () => new AbortController().signal

function setup(t, config = deepseek) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const log = { starts: [], stages: [], stops: 0, focus: 1, indexed: false }
  const createFlow = () =>
    new VoiceFlow({
      config,
      start: (text) => log.starts.push(text),
      stop: () => log.stops++,
      stage: (stage) => log.stages.push(stage),
      focus: () => log.focus,
      canLocate: () => log.indexed,
    })
  return { flow: createFlow(), createFlow, log, tick: (ms = 140) => t.mock.timers.tick(ms) }
}

test('continuous AX speech skips speculative landmarks and keeps each reviewed click bound to its frame', async (t) => {
  const { flow, log, tick } = setup(t, { ...deepseek, desktop: true, axTree: true, continuous: true })
  const lookups = []
  flow.prepare = unit => lookups.push(unit)
  flow.update(two)
  tick()
  assert.deepEqual(log.starts, ['Click Sunset'])
  const input = signal()
  let previous
  for (const name of ['Sunset', 'Forest']) {
    await flow.wait(input)
    const ctx = createAxContext({
      observationId: 'frame-' + flow.index,
      windowId: 'window',
      candidates: [{ id: 'c1', name, role: 'button', x: 200, y: 300, width: 80, height: 30 }],
      bindings: { c1: { id: 'c1', windowId: 'window', name, rawRect: { x: 160, y: 285, width: 80, height: 30 } } },
    })
    if (previous) assert.equal(resolveAxBinding(previous, ctx), null)
    const click = modelAction({ name: 'click', target: 'c1' }, null, ctx)
    const [issued] = await flow.issueWhenReady(flow.units[flow.index], [click], input)
    assert.ok(isAxClick(issued))
    assert.equal(issued.review, 'Voice · ' + name)
    assert.equal(resolveAxBinding(issued, ctx).binding.name, name)
    previous = issued
    flow.acknowledge(issued)
    if (!flow.ended) {
      flow.observed(50, input)
      flow.finish(two)
    }
  }
  assert.deepEqual(lookups, [])
  assert.equal(flow.index, 2)
})

test('both native brain modes support incremental speech at fast speed', () => {
  for (const config of [deepseek, dual]) {
    assert.ok(supportsFlow(config))
    for (const extra of [
      { incremental: false },
      { speed: 'normal' },
      { verifyGoal: true },
      { instructions: 'custom' },
    ]) {
      assert.ok(!supportsFlow({ ...config, ...extra }))
    }
  }
  assert.ok(supportsFlow({ ...deepseek, modelSlot: 'primary' }))
  assert.ok(!supportsFlow({ ...deepseek, localOcr: true }))
  assert.ok(!supportsFlow({ ...deepseek, mode: 'live' }))
  assert.ok(!supportsFlow({ ...deepseek, mode: 'local' }))
})

test('split only explicit clauses, leaving a free-form last instruction for the full planner', () => {
  const steps = splitSpeech('点击日落，然后圈出松林，接着向下滚动。')
  assert.deepEqual(
    steps.map((u) => u.gesture),
    ['click', 'mark', 'scroll'],
  )
  assert.equal(steps[2].dy, 460)
  assert.equal(voiceUnit('Please scroll up!').dy, -460)
  const tail = splitSpeech('Click Sunset, and then type The Summit')
  assert.deepEqual(
    tail.map((u) => u.gesture),
    ['click', 'other'],
  )
  assert.equal(tail[1].goal, 'type The Summit')
  assert.equal(splitSpeech(Array(8).fill('click Forest').join(' then ')).length, 8)
  for (const text of [
    null,
    'Click Sunset',
    'Click Sunset then',
    'Click Sunset and click Forest',
    'click "Sunset then click Forest"',
    'Click Sunset then click Forest only if it is safe',
    'Click Sunset then cancel',
    'Click Reset then click Sunset',
    'Type a note then click Sunset',
    '请不要点击日落然后点击松林',
    '点击日落然后别点松林',
    '点击日落，然后点击松林？',
    'Click Sunset\nthen click Forest',
    Array(9).fill('click Forest').join(' then '),
  ])
    assert.equal(splitSpeech(text), null, String(text))
})

test('self-repairs can only replace the final explicit gesture, never silently drop a correction', () => {
  assert.deepEqual(amendSpeech(two + ', actually click Inbox instead.'), {
    text: 'Click Sunset then click Inbox',
    revised: true,
  })
  assert.deepEqual(amendSpeech('点击日落，然后点击松林，改为点击收藏'), {
    text: '点击日落，然后点击收藏',
    revised: true,
  })
  for (const suffix of [' actually', ' actually click', ' correction, mark Inbox']) {
    assert.equal(amendSpeech(two + suffix).pending, true)
  }
  for (const text of [
    'Click Sunset actually cancel',
    'Type a note actually click Forest',
    'Click Sunset actually click Forest actually click Inbox',
  ]) {
    assert.deepEqual(amendSpeech(text), { text })
  }
})

test('application, guide, quick-action and grounding restrictions apply before the endpoint', (t) => {
  const { flow, log } = setup(t, { ...dual, desktop: true, prelocate: true })
  const allowed = (text) => !!flow.canStart(voiceUnit(text))
  assert.equal(allowed('click Inbox'), true)
  assert.equal(allowed('click Alpine'), false)
  log.indexed = true
  assert.equal(allowed('click Alpine'), true)
  flow.config.prelocate = false
  flow.config.localOcr = true
  assert.equal(allowed('mark Inbox'), true)
  assert.equal(allowed('click Alpine'), false)
  assert.equal(allowed('scroll down'), true)
  flow.config.quick = false
  assert.equal(allowed('scroll down'), false)
  flow.config.desktop = false
  assert.equal(allowed('click Inbox'), false)
  assert.equal(allowed('click Sunset'), true)
  flow.config.guide = true
  assert.equal(allowed('click Sunset'), false)
  assert.equal(allowed('mark Sunset'), true)
})

test('a growing tail neither restarts the prefix timer nor submits a second task', async (t) => {
  const { flow, log, tick } = setup(t)
  flow.update('Click Sunset then click')
  tick(100)
  flow.update(two)
  tick(39)
  assert.deepEqual(log.starts, [])
  tick(1)
  await flow.wait(signal())
  assert.equal(flow.ready, 1)
  const [first] = flow.issue(flow.units[0], [click()], { selected: 'sea' })
  flow.acknowledge(first, { selected: 'dusk' })
  const waiting = flow.wait(signal())
  assert.equal(log.stages.at(-1), 'following')
  flow.update(two + ' then c')
  tick(250)
  assert.equal(flow.ready, 1)
  flow.update(two + ' then click Favorite')
  tick()
  await waiting
  const [second] = flow.issue(flow.units[1], [click()], { selected: 'dusk' })
  flow.acknowledge(second, { selected: 'forest' })
  flow.finish(two + ' then click Favorite')
  await flow.wait(signal())
  const [third] = flow.issue(flow.units[2], [click()], { favorite: false })
  assert.throws(() => flow.acknowledge(third, { favorite: false }), /确认目标变化/)
  flow.acknowledge(third, { favorite: true })
  flow.acknowledge(third, { favorite: true })
  assert.equal(flow.index, 3)
  assert.deepEqual(
    flow.completed.map((u) => u.target),
    ['dusk', 'forest', 'star'],
  )
  assert.deepEqual(log.starts, ['Click Sunset'])
})

for (const config of [deepseek, dual]) {
  test((config.brain ?? 'single') + ' excludes a spoken prefix from single-click completion', async (t) => {
    const { flow, log, createFlow, tick } = setup(t, { ...config, desktop: true, prelocate: true })
    log.indexed = true
    flow.update(three)
    tick()
    await flow.wait(signal())
    const [first] = flow.issue(flow.units[0], [click()])
    flow.acknowledge(first)
    assert.equal(flow.confirmedSingle, false)
    flow.finish(three)
    assert.equal(flow.confirmedSingle, false)
    assert.equal(flow.units[flow.index].label, 'Forest')
    const single = createFlow()
    single.finish('Click Sunset')
    assert.equal(single.confirmedSingle, true)
    single.cancel()
    assert.equal(single.confirmedSingle, false)
  })
}

test('a revised first target starts a fresh stability window', (t) => {
  const { flow, log, tick } = setup(t)
  flow.update(two)
  tick(125)
  flow.update('Click Favorite then click Forest')
  tick(139)
  assert.deepEqual(log.starts, [])
  tick(1)
  assert.deepEqual(log.starts, ['Click Favorite'])
})

test('a half-word revision while planning bars the original desktop proposal', async (t) => {
  const { flow, tick, log } = setup(t, { ...deepseek, desktop: true })
  flow.update(two)
  tick()
  await flow.wait(signal())
  const old = flow.units[0]
  flow.update('Click Inbox then c')
  assert.throws(() => flow.issue(old, [click()]), /更改/)
  flow.finish('Click Inbox then click Forest')
  assert.equal(log.stops, 1)
})

test('a revised second step cannot inherit a timer pending behind an acknowledged prefix', async (t) => {
  const { flow, tick } = setup(t, { ...deepseek, desktop: true })
  flow.update(two)
  tick()
  await flow.wait(signal())
  const [first] = flow.issue(flow.units[0], [click()])
  flow.acknowledge(first)
  flow.update(three)
  const stale = flow.units[1]
  tick(20)
  flow.update('Click Sunset then click Search then c')
  tick(150)
  assert.equal(flow.ready, 1)
  assert.throws(() => flow.issue(stale, [click()]), /更改/)
  flow.update('Click Sunset then click Search then click Inbox')
  tick()
  await flow.wait(signal())
  assert.equal(flow.units[flow.index].label, 'Search')
})

test('a self-repair withholds the suffix and keeps the completed prefix exactly once', async (t) => {
  const { flow, tick, log } = setup(t)
  flow.update(two)
  tick()
  await flow.wait(signal())
  const [first] = flow.issue(flow.units[0], [click()], { selected: 'sea' })
  flow.acknowledge(first, { selected: 'dusk' })
  const waiting = flow.wait(signal())
  flow.update(two + ' actually')
  tick(200)
  assert.equal(log.stages.at(-1), 'revising')
  assert.equal(flow.ready, 1)
  flow.finish(two + ' actually click Favorite')
  await waiting
  assert.equal(flow.finalText, 'Click Sunset then click Favorite')
  assert.equal(flow.units[flow.index].target, 'star')
  assert.equal(log.starts.length, 1)
  assert.equal(log.stops, 0)
})

test('negation and conditional revisions revoke unapproved actions even mid-word', async (t) => {
  const { createFlow, tick } = setup(t)
  for (const suffix of [
    ", I didn't mean to do either",
    ' but only when I say go',
    ' actually, no',
    ' actually',
    ' 先等我',
    ' 等到我说可以',
  ]) {
    const flow = createFlow()
    flow.update(two)
    tick()
    await flow.wait(signal())
    flow.issue(flow.units[0], [click()])
    flow.update(two + suffix)
    assert.equal(flow.closed, true, suffix)
  }
})

test('a quick endpoint cannot rebind an unstarted scroll to a second window', async (t) => {
  const { flow, log, tick } = setup(t, { ...deepseek, desktop: true })
  const text = 'Scroll down then click Inbox'
  flow.update(text)
  tick(50)
  log.focus++
  flow.finish(text)
  assert.ok(flow.closed)
  assert.equal(log.stops, 1)
  await assert.rejects(flow.wait(signal()), /更改/)
})

test('a clipped button freezes the tail and never legitimizes a real condition', async (t) => {
  const { createFlow, tick } = setup(t)
  for (const suffix of ['ton then click Inbox', ' only when I say go']) {
    const flow = createFlow()
    flow.update(two)
    tick()
    await flow.wait(signal())
    const [step] = flow.issue(flow.units[0], [click()])
    flow.acknowledge(step)
    flow.update(two + ' but')
    tick(400)
    assert.equal(flow.ready, 1)
    assert.equal(flow.closed, false)
    flow.update(two + ' but' + suffix)
    tick()
    assert.equal(flow.closed, suffix.includes('only'))
    assert.equal(flow.ready, flow.closed ? 1 : 2)
  }
})

test('a Mandarin repair split at the marker keeps the original turn and replaces only the tail', (t) => {
  const { createFlow, tick, log } = setup(t)
  const submitted = []
  let expired = 0
  const turns = new SpeechTurns({
    createFlow,
    prepare: () => ({ partial() {}, cancel() {}, seal() {} }),
    preview: { cancel() {} },
    takeover() {},
    transcript() {},
    timing() {},
    stop() {},
    submit: () => submitted.push(turns.current.flow.finalText),
    incomplete: () => expired++,
  })
  const base = '点击日落，然后点击松林，'
  for (const marker of ['改为', '改成', '换成', '换为']) {
    const turn = turns.begin()
    turns.local(base + marker + '。', true)
    tick(800)
    assert.equal(turn.committed, false)
    turns.local('点击收藏', true)
    assert.equal(turns.current, turn)
    assert.equal(turn.flow.sequence, true)
  }
  assert.deepEqual(submitted, Array(4).fill('点击日落，然后点击收藏'))
  turns.local(base + '改为', true)
  tick(1200)
  assert.equal(expired, 1)
  turns.local(base + '改成', true)
  turns.local('停止', true)
  assert.equal(turns.current, null)
  turns.local(base + '改为', true)
  turns.local('向下滚动', true)
  assert.equal(turns.current.flow.closed, true)
  assert.equal(submitted.length, 4)
  assert.deepEqual(log.starts, [])
})

test('a dangling correction cannot turn into a fallback submission at the endpoint', (t) => {
  const { flow, tick, log } = setup(t)
  flow.update(two)
  flow.finish(two + ' actually')
  tick()
  assert.equal(flow.closed, true)
  assert.equal(log.stops, 1)
  assert.deepEqual(log.starts, [])
})

test('a single desktop step admits one matching action and keeps explicit review', async (t) => {
  const { flow, tick } = setup(t, { ...deepseek, desktop: true })
  flow.update(two)
  const unit = flow.units[0]
  assert.throws(() => flow.issue(unit, [click()]), /更改/)
  tick()
  await flow.wait(signal())
  for (const batch of [
    [],
    [{ name: 'type', text: 'x' }],
    [click(), click()],
    [click(), { name: 'done' }, { name: 'done' }],
  ]) {
    assert.throws(() => flow.issue(unit, batch), /无法确认/)
  }
  const proposal = flow.issue(unit, [click(), { name: 'done' }])
  assert.equal(proposal.length, 1)
  assert.match(proposal[0].review, /Sunset/)
  assert.throws(() => flow.issue(unit, [click()]), /更改/)
  assert.throws(() => flow.acknowledge({ name: 'mark' }), /确认目标变化/)
  assert.equal(flow.index, 0)
})

test('focus changes invalidate pending starts and prevent a ready prefix from planning', async (t) => {
  const { flow, createFlow, log, tick } = setup(t, { ...deepseek, desktop: true })
  flow.update(two)
  log.focus++
  tick()
  assert.equal(flow.closed, true)
  assert.deepEqual(log.starts, [])
  const next = createFlow()
  next.update(two)
  tick()
  log.focus++
  await assert.rejects(next.wait(signal()), /更改/)
})

test('cancellation and abort release a waiting controller without issuing an action', async (t) => {
  const { flow, createFlow, tick, log } = setup(t)
  flow.update(two)
  const waiting = flow.wait(signal())
  flow.cancel()
  await assert.rejects(waiting, /更改/)
  tick()
  assert.deepEqual(log.starts, [])
  const next = createFlow()
  const controller = new AbortController()
  const pending = next.wait(controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  next.cancel()
  await assert.rejects(next.wait(signal()), /更改/)
})

function segmentedTurn(t, classify) {
  const { createFlow, tick, log } = setup(t, { ...deepseek, desktop: true, fastDecision: !!classify })
  const turns = new SpeechTurns({
    createFlow,
    classify,
    prepare: () => ({ partial() {}, cancel() {}, seal() {} }),
    preview: { cancel() {} },
    takeover() {},
    transcript() {},
    timing() {},
    stop() {},
    submit() {},
  })
  return { turns, tick, log, turn: turns.begin() }
}

test('an incomplete endpoint retires a superseded prefix before its debounce fires', (t) => {
  const { turns, tick, log, turn } = segmentedTurn(t)
  turns.local(two, false)
  tick(139)
  turns.local('Click Forest then', true)
  tick(200)
  assert.deepEqual(log.starts, [])
  turns.local('click Inbox', false)
  tick(140)
  assert.deepEqual(log.starts, ['Click Forest'])
  turns.local('click Inbox', true)
  assert.equal(turn.flow.finalText, 'Click Forest then click Inbox')
})

test('a late partial verdict cannot restart the prefix while waiting for another segment', async (t) => {
  const verdict = Promise.withResolvers()
  const { turns, tick, log } = segmentedTurn(t, () => () => verdict.promise)
  turns.local(two, false)
  turns.local('Click Forest then', true)
  verdict.resolve('start')
  await verdict.promise
  tick(200)
  assert.deepEqual(log.starts, [])
  turns.local('click Inbox', false)
  await verdict.promise
  tick(140)
  assert.deepEqual(log.starts, ['Click Forest'])
  turns.reset()
})

test('an incomplete endpoint blocks a pending action until the prefix is confirmed', async (t) => {
  const { turns, tick, turn } = segmentedTurn(t)
  turns.local(two, false)
  tick(140)
  const flow = turn.flow
  await flow.wait(signal())
  turns.local('Click Forest then', true)
  const pending = flow.issueWhenReady(flow.units[0], [click()], signal())
  await Promise.resolve()
  assert.ok(!flow.issued)
  turns.local('click Inbox', true)
  await assert.rejects(pending, /更改/)
  assert.ok(!flow.issued)
})

test('a matching continuation releases the pending action once, with review intact', async (t) => {
  const { turns, tick, turn } = segmentedTurn(t)
  turns.local(two, false)
  tick(140)
  const flow = turn.flow
  await flow.wait(signal())
  turns.local('Click Sunset then', true)
  const pending = flow.issueWhenReady(flow.units[0], [click()], signal())
  tick(900)
  assert.ok(!flow.issued)
  turns.local('click Inbox', true)
  const [action] = await pending
  assert.ok(action.review)
  assert.equal(flow.finalText, 'Click Sunset then click Inbox')
  assert.throws(() => flow.issue(flow.units[0], [click()]), /更改/)
})

test('timing out an incomplete endpoint rejects a pending action', async (t) => {
  const { turns, tick, turn } = segmentedTurn(t)
  turns.local(two, false)
  tick(140)
  const flow = turn.flow
  await flow.wait(signal())
  turns.local('Click Sunset then', true)
  const pending = flow.issueWhenReady(flow.units[0], [click()], signal())
  tick(1200)
  await assert.rejects(pending, /更改/)
  assert.ok(!flow.issued)
})

test('speech ownership yields exactly one submission whether the endpoint or timer wins', (t) => {
  const { createFlow, tick, log } = setup(t)
  const submissions = []
  const turns = new SpeechTurns({
    createFlow,
    prepare: () => ({ partial() {}, cancel() {}, seal() {} }),
    preview: { cancel() {} },
    takeover() {},
    transcript() {},
    timing() {},
    stop() {},
    submit: (text) => submissions.push(text),
  })
  const before = turns.begin()
  turns.partial(two, before)
  tick(139)
  turns.finish(before, two)
  turns.finish(before, two)
  tick()
  assert.deepEqual(submissions, [two])
  assert.deepEqual(log.starts, [])
  const old = turns.begin()
  turns.partial(two, old)
  const current = turns.begin()
  turns.partial(two, current)
  tick()
  turns.finish(old, two)
  turns.finish(current, two)
  turns.finish(current, two)
  turns.reset()
  assert.deepEqual(submissions, [two])
  assert.deepEqual(log.starts, ['Click Sunset'])
  assert.equal(old.flow.closed, true)
  assert.equal(current.flow.closed, true)
})

test('a connector allows only one read ahead and only a matching first step can consume it', async (t) => {
  const { createFlow, log, tick } = setup(t, { ...dual, desktop: true, continuous: true })
  for (const change of ['none', 'label', 'image', 'focus', 'withdraw']) {
    const flow = createFlow()
    const calls = []
    flow.prepare = (u, s) => {
      calls.push({ u, s })
      return { hash: 'one' }
    }
    flow.update('Click Reports')
    flow.update('Click Reports then')
    flow.update('Click Reports then cli')
    tick()
    assert.equal(calls.length, 1)
    assert.equal(flow.started, false)
    if (change === 'withdraw') flow.update('Click Reports then stop')
    if (change === 'label') flow.update('Click Details then')
    if (change === 'focus') log.focus++
    const claimed = flow.claim(calls[0].u, change === 'image' ? 'two' : 'one')
    assert.equal(!!claimed, change === 'none', change)
    assert.equal(calls[0].s.aborted, change !== 'none')
    assert(!flow.claim(calls[0].u, 'one'))
    flow.cancel()
    assert(calls[0].s.aborted)
  }
  assert.deepEqual(log.starts, [])
})

test('both brain modes can submit unfamiliar labels before the endpoint, never before a following verb', async (t) => {
  const { createFlow, tick } = setup(t, { ...deepseek, continuous: true, desktop: true })
  for (const brain of ['single', 'dual']) {
    const flow = createFlow()
    flow.config.brain = brain
    flow.update('点击归档箱，然后')
    tick()
    assert(!flow.started)
    flow.update('点击归档箱，然后点击')
    tick()
    assert(flow.started && !flow.ended)
    await flow.wait(signal())
    const [a] = flow.issue(flow.units[0], [click()])
    assert.match(a.review, /归档箱/)
    flow.update('点击归档箱，然后停止')
    assert(flow.closed)
  }
})

test('a partial word during approval blocks dispatch until disambiguated or cancelled', async (t) => {
  const { createFlow, tick } = setup(t, { ...dual, desktop: true, continuous: true })
  for (const suffix of ['ton', ' only after I say go']) {
    const flow = createFlow()
    flow.update(two)
    tick()
    await flow.wait(signal())
    flow.issue(flow.units[0], [click()])
    flow.update(two + ' but')
    assert.equal(flow.hold, true)
    const release = flow.wait(signal(), true)
    flow.update(two + ' but' + suffix)
    if (suffix === 'ton') await release
    else await assert.rejects(release, /更改/)
  }
})

test('a stale visual proposal only retires the pending clause of a spoken sequence', async (t) => {
  const { flow } = setup(t, { ...dual, desktop: true })
  flow.finish(two)
  flow.issue(flow.units[0], [click()])
  flow.acknowledge(click())
  const second = flow.units[1]
  flow.issue(second, [click()])
  const inflight = (flow.inflight = new AbortController())
  flow.discardProposal()
  assert(inflight.signal.aborted)
  assert.equal(flow.index, 1)
  assert.deepEqual(flow.completed, [flow.units[0]])
  assert(!flow.closed)
  await flow.wait(signal())
  const fresh = { ...click(), x: 810 }
  assert.equal(flow.issue(second, [fresh])[0].x, 810)
  flow.acknowledge(fresh)
  assert.deepEqual(flow.completed, flow.units)
})

test('literal navigation is limited to complete, low-risk explicit click clauses', () => {
  const config = { ...dual, desktop: true, fastDecision: true }
  const steps = (goal, overrides) => literalClicks({ goal, config, history: [], ...overrides })
  const request = 'Click Reports then click Details'
  assert.deepEqual(
    steps(request).map((u) => u.label),
    ['Reports', 'Details'],
  )
  assert.equal(steps('点击日落')[0].label, '日落')
  for (const goal of [
    'Click Pay',
    'Click Reset',
    'Click Password',
    'Click Agree',
    '点击永久销毁',
    'Click Discard',
    'Click Empty trash',
    'Click Reports if visible',
    'Click Reports then type a memo',
    'Click Reports then scroll down',
    'Click Reports actually click Inbox',
    { originalRequest: request, revisions: ['Open Settings'] },
  ])
    assert.equal(steps(goal), undefined)
  for (const overrides of [
    { voice: true },
    { flow: {} },
    { history: [{ name: 'type' }] },
    ...[
      { guide: true },
      { quick: false },
      { fastDecision: false },
      { modelSlot: 'chat' },
      { instructions: 'custom' },
    ].map((change) => ({ config: { ...config, ...change } })),
  ])
    assert.equal(steps(request, overrides), undefined)
})

test('an in-flight location waits for the end-of-speech verdict and cannot outlive its clause', async (t) => {
  const { flow, tick } = setup(t, { ...dual, desktop: true, fastDecision: true })
  flow.update(two)
  tick()
  await flow.wait(signal())
  const first = flow.units[0]
  flow.freeze()
  flow.hold = true
  const pending = flow.issueWhenReady(first, [click()], signal())
  assert(!flow.issued)
  flow.finish(two)
  assert.equal((await pending)[0].name, 'click')
  flow.acknowledge(click())
  await assert.rejects(flow.issueWhenReady(first, [click()], signal()), /更改/)
})

test('a repaired label ending in a partial "but" waits for "button" without losing the delivered prefix', async (t) => {
  const { flow, tick, log } = setup(t, { ...dual, desktop: true, fastDecision: true, continuous: true })
  const base = 'Click on the active button, then click on the all button'
  flow.update(base)
  tick()
  await flow.wait(signal())
  flow.issue(flow.units[0], [click()])
  flow.acknowledge(click())
  const following = flow.wait(signal())
  const correction = base + ' actually click on the completed'
  for (const text of [
    base + ' actually',
    correction,
    correction + ' but',
    correction + ' button',
    correction + ' button inste',
    correction + ' button instead',
  ]) {
    flow.update(text)
    tick()
    assert(!flow.closed)
    assert(flow.ready <= 1)
  }
  flow.finish(correction + ' button instead')
  await following
  assert.equal(log.stops, 0)
  assert.deepEqual(
    flow.completed.map((u) => u.label),
    ['active'],
  )
  assert.equal(flow.units[flow.index].label, 'completed')
})

test('a slow earlier proposal waits for a final correction to the unissued suffix', async (t) => {
  const { createFlow, tick } = setup(t, { ...dual, desktop: true, fastDecision: true, continuous: true })
  for (const final of [two + ' actually click Favorite', two, two + ' actually', 'Click Sky then click Favorite']) {
    const flow = createFlow()
    flow.update(two)
    tick()
    await flow.wait(signal())
    flow.issue(flow.units[0], [click()])
    flow.update(two + ' actually')
    assert.ok(flow.hold)
    const pending = flow.wait(signal(), true)
    flow.update(two + ' actually click Favorite but')
    assert.ok(!flow.closed)
    flow.update(two + ' actually click Favorite')
    assert.ok(flow.hold)
    flow.finish(final)
    if (final.includes('actually click Favorite')) {
      await pending
      assert.equal(flow.units[1].target, 'star')
      assert.equal(flow.issued.target, 'dusk')
    } else await assert.rejects(pending, /已更改/)
  }
})

test('focus read errors reject the flow cleanly without throwing uncaught timer exceptions', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let shouldThrow = false
  let stops = 0
  const starts = []
  const makeFlow = () =>
    new VoiceFlow({
      config: { ...deepseek, continuous: true, desktop: true },
      start: (text) => starts.push(text),
      stop: () => stops++,
      stage: () => {},
      focus: () => {
        if (shouldThrow) throw Error('window disappeared')
        return 1
      },
      canLocate: () => false,
    })

  const timerFlow = makeFlow()
  timerFlow.update(two)
  shouldThrow = true
  t.mock.timers.tick(140)
  assert.equal(timerFlow.closed, true)
  assert.deepEqual(starts, [])

  shouldThrow = false
  const finishFlow = makeFlow()
  finishFlow.update(two)
  shouldThrow = true
  finishFlow.finish(two)
  assert.equal(finishFlow.closed, true)
  assert.equal(stops, 1)
})

test('missing focus cannot start a prefix even if the next read also has no window', (t) => {
  const { log, tick, createFlow } = setup(t)
  for (const token of [null, false, undefined, '   ', Infinity]) {
    log.focus = token
    const flow = createFlow()
    flow.update(two)
    tick()
    assert.ok(flow.closed)
  }
  assert.deepEqual(log.starts, [])
})

test('losing a zero-valued focus token invalidates a pending lookup and blocks a planned click', async (t) => {
  const { log, tick, createFlow } = setup(t, { ...deepseek, desktop: true, continuous: true })
  log.focus = 0
  const flow = createFlow()
  let lookup
  flow.prepare = (_unit, signal) => {
    lookup = signal
    return { hash: 'frame' }
  }
  flow.update(two)
  tick()
  await flow.wait(signal())
  const first = flow.units[0]
  flow.focus = () => {
    throw Error('window disappeared')
  }
  assert.equal(flow.claim(first, 'frame'), undefined)
  assert.ok(lookup.aborted)
  await assert.rejects(flow.issueWhenReady(first, [click()], signal()), /更改/)
  assert.ok(!flow.issued)
})

test('bilingual correction cues await a replacement target and preserve only the revised target', (t) => {
  for (const text of [
    'Click Sunset, actually',
    two + ' actually',
    two + ' actually click',
    two + ' correction, mark',
    '点击日落，改为',
    '点击日落，然后点击森林，换成点击',
    '点击日落，不对',
    '点击日落，然后点击森林，不对，换成',
  ]) {
    assert.equal(awaitingReplacement(text), true, text)
  }
  for (const text of [
    'Click Sunset, actually, no',
    'Click Sunset, actually cancel',
    'Click Sunset, actually click Favorite',
    'Click Sunset, actually Active',
    'Click Sunset, actually open Settings',
    'Click Sunset, actually type hello',
    '点击日落，不对，先别点',
    '点击日落，不对，点击收藏',
    '点击日落，不对，打开设置',
    '点击日落，改成收藏',
    '点击日落，然后点击森林，不对，换成点击收藏',
  ]) {
    assert.equal(awaitingReplacement(text), false, text)
  }

  assert.deepEqual(amendSpeech('点击日落，不对，点击收藏'), { text: '点击收藏', revised: true })
  assert.deepEqual(amendSpeech('点击日落，不对。点击收藏'), { text: '点击收藏', revised: true })
  assert.deepEqual(amendSpeech('点击日落，不对。换成点击收藏'), { text: '点击收藏', revised: true })
  assert.deepEqual(amendSpeech('点击日落，然后点击森林，不对，换成点击收藏'), {
    text: '点击日落，然后点击收藏',
    revised: true,
  })
  assert.deepEqual(amendSpeech('Click Sunset, actually click Favorite'), {
    text: 'click Favorite',
    revised: true,
  })
  assert.deepEqual(amendSpeech('Click Sunset, actually. Click Favorite'), {
    text: 'Click Favorite',
    revised: true,
  })
  assert.equal(amendSpeech('点击日落，然后点击森林，不对。').pending, true)
  for (const suffix of ['open Settings', 'type hello', 'Delete', 'Save', 'if available'])
    assert.equal(amendSpeech('Click Sunset, actually ' + suffix).pending, true, suffix)
  assert.equal(voiceUnit('Select Completed'), null)
})

test('pauses after English and Chinese correction cues wait for the replacement, keep only the revised target, and cancel on stop or timeout', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [pauseText, followUp, expected] of [
    [two + ', actually', 'click Favorite', 'Click Sunset then click Favorite'],
    [two + ', actually click', 'Favorite', 'Click Sunset then click Favorite'],
    [two + ', actually', 'Active', 'Click Sunset then click Active'],
    ['Select Completed, actually', 'Active', 'Select Active'],
    ['Select Completed … actually,', 'Active.', 'Select Active'],
    ['Click Completed, actually', 'Active', 'Click Active'],
    ['选择已完成，不对', '进行中', '选择进行中'],
    ['点击已完成，改成', '进行中', '点击进行中'],
    ['点击已完成，不对。', '进行中', '点击进行中'],
    ['Click Sunset, actually', 'click Favorite', 'click Favorite'],
    ['点击日落，然后点击森林，不对', '点击收藏', '点击日落，然后点击收藏'],
    ['点击日落，不对', '换成点击收藏', '点击收藏'],
  ]) {
    const submissions = []
    let incomplete = 0
    const turns = new SpeechTurns({
      preview: { partial() {}, cancel() {} },
      takeover() {},
      transcript() {},
      timing() {},
      prepare: () => ({ partial() {}, seal() {}, cancel() {} }),
      createFlow: () =>
        new VoiceFlow({
          config: deepseek,
          start() {},
          stop() {},
          stage() {},
          focus: () => 1,
        }),
      incomplete: () => incomplete++,
      submit: (text) => submissions.push(text),
      stop() {},
    })
    turns.local(pauseText, true)
    assert.equal(submissions.length, 0)
    assert.ok(turns.current)
    t.mock.timers.tick(800)
    assert.equal(incomplete, 0)
    turns.local(followUp, true)
    assert.deepEqual(submissions, [expected])
    assert.equal(incomplete, 0)
  }

  // Complete free-form replacements do not stall for 1.2s: without VoiceFlow they submit
  // to the normal planner, and with VoiceFlow an incompatible repair fails closed immediately.
  for (const [pauseText, followUp, expected] of [
    ['Click Sunset, actually', 'open Settings', 'Click Sunset, actually open Settings'],
    ['点击日落，不对', '打开设置', '点击日落，不对 打开设置'],
  ]) {
    const submissions = []
    let incomplete = 0
    const plannerTurns = new SpeechTurns({
      preview: { partial() {}, cancel() {} },
      takeover() {},
      transcript() {},
      timing() {},
      prepare: () => ({ partial() {}, seal() {}, cancel() {} }),
      incomplete: () => incomplete++,
      submit: (text) => submissions.push(text),
      stop() {},
    })
    plannerTurns.local(pauseText, true)
    assert.equal(submissions.length, 0)
    plannerTurns.local(followUp, true)
    assert.deepEqual(submissions, [expected])
    t.mock.timers.tick(1200)
    assert.equal(incomplete, 0)

    const flowSubmissions = []
    let flowStops = 0
    let flowIncomplete = 0
    let flow
    const flowTurns = new SpeechTurns({
      preview: { partial() {}, cancel() {} },
      takeover() {},
      transcript() {},
      timing() {},
      prepare: () => ({ partial() {}, seal() {}, cancel() {} }),
      createFlow: () =>
        (flow = new VoiceFlow({
          config: deepseek,
          start() {},
          stop: () => flowStops++,
          stage() {},
          focus: () => 1,
        })),
      incomplete: () => flowIncomplete++,
      submit: (text) => flowSubmissions.push(text),
      stop: () => flowStops++,
    })
    flowTurns.local(pauseText, true)
    flowTurns.local(followUp, true)
    assert.equal(flow.closed, true)
    assert.equal(flowStops, 1)
    assert.deepEqual(flowSubmissions, [])
    t.mock.timers.tick(1200)
    assert.equal(flowIncomplete, 0)
  }

  // Timeout cancels the pending target cleanly.
  for (const pauseText of [two + ', actually', '点击日落，不对']) {
    const submissions = []
    let incomplete = 0
    let flow
    const turns = new SpeechTurns({
      preview: { partial() {}, cancel() {} },
      takeover() {},
      transcript() {},
      timing() {},
      prepare: () => ({ partial() {}, seal() {}, cancel() {} }),
      createFlow: () =>
        (flow = new VoiceFlow({
          config: deepseek,
          start() {},
          stop() {},
          stage() {},
          focus: () => 1,
        })),
      incomplete: () => incomplete++,
      submit: (text) => submissions.push(text),
      stop() {},
    })
    turns.local(pauseText, true)
    t.mock.timers.tick(1200)
    assert.equal(incomplete, 1)
    assert.equal(flow.closed, true)
    assert.equal(turns.current, null)
    assert.deepEqual(submissions, [])
  }

  // Stop / cancellation during the wait cancels immediately.
  for (const cancelWord of ['stop', '取消', 'nevermind', '算了', 'no']) {
    const events = []
    let flow
    const turns = new SpeechTurns({
      preview: { partial() {}, cancel() {} },
      takeover() {},
      transcript() {},
      timing() {},
      prepare: () => ({ partial() {}, seal() {}, cancel() {} }),
      createFlow: () =>
        (flow = new VoiceFlow({
          config: deepseek,
          start() {},
          stop() {},
          stage() {},
          focus: () => 1,
        })),
      submit: (text) => events.push(['submit', text]),
      stop: () => events.push(['stop']),
    })
    turns.local('Click Sunset, actually', true)
    turns.local(cancelWord, true)
    assert.equal(flow.closed, true)
    assert.equal(turns.current, null)
    assert.deepEqual(events, [['stop']])
    t.mock.timers.tick(1200)
    assert.deepEqual(events, [['stop']])
  }
})

test('amendSpeech prioritizes explicit Mandarin correction markers over initial 改成/换成 theme verbs', () => {
  assert.deepEqual(amendSpeech('把配色改成日落，不对，改成森林'), {
    text: '把配色改成森林',
    revised: true,
  })
  assert.deepEqual(amendSpeech('把颜色换成日落，不对，换成森林'), {
    text: '把颜色换成森林',
    revised: true,
  })
  assert.deepEqual(amendSpeech('把配色改成日落，不对，点击森林'), {
    text: '点击森林',
    revised: true,
  })
  assert.equal(awaitingReplacement('把配色改成日落，不对'), true)
  assert.equal(awaitingReplacement('把配色改成日落，不对，改成'), true)
  assert.equal(awaitingReplacement('把配色改成日落，不对，算了'), false)
  // Standalone theme commands without a correction marker remain unrevised.
  assert.deepEqual(amendSpeech('把配色改成日落'), { text: '把配色改成日落' })
  // Cancelled theme commands are never revised.
  assert.deepEqual(amendSpeech('把配色改成日落，不对，算了'), { text: '把配色改成日落，不对，算了' })
})
