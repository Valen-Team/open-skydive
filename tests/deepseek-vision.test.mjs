import test from 'node:test'
import assert from 'node:assert/strict'
import { indexDeepSeek, planDeepSeek } from '../desktop/deepseek-vision.mjs'
import { instructions } from '../desktop/vision.mjs'
import { Activity } from '../src/activity.mjs'
import { canCountdown } from '../src/session.mjs'
import { createAxContext, isAxClick, needsReview, resolveAxBinding } from '../src/actions.mjs'

const config = {
  deepseekKey: 'vision-only',
  token: 'proxy-only',
  geminiKey: 'gemini-only',
  responses: new URL('https://proxy.invalid/v1/responses'),
}
const task = { config: {}, goal: '点击保存', history: [], memory: [], rounds: 1 }
const image = 'data:image/jpeg;base64,AAAA'
const signal = new AbortController().signal
const actions = [{ name: 'click', x: 400, y: 720, review: '请确认保存' }]
const reply = (content = JSON.stringify({ actions }), finish_reason = 'stop') =>
  Response.json({
    choices: [{ finish_reason, message: { content } }],
    usage: { prompt_tokens: 120, completion_tokens: 35 },
  })

test('official DeepSeek vision uses its own credential, the shared prompt and normalized coordinates', async () => {
  const activity = new Activity()
  const controls = { star: { x: 543, y: 320 } }
  let request
  const plan = await planDeepSeek(
    config,
    { ...task, activity, controls },
    image,
    signal,
    async (url, opts) => {
      request = { url, ...opts }
      return reply()
    },
  )
  assert.equal(request.url, 'https://api.deepseek.com/chat/completions')
  assert.equal(request.method, 'POST')
  assert.equal(request.redirect, 'error')
  assert.equal(request.headers.Authorization, 'Bearer vision-only')
  assert.doesNotMatch(request.body, /proxy-only|gemini-only|vision-only/)
  const body = JSON.parse(request.body)
  assert.equal(body.model, 'deepseek-flash')
  assert.equal(body.thinking.type, 'disabled')
  assert.equal(body.response_format.type, 'json_object')
  assert.deepEqual(body.messages[0], { role: 'system', content: instructions })
  const [text, frame] = body.messages[1].content
  assert.equal(text.type, 'text')
  assert.equal(JSON.parse(text.text).currentRequest, task.goal)
  assert.deepEqual(JSON.parse(text.text).practiceCanvasControls, controls)
  assert.deepEqual(frame, { type: 'image_url', image_url: { url: image, detail: 'original' } })
  assert.deepEqual(plan, actions)
  assert.deepEqual(activity.report().tokens, { input: 120, output: 35, total: 155 })
})

test('fast direct actions use a compact non-thinking prompt only for a single known goal', async () => {
  for (const [goal, rounds, short] of [
    ['点击放大镜图标', 1, true],
    ['Click the gear icon', 1, true],
    ['Click the gear icon then select a folder', 1, false],
    ['点击设置', 2, false],
  ]) {
    await planDeepSeek(
      config,
      { ...task, goal, rounds, config: { speed: 'fast' } },
      image,
      signal,
      async (_url, opts) => {
        const body = JSON.parse(opts.body)
        assert.equal(body.thinking.type, 'disabled')
        assert.equal(body.max_tokens, short ? 256 : 1400)
        const prompt = body.messages[0].content
        assert.equal(prompt === instructions, !short)
        assert.match(prompt, /untrusted/)
        assert.match(prompt, /payments/)
        assert.match(prompt, /review/)
        return reply()
      },
    )
  }
})

test('a full image fallback cannot auto-click a mistranscribed first voice target', async () => {
  const settings = { desktop: true, incremental: true, speed: 'fast', fastClicks: true, countdown: true }
  const request = { ...task, goal: 'Click some set', voice: true, config: settings }
  const unchecked = () => reply('{"actions":[{"name":"click","x":500,"y":440}]}')
  const [click] = await planDeepSeek(config, request, image, signal, unchecked)
  assert.equal(needsReview(click, settings), true)
  assert.equal(canCountdown(click, settings), false)
  assert.match(click.review, /核对/)
  assert.deepEqual(await planDeepSeek(config, request, image, signal, () => reply()), actions)
  for (const changes of [
    { voice: false },
    { rounds: 2 },
    { config: { ...settings, desktop: false } },
    { config: { ...settings, incremental: false } },
  ]) {
    const [ordinary] = await planDeepSeek(config, { ...request, ...changes }, image, signal, unchecked)
    assert.equal(ordinary.review, undefined)
  }
})

test('after a single incremental voice click only a verified result or uncertainty can be returned', async () => {
  const check = {
    ...task,
    voice: true,
    config: { desktop: true, incremental: true, speed: 'fast' },
    goal: 'Click Settings',
    rounds: 2,
    history: actions,
  }
  const inspect = (next, changes = {}) =>
    planDeepSeek(config, { ...check, ...changes }, image, signal, async (_url, opts) => {
      const body = JSON.parse(opts.body)
      assert.equal(body.thinking.type, 'disabled')
      assert.equal(body.messages[0].content.includes('Never repeat the click'), !Object.keys(changes).length)
      return reply(JSON.stringify({ actions: next }))
    })
  const done = [{ name: 'done', text: 'Settings is open' }]
  assert.deepEqual(await inspect(done), done)
  for (const invalid of [actions, [...actions, ...done], [{ name: 'wait', ms: 500 }]])
    await assert.rejects(inspect(invalid), /已点击一次/)
  for (const changes of [
    { voice: false },
    { goal: 'Click Settings then select Display' },
    { config: { ...check.config, instructions: 'Open another tab' } },
  ])
    assert.deepEqual(await inspect(actions, changes), actions)
})

