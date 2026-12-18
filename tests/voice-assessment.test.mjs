import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { speechEvidence, SpeechTurns } from '../desktop/duplex.mjs'
import { VoiceFlow } from '../desktop/voice-flow.mjs'

const two = 'Click Sunset then click Forest'

function setup(t, { desktop = true, prepare } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const decisions = []
  const starts = []
  const submissions = []
  const draftPartials = []
  const turns = new SpeechTurns({
    timing() {},
    transcript() {},
    preview: { cancel() {} },
    prepare: () => ({ cancel() {}, partial: (text) => draftPartials.push(text), seal() {} }),
    classify: () => (text, final, signal, _activity, readPartial) => {
      // Resolve even aborted calls to check late replies from a slow provider.
      const { promise, resolve } = Promise.withResolvers()
      decisions.push({ text, final, signal, resolve, readPartial })
      return promise
    },
    createFlow: () =>
      new VoiceFlow({
        config: { desktop, continuous: true, brain: 'dual', fastDecision: true },
        prepare,
        focus: () => 'editor',
        stage() {},
        start: (goal) => starts.push(goal),
        stop: () => starts.push('stopped'),
      }),
    submit: (text, route) => submissions.push([text, route]),
  })
  const turn = turns.begin()
  return {
    turns,
    decisions,
    starts,
    submissions,
    draftPartials,
    flow: turn.flow,
    partial: (text) => turns.partial(text, turn),
    finish: (text) => turns.finish(turn, text),
    tick: (ms) => t.mock.timers.tick(ms),
  }
}

test('one dual assessment survives a growing tail, then starts the stable first step before the endpoint', async (t) => {
  const { partial, finish, tick, decisions, starts, submissions, flow } = setup(t)
  partial('Click Sunset then')
  partial('Click Sunset then c')
  partial('Click Sunset then click')
  assert.equal(decisions.length, 1)
  assert.match(decisions[0].text, /^Click Sunset\b/)
  assert.equal(decisions[0].signal.aborted, false)
  tick(500)
  assert.deepEqual(starts, [])
  decisions[0].resolve('start')
  await flush()
  tick(100)
  partial(two)
  tick(39)
  assert.deepEqual(starts, [])
  tick(1)
  assert.deepEqual(starts, ['Click Sunset'])
  assert.equal(decisions.length, 1)
  assert.equal(flow.ready, 1)
  assert.equal(flow.ended, false)
  const [click] = flow.issue(flow.units[0], [{ name: 'click', x: 200, y: 300 }])
  assert.ok(click.review)
  flow.acknowledge(click)
  const pending = finish(two)
  assert.equal(flow.hold, true)
  assert.equal(decisions[1].text, two)
  assert.equal(decisions[1].final, true)
  decisions[1].resolve('start')
  await pending
  assert.equal(flow.ready, 2)
  assert.equal(flow.hold, false)
  assert.equal(flow.units[1].label, 'Forest')
  assert.deepEqual(submissions, [])
})

test('a different first target invalidates both an in-flight decision and a pending stability timer', async (t) => {
  const { partial, tick, decisions, starts } = setup(t)
  partial(two)
  partial('Click Inbox then click Forest')
  assert.equal(decisions[0].signal.aborted, true)
  decisions[0].resolve('start')
  await flush()
  tick(200)
  assert.deepEqual(starts, [])
  decisions[1].resolve('start')
  await flush()
  tick(130)
  partial('Click Help then click Forest')
  tick(200)
  assert.deepEqual(starts, [])
  assert.deepEqual(decisions.map((d) => d.text.split(' then')[0]), ['Click Sunset', 'Click Inbox', 'Click Help'])
  decisions[2].resolve('start')
  await flush()
  tick(139)
  assert.deepEqual(starts, [])
  tick(1)
  assert.deepEqual(starts, ['Click Help'])
})

test('a spoken correction aborts the first decision and a late start cannot revive it', async (t) => {
  const { partial, finish, tick, decisions, starts, submissions } = setup(t)
  partial('点击日落，然后点击松林')
  partial('改口，先别点')
  assert.equal(decisions[0].signal.aborted, true)
  decisions[0].resolve('start')
  await flush()
  tick(500)
  await finish('停止')
  assert.deepEqual(starts, [])
  assert.deepEqual(submissions, [['停止', 'stop']])
  assert.equal(decisions.length, 1)
})

