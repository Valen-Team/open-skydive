import { action, describe } from '../src/actions.mjs'
import { discardErrorBody } from './action-stream.mjs'

export const DEFAULT_VALEN_URL = 'https://api.valen-team.workers.dev'
export const DEFAULT_VALEN_MODEL = 'valen-2b'

const MARK_INTENT =
  /^(?:(?:圈出|标出|指出|高亮|标注)|(?:circle|mark|highlight|point(?:\s+out)?|show\s+me)\b)/i
// A target label such as “Send” is not permission to turn a mark into a click.
const ACTION_OVERRIDE =
  /^(?:(?:please|actually|instead|now|just)[,\s]+)*(?:click|double[- ]?click|right[- ]?click|type|enter|write|press)\b|^(?:请|改为|改成|现在|只)*(?:点击|单击|双击|右键|输入(?!框)|填入|打字|按下)/i
const NO_CLICK = /\b(?:do not|don['’]?t|never|without)\s+(?:click|press|tap)|(?:不要|别|禁止|不再)(?:再)?(?:点|单击|双击|按下)/i
const NO_TYPE = /\b(?:do not|don['’]?t|never|without|stop|no)\s+(?:typ(?:e|ing)|writ(?:e|ing)|enter(?:ing)?|input)|(?:不要|别|禁止|不再|停止|无需)(?:再)?(?:输入|填入|打字)/i
const CLICK_ONLY = /\b(?:just|only)\s+click\b|只(?:需|要)?点击/i
const TYPE_QUOTED =
  /(?:(?:\b(?:then\s+|and\s+)?(?:type|enter|write)\b|(?:输入|填入|打字))\s*(?:"([^"\u0000-\u001f\u007f]{1,500})"|'([^'\u0000-\u001f\u007f]{1,500})'|“([^”\u0000-\u001f\u007f]{1,500})”|「([^」\u0000-\u001f\u007f]{1,500})」|『([^』\u0000-\u001f\u007f]{1,500})』))/i
const VALID_GESTURES = new Set(['click', 'doubleClick', 'rightClick'])

function cancelBody(res) {
  try {
    return Promise.resolve(res.body?.cancel?.()).catch(() => {})
  } catch {
    return Promise.resolve()
  }
}

async function readJson(res, signal) {
  if (signal.aborted) {
    void cancelBody(res)
    throw signal.reason
  }
  let onAbort
  const aborted = new Promise((_, reject) => {
    onAbort = () => {
      void cancelBody(res)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  const reading = Promise.resolve().then(() => res.json())
  reading.catch(() => {})
  try {
    return await Promise.race([reading, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

export function decisionsUrl(base = DEFAULT_VALEN_URL) {
  const url = new URL(base)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Error('VALEN_API_URL must be a plain HTTP(S) base URL')
  }
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/v1(?:\/decisions)?$/, '') + '/v1/decisions'
  return url.toString()
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n))
}

function cleanLabel(text) {
  return String(text || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, 60)
}

function validUnit(n) {
  return Number.isFinite(n) && n >= 0 && n <= 1
}

function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

function parseBox(ans) {
  if (!ans || ans.type !== 'bbox') return null
  if (!Array.isArray(ans.bbox) || ans.bbox.length !== 4 || !Array.isArray(ans.point) || ans.point.length !== 2) {
    return null
  }
  const [x1, y1, x2, y2] = ans.bbox
  const [px, py] = ans.point
  if (![x1, y1, x2, y2, px, py].every(validUnit) || x2 <= x1 || y2 <= y1) return null
  return {
    x: Math.round(px * 1000),
    y: Math.round(py * 1000),
    width: Math.max(24, Math.round((x2 - x1) * 1000)),
    height: Math.max(24, Math.round((y2 - y1) * 1000)),
    confidence: Number.isFinite(ans.confidence) ? ans.confidence : 0,
  }
}

function normalizeGoal(raw) {
  if (typeof raw === 'string') {
    const text = raw.trim()
    return text ? { text, latest: text, requests: [text] } : null
  }
  if (!isPlainObject(raw)) return null
  const original = typeof raw.originalRequest === 'string' ? raw.originalRequest.trim() : ''
  const revisions = Array.isArray(raw.revisions)
    ? raw.revisions.map((r) => (typeof r === 'string' ? r.trim() : '')).filter(Boolean)
    : []
  const requests = original ? [original, ...revisions] : revisions
  if (!requests.length) return null
  const latest = requests.at(-1)
  const text =
    revisions.length && original
      ? `${original} (revisions in order, latest overrides conflicts: ${revisions.join('; ')})`
      : requests.join('; ')
  return { text, latest, requests }
}

function commandText(request) {
  return request.replace(/"[^"]*"|“[^”]*”|「[^」]*」|『[^』]*』|(?<!\w)'[^']*'/g, '')
}

function hasMarkIntent(requests) {
  for (let i = requests.length - 1; i >= 0; i--) {
    const command = commandText(requests[i])
    if (MARK_INTENT.test(command) || NO_CLICK.test(command)) return true
    if (ACTION_OVERRIDE.test(command)) return false
  }
  return false
}

function extractTypedText(requests) {
  for (let i = requests.length - 1; i >= 0; i--) {
    // A later veto or unquoted replacement supersedes older quoted text.
    const command = commandText(requests[i])
    if (NO_TYPE.test(command)) return ''
    const m = TYPE_QUOTED.exec(requests[i])
    const text = m ? m[1] || m[2] || m[3] || m[4] || m[5] || '' : ''
    if (text) return text
    if (CLICK_ONLY.test(command) || /\b(?:type|enter|write)\b|输入(?!框)|填入|打字/i.test(command)) return ''
  }
  return ''
}

export async function askValen({
  image,
  text,
  questions,
  model = process.env.VALEN_MODEL || DEFAULT_VALEN_MODEL,
  baseUrl = process.env.VALEN_API_URL || DEFAULT_VALEN_URL,
  apiKey = process.env.VALEN_API_KEY,
  temperature,
  signal,
  fetcher = fetch,
}) {
  if (!Array.isArray(questions) || !questions.length || questions.length > 8) {
    throw Error('Valen-Decision requires 1 to 8 questions per request')
  }
  for (const q of questions) {
    if (!isPlainObject(q)) {
      throw Error('Each Valen-Decision question must be a plain object')
    }
  }
  if (!image && !text) throw Error('Valen-Decision requires an image or text input')
  if (temperature !== undefined) {
    if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      throw Error('temperature must be a finite number between 0 and 2')
    }
  }

  const content = []
  if (text) content.push({ type: 'input_text', text: String(text) })
  if (image) content.push({ type: 'input_image', image_url: image })
  const input = image ? [{ role: 'user', content }] : String(text)

  const headers = { 'content-type': 'application/json' }
  if (apiKey?.trim()) headers.authorization = `Bearer ${apiKey.trim()}`

  const body = { model, input, questions }
  if (temperature !== undefined) body.temperature = temperature === 0 ? 0 : temperature

  const url = decisionsUrl(baseUrl)
  signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(30000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout

  const res = await fetcher(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'error',
    signal: combined,
  })
  if (!res.ok) {
    await discardErrorBody(res)
    signal?.throwIfAborted()
    throw Error(`Valen-Decision API returned HTTP ${res.status}`)
  }
  let data
  try {
    data = await readJson(res, combined)
  } catch (e) {
    signal?.throwIfAborted()
    combined.throwIfAborted()
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') throw e
    throw Error('Valen-Decision API returned an invalid response')
  }
  signal?.throwIfAborted()
  if (!Array.isArray(data?.answers)) throw Error('Valen-Decision API returned an invalid response')
  return { model: data.model || model, answers: data.answers }
}

export async function locateWithValen({ image, target, ...opts }) {
  if (!image) throw Error('An image is required to locate a UI target')
  if (typeof target !== 'string' || !target.trim()) {
    throw Error('target description must be a non-empty string')
  }
  const instructions = target.trim()

  const { model, answers } = await askValen({
    ...opts,
    image,
    questions: [{ name: 'target', type: 'bbox', instructions, image: 0 }],
  })
  const ans = answers.find((a) => a?.type === 'bbox')
  if (
    !ans ||
    !Array.isArray(ans.bbox) ||
    ans.bbox.length !== 4 ||
    !ans.bbox.every(validUnit) ||
    !Array.isArray(ans.point) ||
    ans.point.length !== 2 ||
    !ans.point.every(validUnit) ||
    ans.bbox[2] <= ans.bbox[0] ||
    ans.bbox[3] <= ans.bbox[1]
  ) {
    throw Error('Valen-Decision did not return a bounding box')
  }
  const [x1, y1, x2, y2] = ans.bbox
  const [px, py] = ans.point
  return {
    model,
    x: clamp(Math.round(px * 1000), 0, 1000),
    y: clamp(Math.round(py * 1000), 0, 1000),
    width: clamp(Math.round((x2 - x1) * 1000), 4, 1000),
    height: clamp(Math.round((y2 - y1) * 1000), 4, 1000),
    bbox: ans.bbox,
    point: ans.point,
    confidence: ans.confidence,
  }
}

export async function queryValen(provider, { image, text, questions }, signal, send = fetch) {
  signal?.throwIfAborted()
  if (!provider?.valenUrl) throw Error('未配置 Valen-Decision 接口地址')
  const headers = { 'Content-Type': 'application/json' }
  if (provider.valenKey?.trim()) headers.Authorization = 'Bearer ' + provider.valenKey.trim()
  const body = {
    model: provider.model || DEFAULT_VALEN_MODEL,
    input: image
      ? [
          {
            role: 'user',
            content: [
              ...(text ? [{ type: 'input_text', text }] : []),
              { type: 'input_image', image_url: image },
            ],
          },
        ]
      : text,
    questions,
  }
  const timeout = AbortSignal.timeout(30000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let res, data
  try {
    res = await send(String(provider.valenUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal: combined,
    })
    if (res.ok) data = await readJson(res, combined)
    else await discardErrorBody(res)
  } catch (e) {
    signal?.throwIfAborted()
    throw Error(
      timeout.aborted || e?.name === 'TimeoutError'
        ? 'Valen-Decision 30 秒内没有响应'
        : 'Valen-Decision 连接失败或响应无效',
    )
  }
  signal?.throwIfAborted()
  if (!res.ok) throw Error(`Valen-Decision 请求失败 (HTTP ${res.status})`)
  if (!Array.isArray(data?.answers)) throw Error('Valen-Decision 返回了无效响应')
  return data
}

// Single-pass System One planner:
// - Round 1: locates bbox, classifies gesture, and scores risk in one /v1/decisions call.
// - Post-action round: verifies completion via predicate on the new screenshot so Session
//   never loops or repeats clicks after an action lands.
export async function planValen(provider, task, image, signal, send = fetch) {
  signal?.throwIfAborted()
  if (typeof image !== 'string' || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(image)) {
    throw Error('Valen-Decision 截图无效')
  }
  const normalized = normalizeGoal(task?.goal)
  if (!normalized) throw Error('请提供要执行的指令')
  const { text: goal, latest, requests } = normalized
  const callValen = async (...args) => {
    const record = task?.activity?.request?.()
    let usage
    try {
      const data = await queryValen(...args)
      usage = data.usage
      return data
    } finally {
      record?.(usage)
    }
  }

  if (Array.isArray(task?.history) && task.history.length > 0) {
    const doneSteps = task.history.map(describe).join('; ')
    const data = await callValen(
      provider,
      {
        image,
        text: `User request: ${goal}\nActions already taken: ${doneSteps}`,
        questions: [
          {
            name: 'completed',
            type: 'predicate',
            instructions: `Based on the current screen after executing (${doneSteps}), has the user request "${goal.slice(0, 400)}" succeeded or taken visible effect?`,
          },
        ],
      },
      signal,
      send,
    )
    const ans = data.answers.find((a) => a?.name === 'completed' && a?.type === 'predicate')
    const prob = validUnit(ans?.probability) ? ans.probability : 0
    return [
      action({
        name: 'done',
        text:
          prob >= 0.5
            ? `已完成：${describe(task.history.at(-1))}`
            : '已执行操作，请检查屏幕确认结果',
      }),
    ]
  }

  const extra = task?.config?.instructions ? ` (${String(task.config.instructions).trim()})` : ''
  const targetInstructions = `${goal}${extra}`.slice(0, 2000)
  const data = await callValen(
    provider,
    {
      image,
      text: `User request: ${goal}`,
      questions: [
        { name: 'target', type: 'bbox', instructions: targetInstructions, image: 0 },
        {
          name: 'intent',
          type: 'choice',
          instructions: `Which single desktop action matches the user request "${goal.slice(0, 400)}"?`,
          choices: [
            { value: 'click', description: 'Single-click the target button, link, tab, input or icon' },
            { value: 'doubleClick', description: 'Double-click the target file, folder or icon' },
            { value: 'rightClick', description: 'Right-click the target to open a context menu' },
            { value: 'mark', description: 'Only circle, point out or highlight the target without clicking' },
            { value: 'done', description: 'The goal is already done or no matching target exists on screen' },
          ],
        },
        {
          name: 'risky',
          type: 'predicate',
          instructions:
            'Would activating this target send a message, delete data, make a payment, submit a form, grant permissions, or enter credentials?',
        },
      ],
    },
    signal,
    send,
  )

  const box = parseBox(data.answers.find((a) => a?.name === 'target' && a?.type === 'bbox'))
  const intent = data.answers.find((a) => a?.name === 'intent' && a?.type === 'choice')?.choice
  const riskyProb = data.answers.find((a) => a?.name === 'risky' && a?.type === 'predicate')?.probability
  const guideOnly = Boolean(task?.config?.guide) || intent === 'mark' || hasMarkIntent(requests)

  if (!box || (!guideOnly && !VALID_GESTURES.has(intent)) || box.confidence < (guideOnly ? 0.12 : 0.15)) {
    return [action({ name: 'done', text: '未在当前画面找到匹配目标，请换个说法或手动操作' })]
  }

  const label = cleanLabel(latest)
  if (guideOnly) {
    const mark = action({
      name: 'mark',
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      shape: 'box',
      color: 'blue',
      ...(label && { label }),
    })
    return [mark, action({ name: 'done', text: describe(mark) })]
  }

  // Fail closed on missing or malformed risk probability so high-risk clicks never bypass review.
  const review = !validUnit(riskyProb)
    ? 'Valen · Risk unknown'
    : riskyProb >= 0.5
      ? `Valen · Risk ${Math.round(riskyProb * 100)}%`
      : undefined

  const primary = action({ name: intent, x: box.x, y: box.y, ...(review && { review }) })
  const list = [primary]
  const typed = extractTypedText(requests)
  if (typed) list.push(action({ name: 'type', text: typed }))
  return list
}
