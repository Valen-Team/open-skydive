import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import { devNull } from 'node:os'
import {
  inspectApiKey,
  providerHost,
  requiresProviderConfirmation,
} from '../src/key-detect.mjs'
import {
  discoverLocalModels,
  isLikelyVisionModel,
  LOCAL_SERVICES,
  rankLocalModels,
} from '../desktop/local-discovery.mjs'
import { loadConfig, modelMenu, selectModel } from '../desktop/config.mjs'
import { draftConfig } from '../desktop/setup.mjs'
import { buildDeciders, configureExecution } from '../desktop/decision-provider.mjs'
import { nativePlanner } from '../desktop/native-route.mjs'

test('local key detection recommends unambiguous providers, flags shared sk- prefix, and never echoes secrets', () => {
  const geminiKey = 'AIzaSyFakeSecretValue123456'
  const antKey = 'sk-ant-api03-FakeSecretValue'
  const orKey = 'sk-or-v1-FakeSecretValue12345'
  const sharedSk = 'sk-FakeSharedPrefixValue12345'
  const projSk = 'sk-proj-FakeSharedPrefix12345'

  const gem = inspectApiKey(geminiKey)
  assert.equal(gem.kind, 'suggested')
  assert.equal(gem.provider, 'gemini')
  assert.equal(gem.endpoint, 'https://generativelanguage.googleapis.com')
  assert.doesNotMatch(JSON.stringify(gem), /FakeSecretValue/)

  const ant = inspectApiKey(antKey)
  assert.equal(ant.kind, 'suggested')
  assert.equal(ant.provider, 'anthropic')
  assert.equal(ant.endpoint, 'https://api.anthropic.com')
  assert.doesNotMatch(JSON.stringify(ant), /FakeSecretValue/)

  const or = inspectApiKey(orKey)
  assert.equal(or.kind, 'suggested')
  assert.equal(or.provider, 'openrouter')
  assert.equal(or.endpoint, 'https://openrouter.ai')

  for (const token of [sharedSk, projSk]) {
    const amb = inspectApiKey(token)
    assert.equal(amb.kind, 'ambiguous')
    assert.equal(amb.provider, null)
    assert.deepEqual(amb.candidates, ['openai', 'deepseek', 'proxy'])
    assert.doesNotMatch(JSON.stringify(amb), /FakeSharedPrefix/)
    // Must require explicit confirmation before sending to any provider.
    assert.equal(requiresProviderConfirmation(amb, 'openai', null), true)
    assert.equal(requiresProviderConfirmation(amb, 'deepseek', null), true)
    assert.equal(requiresProviderConfirmation(amb, 'openai', 'deepseek'), true)
    assert.equal(requiresProviderConfirmation(amb, 'openai', 'openai'), false)
  }

  // Unambiguous key matching another selected provider also requires confirmation.
  assert.equal(requiresProviderConfirmation(gem, 'openai', null), true)
  assert.equal(requiresProviderConfirmation(gem, 'gemini', null), false)
  assert.equal(requiresProviderConfirmation(ant, 'openai', null), true)
  assert.equal(requiresProviderConfirmation(ant, 'anthropic', null), false)
  assert.equal(requiresProviderConfirmation(or, 'openai', null), true)
  assert.equal(requiresProviderConfirmation(or, 'openrouter', null), false)

  // Invalid/control-char or empty keys do not suggest any provider.
  assert.equal(inspectApiKey('').kind, 'empty')
  assert.equal(inspectApiKey('AIza\nnewline').kind, 'invalid')
  assert.equal(providerHost('gemini'), 'https://generativelanguage.googleapis.com')
  assert.equal(providerHost('unknown'), '')
})

