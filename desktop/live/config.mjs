// Never forward a DashScope credential to an arbitrary configurable host.
const consoleEndpoint = 'wss://cn-beijing.maas.qianwenaiapi.com/api-ws/v1/realtime'
const workspaceSuffix = '.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime'

function realtimeEndpoint(env) {
  const workspace = env.DASHSCOPE_WORKSPACE_ID?.trim()
  const override = env.QWEN_REALTIME_URL?.trim()
  if (override) {
    if (override !== consoleEndpoint || workspace) throw Error('Qwen Live 实时地址无效或与业务空间冲突')
    return override
  }
  if (!workspace) return null
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(workspace)) throw Error('百炼业务空间 ID 无效')
  return 'wss://' + workspace + workspaceSuffix
}

function bounded(value, min, max, fallback) {
  const n = Number(value)
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback
}

export function qwenConfig(env) {
  const apiKey = env.DASHSCOPE_API_KEY?.trim()
  if (!apiKey) return null
  const model = env.QWEN_REALTIME_MODEL?.trim() || 'qwen3.8-omni-flash-realtime'
  if (model === apiKey || !/^qwen[\w.-]*omni[\w.-]*realtime[\w.-]*$/i.test(model)) throw Error('Qwen 实时模型名称无效')
  if (env.DASHSCOPE_WORKSPACE_ID?.trim() === apiKey) throw Error('百炼业务空间 ID 无效')
  const endpoint = realtimeEndpoint(env)
  if (!endpoint) return null
  const modes = ['text', 'microphone']
  if (process.platform === 'win32') modes.push('synthetic')
  return {
    apiKey,
    model,
    endpoint,
    modes,
    preferred: env.LIVE_PROVIDER === 'qwen',
    inputMode: modes.includes(env.LIVE_INPUT_MODE) ? env.LIVE_INPUT_MODE : 'text',
    voice: env.QWEN_REALTIME_VOICE?.trim() || 'Tina',
    audioOutput: env.LIVE_AUDIO_OUTPUT !== 'false',
    frameIntervalMs: 1000 / bounded(env.LIVE_VIDEO_FPS, 1, 2, 1),
    width: bounded(env.LIVE_VIDEO_WIDTH, 320, 1920, 1280),
    height: bounded(env.LIVE_VIDEO_HEIGHT, 240, 1080, 720),
    quality: bounded(env.LIVE_VIDEO_QUALITY, 40, 95, 84),
  }
}

// An invalid environment setting must not prevent opening Settings to replace it.
// Use the same error categories for startup, drafts and restored credentials.
export function resolveQwenConfig(env) {
  const key = env.DASHSCOPE_API_KEY?.trim()
  if (!key || !/^[\x21-\x7e]{1,4096}$/.test(key)) return { qwenLive: null, qwenError: 'key' }
  try {
    const qwenLive = qwenConfig(env)
    if (qwenLive) return { qwenLive }
  } catch {
    // Neither rejected values nor parser errors should cross IPC.
  }
  return { qwenLive: null, qwenError: 'destination' }
}

export function publicQwenConfig(config) {
  if (!config) return {}
  const { model, modes, inputMode, preferred } = config
  // The actual workspace subdomain stays in the main process.
  const endpoint = config.endpoint === consoleEndpoint ? consoleEndpoint : 'wss://*' + workspaceSuffix
  return { qwenLive: { configured: true, model, endpoint, modes, inputMode, preferred } }
}
