import assert from 'node:assert/strict'
import test from 'node:test'
import { planChatVision } from '../desktop/chat-vision.mjs'
import { nativePlanner } from '../desktop/native-route.mjs'
import {
  createRetryFetch,
  isTransientNetworkError,
  isTransientPlanError,
  isTransientStatus,
  retryTransient,
} from '../desktop/retry.mjs'

const IMAGE = 'data:image/jpeg;base64,AAAA'
const TASK = {
  goal: 'Click Settings',
  config: { desktop: true, speed: 'fast' },
  history: [],
  memory: [],
  rounds: 1,
}

test('retryFetch retries transient network errors and 5xx/429 gateway responses while discarding error bodies', async () => {
  let calls = 0
  let cancelled = 0
  const send = createRetryFetch(
    async () => {
      calls++
      if (calls === 1) {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
      }
      if (calls === 2) {
        return {
          ok: false,
          status: 502,
          headers: new Headers(),
          body: { cancel() { cancelled++ } },
        }
      }
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '{"actions":[{"name":"click","x":120,"y":240}]}' } }],
      })
    },
    { retries: 2, baseDelayMs: 1, maxDelayMs: 5, random: () => 0.5 },
  )

  const planner = nativePlanner('chat', { chatUrl: 'http://127.0.0.1:8080/v1/chat/completions', model: 'deepseek-flash' }, null, send)
  const actions = await planner(TASK, IMAGE, new AbortController().signal)
  assert.equal(calls, 3)
  assert.equal(cancelled, 1)
  assert.deepEqual(actions, [{ name: 'click', x: 120, y: 240 }])
})

test('retryFetch never retries 4xx auth/request errors, redirects, or aborted signals', async () => {
  for (const status of [400, 401, 403, 404, 422]) {
    let calls = 0
    const send = createRetryFetch(
      async () => {
        calls++
        return new Response('err', { status })
      },
      { retries: 2, baseDelayMs: 1, maxDelayMs: 5 },
    )
    const res = await send('https://example.invalid/v1/chat/completions', { signal: new AbortController().signal })
    assert.equal(res.status, status)
    assert.equal(calls, 1)
  }

  let redirectCalls = 0
  const redirectSend = createRetryFetch(
    async () => {
      redirectCalls++
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ERR_FR_REDIRECTION_STOPPED', message: 'unexpected redirect' } })
    },
    { retries: 2, baseDelayMs: 1, maxDelayMs: 5 },
  )
  await assert.rejects(redirectSend('https://example.invalid', { signal: new AbortController().signal }), /fetch failed/)
  assert.equal(redirectCalls, 1)

  const controller = new AbortController()
  let abortCalls = 0
  const abortSend = createRetryFetch(
    async () => {
      abortCalls++
      return new Response('busy', { status: 503 })
    },
    { retries: 2, baseDelayMs: 500, maxDelayMs: 1000 },
  )
  const pending = abortSend('https://example.invalid', { signal: controller.signal })
  setTimeout(() => controller.abort(), 5)
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(abortCalls, 1)
})

test('retryFetch honours Retry-After within maxDelayMs and resolves dynamic globalThis.fetch', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    if (calls === 1) {
      return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } })
    }
    return Response.json({ ok: true })
  })
  const send = createRetryFetch(undefined, { retries: 1, baseDelayMs: 200, maxDelayMs: 300 })
  const res = await send('https://example.invalid', { signal: new AbortController().signal })
  assert.equal(res.ok, true)
  assert.equal(calls, 2)
})

test('retryTransient recovers from 200 HTML gateway error pages and refuses retry after a streamed preview', async () => {
  let attempts = 0
  const provider = { chatUrl: 'http://127.0.0.1:8080/v1/chat/completions', model: 'deepseek-flash' }
  const actions = await retryTransient(
    () =>
      planChatVision(provider, TASK, IMAGE, new AbortController().signal, async () => {
        attempts++
        if (attempts === 1) return new Response('<html>502 Bad Gateway</html>', { status: 200 })
        return Response.json({
          choices: [{ finish_reason: 'stop', message: { content: '{"actions":[{"name":"done","text":"OK"}]}' } }],
        })
      }),
    { signal: new AbortController().signal, retries: 1, baseDelayMs: 1, maxDelayMs: 5 },
  )
  assert.equal(attempts, 2)
  assert.deepEqual(actions, [{ name: 'done', text: 'OK' }])

  // Once a partial streamed action has been emitted, never retry.
  let emitted = false
  let streamCalls = 0
  const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' }
  await assert.rejects(
    retryTransient(
      () =>
        planChatVision(
          provider,
          { ...TASK, onStreamAction: () => { emitted = true } },
          IMAGE,
          new AbortController().signal,
          async () => {
            streamCalls++
            return new Response(
              'data: ' + JSON.stringify({ id: '1', choices: [{ index: 0, delta: { content: '{"actions":[{"name":"click","x":100,"y":200}' } }] }) + '\n\n',
              { headers },
            )
          },
        ),
      { signal: new AbortController().signal, retries: 1, baseDelayMs: 1, maxDelayMs: 5, canRetry: () => !emitted },
    ),
    /模型连接失败/,
  )
  assert.equal(emitted, true)
  assert.equal(streamCalls, 1)
})

test('transient classifiers distinguish recoverable gateway errors from model or caller errors', () => {
  assert.equal(isTransientStatus(502), true)
  assert.equal(isTransientStatus(503), true)
  assert.equal(isTransientStatus(429), true)
  assert.equal(isTransientStatus(403), false)
  assert.equal(isTransientNetworkError(Object.assign(Error('socket hang up'), { code: 'ECONNRESET' })), true)
  assert.equal(isTransientNetworkError(new DOMException('aborted', 'AbortError')), false)
  assert.equal(isTransientPlanError(Error('模型连接失败，请检查网络和基础地址')), true)
  assert.equal(isTransientPlanError(Error('模型请求失败 (HTTP 502)，请检查模型名称、权限和额度')), true)
  assert.equal(isTransientPlanError(Error('模型请求失败 (HTTP 403)，请检查模型名称、权限和额度')), false)
  assert.equal(isTransientPlanError(Error('模型 45 秒内没有响应')), false)
})