test('a positive decision still needs the next verb and cannot override a new restriction', async (t) => {
  const { partial, tick, decisions, starts } = setup(t)
  partial('Click Sunset then')
  decisions[0].resolve('start')
  await flush()
  tick(300)
  assert.deepEqual(starts, [])
  partial(two)
  tick(130)
  partial(two + ' only if the file is ready')
  decisions.at(-1).resolve('start')
  await flush()
  tick(300)
  assert.deepEqual(starts, [])
})

test('background speech cannot start an accepted-looking clause or trigger a duplicate assessment', async (t) => {
  const { partial, finish, tick, decisions, starts, submissions } = setup(t)
  partial('Click Sunset then click')
  decisions[0].resolve('background')
  await flush()
  partial(two)
  tick(500)
  assert.deepEqual(starts, [])
  assert.equal(decisions.length, 1)
  const pending = finish(two)
  decisions[1].resolve('background')
  await pending
  assert.deepEqual(starts, [])
  assert.deepEqual(submissions, [])
})

test('a final transcript freezes an accepted prefix until its own decision resolves', async (t) => {
  const { partial, finish, tick, decisions, starts, submissions } = setup(t)
  partial(two)
  decisions[0].resolve('start')
  await flush()
  tick(135)
  const pending = finish(two)
  tick(300)
  assert.deepEqual(starts, [])
  decisions[1].resolve('unknown')
  await pending
  assert.deepEqual(submissions, [[two, 'unknown']])
  assert.deepEqual(starts, [])
})

test('a standalone click becoming a prefix reuses its decision and exposes the growing transcript', async (t) => {
  const { partial, decisions, starts, tick } = setup(t)
  partial('Click Sunset')
  partial('Click Sunset then')
  partial(two)
  assert.equal(decisions.length, 1)
  const { text, final, readPartial } = decisions[0]
  const evidence = speechEvidence({ text, final, fullText: readPartial() })
  assert.equal(evidence.speech.transcript, 'Click Sunset')
  assert.match(evidence.visible_context, /Click Sunset then click Forest/)
  decisions[0].resolve('start')
  await flush()
  tick(140)
  assert.deepEqual(starts, ['Click Sunset'])
})

test('a late addressee invalidates an accepted prefix, lookup and timer before a reviewed click', async (t) => {
  const lookups = []
  const { partial, finish, decisions, starts, tick } = setup(t, {
    prepare: (_unit, signal) => {
      lookups.push(signal)
      return { hash: 'test' }
    },
  })
  partial(two)
  decisions[0].resolve('start')
  await flush()
  assert.equal(lookups.length, 1)
  tick(130)
  const addressedElsewhere = two + ', John'
  partial(addressedElsewhere)
  assert.equal(lookups[0].aborted, true)
  assert.equal(decisions[1].text, addressedElsewhere)
  decisions[1].resolve('start')
  await flush()
  tick(250)
  assert.deepEqual(starts, [])
  const pending = finish(addressedElsewhere)
  assert.equal(decisions[2].text, addressedElsewhere)
  decisions[2].resolve('background')
  await pending
  assert.deepEqual(starts, [])
})

test('an already running prefix is held if a later partial names another listener', async (t) => {
  const { partial, finish, decisions, flow, tick, starts } = setup(t)
  partial(two)
  decisions[0].resolve('start')
  await flush()
  tick(140)
  assert.equal(flow.started, true)
  partial(two + ', John')
  assert.equal(flow.hold, true)
  assert.equal(flow.ready, 0)
  const pending = finish(two + ', John')
  decisions[1].resolve('background')
  await pending
  assert.deepEqual(starts, ['Click Sunset', 'stopped'])
  assert.equal(flow.closed, true)
})

test('dual partials never release a scroll or mark, even after a reviewed first clause', async (t) => {
  const { partial, decisions, starts, tick, flow } = setup(t)
  for (const text of ['Scroll down then click Help, John', 'Scroll down then click Help', 'Mark Help then click Sunset']) {
    partial(text)
    assert.equal(decisions.at(-1).text, text)
    decisions.at(-1).resolve('start')
    await flush()
    tick(140)
    assert.deepEqual(starts, [])
  }
  partial('Click Sunset then scroll down then click Help')
  decisions.at(-1).resolve('start')
  await flush()
  tick(140)
  assert.deepEqual(starts, ['Click Sunset'])
  assert.equal(flow.ready, 1)
  const [first] = flow.issue(flow.units[0], [{ name: 'click', x: 200, y: 300 }])
  flow.acknowledge(first)
  assert.throws(() => flow.issue(flow.units[1], [{ name: 'scroll', dy: 460 }]), /更改/)
})

