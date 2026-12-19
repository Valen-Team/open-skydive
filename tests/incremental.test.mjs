import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { IncrementalPlan, VoiceOnset, speechRoute } from '../desktop/incremental.mjs'
import { SpeechTurns } from '../desktop/duplex.mjs'
import { Session, defaults } from '../src/session.mjs'
import { ocrTarget } from '../src/actions.mjs'

const box = { x: 230, y: 520, width: 110, height: 60, text: 'Save' }
const scene = { id: 'original', labels: [box] }
const click = { name: 'click', x: box.x, y: box.y }
const settings = {
  ...defaults,
  incremental: true,
  mode: 'vision',
  modelSlot: 'primary',
  desktop: true,
  fastClicks: true,
  localOcr: true,
}
const { signal } = new AbortController()

function setup(t, overrides = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const calls = [],
    marks = [],
    stages = []
  const draft = new IncrementalPlan({
    settings,
    route: 'text',
    focus: () => 'window',
    read: async () => scene,
    preview: (a) => marks.push(a),
    stage: (s) => stages.push(s),
    timing: () => {},
    plan(goal, observation, signal, activity) {
      calls.push({ goal, signal })
      activity.request()({ prompt_tokens: 3, completion_tokens: 2 })
      return [{ ...click }]
    },
    ...overrides,
  })
  const tick = async (ms = 100) => {
    t.mock.timers.tick(ms)
    await flush()
  }
  t.after(() => draft.cancel())
  return { draft, calls, marks, stages, tick }
}

test('a verified warm label can give feedback before the endpoint but never authorizes a click', async (t) => {
  const { draft, calls, marks, stages, tick } = setup(t, {
    settings: { ...settings, modelSlot: 'deepseek', localOcr: false, continuous: true, prelocate: true },
    route: 'vision',
    read: async (_signal, intent) => ({ id: 'scene', indexed: intent.label === 'Sunset' }),
  })
  draft.partial('Click Sunset')
  await tick()
  assert.equal(stages.at(-1), 'located')
  draft.seal('Click Sunset')
  assert.equal(await draft.match('Click Sunset', { id: 'scene' }, signal), null)
  assert.deepEqual(calls, [])
  assert.deepEqual(marks, [])
})

test('partial AX speech only reports a unique local match and never prepares a reusable action', async (t) => {
  const { draft, calls, marks, stages, tick } = setup(t, {
    settings: { ...settings, axTree: true, localOcr: false },
    route: 'vision',
    read: async () => ({ candidates: [{ name: 'Sunset' }, { name: 'Forest' }, { name: 'Forest' }] }),
  })
  draft.partial('Click Forest')
  await tick()
  assert.ok(!stages.includes('located'))
  draft.partial('Click Sunset')
  await tick()
  assert.equal(stages.at(-1), 'located')
  draft.seal('Click Sunset')
  assert.equal(await draft.match('Click Sunset', { id: 'committed' }, signal), null)
  assert.deepEqual(calls, [])
  assert.deepEqual(marks, [])
})

test('incremental speech requires explicit consent and an eligible route', () => {
  assert.equal(speechRoute(settings, { textOnly: true }), 'text')
  assert.equal(speechRoute({ ...settings, modelSlot: 'alternate' }, { textOnly: true }), 'text')
  assert.equal(speechRoute({ ...settings, modelSlot: 'deepseek' }), 'vision')
  for (const route of [
    defaults,
    { ...settings, incremental: false },
    { ...settings, verifyGoal: true },
    { ...settings, mode: 'local' },
    { ...settings, mode: 'live' },
    { ...settings, modelSlot: 'valen' },
  ])
    assert.equal(speechRoute(route, { textOnly: true }), null)
  assert.equal(speechRoute(settings, { textOnly: false }), 'vision')
})

test('local onset needs 50 ms of continuous energy and 200 ms of quiet before rearming', () => {
  const onset = new VoiceOnset()
  const voiced = (n = 160) => onset.push(new Float32Array(n).fill(0.08))
  const silence = (n) => onset.push(new Float32Array(n))
  assert.equal(silence(0), false)
  assert.equal(voiced(799), false)
  silence(160)
  assert.equal(voiced(640), false)
  assert.equal(voiced(), true)
  assert.equal(voiced(1600), false)
  silence(3199)
  assert.equal(voiced(800), false)
  silence(3200)
  assert.equal(voiced(800), true)
})