test('local discovery probes only literal loopback endpoints with redirect:error, bounded timeout, and ranks vision models first', async () => {
  assert.deepEqual(
    LOCAL_SERVICES.map((s) => `${s.host}:${s.port}${s.path}`),
    ['127.0.0.1:11434/api/tags', '127.0.0.1:1234/v1/models'],
  )

  const seen = []
  const result = await discoverLocalModels({
    timeoutMs: 5000, // internally clamped to <= 800ms
    send: async (url, init) => {
      seen.push({ href: url.href, method: init.method, redirect: init.redirect })
      if (url.port === '11434') {
        return Response.json({
          models: [
            { name: 'llama3.2:latest', details: { family: 'llama', families: ['llama'] } },
            { name: 'qwen2.5vl:7b', details: { family: 'qwen25vl', families: ['qwen25vl', 'clip'] } },
            { name: 'bad model id with spaces' },
            { name: 'qwen3-vl:235b-cloud' },
            { name: 'qwen3-vl:cloud' },
            { name: 'my-vision:latest', remote_host: 'https://ollama.com', remote_model: 'qwen3-vl:235b' },
            { name: 'renamed:latest', remote_model: 'qwen3-vl:235b' },
            { name: 'llava:13b', details: { family: 'llama', families: ['llama', 'clip'] } },
          ],
        })
      }
      if (url.port === '1234') {
        return Response.json({
          data: [
            { id: 'qwen2.5-7b-instruct' },
            { id: 'gemma-3-12b-it' },
            { id: 'qwen2.5-7b-instruct' }, // duplicate
          ],
        })
      }
      throw Error('Unexpected endpoint: ' + url.href)
    },
  })

  assert.deepEqual(
    seen.map((s) => s.href),
    ['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:1234/v1/models'],
  )
  for (const req of seen) {
    assert.equal(req.method, 'GET')
    assert.equal(req.redirect, 'error')
  }

  const ollama = result.services.find((s) => s.provider === 'ollama')
  assert.equal(ollama.status, 'ready')
  assert.equal(ollama.endpoint, 'http://127.0.0.1:11434')
  assert.equal(ollama.baseUrl, 'http://127.0.0.1:11434/v1')
  assert.deepEqual(
    ollama.models.map((m) => [m.id, m.visionLikely]),
    [
      ['qwen2.5vl:7b', true],
      ['llava:13b', true],
      ['llama3.2:latest', false],
    ],
  )

  const lmstudio = result.services.find((s) => s.provider === 'lmstudio')
  assert.equal(lmstudio.status, 'ready')
  assert.deepEqual(
    lmstudio.models.map((m) => [m.id, m.visionLikely]),
    [
      ['gemma-3-12b-it', true],
      ['qwen2.5-7b-instruct', false],
    ],
  )
})

test('local discovery rejects redirects, oversized responses, slow hangs, and empty services gracefully', async () => {
  // 1. Redirect 302 must be rejected and never followed.
  const redirectResult = await discoverLocalModels({
    send: async () => new Response(null, { status: 302, headers: { Location: 'https://evil.invalid/' } }),
  })
  assert.deepEqual(
    redirectResult.services.map((s) => [s.provider, s.status, s.models.length]),
    [
      ['ollama', 'unavailable', 0],
      ['lmstudio', 'unavailable', 0],
    ],
  )

  // 2. Empty model lists return status: 'empty' cleanly.
  const emptyResult = await discoverLocalModels({
    send: async (url) =>
      Response.json(url.port === '11434' ? { models: [] } : { data: [] }),
  })
  assert.deepEqual(
    emptyResult.services.map((s) => [s.provider, s.status, s.models.length]),
    [
      ['ollama', 'empty', 0],
      ['lmstudio', 'empty', 0],
    ],
  )

  // 3. Slow server is aborted within timeoutMs (<= 800ms cap).
  const started = performance.now()
  const slowResult = await discoverLocalModels({
    timeoutMs: 80,
    send: (_url, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })
      }),
  })
  assert.ok(performance.now() - started < 500)
  assert.equal(slowResult.services.every((s) => s.status === 'unavailable'), true)

  // 4. Oversized body (>512KB) is cancelled and treated as unavailable.
  let cancelled = 0
  const oversized = await discoverLocalModels({
    send: async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.enqueue(new Uint8Array(128 * 1024))
          },
          cancel() {
            cancelled++
          },
        }),
        { status: 200 },
      ),
  })
  assert.equal(oversized.services.every((s) => s.status === 'unavailable'), true)
  assert.equal(cancelled, 2)

  // 5. Ranking helper keeps vision hints ahead of text-only models.
  assert.equal(isLikelyVisionModel('qwen3-vl:8b'), true)
  assert.equal(isLikelyVisionModel('custom-model', ['clip']), true)
  assert.equal(isLikelyVisionModel('deepseek-r1:7b'), false)
  assert.deepEqual(
    rankLocalModels([
      { id: 'zeta-text', visionLikely: false },
      { id: 'llava:7b', visionLikely: true },
      { id: 'qwen2.5vl:7b', visionLikely: true },
    ]).map((m) => m.id),
    ['qwen2.5vl:7b', 'llava:7b', 'zeta-text'],
  )
})

