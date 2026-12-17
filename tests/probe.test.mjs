import assert from 'node:assert/strict'
import test from 'node:test'
import { probeConnection } from '../desktop/probe.mjs'

const draft = {
  provider: 'proxy',
  token: 'mock-new-secret',
  baseUrl: 'https://service.invalid/custom/v1',
  model: 'example-vision',
  alternate: 'another-model',
  instructions: 'private text',
  screenshot: 'private picture',
  persist: true,
}
const response = {
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }],
}
const chat = { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }

test('a custom Chat Completions connection uses a built-in vision probe', async () => {
  const input = { ...draft, protocol: 'chat', model: 'deepseek-v4.1-flash-1017' }
  const send = async (url, init) => {
    assert.equal(url.href, 'https://service.invalid/custom/v1/chat/completions')
    assert.equal(init.headers.Authorization, 'Bearer ' + draft.token)
    assert.equal(init.redirect, 'error')
    assert.doesNotMatch(init.body, /private|secret|another-model/)
    const body = JSON.parse(init.body)
    assert.equal(body.model, input.model)
    assert.deepEqual(body.thinking, { type: 'disabled' })
    assert.equal(body.reasoning_effort, 'none')
    assert.match(body.messages[0].content[1].image_url.url, /^data:image\/png;base64,/)
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"color":"blue"}' } }],
    })
  }
  assert.equal(await probeConnection(input, { send }), 'vision')
  assert.equal(await probeConnection(input, { send: async () => Response.json(chat) }), 'invalid')

  // Fallback once without thinking/reasoning_effort if a custom DeepSeek gateway rejects them with 400/422.
  const bodies = []
  const fallbackSend = async (_url, init) => {
    bodies.push(JSON.parse(init.body))
    if (bodies.length === 1) return Response.json({ error: { message: 'unknown parameter' } }, { status: 400 })
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"color":"blue"}' } }] })
  }
  assert.equal(await probeConnection(input, { send: fallbackSend }), 'vision')
  assert.equal(bodies.length, 2)
  assert.equal(bodies[1].thinking, undefined)
  assert.equal(bodies[1].reasoning_effort, undefined)

  // Non-DeepSeek custom chat models do not send DeepSeek-specific thinking parameters.
  let qwenBody
  assert.equal(
    await probeConnection(
      { ...draft, protocol: 'chat', model: 'qwen2.5vl' },
      {
        send: async (_url, init) => {
          qwenBody = JSON.parse(init.body)
          return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"color":"blue"}' } }] })
        },
      },
    ),
    'vision',
  )
  assert.equal(qwenBody.thinking, undefined)
  assert.equal(qwenBody.reasoning_effort, undefined)
})

test('a probe uses only the selected model, fixed text and draft credentials', async () => {
  for (const [provider, model, url, reply] of [
    ['proxy', draft.model, 'https://service.invalid/custom/v1/responses', response],
    ['proxy', 'deepseek-v4.1-flash', 'https://service.invalid/custom/v1/chat/completions', chat],
  ]) {
    const requests = []
    const send = async (target, init) => {
      requests.push([target.href, init])
      return Response.json(reply)
    }
    const input = { ...draft, provider, model }
    const before = structuredClone(input)
    assert.equal(await probeConnection(input, { send }), 'text')
    assert.deepEqual(input, before)
    assert.equal(requests.length, 1)
    const [[endpoint, init]] = requests
    assert.equal(endpoint, url)
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers.Authorization, 'Bearer ' + draft.token)
    assert.doesNotMatch(init.body, /private|secret|another-model|audio|image|screenshot/)
    const body = JSON.parse(init.body)
    assert.equal(body.model, model)
    assert.equal(body.messages?.[0].content ?? body.input, 'Reply with OK.')
  }
})

test('OpenAI tests image and JSON support with a built-in fixture on the official endpoint', async () => {
  const input = { ...draft, provider: 'openai', model: 'gpt-6.1-terra' }
  const send = async (url, init) => {
    assert.equal(url.href, 'https://api.openai.com/v1/responses')
    assert.equal(init.headers.Authorization, 'Bearer ' + draft.token)
    assert.equal(init.redirect, 'error')
    assert.doesNotMatch(init.body, /private|secret|another-model/)
    const body = JSON.parse(init.body)
    assert.equal(body.model, input.model)
    assert.equal(body.store, false)
    assert.equal(body.text.format.type, 'json_object')
    assert.equal(body.input[0].content[0].type, 'input_text')
    const image = body.input[0].content[1]
    assert.equal(image.type, 'input_image')
    assert.match(image.image_url, /^data:image\/png;base64,iVBOR/)
    return Response.json({
      ...response,
      output: [{ type: 'message', content: [{ type: 'output_text', text: '{"color":"blue"}' }] }],
    })
  }
  assert.equal(await probeConnection(input, { send }), 'vision')
  assert.equal(await probeConnection(input, { send: async () => Response.json(response) }), 'invalid')
  for (const [status, error] of [
    [401, 'key'],
    [403, 'permission'],
    [404, 'unavailableModel'],
    [400, 'visionRequest'],
    [429, 'quota'],
  ]) {
    const send = async () => new Response(draft.token, { status })
    assert.equal(await probeConnection(input, { send }), error)
  }
})

