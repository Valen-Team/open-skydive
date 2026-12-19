import { parseEnv } from 'node:util'
import { readFileSync } from 'node:fs'
import { DEFAULT_VALEN_MODEL, DEFAULT_VALEN_URL } from './valen-decision.mjs'
import { DEFAULT_ANTHROPIC_MODEL } from './anthropic.mjs'
import { isLoopbackUrl, isPrivateNetworkUrl } from './chat-vision.mjs'
import { isDeepSeekTextModel } from './text-model.mjs'
import { DEFAULT_OPENAI_MODEL } from '../src/openai-models.mjs'

function endpoint(base, suffix) {
  const url = new URL(String(base).trim())
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Error('模型地址必须为 HTTP(S) 基础地址')
  }
  const clean = url.pathname.replace(/\/+$/, '').replace(new RegExp(`/${suffix}$`), '')
  // Preserve explicit versioned paths (e.g. /v1, /v1beta/openai) instead of forcing /v1/.
  const versioned = /\/v\d+(?:alpha|beta)?(?:\/openai)?$/i.test(clean)
  url.pathname = (versioned ? clean : clean + '/v1') + '/' + suffix
  return url
}

export function loadConfig(file, env = process.env) {
  let dot = {}
  try {
    dot = parseEnv(readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  const opts = { ...dot, ...env }
  // Keep the two providers' credentials isolated, even if both are configured.
  const proxy = Boolean(opts.BASE_URL)
  const responses = endpoint(opts.BASE_URL || opts.OPENAI_BASE_URL || 'https://api.openai.com', 'responses')
  const token = (proxy ? opts.AUTH_TOKEN : opts.OPENAI_API_KEY)?.trim()
  const model = opts.SKYDIVE_MODEL?.trim() || (proxy ? 'deepseek-v4.1-flash' : DEFAULT_OPENAI_MODEL)
  const alternate = opts.SKYDIVE_ALTERNATE_MODEL?.trim()
  const profile = (name) => ({
    model: name,
    textOnly: isDeepSeekTextModel(name),
    effort: opts.SKYDIVE_EFFORT ?? (name === 'gpt-6-luna' ? 'low' : undefined),
  })
  const valenEnabled = opts.VALEN_DISABLED !== '1'
  const valenUrl = valenEnabled
    ? endpoint(opts.VALEN_API_URL?.trim() || DEFAULT_VALEN_URL, 'decisions')
    : null
  const valenModel = opts.VALEN_MODEL?.trim() || DEFAULT_VALEN_MODEL
  const anthropicKey = opts.ANTHROPIC_API_KEY?.trim() || ''
  const anthropicModel = opts.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL
  const customChat = Boolean(opts.CHAT_BASE_URL?.trim())
  const openrouterKey = opts.OPENROUTER_API_KEY?.trim() || ''
  const geminiKey = opts.SKYDIVE_GEMINI_API_KEY?.trim() || ''
  const nvidiaKey = opts.SKYDIVE_NVIDIA_API_KEY?.trim() || ''
  const chatBase = customChat
    ? opts.CHAT_BASE_URL.trim()
    : openrouterKey
      ? 'https://openrouter.ai/api/v1'
      : geminiKey
        ? 'https://generativelanguage.googleapis.com/v1beta/openai'
        : nvidiaKey
          ? 'https://integrate.api.nvidia.com/v1'
          : ''
  const chatUrl = chatBase ? endpoint(chatBase, 'chat/completions') : null
  const chatKey = customChat
    ? opts.CHAT_API_KEY?.trim() || ''
    : openrouterKey || geminiKey || nvidiaKey
  const chatModel = customChat
    ? opts.CHAT_MODEL?.trim() || 'qwen2.5vl'
    : openrouterKey
      ? opts.OPENROUTER_MODEL?.trim() || 'anthropic/claude-sonnet-4.5'
      : geminiKey
        ? opts.GEMINI_MODEL?.trim() || 'gemini-2.5-flash'
        : opts.NVIDIA_MODEL?.trim() || 'nvidia/nemotron-3.5-super-vl-120b-a12b'
  return {
    responses,
    ...profile(model),
    alternate: alternate && alternate !== model ? profile(alternate) : null,
    ocrLang: opts.SKYDIVE_OCR_LANG || 'eng',
    token,
    deepseekKey: opts.DEEPSEEK_API_KEY?.trim(),
    anthropicKey,
    anthropicModel,
    chatUrl,
    chatKey,
    chatModel,
    valenUrl,
    valenModel,
    valenKey: opts.VALEN_API_KEY?.trim() || '',
    goalDecider: opts.SKYDIVE_GOAL_DECIDER?.trim() || 'valen',
    dualDecider: opts.SKYDIVE_DUAL_DECIDER?.trim() || 'valen',
    valenDualModel: opts.VALEN_MODEL?.trim() || 'valen-4b',
    // Distinguish an explicit BASE_URL from a direct OpenAI planner.
    usesProxy: proxy,
    decisionUrl: opts.SKYDIVE_DUAL_DECIDER?.trim() === 'decisions' && opts.DECISION_BASE_URL?.trim()
      ? endpoint(opts.DECISION_BASE_URL, 'decisions') : null,
    decisionKey: opts.DECISION_API_KEY?.trim() || '',
    decisionModel: opts.DECISION_MODEL?.trim() || '',
    jevModel: opts.JEV_MODEL?.trim() || 'jev-latest',
    typesafeKey: opts.TYPESAFE_API_KEY?.trim() || opts.JEV_API_KEY?.trim() || '',
    voicePath: opts.SKYDIVE_ASR_DIR,
  }
}

const chatReady = (config) =>
  Boolean(config.chatUrl && (config.chatKey || isLoopbackUrl(config.chatUrl) || isPrivateNetworkUrl(config.chatUrl)))

// Choose a configured image model for the launch form. An available public
// endpoint alone is not consent to share a screenshot.
export function defaultVisionSlot(config) {
  if (config.deepseekKey) return 'deepseek'
  if (config.token && !config.textOnly) return 'primary'
  if (config.token && config.alternate && !config.alternate.textOnly) return 'alternate'
  if (config.anthropicKey) return 'anthropic'
  if (chatReady(config)) return 'chat'
  return null
}

// Primary and alternate share one endpoint. Native profiles have their own
// isolated credential and never inherit a proxy token. Only a settings change
// can select another model. A failed text request must never trigger a screenshot.
export function selectModel(config, slot = 'primary') {
  if (slot === 'primary' || (slot === 'alternate' && config.alternate)) {
    const { model, textOnly, effort } = slot === 'primary' ? config : config.alternate
    return { model, textOnly, effort, responses: config.responses, token: config.token }
  }
  if (slot === 'valen' && config.valenUrl)
    return {
      model: config.valenModel || DEFAULT_VALEN_MODEL,
      textOnly: false,
      valenUrl: config.valenUrl,
      valenKey: config.valenKey || '',
    }
  if (slot === 'anthropic' && config.anthropicKey)
    return {
      model: config.anthropicModel || DEFAULT_ANTHROPIC_MODEL,
      textOnly: false,
      anthropicKey: config.anthropicKey,
    }
  if (slot === 'chat' && chatReady(config))
    return {
      model: config.chatModel,
      textOnly: false,
      chatUrl: config.chatUrl,
      chatKey: config.chatKey || '',
    }
  if (slot === 'deepseek' && config.deepseekKey)
    return {
      model: 'deepseek-flash',
      textOnly: false,
      deepseekKey: config.deepseekKey,
    }
  throw Error('所选模型未配置，请检查设置')
}

// Explicit allowlist for renderer IPC. Do not forward a config or URL object.
export function modelMenu(config) {
  const describe = ({ model, textOnly }) => ({ model, textOnly })
  return {
    ...describe(config),
    alternate: config.alternate ? describe(config.alternate) : null,
    vision: !!config.token,
    ...(config.valenUrl && {
      valen: { ...describe(selectModel(config, 'valen')), endpoint: config.valenUrl.origin },
    }),
    ...(config.anthropicKey && {
      anthropic: { ...describe(selectModel(config, 'anthropic')), endpoint: 'https://api.anthropic.com' },
    }),
    ...(chatReady(config) && {
      chat: {
        ...describe(selectModel(config, 'chat')),
        endpoint: config.chatUrl.origin,
        local: isLoopbackUrl(config.chatUrl),
      },
    }),
    ...(config.deepseekKey && {
      deepseek: { ...describe(selectModel(config, 'deepseek')), endpoint: 'https://api.deepseek.com' },
    }),
    endpoint: config.responses.origin,
  }
}
