import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { loadConfig, modelMenu, selectModel } from '../desktop/config.mjs'
import { draftConfig } from '../desktop/setup.mjs'
import { probeConnection } from '../desktop/probe.mjs'
import { isLoopbackUrl, planChatVision } from '../desktop/chat-vision.mjs'
import { ANTHROPIC_URL, planAnthropic } from '../desktop/anthropic.mjs'

const IMAGE = 'data:image/jpeg;base64,AAAA'

test('Chat rejects a missing model before sending a screenshot', async () => {
  let sent = false
  for (const model of [undefined, '  ', 123]) {
    await assert.rejects(
      planChatVision({ chatUrl: 'http://localhost/v1/chat/completions', model },
        { config: {} }, IMAGE, new AbortController().signal, async () => { sent = true }),
      /模型名称/,
    )
  }
  assert.equal(sent, false)
})

test('Chat visual fallback only requests one independent target and can resolve its canvas ID', async () => {
  const actions = await planChatVision(
    { chatUrl: 'http://localhost/v1/chat/completions', model: ' deepseek-v4.1-flash-1017 ' },
    {
      goal: 'Mark the title field', reviewing: true,
      controls: { title: { x: 300, y: 400 } },
      config: { guide: true, instructions: 'Unrelated preferences' }, history: [], rounds: 1,
    },
    IMAGE,
    new AbortController().signal,
    async (_url, init) => {
      const { model, max_tokens, messages, stream, thinking } = JSON.parse(init.body)
      assert.equal(model, 'deepseek-v4.1-flash-1017')
      assert.ok(max_tokens < 256)
      assert.deepEqual(thinking, { type: 'disabled' })
      assert.equal(stream, undefined)
      assert.match(messages[0].content, /single requested UI element/)
      assert.deepEqual(JSON.parse(messages[1].content[0].text), {
        mode: 'Guide only. Locate one target.',
        currentRequest: 'Mark the title field',
        practiceCanvasControls: { title: { x: 300, y: 400 } },
        completedActions: [],
        step: 1,
      })
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '{"actions":[{"name":"mark","target":"title"}]}' } }],
      })
    },
  )
  assert.deepEqual(actions.map(({ name, x, y }) => [name, x, y]), [['mark', 300, 400]])
})

test('Ollama and LM Studio allow keyless loopback connections while remote hosts require a key', async () => {
  assert.equal(isLoopbackUrl('http://127.0.0.1:11434/v1'), true)
  assert.equal(isLoopbackUrl('http://localhost:1234/v1'), true)
  assert.equal(isLoopbackUrl('http://[::1]:11434/v1'), true)
  assert.equal(isLoopbackUrl('https://openrouter.ai/api/v1'), false)

  const ollama = draftConfig({ provider: 'ollama', model: 'qwen2.5vl', token: '' })
  assert.equal(selectModel(ollama, 'chat').model, 'qwen2.5vl')
  assert.equal(selectModel(ollama, 'chat').chatKey, '')
  assert.equal(modelMenu(ollama).chat.local, true)

  assert.throws(() =>
    draftConfig({ provider: 'ollama', baseUrl: 'https://remote.example/v1', model: 'qwen2.5vl', token: '' }),
  )
  assert.throws(() => draftConfig({ provider: 'openrouter', model: 'anthropic/claude-sonnet-4.5', token: '' }))

  let seen
  const actions = await planChatVision(
    selectModel(ollama, 'chat'),
    { goal: 'Click Save', config: { desktop: true }, history: [], memory: [], rounds: 1 },
    IMAGE,
    new AbortController().signal,
    async (url, init) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) }
      return {
        ok: true,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { content: '{"actions":[{"name":"click","x":300,"y":400}]}' } }],
        }),
      }
    },
  )
  assert.equal(seen.url, 'http://127.0.0.1:11434/v1/chat/completions')
  assert.equal(seen.headers.Authorization, undefined)
  assert.equal(actions[0].name, 'click')
  assert.equal(actions[0].x, 300)

  const probed = await probeConnection(
    { provider: 'lmstudio', model: 'qwen2.5-vl-7b', token: '' },
    {
      send: async (url, init) => {
        assert.equal(String(url), 'http://127.0.0.1:1234/v1/chat/completions')
        assert.equal(init.headers.Authorization, undefined)
        return {
          ok: true,
          body: Readable.from([
            Buffer.from(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'OK' } }] })),
          ]),
        }
      },
    },
  )
  assert.equal(probed, 'text')
})