test('invalid drafts never fall back to the active service or send a request', async () => {
  let calls = 0
  for (const fields of [
    { baseUrl: 'http://service.invalid' },
    { baseUrl: 'http://ai/v1' },
    { provider: 'ollama', baseUrl: 'http://vllm:11434/v1' },
    { provider: 'lmstudio', baseUrl: 'http://model.lan:1234/v1' },
    { baseUrl: 'https://user:secret@service.invalid' },
    { token: '' },
    { token: 'line\nbreak' },
    { model: 'bad id' },
  ]) {
    await assert.rejects(probeConnection({ ...draft, ...fields }, { send: () => calls++ }), /valid|HTTPS/)
  }
  assert.equal(calls, 0)
})

test('test replies cannot echo credentials, redirects, server messages or unbounded data', async () => {
  for (const [status, result] of [
    [403, 'access'],
    [401, 'access'],
    [402, 'quota'],
    [429, 'quota'],
    [404, 'model'],
    [307, 'model'],
    [503, 'service'],
    [200, 'invalid'],
  ]) {
    const send = async () => new Response(draft.token, { status })
    assert.equal(await probeConnection(draft, { send }), result)
  }
  for (const value of [{}, { ...response, status: 'failed' }, { ...response, large: '.'.repeat(65537) }])
    assert.equal(await probeConnection(draft, { send: async () => Response.json(value) }), 'invalid')
  const send = async () => {
    throw Error(draft.token)
  }
  assert.equal(await probeConnection(draft, { send }), 'network')
})

test('a slow HTTP request is aborted', async () => {
  const send = (_, { signal }) =>
    new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(Error('timeout')), { once: true }),
    )
  assert.equal(await probeConnection(draft, { send, timeout: 10 }), 'timeout')
})

test('DeepSeek probes the fixed visual model with a built-in image and never sends user data', async () => {
  const input = { ...draft, provider: 'deepseek', model: 'ignored' }
  let calls = 0
  const send = async (url, options) => {
    calls++
    assert.equal(url.href, 'https://api.deepseek.com/chat/completions')
    assert.equal(options.headers.Authorization, 'Bearer ' + draft.token)
    assert.equal(options.redirect, 'error')
    assert.doesNotMatch(options.body, /private|secret|another-model/)
    const body = JSON.parse(options.body)
    assert.equal(body.model, 'deepseek-flash')
    assert.deepEqual(body.thinking, { type: 'disabled' })
    assert.deepEqual(body.response_format, { type: 'json_object' })
    assert.equal(body.messages[0].content[0].type, 'text')
    const picture = body.messages[0].content[1]
    assert.equal(picture.type, 'image_url')
    assert.match(picture.image_url.url, /^data:image\/png;base64,iVBOR/)
    assert.equal(picture.image_url.detail, 'original')
    return Response.json({
      choices: [{ message: { content: '{"color":"blue"}' }, finish_reason: 'stop' }],
    })
  }
  assert.equal(await probeConnection(input, { send }), 'vision')
  assert.equal(await probeConnection(input, { send: async () => Response.json(chat) }), 'invalid')
  assert.equal(await probeConnection(input, { send: async () => new Response(null, { status: 401 }) }), 'key')
  await assert.rejects(probeConnection({ ...draft, provider: 'gemini' }, { send }), /provider/)
  assert.equal(calls, 1)
})

test('chat probe accepts end_turn, keyless local Ollama, and cancels oversized streams', async () => {
  const openrouterReply = {
    choices: [{ message: { content: [{ type: 'text', text: 'OK' }] }, finish_reason: 'end_turn' }],
  }
  assert.equal(
    await probeConnection(
      { provider: 'openrouter', token: draft.token, model: 'anthropic/claude-sonnet-4.5' },
      { send: async () => Response.json(openrouterReply) },
    ),
    'text',
  )

  // A native DeepSeek vision response needs stop, even if a chat adapter accepts end_turn.
  assert.equal(
    await probeConnection(
      { provider: 'deepseek', token: draft.token },
      { send: async () => Response.json(openrouterReply) },
    ),
    'invalid',
  )

  let authHeader = 'unset'
  let targetUrl = ''
  assert.equal(
    await probeConnection(
      { provider: 'ollama', token: '', model: 'qwen2.5vl' },
      {
        send: async (url, init) => {
          targetUrl = url.href
          authHeader = init.headers.Authorization
          return Response.json({ choices: [{ message: { content: 'OK' } }] })
        },
      },
    ),
    'text',
  )
  assert.equal(targetUrl, 'http://127.0.0.1:11434/v1/chat/completions')
  assert.equal(authHeader, undefined)

  let cancelled = 0
  const large = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(40000))
    },
    cancel() {
      cancelled++
    },
  })
  assert.equal(
    await probeConnection(draft, { send: async () => new Response(large, { status: 200 }) }),
    'invalid',
  )
  assert.equal(cancelled, 1)
})
