// Read-only follow-up question answering adapter for paused tasks (#177).
// Kept strictly separate from the action planner: tools are disabled,
// screen capture requires both need and existing sharing consent, and all
// outputs (including streamed chunks) are sanitized at the client boundary.
import { selectModel } from './config.mjs'
import { DEFAULT_GEMINI_MODEL, geminiEndpoint, normalizeGeminiModel } from './gemini-vision.mjs'
import { ANTHROPIC_URL, DEFAULT_ANTHROPIC_MODEL } from './anthropic.mjs'
import { isLoopbackUrl, isPrivateNetworkUrl } from './chat-vision.mjs'
import { sanitizeQuestionAnswer } from '../src/session-question.mjs'

const DEFAULT_TIMEOUT_MS = 15000
const FALLBACK_SLOTS = ['primary', 'alternate', 'deepseek', 'gemini', 'anthropic', 'chat']

function isLegacyConfig(app) {
  if (!app || typeof app !== 'object') return false
  return !Object.hasOwn(app, 'provider') && !Object.hasOwn(app, 'usesProxy')
}

function classifyProfile(p, appConfig) {
  if (!p || typeof p !== 'object' || p.codex === true) return null
  if (p.valenUrl) return null
  if (p.responses && p.token) {
    let origin = ''
    try {
      origin = new URL(String(p.responses)).origin
    } catch {
      return null
    }
    if (!appConfig?.usesProxy && origin === 'https://api.openai.com') {
      return {
        kind: 'openai_responses',
        model: p.model,
        responses: String(p.responses),
        token: p.token,
        textOnly: Boolean(p.textOnly),
      }
    }
    return {
      kind: 'chat_completions_from_responses',
      model: p.model,
      responses: String(p.responses),
      token: p.token,
      textOnly: Boolean(p.textOnly),
    }
  }
  if (p.deepseekKey) {
    return {
      kind: 'deepseek',
      model: 'deepseek-flash',
      deepseekKey: p.deepseekKey,
      textOnly: false,
    }
  }
  if (p.geminiKey) {
    return {
      kind: 'gemini',
      model: p.model || DEFAULT_GEMINI_MODEL,
      geminiKey: p.geminiKey,
      textOnly: false,
    }
  }
  if (p.anthropicKey) {
    return {
      kind: 'anthropic',
      model: p.model || DEFAULT_ANTHROPIC_MODEL,
      anthropicKey: p.anthropicKey,
      textOnly: false,
    }
  }
  if (p.chatUrl) {
    const url = p.chatUrl instanceof URL ? p.chatUrl : new URL(String(p.chatUrl))
    if (p.chatKey || isLoopbackUrl(url) || isPrivateNetworkUrl(url)) {
      return {
        kind: 'chat',
        model: p.model,
        chatUrl: url.toString(),
        chatKey: p.chatKey || '',
        textOnly: Boolean(p.textOnly),
      }
    }
  }
  return null
}

function resolveAnswerTarget(cfg = {}) {
  const app = cfg?.app
  const sessionCfg = cfg?.session
  if (!app || typeof app !== 'object') return null

  // Legacy / test-mock compatibility: direct { single, fast, vision, planner } or raw profile without loadConfig() metadata.
  if (isLegacyConfig(app)) {
    const candidates = [app.single, app.fast, app.vision, app.planner, app]
    for (const c of candidates) {
      if (c && typeof c === 'object' && c.token && c.responses && c.model) {
        return {
          kind: 'chat_completions_from_responses',
          model: c.model,
          responses: String(c.responses),
          token: c.token,
          textOnly: Boolean(c.textOnly),
        }
      }
    }
    return null
  }

  // Production loadConfig() resolution via selectModel()
  const activeSlot = sessionCfg?.modelSlot || 'primary'
  const tried = new Set()
  const candidates = [activeSlot, ...FALLBACK_SLOTS]
  for (const slot of candidates) {
    if (!slot || tried.has(slot)) continue
    tried.add(slot)
    if (slot === 'valen' || slot === 'codex') continue
    let profile
    try {
      profile = selectModel(app, slot)
    } catch {
      continue
    }
    const target = classifyProfile(profile, app)
    if (target) return target
  }
  return null
}

