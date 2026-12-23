import test from 'node:test'
import assert from 'node:assert/strict'
import { Activity } from '../src/activity.mjs'
import { textPlan } from '../desktop/text-model.mjs'

const deepseekConfig = {
  responses: 'https://example.invalid/v1/responses',
  token: 'test-token',
  model: 'deepseek-v4.1-flash-1017',
}

const baseTask = {
  goal: 'Click Save',
  config: {},
  memory: [],
  history: [],
}

const sampleLabels = [{ text: 'Save', x: 250, y: 400, width: 60, height: 24 }]

function okJson(content = JSON.stringify({ actions: [{ name: 'click', target: 't0' }] }), usage = { prompt_tokens: 20, completion_tokens: 8 }) {
  return Response.json({
    usage,
    choices: [{ finish_reason: 'stop', message: { content } }],
  })
}

test('multi-param-rejecting gateway retries sequentially and drops all remaining optional params on second rejection', async () => {
  let now = 100
  const activity = new Activity(() => now)
  const sentBodies = []

  const actions = await textPlan(
    deepseekConfig,
    { ...baseTask, activity },
    sampleLabels,
    new AbortController().signal,
    async (_url, init) => {
      sentBodies.push(JSON.parse(init.body))
      now += 35
      if (sentBodies.length === 1) {
        return Response.json(
          { error: { param: 'thinking', code: 'unsupported_parameter', message: 'Unknown parameter: thinking' } },
          { status: 400 },
        )
      }
      if (sentBodies.length === 2) {
        return Response.json(
          { error: { param: 'reasoning_effort', code: 'unsupported_parameter', message: 'reasoning_effort is not supported' } },
          { status: 422 },
        )
      }
      return okJson()
    },
  )

  assert.equal(sentBodies.length, 3)
  assert.deepEqual(sentBodies[0].thinking, { type: 'disabled' })
  assert.equal(sentBodies[0].reasoning_effort, 'none')
  assert.deepEqual(sentBodies[0].response_format, { type: 'json_object' })

  assert.equal(sentBodies[1].thinking, undefined)
  assert.equal(sentBodies[1].reasoning_effort, 'none')
  assert.deepEqual(sentBodies[1].response_format, { type: 'json_object' })

  assert.equal(sentBodies[2].thinking, undefined)
  assert.equal(sentBodies[2].reasoning_effort, undefined)
  assert.equal(sentBodies[2].response_format, undefined)

  assert.equal(actions.length, 1)
  assert.equal(actions[0].name, 'click')
  assert.equal(actions[0].x, 250)
  assert.equal(actions[0].y, 400)

  const report = activity.report()
  assert.equal(report.requests.length, 3)
  assert.deepEqual(
    report.requests.map((r) => r.ms),
    [35, 35, 35],
  )
  assert.equal(report.requests[0].usage, null)
  assert.equal(report.requests[1].usage, null)
  assert.deepEqual(report.requests[2].usage, { input: 20, output: 8 })
})

test('unrecognized generic unsupported_parameter drops all optional params once, while unrelated 400 does not retry', async () => {
  const genericBodies = []
  const actions = await textPlan(
    deepseekConfig,
    baseTask,
    sampleLabels,
    new AbortController().signal,
    async (_url, init) => {
      genericBodies.push(JSON.parse(init.body))
      if (genericBodies.length === 1) {
        return Response.json(
          { error: { code: 'unsupported_parameter', message: 'Extra inputs are not permitted' } },
          { status: 400 },
        )
      }
      return okJson()
    },
  )
  assert.equal(genericBodies.length, 2)
  assert.equal(genericBodies[1].thinking, undefined)
  assert.equal(genericBodies[1].reasoning_effort, undefined)
  assert.equal(genericBodies[1].response_format, undefined)
  assert.equal(actions[0].name, 'click')

  let unrelatedAttempts = 0
  await assert.rejects(
    textPlan(deepseekConfig, baseTask, sampleLabels, new AbortController().signal, async () => {
      unrelatedAttempts++
      return Response.json(
        { error: { message: 'Unknown model: deepseek-v4.1-flash-1017' } },
        { status: 400 },
      )
    }),
    /Text model HTTP 400/,
  )
  assert.equal(unrelatedAttempts, 1)
})

