import assert from 'node:assert/strict'
import test from 'node:test'
import { requestPlan } from '../desktop/action-stream.mjs'

const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' }
const planTask = (changes = {}) => ({
  goal: 'Fill in the field',
  config: { desktop: true, speed: 'fast', incremental: true },
  history: [],
  memory: [],
  rounds: 1,
  controls: null,
  onStreamAction() {},
  ...changes,
})
const event = (content, finish_reason = null) =>
  'data: ' +
  JSON.stringify({ id: 'same-request', choices: [{ index: 0, delta: { content }, finish_reason }] }) +
  '\r\n\r\n'
const done = 'data: [DONE]\r\n\r\n'
const sse = (text) => new Response(text, { headers })
const body = '{"actions":[{"name":"click","x":420,"y":700}]}'
const ok = () => new Response(event(body, 'stop') + done, { headers })
const limited = () =>
  new Response(JSON.stringify({ error: { message: 'Allocated quota exceeded' } }), {
    status: 429,
    headers: { 'Content-Type': 'application/json' },
  })

async function withBackoff(ms, fn) {
  const previous = process.env.SKYDIVE_QUOTA_RETRY_MS
  process.env.SKYDIVE_QUOTA_RETRY_MS = String(ms)
  try {
    return await fn()
  } finally {
    if (previous === undefined) delete process.env.SKYDIVE_QUOTA_RETRY_MS
    else process.env.SKYDIVE_QUOTA_RETRY_MS = previous
  }
}

test('a 429 quota response is retried with backoff and the same request succeeds', async () => {
  await withBackoff(1, async () => {
    const calls = []
    let released = false
    const send = (options) => {
      calls.push(options)
      if (calls.length === 1) {
        const response = limited()
        response.body.cancel = async () => {
          released = true
        }
        return response
      }
      return ok()
    }
    const { res, data } = await requestPlan(planTask(), new AbortController().signal, send)
    assert.equal(res.status, 200)
    assert.equal(data.choices[0].message.content, body)
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[0], calls[1])
    assert.equal(released, true)
  })
})

test('persistent 429 is bounded to two retries and returns the final 429 response', async () => {
  await withBackoff(1, async () => {
    let calls = 0
    const send = () => {
      calls++
      return limited()
    }
    const { res } = await requestPlan(planTask(), new AbortController().signal, send)
    assert.equal(calls, 3)
    assert.equal(res.status, 429)
  })
})

test('cancelling during the 429 backoff stops at once and never sends again', async () => {
  await withBackoff(60000, async () => {
    const controller = new AbortController()
    let calls = 0
    const send = () => {
      calls++
      queueMicrotask(() => controller.abort())
      return limited()
    }
    await assert.rejects(
      requestPlan(planTask(), controller.signal, send),
      (error) => error.name === 'AbortError',
    )
    assert.equal(calls, 1)
  })
})

test('no retry once an action has been emitted, even when the stream then breaks', async () => {
  let calls = 0
  const send = () => {
    calls++
    return sse(event('{"actions":[' + JSON.stringify({ name: 'click', x: 420, y: 700 })))
  }
  await assert.rejects(
    requestPlan(planTask(), new AbortController().signal, send),
    (error) => error.name === 'StreamError' && error.emitted === 1,
  )
  assert.equal(calls, 1)
})
