import test from 'node:test'
import assert from 'node:assert/strict'
import { describe, fixDragEndKey, parseResult } from '../src/actions.mjs'
import { planChatVision } from '../desktop/chat-vision.mjs'

const provider = { chatUrl: 'http://127.0.0.1:3400/v1/chat/completions', model: 'local', chatKey: 'private' }
const image = 'data:image/jpeg;base64,AAAA'
const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' }
const event = (content, finish_reason = null) =>
  'data: ' + JSON.stringify({ id: 'same-request', choices: [{ index: 0, delta: { content }, finish_reason }] }) + '\r\n\r\n'
const sse = (content) => new Response(event(content, 'stop') + 'data: [DONE]\r\n\r\n', { headers })

test('a duplicated y end-key in a drag is renamed to y2 before parsing', () => {
  assert.equal(fixDragEndKey('{"x2":30,"y":40}'), '{"x2":30,"y2":40}')
  assert.equal(fixDragEndKey('{"x2":30,"y2":40}'), '{"x2":30,"y2":40}')
  const [a] = parseResult('{"actions":[{"name":"drag","x":1,"y":2,"x2":30,"y":40}]}')
  assert.deepEqual(a, { name: 'drag', x: 1, y: 2, x2: 30, y2: 40 })
})

test('describe() distinguishes multi-stroke draws by their points', () => {
  const first = { name: 'draw', points: [[10, 10], [20, 20]] }
  const second = { name: 'draw', points: [[30, 30], [40, 40]] }
  assert.notEqual(describe(first), describe(second))
  assert.match(describe(first), /2点/)
})

test('streamed prose and a tool_call wrapper around the envelope are tolerated', async () => {
  const previews = []
  const task = { goal: 'Click Save', rounds: 1, history: [], config: { desktop: true, speed: 'fast' }, onStreamAction: (a) => previews.push(a) }
  const text = 'I will click Save now.\n<tool_call>\n{"actions":[{"name":"click","x":10,"y":20}]}\n</tool_call>'
  const actions = await planChatVision(provider, task, image, undefined, async () => sse(text))
  assert.deepEqual(actions, [{ name: 'click', x: 10, y: 20 }])
  assert.deepEqual(previews, [{ name: 'click', x: 10, y: 20 }])
})

test('repeated key actions in one streamed plan are not treated as duplicate inputs', async () => {
  const previews = []
  const task = { goal: 'Undo twice', rounds: 1, history: [], config: { desktop: true, speed: 'fast' }, onStreamAction: (a) => previews.push(a) }
  const text = '{"actions":[{"name":"key","key":"primary+z"},{"name":"key","key":"primary+z"}]}'
  const actions = await planChatVision(provider, task, image, undefined, async () => sse(text))
  assert.equal(actions.length, 2)
  assert.deepEqual(previews, [
    { name: 'key', key: 'primary+z' },
    { name: 'key', key: 'primary+z' },
  ])
})

test('parseResult tolerates prose before the final JSON envelope', () => {
  const [a] = parseResult('I will click it. {"actions":[{"name":"click","x":10,"y":20}]}')
  assert.deepEqual(a, { name: 'click', x: 10, y: 20 })
})
