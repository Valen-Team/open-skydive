import test from 'node:test'
import assert from 'node:assert/strict'
import { planChatVision } from '../desktop/chat-vision.mjs'

const provider = { chatUrl: 'http://127.0.0.1:3400/v1/chat/completions', model: 'local', chatKey: 'private' }
const endpoint = 'http://127.0.0.1:3400/desk/card'
const image = 'data:image/jpeg;base64,AAAA'
const task = { goal: 'Pick the pencil', rounds: 1, history: [], config: { desktop: true } }
const card = {
  displayId: 12,
  secret: 'card-only',
  controls: [
    { id: 'u7', name: 'Pencil', role: 'Button', x: 120, y: 200, w: 40, h: 30, on: true, value: 'draft', visible: true, secret: 'control-only' },
    { name: 'no-id', role: 'Button', x: 300, y: 300 },
  ],
}

function optIn(t) {
  const old = process.env.SKYDIVE_UI_CARD_URL
  t.after(() => {
    if (old === undefined) delete process.env.SKYDIVE_UI_CARD_URL
    else process.env.SKYDIVE_UI_CARD_URL = old
  })
  process.env.SKYDIVE_UI_CARD_URL = endpoint
}

const reply = (actions) =>
  Response.json({ choices: [{ message: { content: JSON.stringify({ actions }) }, finish_reason: 'stop' }] })

test('main path projects listed controls and resolves target ids to their centre', async (t) => {
  optIn(t)
  const seen = []
  let payload
  const actions = await planChatVision(
    provider,
    { ...task, onStreamAction() {} },
    image,
    undefined,
    async (url, init) => {
      seen.push([url, init.method])
      if (url === endpoint) return Response.json(card)
      payload = JSON.parse(init.body)
      return reply([{ name: 'click', target: 'u7' }])
    },
  )
  assert.deepEqual(actions, [{ name: 'click', x: 120, y: 200 }])
  assert.deepEqual(seen, [
    [endpoint, 'GET'],
    [provider.chatUrl, 'POST'],
  ])
  const user = JSON.parse(payload.messages[1].content[0].text)
  assert.deepEqual(user.uiControls, [{ id: 'u7', name: 'Pencil', role: 'Button', x: 120, y: 200, w: 40, h: 30, on: true, value: 'draft' }])
  assert.match(payload.messages[0].content, /When uiControls is present/)
  assert.doesNotMatch(JSON.stringify(payload), /card-only|control-only|no-id/)
})

test('an unknown control id is rejected', async (t) => {
  optIn(t)
  await assert.rejects(
    planChatVision(provider, { ...task, onStreamAction() {} }, image, undefined, async (url) =>
      url === endpoint ? Response.json(card) : reply([{ name: 'click', target: 'u404' }]),
    ),
    /未知的画布控件/,
  )
})

test('without the streaming main path the card controls are not sent to the model', async (t) => {
  optIn(t)
  let payload
  const actions = await planChatVision(provider, task, image, undefined, async (url, init) => {
    if (url === endpoint) return Response.json(card)
    payload = JSON.parse(init.body)
    return reply([{ name: 'click', x: 10, y: 20 }])
  })
  assert.deepEqual(actions, [{ name: 'click', x: 10, y: 20 }])
  assert.doesNotMatch(JSON.stringify(payload), /uiControls|Pencil|u7/)
})

test('a card without a canvas group still supplies controls', async (t) => {
  optIn(t)
  let payload
  const actions = await planChatVision(
    provider,
    { ...task, onStreamAction() {} },
    image,
    undefined,
    async (url, init) => {
      if (url === endpoint) return Response.json({ controls: card.controls })
      payload = JSON.parse(init.body)
      return reply([{ name: 'click', target: 'u7' }])
    },
  )
  assert.deepEqual(actions, [{ name: 'click', x: 120, y: 200 }])
  assert.deepEqual(JSON.parse(payload.messages[1].content[0].text).uiControls, [
    { id: 'u7', name: 'Pencil', role: 'Button', x: 120, y: 200, w: 40, h: 30, on: true, value: 'draft' },
  ])
})
