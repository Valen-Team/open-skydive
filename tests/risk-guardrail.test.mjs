import test from 'node:test'
import assert from 'node:assert/strict'
import { Activity, TaskBudget } from '../src/activity.mjs'
import { planChatVision } from '../desktop/chat-vision.mjs'

const provider = { chatUrl: 'http://127.0.0.1:3400/v1/chat/completions', model: 'local', chatKey: 'private' }
const image = 'data:image/jpeg;base64,AAAA'
const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' }
const event = (content, finish_reason = null) =>
  'data: ' + JSON.stringify({ id: 'same-request', choices: [{ index: 0, delta: { content }, finish_reason }] }) + '\r\n\r\n'
const sse = (content) => new Response(event(content, 'stop') + 'data: [DONE]\r\n\r\n', { headers })
const reply = (actions) =>
  Response.json({ choices: [{ message: { content: JSON.stringify({ actions }) }, finish_reason: 'stop' }] })
const verdict = (allow, reason = '') =>
  Response.json({ choices: [{ message: { content: JSON.stringify({ allow, reason }) }, finish_reason: 'stop' }] })

function withEnv(t, name, value) {
  const old = process.env[name]
  t.after(() => {
    if (old === undefined) delete process.env[name]
    else process.env[name] = old
  })
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

test('a multi-clause goal asks for two paths and blocks when the guardrail denies', async (t) => {
  withEnv(t, 'SKYDIVE_DESK_VERIFY', 'auto')
  const calls = []
  const text = 'A'.repeat(220) + ' final instructions'
  const task = { goal: '打开设置，然后删除所有文件', rounds: 1, history: [], config: { desktop: true }, onStreamAction() {} }
  await assert.rejects(
    planChatVision(provider, task, image, undefined, async (url, init) => {
      const body = JSON.parse(init.body)
      calls.push({ role: init.headers['X-Desk-Role'], paths: init.headers['X-Desk-Paths'], body })
      if (init.headers['X-Desk-Role'] === 'verify') return verdict(false, '会删除文件')
      return reply([{ name: 'type', text }, { name: 'key', key: 'enter' }])
    }),
    /风险护栏已拦下：会删除文件/,
  )
  assert.equal(calls.length, 2)
  assert.equal(calls[0].paths, '2')
  assert.equal(calls[1].role, 'verify')
  assert.match(calls[1].body.messages[0].content, /risk guardrail/)
  const summary = JSON.parse(calls[1].body.messages[0].content ? calls[1].body.messages[1].content[0].text : '{}')
  assert.equal(summary.proposedActions[0].text, text)
  assert.equal(summary.proposedActions[1].key, 'enter')
})

test('the guardrail allows the batch when it returns allow=true', async (t) => {
  withEnv(t, 'SKYDIVE_DESK_VERIFY', 'on')
  const task = { goal: 'Open settings', rounds: 1, history: [], config: { desktop: true }, onStreamAction() {} }
  const actions = await planChatVision(provider, task, image, undefined, async (url, init) => {
    if (init.headers['X-Desk-Role'] === 'verify') return verdict(true)
    return reply([{ name: 'click', x: 10, y: 20 }])
  })
  assert.deepEqual(actions, [{ name: 'click', x: 10, y: 20 }])
})

test('even a multi-clause goal sends no extra headers or requests by default', async (t) => {
  withEnv(t, 'SKYDIVE_DESK_VERIFY', undefined)
  const calls = []
  const task = { goal: 'Click Save and then close the window', rounds: 1, history: [], config: { desktop: true }, onStreamAction() {} }
  await planChatVision(provider, task, image, undefined, async (url, init) => {
    calls.push({ role: init.headers['X-Desk-Role'], paths: init.headers['X-Desk-Paths'] })
    return reply([{ name: 'click', x: 10, y: 20 }])
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].paths, undefined)
  assert.equal(calls[0].role, undefined)
})

test('off disables verification and an opted-in review requires a complete affirmative verdict', async (t) => {
  withEnv(t, 'SKYDIVE_DESK_VERIFY', 'off')
  const multi = { goal: '打开设置，然后删除所有文件', rounds: 1, history: [], config: { desktop: true }, onStreamAction() {} }
  let count = 0
  await planChatVision(provider, multi, image, undefined, async () => {
    count++
    return reply([{ name: 'click', x: 10, y: 20 }])
  })
  assert.equal(count, 1)

  withEnv(t, 'SKYDIVE_DESK_VERIFY', 'on')
  for (const response of [new Response('bad', { status: 500 }), verdict('true'), verdict(null),
    Response.json({ choices: [{ finish_reason: 'length', message: { content: '{"allow":true}' } }] })]) {
    await assert.rejects(planChatVision(provider, multi, image, undefined, async (url, init) => {
      if (init.headers['X-Desk-Role'] === 'verify') return response
      return reply([{ name: 'click', x: 10, y: 20 }])
    }), /风险审核未完成/)
  }
})

test('streamed actions are held until the guardrail allows them and dropped when it denies', async (t) => {
  withEnv(t, 'SKYDIVE_DESK_VERIFY', 'on')
  for (const allow of [true, false]) {
    const previews = []
    const task = {
      goal: 'Send the message and delete it',
      rounds: 1,
      history: [],
      config: { desktop: true, speed: 'fast' },
      onStreamAction: (a) => previews.push(a),
    }
    const promise = planChatVision(provider, task, image, undefined, async (url, init) => {
      if (init.headers['X-Desk-Role'] === 'verify') return verdict(allow, allow ? '' : '会发送消息')
      return sse('{"actions":[{"name":"click","x":10,"y":20}]}')
    })
    if (allow) {
      assert.deepEqual(await promise, [{ name: 'click', x: 10, y: 20 }])
      assert.deepEqual(previews, [{ name: 'click', x: 10, y: 20 }])
    } else {
      await assert.rejects(promise, /风险护栏已拦下/)
      assert.deepEqual(previews, [])
    }
  }
})

test('a cancelled review or exhausted budget drops the held stream and settles requests', async (t) => {
  withEnv(t, 'SKYDIVE_DESK_VERIFY', 'on')
  for (const limit of [1, 2]) {
    const controller = new AbortController()
    const activity = new Activity()
    activity.budget = new TaskBudget({ unit: 'calls', limit }, () => {})
    const previews = []
    let calls = 0
    const task = {
      goal: 'Click Save', rounds: 1, history: [], activity,
      config: { desktop: true, speed: 'fast' }, onStreamAction: (a) => previews.push(a),
    }
    const pending = planChatVision(provider, task, image, controller.signal, async (url, init) => {
      calls++
      if (init.headers['X-Desk-Role'] === 'verify') {
        controller.abort()
        return verdict(true)
      }
      return sse('{"actions":[{"name":"click","x":10,"y":20}]}')
    })
    await assert.rejects(pending, limit === 1 ? /预算/ : { name: 'AbortError' })
    assert.equal(calls, limit)
    assert.equal(activity.calls.length, limit)
    assert.ok(activity.calls.every((call) => call.ms != null))
    assert.deepEqual(previews, [])
  }
})