function buildSystemPrompt(language) {
  const langRule =
    language === 'zh'
      ? '请使用简洁的中文回答。'
      : language === 'es'
        ? 'Responde brevemente en español.'
        : language === 'en'
          ? 'Reply concisely in English.'
          : 'Reply concisely in the user language.'
  return [
    'You are answering a read-only follow-up question about a PAUSED desktop task.',
    'Do NOT propose, invoke, or emit any actions, clicks, typing, tool calls, or JSON action payloads.',
    'Do NOT instruct the client to resume or send messages automatically.',
    'Base your explanation only on the redacted task context (and optional attached screenshot if provided).',
    'If evidence is missing or screen sharing is unavailable, state that honestly.',
    langRule,
  ].join(' ')
}

function splitImage(image) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(String(image || ''))
  if (!m) return null
  return { mimeType: m[1], data: m[2] }
}

function extractChatText(data) {
  const choice = data?.choices?.[0]
  if (!choice) return ''
  const msg = choice.message ?? choice.delta ?? {}
  if (typeof msg.content === 'string') return msg.content
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((p) => p?.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
  }
  return ''
}

function extractOpenAiResponsesText(data) {
  if (typeof data?.output_text === 'string') return data.output_text
  const output = Array.isArray(data?.output) ? data.output : []
  let text = ''
  for (const item of output) {
    if (item?.type !== 'message' || !Array.isArray(item.content)) continue
    for (const part of item.content) {
      if (part?.type === 'output_text' && typeof part.text === 'string') {
        text += part.text
      }
    }
  }
  return text
}

function extractGeminiAnswerText(data) {
  const parts = data?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return ''
  let text = ''
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue
    if (part.thought === true) continue
    if (part.functionCall || part.executableCode || part.codeExecutionResult) continue
    if (typeof part.text === 'string') text += part.text
  }
  return text
}

function extractAnthropicAnswerText(data) {
  const content = Array.isArray(data?.content) ? data.content : []
  let text = ''
  for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string') {
      text += block.text
    }
  }
  return text
}

function noProviderMessage(language) {
  if (language === 'en') return 'No answer model is configured right now. The task remains paused.'
  if (language === 'es') return 'No hay un modelo de respuesta configurado. La tarea sigue en pausa.'
  return '当前未配置问答模型，任务保持暂停状态。'
}

/**
 * Answer a read-only follow-up question about a paused task.
 */