test('hold and partial latencies share the first audible packet, once per utterance', (t) => {
  const seen = []
  let time = 0
  t.mock.method(performance, 'now', () => time)
  const gate = new VoiceOnset((name, start) => seen.push([name, time - start]))
  const quiet = new Float32Array(160)
  const packet = (value) => {
    if (gate.push(value ? new Float32Array(160).fill(value) : quiet)) gate.held()
    time += 10
  }
  // A stray packet without a transcript must not contaminate the next measurement.
  packet(0.03)
  for (let n = 0; n < 160; ++n) packet(0)
  for (const delay of [770, 900]) {
    packet(0.011)
    for (let n = 0; n < 5; ++n) packet(0.05)
    for (let n = 60; n < delay; n += 10) packet(0)
    gate.transcript(false)
    gate.transcript(false)
    gate.transcript(true)
  }
  assert.deepEqual(seen, [
    ['voiceToHold', 50], ['voiceToFirstPartial', 770],
    ['voiceToHold', 50], ['voiceToFirstPartial', 900],
  ])
})

test('a partial overlaps inference but only a matching final command can open desktop approval', async (t) => {
  const { draft, calls, marks, tick } = setup(t)
  const performed = []
  let pending
  const host = {
    focusToken: () => 'window',
    async plan(task, signal) {
      assert.equal(task.activity, draft.activity)
      await task.observeAfterInput(
        () => task.rounds,
        (value) => value,
      )
      if (task.rounds === 1) return draft.match(task.goal, scene, signal)
      return [{ name: 'done', text: 'Saved' }]
    },
    perform(a) {
      performed.push(a.name)
    },
  }
  const session = new Session(host, () => {})
  session.config = settings
  const turns = new SpeechTurns({
    takeover() {},
    transcript() {},
    timing() {},
    preview: { cancel() {} },
    prepare: () => draft,
    submit(text) {
      pending = session.submit(text, { voice: true, voiceActivity: draft.activity })
    },
    stop: () => session.stop(),
  })
  const turn = turns.begin()
  turns.partial('Click', turn)
  turns.partial('Click Save', turn)
  await tick(99)
  assert.equal(calls.length, 0)
  turns.partial('Click Save.', turn)
  await tick(1)
  assert.equal(calls.length, 1)
  assert.equal(marks[0].name, 'mark')
  assert.equal(marks[0].preview, true)
  assert.equal(session.state.phase, 'idle')
  assert.equal(await draft.match('Click Save', scene, signal), null)
  turns.finish(turn, 'Click Save!')
  turns.finish(turn, 'Click Save!')
  await flush()
  assert.equal(marks.at(-1).name, 'clearPreview')
  assert.equal(session.state.phase, 'review')
  assert.equal(session.state.countdownMs, 0)
  assert.deepEqual(performed, [])
  session.review(session.state.id, true)
  await pending
  assert.deepEqual(performed, ['click'])
  assert.equal(session.state.report.requests.length, 1)
  assert.equal(session.state.report.tokens.total, 5)
})

test('continuation revokes a live request, even when a new safe phrase follows', async (t) => {
  const { draft, calls, marks, tick } = setup(t)
  draft.partial('Click Save')
  await tick()
  draft.partial('Click Save only if')
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(marks.at(-1).name, 'clearPreview')
  draft.partial('Circle Save')
  await tick()
  assert.equal(calls.length, 1)
  draft.seal('Circle Save')
  assert.equal(await draft.match('Circle Save', scene, signal), null)
})

test('a changed screen, changed final or stale foreground cannot reuse a draft', async (t) => {
  let focus = 'A'
  const { draft, calls, tick } = setup(t, { focus: () => focus })
  draft.partial('Click Save')
  await tick()
  focus = 'B'
  await tick(120)
  assert.equal(calls[0].signal.aborted, true)
  focus = 'A'
  draft.seal('Click Save')
  assert.equal(await draft.match('Click Save', scene, signal), null)
})

for (const [name, phrase, observation] of [
  ['revised', 'Click Save note', scene],
  ['changed scene', 'Click Save', { ...scene, id: 'changed' }],
]) {
  test(name + ' aborts speculation and lets the final planner decide', async (t) => {
    const { draft, calls, tick } = setup(t)
    draft.partial('Click Save')
    await tick()
    draft.seal(phrase)
    assert.equal(await draft.match(phrase, observation, signal), null)
    assert.equal(calls[0].signal.aborted, true)
  })
}