test('Activity records request latency on network error, HTTP 500, and non-retriable HTTP 400', async () => {
  let now = 500
  const networkActivity = new Activity(() => now)
  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: networkActivity }, sampleLabels, new AbortController().signal, async () => {
      now += 42
      throw new TypeError('fetch failed')
    }),
    /Text model request failed or timed out/,
  )
  const netReport = networkActivity.report()
  assert.equal(netReport.requests.length, 1)
  assert.equal(netReport.requests[0].ms, 42)
  assert.equal(netReport.requests[0].usage, null)

  const http500Activity = new Activity(() => now)
  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: http500Activity }, sampleLabels, new AbortController().signal, async () => {
      now += 18
      return new Response('Internal Server Error', { status: 500 })
    }),
    /Text model HTTP 500/,
  )
  const err500Report = http500Activity.report()
  assert.equal(err500Report.requests.length, 1)
  assert.equal(err500Report.requests[0].ms, 18)
  assert.equal(err500Report.requests[0].usage, null)

  const http400Activity = new Activity(() => now)
  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: http400Activity }, sampleLabels, new AbortController().signal, async () => {
      now += 27
      return Response.json(
        { error: { param: 'temperature', code: 'unsupported_parameter', message: 'Unknown parameter: temperature' } },
        { status: 400 },
      )
    }),
    /Text model HTTP 400/,
  )
  const err400Report = http400Activity.report()
  assert.equal(err400Report.requests.length, 1)
  assert.equal(err400Report.requests[0].ms, 27)
  assert.equal(err400Report.requests[0].usage, null)
})

test('body-read timeout during res.json() reports timeout error instead of Incomplete model response', async (t) => {
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal)
  const timeoutController = new AbortController()
  let timeoutCall = 0
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    timeoutCall++
    assert.equal(ms, 20000)
    if (timeoutCall === 1) return timeoutController.signal
    return originalTimeout(25)
  })

  // Case 1: res.json() rejects with TimeoutError when the per-request timeout aborts during body read.
  let now = 1000
  const activity1 = new Activity(() => now)
  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: activity1 }, sampleLabels, new AbortController().signal, async (_url, init) => {
      return {
        ok: true,
        status: 200,
        body: { cancel() {} },
        json() {
          return new Promise((_, reject) => {
            init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
            now += 80
            timeoutController.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
          })
        },
      }
    }),
    /Text model request failed or timed out/,
  )
  assert.equal(activity1.report().requests.length, 1)
  assert.equal(activity1.report().requests[0].ms, 80)

  // Case 2: real AbortSignal.timeout fires while res.json() is stalled (does not listen to init.signal).
  let bodyCancelled = false
  const activity2 = new Activity(() => now)
  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: activity2 }, sampleLabels, new AbortController().signal, async () => {
      return {
        ok: true,
        status: 200,
        body: {
          cancel() {
            bodyCancelled = true
          },
        },
        json() {
          now += 25
          return new Promise(() => {})
        },
      }
    }),
    /Text model request failed or timed out/,
  )
  assert.equal(bodyCancelled, true)
  assert.equal(activity2.report().requests.length, 1)
  assert.equal(activity2.report().requests[0].ms, 25)
})

test('caller AbortError propagates during res.json() while malformed JSON still reports Incomplete model response', async () => {
  let now = 2000
  const abortActivity = new Activity(() => now)
  const caller = new AbortController()
  let cancelled = false

  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: abortActivity }, sampleLabels, caller.signal, async () => ({
      ok: true,
      status: 200,
      body: {
        cancel() {
          cancelled = true
        },
      },
      json() {
        return new Promise(() => {
          queueMicrotask(() => {
            now += 15
            caller.abort()
          })
        })
      },
    })),
    { name: 'AbortError' },
  )
  assert.equal(cancelled, true)
  assert.equal(abortActivity.report().requests.length, 1)
  assert.equal(abortActivity.report().requests[0].ms, 15)

  const malformedActivity = new Activity(() => now)
  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: malformedActivity }, sampleLabels, new AbortController().signal, async () => {
      now += 12
      return new Response('not-json', { status: 200 })
    }),
    /Incomplete model response/,
  )
  assert.equal(malformedActivity.report().requests.length, 1)
  assert.equal(malformedActivity.report().requests[0].ms, 12)
})

test('body-read timeout and caller abort during 400 error inspection propagate cleanly and record latency', async (t) => {
  const timeoutController = new AbortController()
  let timeoutCalls = 0
  t.mock.method(AbortSignal, 'timeout', () => (++timeoutCalls === 1 ? timeoutController.signal : new AbortController().signal))

  let now = 3000
  const timeoutActivity = new Activity(() => now)
  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: timeoutActivity }, sampleLabels, new AbortController().signal, async () => ({
      ok: false,
      status: 400,
      body: { cancel() {} },
      json() {
        return new Promise(() => {
          queueMicrotask(() => {
            now += 30
            timeoutController.abort(new DOMException('Timed out', 'TimeoutError'))
          })
        })
      },
    })),
    /Text model request failed or timed out/,
  )
  assert.equal(timeoutActivity.report().requests[0].ms, 30)

  const caller = new AbortController()
  const abortActivity = new Activity(() => now)
  await assert.rejects(
    textPlan(deepseekConfig, { ...baseTask, activity: abortActivity }, sampleLabels, caller.signal, async () => ({
      ok: false,
      status: 400,
      body: { cancel() {} },
      json() {
        return new Promise(() => {
          queueMicrotask(() => {
            now += 11
            caller.abort()
          })
        })
      },
    })),
    { name: 'AbortError' },
  )
  assert.equal(abortActivity.report().requests[0].ms, 11)
})
