import test from 'node:test'
import assert from 'node:assert/strict'
import { planChatVision } from '../desktop/chat-vision.mjs'

const provider = { chatUrl: 'http://127.0.0.1:3400/v1/chat/completions', model: 'local', chatKey: 'private' }
const image = 'data:image/jpeg;base64,AAAA'
const task = { goal: 'Click Save', rounds: 1, history: [], config: { desktop: true } }
const reply = JSON.stringify({
  choices: [{ message: { content: '{"actions":[{"name":"click","x":10,"y":20}]}' }, finish_reason: 'stop' }],
})

class FakeWebSocket {
  static instances = []
  constructor(url) {
    this.url = url
    this.readyState = 0
    this.sent = []
    this.listeners = new Map()
    FakeWebSocket.instances.push(this)
    setTimeout(() => {
      this.readyState = 1
      this.emit('open', {})
    }, 0)
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(fn)
  }
  emit(type, ev) {
    for (const fn of this.listeners.get(type) || []) fn(ev)
  }
  send(text) {
    const m = JSON.parse(text)
    this.sent.push(m)
    if (m.type !== 'req' || this.hold) return
    const chunk = Buffer.from(reply, 'utf8').toString('base64')
    setTimeout(() => {
      this.emit('message', { data: JSON.stringify({ type: 'head', id: m.id, status: 200, headers: { 'content-type': 'application/json' } }) })
      this.emit('message', { data: JSON.stringify({ type: 'chunk', id: m.id, data: chunk }) })
      this.emit('message', { data: JSON.stringify({ type: 'end', id: m.id }) })
    }, 0)
  }
}

test('SKYDIVE_WS_HUB multiplexes planner requests over one persistent WebSocket', async (t) => {
  const previous = globalThis.WebSocket
  const oldEnv = process.env.SKYDIVE_WS_HUB
  globalThis.WebSocket = FakeWebSocket
  process.env.SKYDIVE_WS_HUB = 'ws://127.0.0.1:8084/hub'
  t.after(() => {
    globalThis.WebSocket = previous
    if (oldEnv === undefined) delete process.env.SKYDIVE_WS_HUB
    else process.env.SKYDIVE_WS_HUB = oldEnv
  })

  const actions = await planChatVision(provider, task, image)
  assert.deepEqual(actions, [{ name: 'click', x: 10, y: 20 }])
  assert.equal(FakeWebSocket.instances.length, 1)
  const ws = FakeWebSocket.instances[0]
  assert.equal(ws.url, 'ws://127.0.0.1:8084/hub')
  assert.equal(ws.sent.length, 1)
  assert.equal(ws.sent[0].type, 'req')
  assert.equal(ws.sent[0].path, '/v1/chat/completions')
  assert.equal(ws.sent[0].body.model, 'local')

  await planChatVision(provider, task, image)
  assert.equal(FakeWebSocket.instances.length, 1, 'second request reuses the same socket')
  assert.equal(ws.sent.length, 2)
})

test('aborting a request sends a cancel frame for its id and rejects with AbortError', async (t) => {
  const previous = globalThis.WebSocket
  const oldEnv = process.env.SKYDIVE_WS_HUB
  globalThis.WebSocket = FakeWebSocket
  process.env.SKYDIVE_WS_HUB = 'ws://127.0.0.1:8084/hub'
  t.after(() => {
    globalThis.WebSocket = previous
    if (oldEnv === undefined) delete process.env.SKYDIVE_WS_HUB
    else process.env.SKYDIVE_WS_HUB = oldEnv
  })

  // Ensure a socket exists and is open, then hold responses.
  const warm = FakeWebSocket.instances[0] || new FakeWebSocket('ws://127.0.0.1:8084/hub')
  warm.hold = true
  const controller = new AbortController()
  const pending = planChatVision(provider, task, image, controller.signal)
  await new Promise((resolve) => setTimeout(resolve, 10))
  controller.abort()
  await assert.rejects(pending, (e) => e.name === 'AbortError')
  const cancel = warm.sent.find((m) => m.type === 'cancel')
  assert.ok(cancel, 'cancel frame sent')
  const req = warm.sent.filter((m) => m.type === 'req').at(-1)
  assert.equal(cancel.id, req.id)
})