export async function answerPausedQuestion(deps, request, signal) {
  signal?.throwIfAborted?.()
  const language = request?.language || 'zh'
  const needsScreen = Boolean(request?.needsScreen)
  const cfg = typeof deps?.getConfig === 'function' ? deps.getConfig() : {}
  const target = resolveAnswerTarget(cfg)

  let usedScreen = false
  let missingEvidence = null
  let screenshot = null

  if (needsScreen) {
    if (target?.textOnly === true) {
      usedScreen = false
      missingEvidence = 'text_only_model'
    } else {
      const allowed = typeof deps?.canCaptureScreen === 'function' ? Boolean(deps.canCaptureScreen()) : false
      if (allowed && typeof deps?.captureScreen === 'function') {
        try {
          screenshot = await deps.captureScreen(signal)
          signal?.throwIfAborted?.()
          if (screenshot) usedScreen = true
          else missingEvidence = 'screen_unavailable'
        } catch (err) {
          if (signal?.aborted) throw err
          missingEvidence = 'screen_unavailable'
        }
      } else {
        missingEvidence = 'screen_unavailable'
      }
    }
  }

  if (!target) {
    return {
      answer: noProviderMessage(language),
      usedScreen,
      missingEvidence: missingEvidence || 'no_provider',
    }
  }

  const fetchImpl = deps?.fetch ?? fetch
  const timeoutMs = Number.isFinite(deps?.timeoutMs) ? deps.timeoutMs : DEFAULT_TIMEOUT_MS
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  const systemPrompt = buildSystemPrompt(language)
  const payloadJson = JSON.stringify({
    question: request.question,
    context: request.context,
    ...(missingEvidence ? { missingEvidence } : {}),
  })
  const hasDataImage = usedScreen && typeof screenshot === 'string' && screenshot.startsWith('data:image/')
  const imgParts = hasDataImage ? splitImage(screenshot) : null

  let endpointUrl = ''
  let headers = { 'content-type': 'application/json' }
  let body = null

  if (target.kind === 'openai_responses') {
    endpointUrl = target.responses
    headers.authorization = `Bearer ${target.token}`
    body = {
      model: target.model,
      store: false,
      instructions: systemPrompt,
      tools: [],
      tool_choice: 'none',
      max_output_tokens: 320,
      input: [
        {
          role: 'user',
          content: hasDataImage
            ? [
                { type: 'input_text', text: payloadJson },
                { type: 'input_image', image_url: screenshot, detail: 'low' },
              ]
            : [{ type: 'input_text', text: payloadJson }],
        },
      ],
    }
  } else if (target.kind === 'gemini') {
    const model = normalizeGeminiModel(target.model || DEFAULT_GEMINI_MODEL, target.geminiKey)
    endpointUrl = geminiEndpoint(model, false).href
    headers['x-goog-api-key'] = target.geminiKey
    body = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      toolConfig: { functionCallingConfig: { mode: 'NONE' } },
      generationConfig: { temperature: 0.2, maxOutputTokens: 320 },
      contents: [
        {
          role: 'user',
          parts: imgParts
            ? [{ text: payloadJson }, { inlineData: imgParts }]
            : [{ text: payloadJson }],
        },
      ],
    }
  } else if (target.kind === 'anthropic') {
    endpointUrl = ANTHROPIC_URL
    headers['x-api-key'] = target.anthropicKey
    headers['anthropic-version'] = '2023-06-01'
    body = {
      model: target.model || DEFAULT_ANTHROPIC_MODEL,
      max_tokens: 320,
      temperature: 0.2,
      system: systemPrompt,
      tools: [],
      messages: [
        {
          role: 'user',
          content: imgParts
            ? [
                { type: 'text', text: payloadJson },
                { type: 'image', source: { type: 'base64', media_type: imgParts.mimeType, data: imgParts.data } },
              ]
            : payloadJson,
        },
      ],
    }
  } else {
    if (target.kind === 'deepseek') {
      endpointUrl = 'https://api.deepseek.com/chat/completions'
      headers.authorization = `Bearer ${target.deepseekKey}`
    } else if (target.kind === 'chat') {
      endpointUrl = target.chatUrl
      if (target.chatKey) headers.authorization = `Bearer ${target.chatKey}`
    } else {
      const url = new URL(target.responses)
      url.pathname = url.pathname.replace(/responses$/, 'chat/completions')
      endpointUrl = url.toString()
      headers.authorization = `Bearer ${target.token}`
    }
    // Explicitly omit tools / functions so the provider stays strictly read-only.
    body = {
      model: target.model,
      stream: false,
      temperature: 0.2,
      max_tokens: 320,
      ...(target.kind === 'deepseek' ? { thinking: { type: 'disabled' } } : {}),
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: hasDataImage
            ? [
                { type: 'text', text: payloadJson },
                { type: 'image_url', image_url: { url: screenshot } },
              ]
            : payloadJson,
        },
      ],
    }
  }

  const res = await fetchImpl(endpointUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'error',
    signal: combinedSignal,
  })
  signal?.throwIfAborted?.()

  if (!res.ok) {
    throw Error(`Answer provider failed with status ${res.status}`)
  }

  const contentType = res.headers?.get?.('content-type') || ''
  let rawText = ''
  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let lastEmittedChunk = ''
    for (;;) {
      const { value, done } = await reader.read()
      signal?.throwIfAborted?.()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        try {
          const parsed = JSON.parse(payload)
          let delta = ''
          if (target.kind === 'openai_responses') {
            if (parsed?.type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
              delta = parsed.delta
            }
          } else if (target.kind === 'gemini') {
            delta = extractGeminiAnswerText(parsed)
          } else if (target.kind === 'anthropic') {
            if (parsed?.type === 'content_block_delta' && parsed?.delta?.type === 'text_delta' && typeof parsed.delta.text === 'string') {
              delta = parsed.delta.text
            }
          } else {
            delta = extractChatText(parsed)
          }
          if (delta) {
            rawText += delta
            const safeChunk = sanitizeQuestionAnswer(rawText, language, { streaming: true })
            if (safeChunk && safeChunk !== lastEmittedChunk) {
              lastEmittedChunk = safeChunk
              request.onChunk?.(safeChunk)
            }
          }
        } catch {
          // Ignore malformed SSE chunk
        }
      }
    }
  } else {
    const data = await res.json()
    signal?.throwIfAborted?.()
    if (target.kind === 'openai_responses') rawText = extractOpenAiResponsesText(data)
    else if (target.kind === 'gemini') rawText = extractGeminiAnswerText(data)
    else if (target.kind === 'anthropic') rawText = extractAnthropicAnswerText(data)
    else rawText = extractChatText(data)
  }

  const answer = sanitizeQuestionAnswer(rawText, language)
  return {
    answer,
    usedScreen,
    ...(missingEvidence ? { missingEvidence } : {}),
  }
}
