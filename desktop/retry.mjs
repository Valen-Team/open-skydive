import { delay } from '../src/actions.mjs'
import { discardErrorBody } from './action-stream.mjs'

const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 529])
const NON_RETRYABLE_CODES = new Set(['ERR_INVALID_URL', 'ERR_UNESCAPED_CHARACTERS', 'ERR_FR_REDIRECTION_STOPPED'])
const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNABORTED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
])
const TRANSIENT_PLAN_MESSAGES = new Set([
  '模型连接失败，请检查网络和基础地址',
  'DeepSeek 连接失败或响应无效',
  'Anthropic 连接失败或响应无效',
  'Valen-Decision 连接失败或响应无效',
  'TypeSafe Jev 连接失败或响应无效',
  'Text model request failed or timed out',
])
const TRANSIENT_HTTP_MESSAGE =
  /(?:\(HTTP (?:408|429|500|502|503|504|52[0-4]|529)\)|^Text model HTTP (?:408|429|500|502|503|504|52[0-4]|529)$)/

export function isTransientStatus(status) {
  return TRANSIENT_STATUSES.has(status)
}

export function isTransientNetworkError(error, signal) {
  if (signal?.aborted || !error || error.name === 'AbortError') return false
  const codes = [error.code, error.cause?.code].filter((code) => typeof code === 'string')
  if (codes.some((code) => NON_RETRYABLE_CODES.has(code))) return false
  const messages = [error.message, error.cause?.message].filter((msg) => typeof msg === 'string')
  if (messages.some((msg) => /redirect|invalid url/i.test(msg))) return false
  if (error.name === 'TypeError' || error.name === 'TimeoutError') return true
  if (codes.some((code) => TRANSIENT_CODES.has(code) || /^(?:UND_ERR_|ERR_SSL_|ERR_TLS_)/.test(code))) return true
  return messages.some((msg) =>
    /fetch failed|network|socket|hang up|econnreset|econnrefused|etimedout|epipe|eai_again|enotfound|tls|ssl/i.test(
      msg,
    ),
  )
}

export function isTransientPlanError(error, signal) {
  if (signal?.aborted || !error || error.name === 'AbortError' || error.name === 'TimeoutError') return false
  const message = String(error.message ?? '')
  return TRANSIENT_PLAN_MESSAGES.has(message) || TRANSIENT_HTTP_MESSAGE.test(message)
}

function retryAfterMs(response, maxDelayMs) {
  const raw = response?.headers?.get?.('retry-after')?.trim()
  if (!raw) return null
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    return Math.min(maxDelayMs, Math.max(0, Math.round(Number(raw) * 1000)))
  }
  const target = Date.parse(raw)
  if (!Number.isFinite(target)) return null
  return Math.min(maxDelayMs, Math.max(0, target - Date.now()))
}

function backoffMs(attempt, { baseDelayMs = 250, maxDelayMs = 1500, random = Math.random } = {}) {
  const base = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt)
  const factor = 0.8 + random() * 0.4
  return Math.min(maxDelayMs, Math.max(0, Math.round(base * factor)))
}

function sleep(ms, signal) {
  signal?.throwIfAborted()
  if (ms <= 0) return Promise.resolve()
  if (signal) return delay(ms, signal)
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createRetryFetch(
  fetchImpl,
  { retries = 2, baseDelayMs = 250, maxDelayMs = 1500, random = Math.random } = {},
) {
  return async function retrySend(url, init) {
    const signal = init?.signal
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted()
      const transport = fetchImpl ?? globalThis.fetch
      let res
      try {
        res = await transport(url, init)
      } catch (error) {
        signal?.throwIfAborted()
        if (attempt >= retries || !isTransientNetworkError(error, signal)) throw error
        await sleep(backoffMs(attempt, { baseDelayMs, maxDelayMs, random }), signal)
        continue
      }
      if (!res.ok && isTransientStatus(res.status) && attempt < retries) {
        const waitMs = retryAfterMs(res, maxDelayMs) ?? backoffMs(attempt, { baseDelayMs, maxDelayMs, random })
        await discardErrorBody(res)
        signal?.throwIfAborted()
        await sleep(waitMs, signal)
        continue
      }
      return res
    }
  }
}

export async function retryTransient(
  fn,
  {
    signal,
    retries = 1,
    baseDelayMs = 250,
    maxDelayMs = 1500,
    canRetry = () => true,
    isRetryable = isTransientPlanError,
    random = Math.random,
  } = {},
) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    try {
      return await fn(attempt)
    } catch (error) {
      signal?.throwIfAborted()
      if (attempt >= retries || !canRetry() || !isRetryable(error, signal)) throw error
      await sleep(backoffMs(attempt, { baseDelayMs, maxDelayMs, random }), signal)
    }
  }
}