test('open-vocabulary partials can prelocate local text but cannot send it to the provider', async (t) => {
  const observation = { id: 'private', labels: [{ ...box, text: 'New folder' }] }
  const { draft, calls, marks, tick } = setup(t, { read: () => observation })
  draft.partial('Click New folder')
  await tick()
  assert.equal(marks[0].name, 'mark')
  assert.equal(calls.length, 0)
  await tick(2100)
  assert.equal(marks.at(-1).name, 'clearPreview')
  draft.seal('Click New folder')
  assert.equal(await draft.match('Click New folder', observation, signal), null)
})

test('a task abort releases a blocked speculative response even when transport ignores abort', async (t) => {
  const { draft, tick } = setup(t, { plan: () => new Promise(() => {}) })
  draft.partial('Click Save')
  await tick()
  draft.seal('Click Save')
  const ctl = new AbortController()
  const result = draft.match('Click Save', scene, ctl.signal)
  ctl.abort()
  await assert.rejects(result, { name: 'AbortError' })
})

for (const [name, actions] of [
  ['wrong position', [{ ...click, x: 200 }]],
  ['wrong gesture', [{ ...click, name: 'mark' }]],
  ['extra interaction', [click, { name: 'type', text: 'No' }]],
  ['duplicate click', [click, click]],
]) {
  test('reject a model draft with ' + name, async (t) => {
    const { draft, tick } = setup(t, { plan: () => actions })
    draft.partial('Click Save')
    await tick()
    draft.seal('Click Save')
    assert.equal(await draft.match('Click Save', scene, signal), null)
  })
}

test('no speculative dispatch after reset, lost focus, unsupported speech or failed OCR', async (t) => {
  const read = Promise.withResolvers()
  let focus = false
  const { draft, calls, marks, tick } = setup(t, {
    focus: () => {
      if (!focus) throw Error('desktop gone')
      return 'A'
    },
    read: () => read.promise,
  })
  draft.partial('Click Save')
  focus = true
  draft.partial('Click Save then send it')
  await tick()
  draft.partial('Click Save')
  await tick()
  draft.cancel()
  read.resolve(scene)
  await flush()
  assert.deepEqual(calls, [])
  assert.deepEqual(marks, [])
})

test('a final withdrawal cancels a local ASR task before planning', async () => {
  let calls = 0
  const session = new Session(
    {
      plan() {
        calls++
      },
    },
    () => {},
  )
  session.config = settings
  await session.submit('点击保存，算了', { voice: true })
  assert.equal(calls, 0)
  assert.equal(session.state.phase, 'idle')
})

test('a conditional or sequential continuation aborts early planning and never commits a prefix', async (t) => {
  const { draft, marks, calls, tick } = setup(t)
  draft.partial('Click Save')
  await tick()
  draft.partial('Click Save, then')
  assert.equal(calls[0].signal.aborted, true)
  await tick()
  assert.equal(marks.at(-1).name, 'mark')
  draft.partial('Click Save, then circle Help')
  await tick()
  assert.equal(calls.length, 1)
  draft.partial('Click Save, then wait')
  assert.equal(marks.at(-1).name, 'clearPreview')
  draft.seal('Click Save, then wait')
  assert.equal(await draft.match('Click Save, then wait', scene, signal), null)
})

test('a local pause after an incomplete verb or connector keeps one turn and submits the entire request', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const submitted = []
  let count = 0,
    stopped = 0,
    incomplete = 0
  const turns = new SpeechTurns({
    takeover() {},
    transcript() {},
    timing() {},
    preview: { cancel() {} },
    prepare() {
      count++
      return { partial() {}, cancel() {}, seal() {} }
    },
    submit: (text) => submitted.push(text),
    stop: () => stopped++,
    incomplete: () => incomplete++,
  })
  function segment(text) {
    turns.local(text, false)
    turns.local(text, true)
  }
  segment('Click')
  t.mock.timers.tick(900)
  assert.deepEqual(submitted, [])
  segment('Save then')
  t.mock.timers.tick(500)
  segment('circle Help')
  assert.equal(count, 1)
  assert.deepEqual(submitted, ['Click Save then circle Help'])
  segment('请点击')
  segment('设置')
  assert.equal(submitted[1], '请点击设置')
  for (const stop of ['停止', '停下', '撤回', 'pause', 'cancel']) {
    segment('点击')
    segment(stop)
  }
  assert.equal(stopped, 5)
  assert.equal(submitted.length, 2)
  segment('点击设置然后')
  t.mock.timers.tick(1200)
  assert.equal(incomplete, 1)
  assert.equal(submitted.length, 2)
  segment('Click')
  turns.reset()
  t.mock.timers.tick(1200)
  assert.equal(incomplete, 1)
  for (const connector of ['随后', '然后再']) {
    const before = submitted.length
    segment('点击设置' + connector + '。')
    t.mock.timers.tick(900)
    assert.equal(submitted.length, before)
    segment('点击帮助')
    assert.deepEqual(submitted.slice(before), ['点击设置' + connector + '点击帮助'])
    segment('点击设置' + connector)
    t.mock.timers.tick(1200)
    assert.equal(submitted.length, before + 1)
  }
  assert.equal(incomplete, 3)
})