test('a dual canvas click without human review waits for final assessment', async (t) => {
  const { partial, finish, decisions, starts, submissions, tick } = setup(t, { desktop: false })
  partial(two)
  assert.equal(decisions[0].text, two)
  decisions[0].resolve('start')
  await flush()
  tick(500)
  assert.deepEqual(starts, [])
  const pending = finish(two)
  decisions[1].resolve('start')
  await pending
  assert.deepEqual(submissions, [[two, undefined]])
})

test('unfinished and self-correction partial fragments skip remote assessment without spending budget', async (t) => {
  const { partial, finish, decisions, draftPartials, submissions } = setup(t)
  for (const fragment of ['Click', 'Click on the', '请点击']) {
    partial(fragment)
    await flush()
  }
  assert.equal(decisions.length, 0)

  partial('Click Sunset')
  assert.equal(decisions.length, 1)
  decisions[0].resolve('start')
  await flush()
  assert.deepEqual(draftPartials, ['Click Sunset'])

  // Entering self-correction aborts/clears acceptance without firing a wasted partial request.
  partial('Click Sunset, actually')
  await flush()
  assert.equal(decisions.length, 1)

  const pending = finish('Click Sunset, actually click Forest')
  assert.equal(decisions.length, 2)
  assert.equal(decisions[1].final, true)
  decisions[1].resolve('start')
  await pending
  assert.deepEqual(submissions, [['click Forest', undefined]])
})

test('a single-step partial start still re-evaluates when later words add another addressee or restriction', async (t) => {
  const { partial, finish, decisions, draftPartials, starts, submissions } = setup(t)
  partial('Click Sunset')
  assert.equal(decisions.length, 1)
  decisions[0].resolve('start')
  await flush()
  assert.deepEqual(draftPartials, ['Click Sunset'])

  // Adding an addressee must revoke the earlier partial acceptance and re-check instead of trusting prefix growth.
  partial('Click Sunset, John')
  assert.equal(decisions.length, 2)
  assert.equal(decisions[1].text, 'Click Sunset, John')
  assert.deepEqual(draftPartials, ['Click Sunset'])
  decisions[1].resolve('background')
  await flush()
  assert.deepEqual(draftPartials, ['Click Sunset'])

  const pending = finish('Click Sunset, John')
  assert.equal(decisions.length, 3)
  assert.equal(decisions[2].final, true)
  decisions[2].resolve('background')
  await pending
  assert.deepEqual(starts, [])
  assert.deepEqual(submissions, [])
})

test('an initial background filler does not block later command assessment in the same turn, while chatter stays capped', async (t) => {
  const { turns, partial, finish, tick, decisions, starts, submissions } = setup(t)
  partial('Hey')
  assert.equal(decisions.length, 1)
  decisions[0].resolve('background')
  await flush()

  // Recognizer continues into an actionable multi-step command in the same turn.
  partial(two)
  assert.equal(decisions.length, 2)
  assert.equal(decisions[1].text, 'Click Sunset')
  decisions[1].resolve('start')
  await flush()
  tick(140)
  assert.deepEqual(starts, ['Click Sunset'])
  const pending = finish(two)
  decisions[2].resolve('start')
  await pending
  assert.deepEqual(submissions, [])

  // Long background conversation in a new turn is bounded to at most 4 settled partial calls.
  turns.reset()
  for (const text of [
    'Hey Sam',
    'Hey Sam can you',
    'Hey Sam can you pass',
    'Hey Sam can you pass me',
    'Hey Sam can you pass me the water',
    'Hey Sam can you pass me the water bottle',
  ]) {
    const before = decisions.length
    turns.local(text, false)
    if (decisions.length > before) {
      decisions.at(-1).resolve('background')
      await flush()
    }
  }
  assert.equal(decisions.length, 7)
  const bgFinal = turns.local('Hey Sam can you pass me the water bottle', true)
  assert.equal(decisions.length, 8)
  assert.equal(decisions[7].final, true)
  decisions[7].resolve('background')
  await bgFinal
  assert.deepEqual(submissions, [])
})