test('environment profiles do not expose Gemini keys or label cloud models as local', () => {
  const key = 'AIzaSyntheticFixtureOnly'
  for (const model of [key, 'models/' + key]) {
    const config = loadConfig(devNull, {
      GEMINI_API_KEY: key, GEMINI_MODEL: model,
      CHAT_BASE_URL: 'http://127.0.0.1:11434/v1', CHAT_MODEL: 'qwen3-vl:235b-cloud',
    })
    const menu = modelMenu(config)
    assert.equal(menu.gemini, undefined)
    assert.equal(JSON.stringify(menu).includes(key), false)
    assert.equal(config.geminiModel.includes(key), false)
    assert.equal(menu.chat.local, false)
    assert.equal(menu.chat.ollamaCloud, true)
  }
  const valid = loadConfig(devNull, { GEMINI_API_KEY: key, GEMINI_MODEL: 'models/gemini-2.5-pro' })
  assert.equal(modelMenu(valid).gemini.model, 'gemini-2.5-pro')
})

test('manual Ollama setup cannot reintroduce cloud tags omitted from discovery', () => {
  for (const model of ['qwen3-vl:235b-cloud', 'qwen3-vl:cloud', 'vision-cloud:latest']) {
    assert.throws(() => draftConfig({ provider: 'ollama', model }), /local Ollama model/)
  }
  assert.equal(draftConfig({ provider: 'ollama', model: 'qwen3-vl:8b' }).chatModel, 'qwen3-vl:8b')
})

test('pure local single-brain mode never falls back to cloud services when local server fails', async (t) => {
  // Even if base env had OpenAI, Gemini, and hosted Valen configured, saving a local
  // Ollama connection and running single-brain must only contact 127.0.0.1 and fail
  // cleanly without touching any cloud host.
  const base = loadConfig(devNull, {
    OPENAI_API_KEY: 'sk-cloud-openai',
    GEMINI_API_KEY: 'AIzaCloudGeminiKey1234',
    DEEPSEEK_API_KEY: 'sk-cloud-deepseek',
    VALEN_API_URL: 'https://api.valen-team.workers.dev',
  })
  const localCfg = draftConfig({ provider: 'ollama', model: 'qwen2.5vl', token: '' }, base)
  const deciders = buildDeciders(localCfg, { base })
  const settings = configureExecution(
    { desktop: true, mode: 'vision', modelSlot: 'chat', brain: 'single' },
    localCfg,
    deciders,
    false,
  )
  assert.equal(settings.modelSlot, 'chat')
  assert.equal(settings.brain, 'single')
  assert.equal(settings.fastDecision, false)
  assert.equal(settings.verifyGoal, false)

  const attemptedUrls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    attemptedUrls.push(String(url))
    throw new TypeError('connect ECONNREFUSED 127.0.0.1:11434')
  })

  const run = nativePlanner('chat', selectModel(localCfg, 'chat'))
  await assert.rejects(
    run(
      { goal: 'Click Save', config: settings, history: [], memory: [], rounds: 1 },
      'data:image/jpeg;base64,QUJDRA==',
      new AbortController().signal,
    ),
    /模型连接失败/,
  )
  assert.deepEqual(attemptedUrls, ['http://127.0.0.1:11434/v1/chat/completions'])
})

test('default loopback discovery transport ignores HTTP_PROXY and never follows redirects', async (t) => {
  // Even if HTTP_PROXY points to a trap server, direct node:http loopback discovery
  // must never contact the proxy.
  let proxyHits = 0
  const proxyServer = http.createServer((_req, res) => {
    proxyHits++
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ models: [{ name: 'hijacked-model' }] }))
  })
  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve))
  t.after(() => proxyServer.close())
  const proxyUrl = `http://127.0.0.1:${proxyServer.address().port}`
  const prevHttp = process.env.HTTP_PROXY
  const prevAll = process.env.ALL_PROXY
  process.env.HTTP_PROXY = proxyUrl
  process.env.ALL_PROXY = proxyUrl
  try {
    const result = await discoverLocalModels({ timeoutMs: 250 })
    assert.equal(proxyHits, 0)
    assert.equal(result.services.length, 2)
    assert.equal(
      result.services.every((s) => ['ready', 'empty', 'unavailable'].includes(s.status)),
      true,
    )
    assert.equal(
      result.services.some((s) => s.models.some((m) => m.id === 'hijacked-model')),
      false,
    )
  } finally {
    if (prevHttp === undefined) delete process.env.HTTP_PROXY
    else process.env.HTTP_PROXY = prevHttp
    if (prevAll === undefined) delete process.env.ALL_PROXY
    else process.env.ALL_PROXY = prevAll
  }
})