test('native DeepSeek can prepare from pixels alone but cannot bypass desktop review', async (t) => {
  const frame = { id: 'masked-image', frame: 'synthetic jpeg' }
  const { draft, calls, marks, tick } = setup(t, {
    route: 'vision',
    settings: { ...settings, modelSlot: 'deepseek', localOcr: false },
    read: () => frame,
    plan(goal, observation) {
      calls.push(goal)
      assert.equal(observation, frame)
      assert.equal(observation.labels, undefined)
      return [click]
    },
  })
  draft.partial('Click Settings')
  await tick()
  assert.deepEqual(calls, ['Click Settings'])
  assert.deepEqual(marks, [])
  assert.equal(await draft.match('Click Settings', frame, signal), null)
  draft.seal('Click Settings')
  const [proposal] = await draft.match('Click Settings', frame, signal)
  assert.equal(proposal.name, 'click')
  assert.match(proposal.review, /Settings/)
  assert.equal(proposal[ocrTarget], undefined)
})

for (const [offset, accepted] of [
  [4, true],
  [15, false],
  [60, false],
]) {
  test(`fast visual canvas proposal with vertical offset ${offset} stays inside its target`, async (t) => {
    const controls = { dusk: box, selected: 'sea' }
    const frame = { id: 'masked-image', controls }
    const { draft, calls, tick } = setup(t, {
      route: 'vision',
      settings: {
        ...settings,
        modelSlot: 'deepseek',
        speed: 'fast',
        desktop: false,
        localOcr: false,
      },
      read: () => frame,
      plan(goal) {
        calls.push(goal)
        return [{ ...click, y: box.y + offset }]
      },
    })
    draft.partial('Click Sunset')
    await tick(24)
    assert.equal(calls.length, 0)
    await tick(1)
    assert.deepEqual(calls, ['Click Sunset'])
    draft.seal('Click Sunset')
    assert.deepEqual(await draft.match('Click Sunset', frame, signal), accepted ? [click] : null)
    assert.equal(draft.confirm('Click Sunset', controls), null)
    const changed = { ...controls, selected: 'dusk' }
    assert.equal(!!draft.confirm('Click Sunset', changed), accepted)
  })
}

test('an early native screenshot cannot authorize an action on a different frame', async (t) => {
  const { draft, calls, tick } = setup(t, {
    route: 'vision',
    settings: { ...settings, modelSlot: 'deepseek', localOcr: false },
    read: () => ({ id: 'original', frame: 'synthetic jpeg' }),
  })
  draft.partial('点击设置')
  await tick()
  draft.seal('点击设置')
  assert.equal(await draft.match('点击设置', { id: 'changed' }, signal), null)
  assert.equal(calls[0].signal.aborted, true)
})

test('numeric zero focus tokens remain valid for incremental planning', async (t) => {
  const { draft, calls, marks, tick } = setup(t, { focus: () => 0 })
  draft.partial('Click Save')
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(marks[0].name, 'mark')
})

test('invalid focus tokens never start a speculative read', async (t) => {
  let focus
  const { draft, stages, calls, tick } = setup(t, { focus: () => focus })
  for (focus of [false, null, undefined, '', '  ', NaN, Infinity, {}]) {
    draft.partial('Click Save')
    await tick()
  }
  assert.deepEqual(stages, [])
  assert.deepEqual(calls, [])
})

test('failed previews do not emit spurious clearPreview on discard', async (t) => {
  const events = []
  const { draft, calls, tick } = setup(t, {
    preview: (a) => {
      events.push(a.name)
      if (a.name === 'mark') throw Error('overlay unavailable')
    },
  })
  draft.partial('Click Save')
  await tick()
  assert.equal(calls.length, 0)
  draft.cancel()
  assert.deepEqual(events, ['mark'])
})