test('OpenRouter and native Anthropic Claude send isolated credentials and parse actions', async () => {
  const or = draftConfig({ provider: 'openrouter', model: 'anthropic/claude-sonnet-4.5', token: 'or-secret' })
  assert.equal(modelMenu(or).chat.endpoint, 'https://openrouter.ai')
  assert.equal(modelMenu(or).chat.local, false)
  assert.doesNotMatch(JSON.stringify(modelMenu(or)), /or-secret/)

  const claude = draftConfig({ provider: 'anthropic', model: 'claude-sonnet-4-5', token: 'sk-ant-secret' })
  assert.equal(modelMenu(claude).anthropic.endpoint, 'https://api.anthropic.com')
  assert.doesNotMatch(JSON.stringify(modelMenu(claude)), /sk-ant-secret/)

  let seen
  const actions = await planAnthropic(
    selectModel(claude, 'anthropic'),
    { goal: 'Circle Play', config: { desktop: true, guide: true }, history: [], memory: [], rounds: 1 },
    IMAGE,
    new AbortController().signal,
    async (url, init) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) }
      return {
        ok: true,
        json: async () => ({
          content: [{ type: 'text', text: '{"actions":[{"name":"mark","x":500,"y":500,"width":80,"height":80}]}' }],
          usage: { input_tokens: 120, output_tokens: 24 },
        }),
      }
    },
  )
  assert.equal(seen.url, ANTHROPIC_URL)
  assert.equal(seen.headers['x-api-key'], 'sk-ant-secret')
  assert.equal(seen.headers['anthropic-version'], '2023-06-01')
  assert.equal(seen.body.messages[0].content[1].source.media_type, 'image/jpeg')
  assert.equal(actions[0].name, 'mark')

  const probed = await probeConnection(
    { provider: 'anthropic', model: 'claude-sonnet-4-5', token: 'sk-ant-secret' },
    {
      send: async (url, init) => {
        assert.equal(String(url), ANTHROPIC_URL)
        assert.equal(init.headers['x-api-key'], 'sk-ant-secret')
        return {
          ok: true,
          body: Readable.from([Buffer.from(JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }))]),
        }
      },
    },
  )
  assert.equal(probed, 'text')

  const envCfg = loadConfig('/missing', { OPENROUTER_API_KEY: 'or-env-key' })
  assert.equal(selectModel(envCfg, 'chat').chatUrl.href, 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(selectModel(envCfg, 'chat').model, 'anthropic/claude-sonnet-4.5')

  const odEnvCfg = loadConfig('/missing', { OPENDESIGN_API_KEY: 'od-env-key' })
  assert.equal(selectModel(odEnvCfg, 'chat').chatUrl.href, 'https://amr-link.open-design.ai/v1/chat/completions')
  assert.equal(selectModel(odEnvCfg, 'chat').model, 'gpt-6-luna')
  const odDraft = draftConfig({ provider: 'opendesign', model: 'gpt-6-luna', token: 'od-secret' })
  assert.equal(selectModel(odDraft, 'chat').chatUrl.href, 'https://amr-link.open-design.ai/v1/chat/completions')
  assert.equal(selectModel(odDraft, 'chat').chatKey, 'od-secret')

  // CHAT_BASE_URL must never inherit OPENROUTER_API_KEY, and file://localhost is not loopback.
  assert.equal(isLoopbackUrl('file://localhost/etc/passwd'), false)
  const isolated = loadConfig('/missing', {
    CHAT_BASE_URL: 'http://127.0.0.1:11434/v1',
    OPENROUTER_API_KEY: 'or-should-not-leak',
  })
  assert.equal(selectModel(isolated, 'chat').chatKey, '')
  const remoteUnkeyed = loadConfig('/missing', {
    CHAT_BASE_URL: 'https://remote.invalid/v1',
    OPENROUTER_API_KEY: 'or-should-not-leak',
  })
  assert.throws(() => selectModel(remoteUnkeyed, 'chat'), /未配置/)

  // Probe accepts array message.content from OpenAI-compatible gateways.
  const arrayProbe = await probeConnection(
    { provider: 'openrouter', model: 'anthropic/claude-sonnet-4.5', token: 'or-secret' },
    {
      send: async () => ({
        ok: true,
        body: Readable.from([
          Buffer.from(
            JSON.stringify({
              choices: [{ finish_reason: 'stop', message: { content: [{ type: 'text', text: 'OK' }] } }],
            }),
          ),
        ]),
      }),
    },
  )
  assert.equal(arrayProbe, 'text')
})
