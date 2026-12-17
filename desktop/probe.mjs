import { draftConfig } from './setup.mjs'
import { selectModel } from './config.mjs'
import { ANTHROPIC_URL } from './anthropic.mjs'
import { isDeepSeekVisionModel } from './chat-vision.mjs'

// A blue square on a light background, generated for the probe.
const testImage =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAn0lEQVR42u3cQQ0AIAwEwfOGfyn8CeGBg/6bTrIKRsDm3KeiIAAECBAgQIAAARIgQIAAAQI0HChrtw4QIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAGaCGSwJECAAAECBAgQIAECBAgQIECt+zccnITkRDBVAAAAAElFTkSuQmCC'

const imagePrompt = 'What color is the square? Reply in JSON as {"color":"one lowercase English word"}.'

function imageResult(text) {
  if (typeof text !== 'string' || !text.trim()) return 'invalid'
  try {
    return JSON.parse(text)?.color === 'blue' ? 'vision' : 'invalid'
  } catch {
    return 'invalid'
  }
}

// Only constant result codes may cross IPC. Never echo a server body, URL or network error.
function failure(status, imageProbe) {
  if (imageProbe) {
    if (status === 401) return 'key'
    if (status === 403) return 'permission'
    if (status === 404) return 'unavailableModel'
    if (status === 400 || status === 422) return 'visionRequest'
  }
  if (status === 401 || status === 403) return 'access'
  if (status === 402 || status === 429) return 'quota'
  if (status >= 500) return 'service'
  return 'model'
}

async function checkConnection(config, signal, send, { openai, customChat }) {
  const deepseek = !!config.deepseekKey
  const anthropic = !!config.anthropicKey
  const chatApi = !!config.chatUrl
  const { model, textOnly } = deepseek
    ? selectModel(config, 'deepseek')
    : anthropic
      ? selectModel(config, 'anthropic')
      : chatApi
        ? selectModel(config, 'chat')
        : config
  const chat = !openai && (deepseek || chatApi || textOnly)
  const endpoint = deepseek
    ? new URL('https://api.deepseek.com/chat/completions')
    : anthropic
      ? new URL(ANTHROPIC_URL)
      : chatApi
        ? new URL(config.chatUrl)
        : new URL(config.responses)
  if (chat && !deepseek && !anthropic && !chatApi) {
    endpoint.pathname = endpoint.pathname.replace(/responses$/, 'chat/completions')
  }
  const prompt = 'Reply with OK.'
  let body
  if (openai) {
    body = {
      model,
      ...(config.effort ? { reasoning: { effort: config.effort } } : {}),
      store: false,
      text: { format: { type: 'json_object' } },
      max_output_tokens: 512,
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: imagePrompt },
            { type: 'input_image', image_url: testImage },
          ],
        },
      ],
    }
  } else if (deepseek) {
    body = {
      model,
      thinking: { type: 'disabled' },
      temperature: 0,
      max_tokens: 128,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: imagePrompt },
            { type: 'image_url', image_url: { url: testImage, detail: 'original' } },
          ],
        },
      ],
    }
  } else if (customChat) {
    const deepseekChat = isDeepSeekVisionModel(model)
    body = {
      model,
      temperature: 0,
      max_tokens: 512,
      ...(deepseekChat ? { thinking: { type: 'disabled' }, reasoning_effort: 'none' } : {}),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: imagePrompt },
            { type: 'image_url', image_url: { url: testImage } },
          ],
        },
      ],
    }
  } else if (anthropic) {
    body = { model, max_tokens: 16, messages: [{ role: 'user', content: prompt }] }
  } else if (chat) {
    body = {
      model,
      messages: [{ role: 'user', content: prompt }],
      ...(textOnly ? { thinking: { type: 'disabled' }, reasoning_effort: 'none' } : {}),
      max_tokens: 16,
    }
  } else {
    body = { model, input: prompt, max_output_tokens: 128, store: false }
  }
  const headers = { 'Content-Type': 'application/json' }
  if (anthropic) {
    headers['x-api-key'] = config.anthropicKey
    headers['anthropic-version'] = '2023-06-01'
  } else {
    const bearer = config.deepseekKey || config.chatKey || config.token
    if (bearer) headers.Authorization = 'Bearer ' + bearer
  }
  let res = await send(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'error',
    signal,
  })
  if (
    !res.ok &&
    (res.status === 400 || res.status === 422) &&
    (customChat || textOnly) &&
    (body.thinking || body.reasoning_effort)
  ) {
    await res.body?.cancel?.()
    const fallback = { ...body }
    delete fallback.thinking
    delete fallback.reasoning_effort
    res = await send(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(fallback),
      redirect: 'error',
      signal,
    })
  }
  if (!res.ok) {
    await res.body?.cancel()
    return failure(res.status, openai || deepseek || customChat)
  }
  // A custom endpoint may serve a login page or an unbounded stream.
  if (!res.body) return 'invalid'
  let size = 0
  let tooLarge = false
  const chunks = []
  for await (const chunk of res.body) {
    size += chunk.byteLength
    if (size > 65536) {
      tooLarge = true
      break
    }
    chunks.push(chunk)
  }
  if (tooLarge) {
    await res.body.cancel?.()
    return 'invalid'
  }
  let result
  try {
    result = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    return 'invalid'
  }
  const nonempty = (value) => typeof value === 'string' && value.trim().length > 0
  if (openai) {
    if (result?.status !== 'completed' || !Array.isArray(result.output)) return 'invalid'
    const text = result.output
      .filter((item) => item?.type === 'message' && Array.isArray(item.content))
      .flatMap((item) => item.content)
      .findLast((part) => part?.type === 'output_text' && nonempty(part.text))?.text
    return imageResult(text)
  }
  const choice = result?.choices?.[0]
  if (deepseek) {
    return choice?.finish_reason === 'stop' && !choice.message?.refusal
      ? imageResult(choice.message?.content)
      : 'invalid'
  }
  const chatContent = choice?.message?.content
  const chatText = Array.isArray(chatContent)
    ? chatContent
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
    : chatContent
  const completedChat =
    (choice?.finish_reason === 'stop' || choice?.finish_reason === 'end_turn' || (chatApi && !choice?.finish_reason)) &&
    nonempty(chatText)
  if (customChat) {
    return completedChat && !choice?.message?.refusal
      ? imageResult(chatText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
      : 'invalid'
  }
  const completed = anthropic
    ? Array.isArray(result?.content) && result.content.some((b) => b?.type === 'text' && nonempty(b.text))
    : chat
      ? completedChat
      : result?.status === 'completed' &&
        Array.isArray(result.output) &&
        result.output.some(
          (item) =>
            item?.type === 'message' &&
            Array.isArray(item.content) &&
            item.content.some((part) => part?.type === 'output_text' && nonempty(part.text)),
        )
  return completed ? 'text' : 'invalid'
}

// Validate the draft without accessing a saved connection, desktop, history, or microphone.
export async function probeConnection(input, { send = fetch, timeout } = {}) {
  const config = draftConfig(input)
  const openai = input.provider === 'openai'
  const customChat = input.provider === 'proxy' && input.protocol === 'chat'
  const controller = new AbortController()
  const { signal } = controller
  const timer = setTimeout(() => controller.abort(), timeout ?? (openai || customChat ? 30000 : 12000))
  try {
    return await checkConnection(config, signal, send, { openai, customChat })
  } catch {
    if (signal.aborted) return 'timeout'
    return 'network'
  } finally {
    clearTimeout(timer)
  }
}
