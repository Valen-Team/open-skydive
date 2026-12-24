import test from 'node:test'
import assert from 'node:assert/strict'
import { parseResult } from '../src/actions.mjs'
import { Session } from '../src/session.mjs'
import { planChatVision } from '../desktop/chat-vision.mjs'

const provider = { chatUrl: 'http://127.0.0.1:3400/v1/chat/completions', model: 'local', chatKey: 'private' }
const image = 'data:image/jpeg;base64,AAAA'
const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' }
const event = (content, finish_reason = null) =>
  'data: ' + JSON.stringify({ id: 'same-request', choices: [{ index: 0, delta: { content }, finish_reason }] }) + '\r\n\r\n'
const sse = (content) => new Response(event(content, 'stop') + 'data: [DONE]\r\n\r\n', { headers })

test('a valid drag preserves coordinates in any key order and a missing y2 is rejected', () => {
  const [drag] = parseResult('{"actions":[{"name":"drag","x":1,"x2":30,"y":2,"y2":40}]}')
  assert.deepEqual(drag, { name: 'drag', x: 1, y: 2, x2: 30, y2: 40 })
  assert.throws(() => parseResult('{"actions":[{"name":"drag","x":1,"y":2,"x2":30,"y":40}]}'))
})

test('distinct strokes with shared endpoints are allowed and identical strokes still hit the repeat guard', async () => {
  for (const offsets of [[10, 20, 30], [10, 10, 10]]) {
    const drawn = []
    const strokes = offsets.map((x) => ({ name: 'draw', points: [[1, 1], [x, 15], [40, 40]] }))
    const session = new Session({
      plan: ({ rounds }) => rounds === 1 ? strokes : [{ name: 'done', text: 'Done' }],
      perform: (a) => drawn.push(a),
    }, () => {})
    session.config = { ...session.config, mode: 'vision', guide: true, quick: false, speed: 'fast' }
    await session.submit('Draw the strokes')
    assert.equal(drawn.filter((a) => a.name === 'draw').length, new Set(offsets).size === 3 ? 3 : 2)
  }
})

test('prose cannot turn an example into a streamed input', async () => {
  const previews = []
  const task = { goal: 'Click Save', rounds: 1, history: [], config: { desktop: true, speed: 'fast' }, onStreamAction: (a) => previews.push(a) }
  const text = 'Do not run this example. {"actions":[{"name":"click","x":10,"y":20}]}'
  assert.throws(() => parseResult(text))
  await assert.rejects(planChatVision(provider, task, image, undefined, async () => sse(text)))
  assert.deepEqual(previews, [])
})

test('a repeated streamed key cannot emit a second input', async () => {
  const previews = []
  const task = { goal: 'Undo', rounds: 1, history: [], config: { desktop: true, speed: 'fast' }, onStreamAction: (a) => previews.push(a) }
  const text = '{"actions":[{"name":"key","key":"primary+z"},{"name":"key","key":"primary+z"}]}'
  await assert.rejects(planChatVision(provider, task, image, undefined, async () => sse(text)))
  assert.deepEqual(previews, [{ name: 'key', key: 'primary+z' }])
})
