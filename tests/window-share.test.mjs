import test from 'node:test'
import assert from 'node:assert/strict'
import { windowShare } from '../desktop/window-share.mjs'

function setup() {
  const image = (bytes) => ({
    getSize: () => ({ width: 2, height: 1 }),
    isEmpty: () => false,
    toPNG: () => bytes,
    toBitmap: () => Buffer.from(bytes),
    toDataURL: () => bytes.toString('hex'),
  })
  const target = {
    id: 'window:3:0',
    name: 'Report',
    thumbnail: image(Buffer.alloc(8, 255)),
  }
  const plans = []
  const env = {
    target,
    plans,
    active: true,
    actions: [{ name: 'done', text: 'Hello' }],
    sources: [target, { id: 'window:1:0', name: 'Self' }, { id: 'screen:1:0', name: 'Screen' }],
  }
  const share = windowShare({
    ownId: 'window:1:0',
    allowed: () => env.active,
    sources: async (options) => {
      assert.deepEqual(options.types, ['window'])
      return env.sources
    },
    bitmap: { createFromBuffer: image, createFromBitmap: image },
    plan: async (...args) => {
      plans.push(args)
      return env.actions
    },
  })
  return Object.assign(env, share)
}
const ask = { action: 'ask', question: 'What?', version: 1 }
async function preview(env) {
  assert.deepEqual((await env.request({ action: 'list' })).windows, [{ id: 'window:3:0', name: 'Report' }])
  return env.request({ action: 'capture', id: 'window:3:0' })
}
test('only the exact latest masked preview reaches the planner, without side channels', async () => {
  const env = setup()
  await preview(env)
  const masked = await env.request({
    action: 'mask',
    version: 1,
    rect: { x: 0, y: 0, right: 0.48, bottom: 1 },
  })
  assert.equal(masked.frame, '000000ffffffffff')
  await assert.rejects(env.request(ask), /Refresh/)
  assert.equal(env.plans.length, 0)
  assert.deepEqual(await env.request({ ...ask, version: 2 }), {
    answer: 'Hello',
  })
  const [[task, frame]] = env.plans
  assert.equal(frame, masked.frame)
  assert.deepEqual(task.memory, [])
  assert.equal(task.controls, undefined)
  assert.equal(task.latestScreenText, undefined)
  env.actions = [{ name: 'click' }]
  await assert.rejects(env.request({ ...ask, version: 2 }), /Read-only/)
})
test('identity changes, hidden sources, changed scope and cancellation never fall back', async () => {
  for (const revoke of [
    (e) => (e.target.name = 'Other'),
    (e) => (e.sources = []),
    (e) => (e.active = false),
    (e) => e.close(),
  ]) {
    const env = setup()
    await preview(env)
    revoke(env)
    await assert.rejects(env.request(ask))
    assert.equal(env.plans.length, 0)
  }
})
test('a lost source cannot be reused even when its name and ID reappear', async () => {
  const env = setup()
  await preview(env)
  const previous = env.sources
  env.sources = []
  await assert.rejects(env.request(ask))
  env.sources = previous
  await assert.rejects(env.request({ action: 'capture', id: env.target.id }))
})
test('refresh stays bound and invalidates the previous preview', async () => {
  const env = setup()
  await preview(env)
  await env.request({ action: 'capture', id: env.target.id })
  await assert.rejects(env.request(ask))
  await assert.rejects(env.request({ action: 'capture', id: 'screen:1:0' }))
  assert.equal(env.plans.length, 0)
})