test('settled partial decisions are capped at 4 per turn, aborted partials do not count, and budget resets across turns', async (t) => {
  const { turns, decisions, submissions } = setup(t)
  turns.reset()
  // Rapid unsettled partials that abort in-flight decisions must not consume the settled budget.
  turns.local('Open alpha', false)
  turns.local('Open beta', false)
  assert.equal(decisions[0].signal.aborted, true)
  decisions[0].resolve('unknown')
  await flush()
  decisions[1].resolve('unknown')
  await flush()

  const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven']
  for (let i = 0; i < words.length; i++) {
    const before = decisions.length
    turns.local('Open ' + words.slice(0, i + 1).join(' '), false)
    if (decisions.length > before) {
      decisions.at(-1).resolve('unknown')
      await flush()
    }
  }
  // 1 aborted + 4 settled partial decisions = 5 partial invocations total.
  assert.equal(decisions.length, 5)

  const full = 'Open ' + words.join(' ')
  const finalTurn1 = turns.local(full, true)
  assert.equal(decisions.length, 6)
  assert.equal(decisions[5].final, true)
  decisions[5].resolve('start')
  await finalTurn1
  assert.deepEqual(submissions, [[full, undefined]])

  // A subsequent turn gets a fresh partial decision budget.
  turns.local('Open Inbox', false)
  assert.equal(decisions.length, 7)
  assert.equal(decisions[6].final, false)
  decisions[6].resolve('unknown')
  await flush()

  // Reset also clears the per-turn budget cleanly.
  turns.reset()
  turns.local('Open Settings', false)
  assert.equal(decisions.length, 8)
  assert.equal(decisions[7].final, false)
  decisions[7].resolve('start')
  await flush()
})

test('self-correction and immediate stop commands remain intact after partial assessment or budget cap', async (t) => {
  const { turns, decisions, submissions } = setup(t)
  turns.reset()

  // Split Mandarin self-correction after a partial start still submits only the revised target.
  turns.local('点击日落', false)
  assert.equal(decisions.length, 1)
  decisions[0].resolve('start')
  await flush()
  turns.local('点击日落，不对', true)
  assert.deepEqual(submissions, [])
  turns.local('点击收藏', false)
  assert.equal(decisions.length, 2)
  decisions[1].resolve('start')
  await flush()
  const revisedFinal = turns.local('点击收藏', true)
  assert.equal(decisions.length, 3)
  assert.equal(decisions[2].final, true)
  decisions[2].resolve('start')
  await revisedFinal
  assert.deepEqual(submissions, [['点击收藏', undefined]])

  // Immediate stop after exhausting the partial budget still stops immediately without remote calls.
  for (let i = 1; i <= 6; i++) {
    const before = decisions.length
    turns.local('Open item ' + i, false)
    if (decisions.length > before) {
      decisions.at(-1).resolve('unknown')
      await flush()
    }
  }
  const afterCap = decisions.length
  assert.equal(afterCap, 7)
  turns.local('stop', false)
  await turns.local('stop', true)
  assert.equal(decisions.length, afterCap)
  assert.deepEqual(submissions.at(-1), ['stop', 'stop'])
})

test('budget exhaustion still freezes a stale accepted prefix when a later partial invalidates it', async (t) => {
  const lookups = []
  const { partial, finish, decisions, starts, submissions, tick } = setup(t, {
    prepare: (_unit, signal) => {
      lookups.push(signal)
      return { hash: 'test' }
    },
  })
  for (const text of ['Alpha', 'Beta', 'Gamma']) {
    partial(text)
    decisions.at(-1).resolve('unknown')
    await flush()
  }
  partial(two)
  assert.equal(decisions.length, 4)
  decisions[3].resolve('start')
  await flush()
  assert.equal(lookups.length, 1)
  tick(130)
  const addressedElsewhere = two + ', John'
  partial(addressedElsewhere)
  assert.equal(lookups[0].aborted, true)
  assert.equal(decisions.length, 4)
  tick(300)
  assert.deepEqual(starts, [])
  const pending = finish(addressedElsewhere)
  assert.equal(decisions.length, 5)
  assert.equal(decisions[4].final, true)
  decisions[4].resolve('background')
  await pending
  assert.deepEqual(starts, [])
  assert.deepEqual(submissions, [])
})
