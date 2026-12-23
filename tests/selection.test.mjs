import test from 'node:test'
import assert from 'node:assert/strict'
import { requestSelection, selectionReview } from '../desktop/selection.mjs'

const chat = { chatUrl: 'http://127.0.0.1:8000/v1/chat/completions', model: 'local' }
const original = 'A line of text'
const instruction = 'shorten'
const message = (content, finish_reason = 'stop') =>
  Response.json({ choices: [{ message: { content }, finish_reason }] })

test('only explicit instruction and selection in a text-only request', async () => {
  for (const provider of [chat, { responses: 'https://example.test/v1/responses', token: 'test', model: 'r' }]) {
    const result = await requestSelection(
      provider,
      { original, instruction, rewrite: true, history: ['secret'] },
      new AbortController().signal,
      async (url, options) => {
        assert.equal(options.redirect, 'error')
        const body = JSON.parse(options.body)
        assert.doesNotMatch(options.body, /image|secret|controls|tools/)
        assert.deepEqual(JSON.parse(body.input ?? body.messages[1].content), { instruction, selection: original })
        return provider === chat
          ? message('shorter')
          : Response.json({
              status: 'completed',
              output: [{ type: 'message', content: [{ type: 'output_text', text: 'shorter' }] }],
            })
      },
    )
    assert.equal(result, 'shorter')
  }
})

function setup(rewrite = true, send = async () => message('shorter')) {
  const env = { previews: [], writes: [], current: true }
  const target = {
    original,
    close() {
      env.closed = true
    },
    current: () => env.current,
    insert: (text) => env.current && env.writes.push(text) > 0,
  }
  return Object.assign(
    env,
    selectionReview({
      rewrite,
      provider: chat,
      send,
      instruction,
      bind: () => target,
      show: (data) => {
        env.previews.push(data)
        if (data.answer) return env.paint
      },
      finish() {},
    }),
  )
}
test('explicit approval is one-shot, questions cannot write', async () => {
  for (const rewrite of [false, true]) {
    const env = setup(rewrite)
    assert.equal(env.apply(), false)
    await env.read()
    assert.deepEqual(env.writes, [])
    assert.deepEqual(env.previews.at(-1), { original, answer: 'shorter', rewrite })
    assert.equal(env.apply(), rewrite)
    assert.equal(env.apply(), false)
    assert.deepEqual(env.writes, rewrite ? ['shorter'] : [])
    env.close()
  }
})
test('changed text, cancellation, and truncated model output cannot overwrite', async () => {
  const changed = setup()
  await changed.read()
  changed.current = false
  assert.equal(changed.apply(), false)
  const late = Promise.withResolvers()
  const cancelled = setup(true, () => late.promise)
  const pending = cancelled.read()
  cancelled.close()
  late.resolve(message('ignored'))
  await pending
  const truncated = setup(true, async () => message('short', 'length'))
  await assert.rejects(truncated.read())
  for (const env of [changed, cancelled, truncated]) {
    assert.equal(env.closed, true)
    assert.equal(env.apply(), false)
    assert.deepEqual(env.writes, [])
  }
})

test('no acceptance until the renderer presents the preview and the hotkey is released', async () => {
  const env = setup()
  const paint = Promise.withResolvers()
  env.paint = paint.promise
  const pending = env.read()
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(env.previews.at(-1).answer)
  assert.equal(env.apply(), false)
  paint.resolve()
  await pending
  assert.equal(env.apply(), true)
})
test('multi-part Responses text never truncates into a replacement', async () => {
  const data = { status: 'completed', output: [{ content: ['a', 'b'].map((text) => ({ type: 'output_text', text })) }] }
  await assert.rejects(
    requestSelection(
      { responses: 'https://example.test/api', token: 'test' },
      { instruction, original, rewrite: true },
      new AbortController().signal,
      async () => Response.json(data),
    ),
    /不完整/,
  )
})
