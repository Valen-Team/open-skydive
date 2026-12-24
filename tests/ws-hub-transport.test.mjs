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
    if (!FakeWebSocket.pause) setImmediate(() => this.open())
  }
  open() {
    this.readyState = 1
    this.emit('open', {})
  }
  close() {
    this.readyState = 2
  }
  disconnect() {
    this.readyState = 3
    this.emit('close', {})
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

function setup(t, path, pause = false) {
  const previous = globalThis.WebSocket
  const oldEnv = process.env.SKYDIVE_WS_HUB
  globalThis.WebSocket = FakeWebSocket
  FakeWebSocket.instances = []
  FakeWebSocket.pause = pause
  process.env.SKYDIVE_WS_HUB = 'ws://127.0.0.1:8084/' + path
  t.after(() => {
    globalThis.WebSocket = previous
    if (oldEnv === undefined) delete process.env.SKYDIVE_WS_HUB
    else process.env.SKYDIVE_WS_HUB = oldEnv
  })
}

test('SKYDIVE_WS_HUB multiplexes planner requests over one persistent WebSocket', async (t) => {
  setup(t, 'hub')
  const actions = await planChatVision(provider, task, image)
  assert.deepEqual(actions, [{ name: 'click', x: 10, y: 20 }])
  assert.equal(FakeWebSocket.instances.length, 1)
  const ws = FakeWebSocket.instances[0]
  assert.equal(ws.url, 'ws://127.0.0.1:8084/hub')
  assert.equal(ws.sent.length, 1)
  assert.equal(ws.sent[0].type, 'req')
  assert.equal(ws.sent[0].path, '/v1/chat/completions')
  assert.equal(ws.sent[0].body.model, 'local')
  assert.deepEqual(ws.sent[0].headers, {})

  await planChatVision(provider, task, image)
  assert.equal(FakeWebSocket.instances.length, 1, 'second request reuses the same socket')
  assert.equal(ws.sent.length, 2)
})

test('aborting a request sends a cancel frame for its id and rejects with AbortError', async (t) => {
  setup(t, 'abort', true)
  const controller = new AbortController()
  const pending = planChatVision(provider, task, image, controller.signal)
  const warm = FakeWebSocket.instances[0]
  warm.hold = true
  warm.open()
  controller.abort()
  await assert.rejects(pending, (e) => e.name === 'AbortError')
  const cancel = warm.sent.find((m) => m.type === 'cancel')
  assert.ok(cancel, 'cancel frame sent')
  const req = warm.sent.filter((m) => m.type === 'req').at(-1)
  assert.equal(cancel.id, req.id)
})

test('aborting before open never transmits the cancelled screenshot', async (t) => {
  setup(t, 'early', true)
  const controller = new AbortController()
  const pending = planChatVision(provider, task, image, controller.signal)
  const socket = FakeWebSocket.instances[0]
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  socket.open()
  assert.deepEqual(socket.sent, [])
  await planChatVision(provider, task, image)
  assert.equal(socket.sent.length, 1)
})

test('a late old socket response and close cannot settle the replacement request', async (t) => {
  setup(t, 'reconnect', true)
  const first = planChatVision(provider, task, image)
  const old = FakeWebSocket.instances[0]
  old.hold = true
  old.open()
  old.close()
  const next = planChatVision(provider, task, image)
  const current = FakeWebSocket.instances[1]
  current.open()
  old.emit('message', { data: JSON.stringify({ id: current.sent[0].id, type: 'error' }) })
  old.disconnect()
  await assert.rejects(first)
  assert.equal((await next)[0].name, 'click')
})

test('hub endpoints must be local and free of credentials or query strings', async (t) => {
  setup(t, 'invalid')
  for (const endpoint of ['wss://example.org/hub', 'ws://user@localhost/hub', 'ws://localhost/?key=x', 'http://localhost/hub']) {
    process.env.SKYDIVE_WS_HUB = endpoint
    await assert.rejects(planChatVision(provider, task, image), /WS hub/)
  }
  assert.equal(FakeWebSocket.instances.length, 0)
})

test('a cancelled body ignores late chunks while another request completes', async (t) => {
  setup(t, 'body', true)
  const controller = new AbortController()
  const pending = planChatVision(provider, task, image, controller.signal)
  const socket = FakeWebSocket.instances[0]
  socket.hold = true
  socket.open()
  const id = socket.sent[0].id
  socket.emit('message', { data: JSON.stringify({ type: 'head', id, status: 200 }) })
  socket.hold = false
  const next = planChatVision(provider, task, image)
  await new Promise((resolve) => setImmediate(resolve))
  controller.abort()
  socket.emit('message', { data: JSON.stringify({ type: 'chunk', id, data: 'e30=' }) })
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal((await next)[0].name, 'click')
})
