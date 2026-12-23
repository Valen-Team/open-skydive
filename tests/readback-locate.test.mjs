import test from 'node:test'
import assert from 'node:assert/strict'
import { planChatVision } from '../desktop/chat-vision.mjs'

const provider = { chatUrl: 'http://127.0.0.1:3400/v1/chat/completions', model: 'local', chatKey: 'private' }
const endpoint = 'http://127.0.0.1:3400/desk/card'
const image = 'data:image/jpeg;base64,AAAA'
const reply = (actions) =>
  Response.json({ choices: [{ message: { content: JSON.stringify({ actions }) }, finish_reason: 'stop' }] })

function optIn(t) {
  const old = process.env.SKYDIVE_UI_CARD_URL
  t.after(() => {
    if (old === undefined) delete process.env.SKYDIVE_UI_CARD_URL
    else process.env.SKYDIVE_UI_CARD_URL = old
  })
  process.env.SKYDIVE_UI_CARD_URL = endpoint
}

test('a done claim after typing is re-checked against Document/Edit values and retried once', async (t) => {
  optIn(t)
  const card = { controls: [{ id: 'd1', name: 'Document', role: 'Document', x: 500, y: 500, w: 400, h: 300, value: 'something else' }] }
  const payloads = []
  const task = { goal: 'Type hello', rounds: 2, history: [{ name: 'type', text: 'hello world' }], config: { desktop: true }, onStreamAction() {} }
  await assert.rejects(
    planChatVision(provider, task, image, undefined, async (url, init) => {
      if (url === endpoint) return Response.json(card)
      payloads.push(JSON.parse(JSON.parse(init.body).messages[1].content[0].text))
      return reply([{ name: 'done', text: 'Done' }])
    }),
    /结果校验未通过/,
  )
  assert.equal(payloads.length, 2)
  assert.equal(payloads[0].validationFeedback, undefined)
  assert.match(payloads[1].validationFeedback, /UIA 回读校验未通过/)
})

test('a done claim passes when the typed text is present in the control value', async (t) => {
  optIn(t)
  const card = { controls: [{ id: 'd1', name: 'Document', role: 'Document', x: 500, y: 500, w: 400, h: 300, value: 'say hello world' }] }
  const task = { goal: 'Type hello', rounds: 2, history: [{ name: 'type', text: 'hello world' }], config: { desktop: true }, onStreamAction() {} }
  const actions = await planChatVision(provider, task, image, undefined, async (url) =>
    url === endpoint ? Response.json(card) : reply([{ name: 'done', text: 'Done' }]),
  )
  assert.deepEqual(actions, [{ name: 'done', text: 'Done' }])
})

test('a calculator goal is checked arithmetically against the display control', async (t) => {
  optIn(t)
  const card = (display) => ({ controls: [{ id: 'c1', name: 'Calculator display', role: 'Text', x: 500, y: 200, w: 300, h: 60, value: '显示为 ' + display }] })
  const task = { goal: '计算 23×47', rounds: 2, history: [], config: { desktop: true }, onStreamAction() {} }
  const bad = await planChatVision(provider, { ...task }, image, undefined, async (url) =>
    url === endpoint ? Response.json(card('1080')) : reply([{ name: 'done', text: 'Done' }]),
  ).catch((e) => e)
  assert.match(bad.message, /结果校验未通过/)
  const good = await planChatVision(provider, { ...task }, image, undefined, async (url) =>
    url === endpoint ? Response.json(card('1081')) : reply([{ name: 'done', text: 'Done' }]),
  )
  assert.deepEqual(good, [{ name: 'done', text: 'Done' }])
})

test('a cannot-find done claim runs the locator once and replans over highlighted candidates', async (t) => {
  optIn(t)
  const card = { controls: [{ id: 'u1', name: 'Other', role: 'Button', x: 10, y: 10, w: 20, h: 20 }] }
  const previousFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({ image: 'data:image/png;base64,BBBB' })
  t.after(() => {
    globalThis.fetch = previousFetch
  })
  const requests = []
  const task = { goal: 'Click Save', rounds: 1, history: [], config: { desktop: true }, onStreamAction() {} }
  const actions = await planChatVision(provider, task, image, undefined, async (url, init) => {
    if (url === endpoint) return Response.json(card)
    const body = JSON.parse(init.body)
    requests.push({ role: init.headers['X-Desk-Role'], user: JSON.parse(body.messages[1].content[0].text), img: body.messages[1].content[1].image_url.url })
    if (init.headers['X-Desk-Role'] === 'locate') {
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ candidates: [{ label: 'Save', x: 200, y: 300, w: 60, h: 30, confidence: 0.9 }] }) }, finish_reason: 'stop' }],
      })
    }
    if (requests.length === 1) return reply([{ name: 'done', text: '无法找到目标' }])
    return reply([{ name: 'click', target: 'l1' }])
  })
  assert.deepEqual(actions, [{ name: 'click', x: 200, y: 300 }])
  assert.equal(requests.length, 3)
  assert.equal(requests[1].role, 'locate')
  assert.equal(requests[2].img, 'data:image/png;base64,BBBB')
  assert.match(requests[2].user.locatorNote, /candidate boxes l1/)
  assert.ok(requests[2].user.uiControls.some((c) => c.id === 'l1' && c.role === 'Locate'))
})
