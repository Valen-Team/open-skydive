import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { PlanningTurn } from '../src/planning-turn.mjs'
import { planWithGoalCheck, requiresSave } from '../desktop/goal-check.mjs'

const done = [{ name: 'done', text: 'Palette and title updated.' }]
const next = [{ name: 'click', x: 800, y: 125 }]
const effect = 'The Sunset palette is selected.'
const task = {
  goal: 'Select Sunset and change the title.',
  history: [{ name: 'click', x: 130, y: 125 }],
  canVerifyGoal: () => true,
}
const complete = { choice: 'complete', probability: 0.99 }
const incomplete = { choice: 'incomplete', probability: 0.99 }

function observe({ step = Promise.resolve('applied'), decide = async () => complete, ...options } = {}) {
  return planWithGoalCheck({
    task,
    signal: new AbortController().signal,
    image: 'frame',
    visibleState: { theme: 'Sunset' },
    outcome: { step, effect },
    plan: async () => done,
    verifier: { name: 'Valen', decide },
    ...options,
  })
}

test('a fast planner completion waits for a late incomplete goal and gets one corrective plan', async () => {
  const goal = Promise.withResolvers()
  const feedback = []
  const result = observe({
    decide: () => goal.promise,
    plan: async (_signal, advice) => {
      feedback.push(advice)
      return advice ? next : done
    },
  })
  await flush()
  assert.deepEqual(feedback, [undefined])
  goal.resolve(incomplete)
  assert.deepEqual(await result, next)
  assert.deepEqual(feedback, [undefined, { result: 'incomplete' }])
})

test('a fast complete goal cannot override a later failed step, even when the planner also claims success', async () => {
  const step = Promise.withResolvers()
  const feedback = []
  const result = observe({
    step: step.promise,
    plan: async (_signal, advice) => {
      feedback.push(advice)
      return done
    },
  })
  await flush()
  step.resolve('not_applied')
  await assert.rejects(result, /无法确认/)
  assert.deepEqual(feedback, [undefined, { result: 'not_applied', expectedEffect: effect }])
})

test('a failed step blocks the fast goal fallback when the planner fails', async () => {
  const failure = Error('planner unavailable')
  await assert.rejects(observe({
    step: Promise.resolve('not_applied'),
    plan: async () => { throw failure },
  }), failure)
})

test('a verified goal can cancel a slow planner once the pending step agrees', async () => {
  const step = Promise.withResolvers()
  let pending
  const result = observe({
    step: step.promise,
    plan: (signal) => {
      pending = signal
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    },
  })
  await flush()
  assert.equal(pending.aborted, false)
  step.resolve('applied')
  assert.match((await result)[0].text, /Valen/)
  assert.equal(pending.aborted, true)
})

test('a valid next action does not wait on goal verification', async () => {
  let check
  const result = await observe({
    plan: async () => next,
    decide: (_evidence, signal) => {
      check = signal
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    },
  })
  assert.deepEqual(result, next)
  assert.equal(check.aborted, true)
})

test('an unverified native outcome, even after a wait, cannot end the task successfully', async () => {
  for (const decide of [
    async () => ({ choice: 'unknown', probability: 0.99 }),
    async () => ({ choice: 'complete', probability: 0.94 }),
    async () => { throw new DOMException('Timed out', 'TimeoutError') },
  ]) {
    await assert.rejects(observe({
      decide,
      plan: async () => [{ name: 'wait', ms: 100 }, ...done],
    }), /无法确认/)
  }
  await assert.rejects(observe({ task: { ...task, canVerifyGoal: () => false } }), /无法确认/)
  await assert.rejects(observe({
    task: { ...task, goal: 'Save the draft' },
    visibleState: { ocrRows: [['Save draft'], ['Draft not saved']] },
  }), /无法确认/)
  assert.equal(requiresSave({ originalRequest: '保存草稿', revisions: ['只填内容，先别保存'] }), false)
})

test('a changed screen with an abstaining decision model can be confirmed by a second read', async () => {
  const decide = async () => ({ choice: 'unknown', probability: 0.99 })
  const result = await observe({ decide, fallback: async () => true })
  assert.equal(result[0].name, 'done')
  await assert.rejects(observe({ decide, fallback: async () => false }), /无法确认/)
  for (const options of [
    { task: { ...task, canVerifyGoal: () => false } },
    { task: { ...task, goal: 'Save the draft' } },
    { step: Promise.resolve('not_applied') },
    { decide: async () => incomplete },
  ]) {
    await assert.rejects(observe({
      decide, ...options, fallback: async () => assert.fail('An explicit failure or missing evidence cannot use fallback'),
    }), /无法确认/)
  }
})

test('no-input answers and the optional OCR verifier still allow the planner to respond', async () => {
  const answer = [{ name: 'done', text: 'Sunset is selected.' }]
  const question = { goal: 'Which palette is selected?', history: [], canVerifyGoal: () => false }
  assert.deepEqual(await observe({ outcome: undefined, task: question, plan: async () => answer }), answer)
  assert.deepEqual(await observe({ outcome: undefined, image: undefined, decide: async () => incomplete }), done)
})

test('one fresh observation can resolve a contradiction but cannot trigger another retry', async () => {
  for (const resolved of [false, true]) {
    const images = []
    const decide = async ({ image }) => {
      images.push(image)
      return image === 'fresh' && resolved ? complete : incomplete
    }
    const retry = async (signal, feedback) => {
      assert.equal(feedback.result, 'incomplete')
      return observe({ signal, decide, image: 'fresh', outcome: {
        retried: true, step: Promise.resolve('applied'),
        retry() { assert.fail('Only one new frame is allowed') },
      } })
    }
    const result = observe({ decide, image: 'old', outcome: { retry, step: Promise.resolve('applied') } })
    if (resolved) assert.equal((await result)[0].name, 'done')
    else await assert.rejects(result, /无法确认/)
    assert.deepEqual(images, ['old', 'fresh'])
  }
})

