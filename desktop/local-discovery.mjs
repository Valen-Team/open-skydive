// Loopback-only local model discovery for Ollama (127.0.0.1:11434) and
// LM Studio (127.0.0.1:1234). Uses direct node:http sockets with agent:false
// so system proxies and HTTP redirects are never followed. Model names are
// ranked as vision hints only; actual vision capability is verified via probe.mjs.
import http from 'node:http'

export const LOCAL_SERVICES = Object.freeze([
  Object.freeze({
    provider: 'ollama',
    host: '127.0.0.1',
    port: 11434,
    path: '/api/tags',
    endpoint: 'http://127.0.0.1:11434',
    baseUrl: 'http://127.0.0.1:11434/v1',
  }),
  Object.freeze({
    provider: 'lmstudio',
    host: '127.0.0.1',
    port: 1234,
    path: '/v1/models',
    endpoint: 'http://127.0.0.1:1234',
    baseUrl: 'http://127.0.0.1:1234/v1',
  }),
])

const MAX_TIMEOUT_MS = 800
const DEFAULT_TIMEOUT_MS = 700
const MAX_BODY_BYTES = 512 * 1024
const MAX_MODELS = 50
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._+/:@-]{0,159}$/i

const VISION_NAME_PATTERNS = [
  /(?:^|[-_/:.])qwen(?:2\.5|3)?[-_.]?vl(?:$|[-_/:.0-9a-z])/i,
  /(?:^|[-_/:.])(?:vl|vision|llava|bakllava|moondream|pixtral|internvl|minicpm[-_.]?v|glm[-_.]?4v|kimi[-_.]?vl|deepseek[-_.]?vl|mllama|multimodal|omni)(?:$|[-_/:.0-9a-z])/i,
  /(?:^|[-_/:.])gemma[-_.]?3(?:$|[-_/:.0-9a-z])/i,
  /(?:^|[-_/:.])llama[-_.]?4(?:$|[-_/:.0-9a-z])/i,
  /(?:^|[-_/:.])mistral[-_.]?small[-_.]?3\.1/i,
]
const PREFERRED_VISION_PATTERNS = [
  /qwen(?:2\.5|3)?[-_.]?vl/i,
  /gemma[-_.]?3/i,
  /minicpm[-_.]?v/i,
  /llava/i,
  /internvl/i,
]
const VISION_FAMILY_PATTERN = /^(?:clip|mllama|vision|vl|gemma3)$/i

export function isLikelyVisionModel(id, families = []) {
  const name = typeof id === 'string' ? id.trim() : ''
  if (!name) return false
  if (Array.isArray(families) && families.some((f) => typeof f === 'string' && VISION_FAMILY_PATTERN.test(f.trim()))) {
    return true
  }
  return VISION_NAME_PATTERNS.some((pattern) => pattern.test(name))
}

function visionRank(model) {
  if (!model.visionLikely) return 2
  const idx = PREFERRED_VISION_PATTERNS.findIndex((p) => p.test(model.id))
  return idx === -1 ? 1 : idx / 10
}

export function rankLocalModels(models) {
  return [...models].sort((a, b) => {
    const diff = visionRank(a) - visionRank(b)
    if (diff !== 0) return diff
    return a.id.localeCompare(b.id)
  })
}

export function ollamaInventory(signal) {
  return loopbackRequest(LOCAL_SERVICES[0], AbortSignal.any([signal, AbortSignal.timeout(3000)]))
}

export function localModelPost(provider, path, body, signal) {
  const service = LOCAL_SERVICES.find(s => s.provider === provider)
  if (!service || !(path === '/v1/chat/completions' || (provider === 'ollama' && path === '/api/pull')))
    throw Error('Invalid local model operation')
  return loopbackRequest({ ...service, path }, signal, JSON.stringify(body))
}