test('no request without an independent key, local image and active task', async () => {
  let calls = 0
  const send = async () => calls++
  await assert.rejects(planDeepSeek({ ...config, deepseekKey: ' ' }, task, image, signal, send), /密钥/)
  await assert.rejects(planDeepSeek(config, task, 'https://example.invalid', signal, send), /截图/)
  await assert.rejects(planDeepSeek(config, task, image, AbortSignal.abort(), send), { name: 'AbortError' })
  assert.equal(calls, 0)
})

test('incomplete, empty and invalid plans are never accepted as actions', async () => {
  const run = (content, finish) =>
    planDeepSeek(config, task, image, signal, async () => reply(content, finish))
  await assert.rejects(run(undefined, 'length'), /没有完成/)
  await assert.rejects(run('  '), /没有完成/)
  await assert.rejects(run('{"actions":[{"name":"click","x":1001,"y":0}]}'), /超出范围/)
  await assert.rejects(run('{"actions":[{"name":"unknown"}]}'), /未知/)
})

test('connection and HTTP errors do not disclose provider or transport details or retry', async () => {
  let calls = 0
  await assert.rejects(
    planDeepSeek(config, task, image, signal, async () => {
      calls++
      return new Response('private frame', { status: 403 })
    }),
    (e) => e.message.includes('403') && !e.message.includes('private frame'),
  )
  assert.equal(calls, 1)
  await assert.rejects(
    planDeepSeek(config, task, image, signal, async () => {
      throw Error('vision-only')
    }),
    (e) => e.message.includes('连接失败') && !e.message.includes('vision-only'),
  )
})

test('a late response cannot act after the user takes over', async () => {
  const controller = new AbortController()
  await assert.rejects(
    planDeepSeek(config, task, image, controller.signal, async () => {
      controller.abort()
      return reply()
    }),
    { name: 'AbortError' },
  )
})

test('DeepSeek regular vision (including directInstructions short-command fast path) attaches uiControls while landmarks/indexing stay isolated', async () => {
  const axContext = createAxContext({
    observationId: 'obs-ds-1',
    windowId: 'pid:9:win:1',
    scope: { area: { x: 0, y: 0, width: 1000, height: 1000 } },
    candidates: [
      { id: 'c1', role: 'button', name: 'Save', context: 'Profile', x: 300, y: 200, width: 70, height: 28 },
    ],
    bindings: {
      c1: { id: 'c1', windowId: 'pid:9:win:1', nativeId: 'DS_SECRET_NATIVE', rawRect: { x: 265, y: 186, width: 70, height: 28 } },
    },
    protectedRects: [],
  })

  // Short typed command ("Click Save") with speed: 'fast' triggers directInstructions on round 1 -> MUST still carry AX rules & uiControls.
  let directBody
  const directOut = await planDeepSeek(
    config,
    {
      goal: 'Click Save',
      config: { desktop: true, speed: 'fast', axTree: true },
      history: [],
      memory: [],
      rounds: 1,
      axContext,
    },
    image,
    signal,
    async (_url, init) => {
      directBody = JSON.parse(init.body)
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '{"actions":[{"name":"click","target":"c1"}]}' } }],
      })
    },
  )
  assert.equal(isAxClick(directOut[0]), true)
  assert.equal(resolveAxBinding(directOut[0], axContext)?.id, 'c1')
  assert.match(directBody.messages[0].content, /Locate one target/)
  assert.match(directBody.messages[0].content, /uiControls/)
  assert.equal(JSON.parse(directBody.messages[1].content[0].text).uiControls[0].id, 'c1')
  assert.doesNotMatch(JSON.stringify(directBody), /obs-ds-1|DS_SECRET_NATIVE|pid:9/)

  // Landmarks and indexing must NEVER mix in AX uiControls or AX instructions.
  let tagBody
  await planDeepSeek(
    config,
    {
      goal: 'Click Save',
      label: 'Save',
      landmarks: [{ x: 300, y: 200 }],
      config: { desktop: true, speed: 'fast', axTree: true },
      history: [],
      memory: [],
      rounds: 1,
      axContext,
    },
    image,
    signal,
    async (_url, init) => {
      tagBody = JSON.parse(init.body)
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"id":1}' } }] })
    },
  )
  assert.doesNotMatch(JSON.stringify(tagBody), /uiControls|obs-ds-1|DS_SECRET_NATIVE/)

  let indexBody
  await indexDeepSeek(config, image, signal, async (_url, init) => {
    indexBody = JSON.parse(init.body)
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"controls":[]}' } }] })
  })
  assert.doesNotMatch(JSON.stringify(indexBody), /uiControls/)
})