// The outcome and previous-step questions share a single request. Skipping
// a slow vote for an independent proposal must never relax the final guard.
for (const action of [next[0], { name: 'scroll', dy: 400 }]) {
  test('a fresh single ' + action.name + ' can proceed to session review while step verification is pending', async () => {
    let verification, checked
    const pending = Promise.withResolvers()
    const actions = await observe({
      task: { ...task, assertNextStep: (proposed) => { checked = proposed } },
      outcome: { observation: { expected_effect: effect }, effect },
      decide: (_input, signal) => {
        verification = signal
        return pending.promise
      },
      plan: async () => [action],
    })
    assert.deepEqual(actions, [action])
    assert.equal(checked, action)
    assert.equal(verification.aborted, true)
    pending.resolve({ ...incomplete, step: 'not_applied' })
  })
}

for (const actions of [
  done,
  [{ ...next[0], review: 'Confirm this change' }],
  [{ name: 'key', key: 'primary+s' }],
  [{ name: 'type', text: 'Draft' }],
  [...next, { name: 'type', text: 'Draft' }],
]) {
  test('dependent ' + actions.map(({ name }) => name).join(' and ') + ' waits for step verification', async () => {
    let planned = false, released = false
    const step = Promise.withResolvers()
    const pending = observe({
      step: step.promise,
      decide: async () => actions === done ? complete : incomplete,
      plan: async () => {
        planned = true
        return actions
      },
    })
    pending.then(() => { released = true })
    await flush()
    await flush()
    assert.equal(planned, true)
    assert.equal(released, false)
    step.resolve('applied')
    const result = await pending
    assert.equal(result[0].name, actions[0].name)
  })
}

test('a timely failed step blocks even an independent click and requests one correction', async () => {
  const plans = []
  const corrected = [{ ...next[0], x: 550 }]
  const result = await observe({
    outcome: { observation: { expected_effect: effect }, effect },
    decide: async () => ({ ...complete, step: 'not_applied' }),
    plan: async (_signal, feedback) => {
      plans.push(feedback)
      return feedback ? corrected : next
    },
  })
  assert.deepEqual(plans, [undefined, { result: 'not_applied', expectedEffect: effect }])
  assert.deepEqual(result, corrected)
})

test('a repeated click is held for a late verdict and cannot bypass a failed step', async () => {
  const pending = Promise.withResolvers()
  const checked = Promise.withResolvers()
  const result = observe({
    task: { ...task, assertNextStep: () => {
      checked.resolve()
      throw Error('repeated click')
    } },
    outcome: { observation: { expected_effect: effect }, effect },
    decide: () => pending.promise,
    plan: async () => next,
  })
  await checked.promise
  pending.resolve({ ...complete, step: 'not_applied' })
  await assert.rejects(result, /repeated click/)
})

test('an interrupted dependent plan ignores a late step and a stale completion vote', async () => {
  const controller = new AbortController()
  const check = Promise.withResolvers()
  let verification
  const pending = observe({
    signal: controller.signal,
    outcome: { observation: { expected_effect: effect }, effect },
    decide: (_input, current) => {
      verification = current
      return check.promise
    },
    plan: async (_signal, feedback) => {
      assert.equal(feedback, undefined)
      return [{ name: 'type', text: 'Draft' }]
    },
  })
  await flush()
  controller.abort(Error('revision'))
  assert.equal(verification.aborted, true)
  check.resolve({ ...complete, step: 'not_applied' })
  await assert.rejects(pending, /revision/)
})

for (const [name, change] of [
  ['an unchanged screen', { canVerifyGoal: () => false }],
  ['an unconfirmed save', { goal: 'Save the draft' }],
]) {
  test('a single click still waits for the step verdict after ' + name, async () => {
    const step = Promise.withResolvers()
    const plans = []
    let released = false
    const result = observe({
      task: { ...task, ...change },
      step: step.promise,
      decide: async () => incomplete,
      plan: async (_signal, feedback) => {
        plans.push(feedback)
        return feedback ? [{ ...next[0], x: 610 }] : next
      },
    })
    result.then(() => { released = true })
    await flush()
    await flush()
    assert.equal(released, false)
    step.resolve('not_applied')
    assert.equal((await result)[0].x, 610)
    assert.deepEqual(plans, [undefined, { result: 'not_applied', expectedEffect: effect }])
  })
}

test('a first streamed click cannot bypass a failed step while a related edit is outstanding', async () => {
  const parent = new AbortController()
  const turn = new PlanningTurn(parent.signal)
  const tail = Promise.withResolvers()
  const step = Promise.withResolvers()
  const corrected = [{ ...next[0], x: 550 }]
  const result = observe({
    task: { ...task, isStreamPrefix: actions => turn.isPrefix(actions) },
    step: step.promise,
    decide: async () => incomplete,
    plan: (signal, feedback) => {
      if (feedback) return Promise.resolve(corrected)
      return turn.stream(async notify => {
        notify(next[0], 0)
        await tail.promise
        const edit = { name: 'type', text: 'Draft' }
        notify(edit, 1)
        return [next[0], edit]
      }, signal, true)
    },
  })
  await flush()
  await flush()
  tail.resolve()
  await flush()
  step.resolve('not_applied')
  const plan = await result
  turn.select(plan)
  assert.deepEqual(plan, corrected)
  assert.equal(turn.streaming, false)
  turn.abort()
})