function loopbackRequest(service, signal, payload) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason || Error('aborted'))
      return
    }
    let settled = false
    let resRef = null
    const done = (err, value) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      if (err) reject(err)
      else resolve(value)
    }
    const req = http.request(
      {
        protocol: 'http:',
        host: service.host,
        port: service.port,
        path: service.path,
        method: payload ? 'POST' : 'GET',
        agent: false,
        headers: { Accept: 'application/json', ...(payload && { 'Content-Type': 'application/json' }) },
      },
      (res) => {
        resRef = res
        // Never follow redirects or accept non-200 replies from local discovery.
        if (res.statusCode !== 200) {
          res.resume()
          res.destroy()
          done(Error('status'))
          return
        }
        const chunks = []
        let size = 0
        res.on('data', (chunk) => {
          size += chunk.byteLength
          if (size > MAX_BODY_BYTES) {
            res.destroy()
            done(Error('oversized'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          try {
            done(null, JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch {
            done(Error('invalid'))
          }
        })
        res.on('error', () => done(Error('network')))
      },
    )
    const onAbort = () => {
      req.destroy()
      resRef?.destroy()
      done(Error('aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    req.on('error', () => done(Error('network')))
    req.end(payload)
  })
}

async function fetchViaCustomTransport(send, service, signal) {
  const url = new URL(service.path, service.endpoint)
  const res = await send(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    redirect: 'error',
    signal,
  })
  if (!res || res.status !== 200 || !res.ok || !res.body) {
    try {
      await res?.body?.cancel?.()
    } catch {}
    throw Error('status')
  }
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) {
      await res.body.cancel?.()
      throw Error('oversized')
    }
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// Ollama can route cloud models through its loopback API, including renamed models.
export function isOllamaCloudModel(id, metadata) {
  return Boolean(metadata?.remote_host || metadata?.remote_model || /[:-]cloud(?::latest)?$/i.test(id))
}

function parseServiceModels(provider, data) {
  const rawList =
    provider === 'ollama'
      ? Array.isArray(data?.models)
        ? data.models
        : null
      : Array.isArray(data?.data)
        ? data.data
        : null
  if (!rawList) return null
  const seen = new Set()
  const models = []
  for (const item of rawList) {
    if (models.length >= MAX_MODELS) break
    const rawId = provider === 'ollama' ? (item?.name ?? item?.model) : item?.id
    const id = typeof rawId === 'string' ? rawId.trim() : ''
    if (!id || !MODEL_ID_PATTERN.test(id) || seen.has(id)) continue
    if (provider === 'ollama' && isOllamaCloudModel(id, item)) continue
    seen.add(id)
    const families =
      provider === 'ollama'
        ? [
            ...(Array.isArray(item?.details?.families) ? item.details.families : []),
            ...(typeof item?.details?.family === 'string' ? [item.details.family] : []),
          ]
        : []
    models.push({ id, visionLikely: isLikelyVisionModel(id, families) })
  }
  return rankLocalModels(models)
}

async function probeService(service, { send, timeoutMs, signal }) {
  const boundedMs = Math.min(MAX_TIMEOUT_MS, Math.max(50, Number(timeoutMs) || DEFAULT_TIMEOUT_MS))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), boundedMs)
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
  try {
    const data = send
      ? await fetchViaCustomTransport(send, service, combined)
      : await loopbackRequest(service, combined)
    const models = parseServiceModels(service.provider, data)
    if (!models) {
      return {
        provider: service.provider,
        endpoint: service.endpoint,
        baseUrl: service.baseUrl,
        status: 'unavailable',
        models: [],
      }
    }
    return {
      provider: service.provider,
      endpoint: service.endpoint,
      baseUrl: service.baseUrl,
      status: models.length ? 'ready' : 'empty',
      models,
    }
  } catch {
    return {
      provider: service.provider,
      endpoint: service.endpoint,
      baseUrl: service.baseUrl,
      status: 'unavailable',
      models: [],
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function discoverLocalModels({ send, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}) {
  const services = await Promise.all(
    LOCAL_SERVICES.map((service) => probeService(service, { send, timeoutMs, signal })),
  )
  return { services }
}
