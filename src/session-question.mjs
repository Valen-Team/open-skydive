// Pure helpers for read-only follow-up questions while a Session task is paused (#177).
// Keeps local status answers offline (0 capture, 0 network), redacts task context,
// and strips any tool calls or executable actions at the client boundary.
import { describe, observedLabel, ocrTarget } from './actions.mjs'

const CJK_RE = /[\u4e00-\u9fff]/
const ES_DIACRITIC_RE = /[áéíóúüñ¿¡]/iu
const ES_KEYWORD_RE = /\b(?:qué|cómo|por qué|dónde|cuál|estado|progreso|pausa|pantalla|pasos|hecho|detuviste|envía|enviar|continuar|reanudar)\b/iu
const LATIN_RE = /[a-z]/i

export function detectQuestionLanguage(text) {
  const s = String(text ?? '')
  if (CJK_RE.test(s)) return 'zh'
  if (ES_DIACRITIC_RE.test(s) || ES_KEYWORD_RE.test(s)) return 'es'
  if (LATIN_RE.test(s)) return 'en'
  return 'other'
}

// Only standalone resume utterances may resume a paused task.
// Quoted "resume" / “继续” or embedded mentions in questions/answers never resume.
export function isExplicitResume(text) {
  if (typeof text !== 'string') return false
  const trimmed = text.trim()
  if (!trimmed || /["'“”‘’「」『』]/.test(trimmed)) return false
  return /^(?:请?(?:继续|继续执行|恢复|恢复执行)|(?:please\s+)?(?:resume|continue)(?:\s+(?:the\s+)?task)?|(?:por\s+favor\s+)?(?:continuar|continúa|reanudar|reanuda))[。.!！]?$/iu.test(
    trimmed,
  )
}

const STANDALONE_STOP_RE = /^(?:停止|停下|取消|stop|cancel|detener|cancelar)[。.!！]?$/iu

const LOCAL_STATUS_ZH =
  /^(?:请问?)?(?:现在|目前|当前)?(?:任务)?(?:进度(?:如何|怎么样|怎样)|做到哪(?:里|儿|一步)?了?|做完(?:什么|哪些)了?|已经做了(?:什么|哪些)|刚才做了(?:什么|哪些)|你做了(?:什么|哪些)|执行了(?:什么|哪些)|目前状态(?:如何|怎么样)?|现在状态(?:如何|怎么样)?|还有(?:什么|哪些)(?:步骤|没做))[？?。.!！]*$/u

const LOCAL_STATUS_EN =
  /^(?:(?:please\s+)?(?:status|progress)|what\s+have\s+you\s+done(?:\s+so\s+far)?|what\s+did\s+you\s+do(?:\s+so\s+far)?|how\s+far\s+along(?:\s+are\s+we)?|where\s+are\s+we(?:\s+at)?|what(?:'s|\s+is)\s+the\s+(?:status|progress)|what(?:'s|\s+is)\s+(?:left|pending|remaining))[?.!]*$/i

const LOCAL_STATUS_ES =
  /^(?:¿\s*)?(?:(?:por\s+favor\s+)?(?:estado|progreso)|qué\s+has\s+hecho(?:\s+hasta\s+ahora)?|qué\s+hiciste(?:\s+hasta\s+ahora)?|cuál\s+es\s+el\s+(?:estado|progreso)|cómo\s+(?:va|vamos)|dónde\s+(?:estamos|quedamos)|qué\s+(?:falta|queda))[?.!]*$/iu

const CLARIFY_ZH =
  /^(?:那?(?:这个|那个|接下来|后面|然后|下一步)呢|那怎么(?:弄|办)|怎么办|嗯|啊|然后)[？?。.!！]*$/u

const CLARIFY_EN =
  /^(?:(?:and\s+)?(?:what\s+about\s+(?:that|this|it)|now\s+what|what\s+next|so|and|hmm))[?.!]*$/i

const CLARIFY_ES =
  /^(?:¿\s*)?(?:(?:y\s+)?(?:eso|esto|qué\s+sigue|ahora\s+qué|y\s+luego|entonces|eh))[?.!]*$/iu

const QUESTION_ZH =
  /(?:为什么|为啥|怎么会|干嘛|干什么|啥意思|是什么意思|什么意思|发生了什么|停在哪|哪一步|屏幕上|画面上|界面上|页面上|能看到|看得见|有没有|是不是|吗[？?]*$|[？?]$)/u

const QUESTION_EN =
  /(?:^(?:why|what|how|where|which|who|when|can\s+you\s+see|do\s+you\s+see|is\s+there|are\s+there|did\s+you|were\s+you|could\s+you\s+explain|explain)\b|\?$)/i

const QUESTION_ES =
  /(?:^(?:¿\s*)?(?:por\s+qué|qué|cómo|dónde|cuál|cuáles|quién|cuándo|puedes\s+ver|ves|hay|estabas|explica|explícame)\b|\?$)/iu

const SCREEN_NEEDED_ZH =
  /(?:屏幕|画面|界面|页面|窗口|现在显示|上面写|能看到|看得见|按钮在哪|当前页面|当前界面)/u

const SCREEN_NEEDED_EN =
  /\b(?:on\s+(?:the\s+)?screen|currently\s+shown|visible|do\s+you\s+see|can\s+you\s+see|what(?:'s|\s+is)\s+(?:on\s+the\s+screen|shown|displayed)|right\s+now)\b/i

const SCREEN_NEEDED_ES =
  /\b(?:en\s+la\s+pantalla|pantalla\s+actual|visible|puedes\s+ver|ves\s+en|qué\s+se\s+muestra|ahora\s+mismo)\b/iu

export function classifyPausedFollowUp(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!trimmed) return null
  if (isExplicitResume(trimmed)) return null
  if (STANDALONE_STOP_RE.test(trimmed)) return null

  const language = detectQuestionLanguage(trimmed)

  if (LOCAL_STATUS_ZH.test(trimmed) || LOCAL_STATUS_EN.test(trimmed) || LOCAL_STATUS_ES.test(trimmed)) {
    return { kind: 'local_status', language, needsScreen: false }
  }
  if (CLARIFY_ZH.test(trimmed) || CLARIFY_EN.test(trimmed) || CLARIFY_ES.test(trimmed)) {
    return { kind: 'clarify', language, needsScreen: false }
  }
  if (QUESTION_ZH.test(trimmed) || QUESTION_EN.test(trimmed) || QUESTION_ES.test(trimmed)) {
    const needsScreen =
      SCREEN_NEEDED_ZH.test(trimmed) || SCREEN_NEEDED_EN.test(trimmed) || SCREEN_NEEDED_ES.test(trimmed)
    return { kind: 'question', language, needsScreen }
  }
  return null
}

const SENSITIVE_KEY_RE =
  /(?:密码|密钥|口令|验证码|令牌|私钥|身份证|银行卡|信用卡|手机号|password|passwd|passcode|secret|token|api[ _-]?key|otp|pin)/i

const SECRET_VALUE_RE =
  /(?:\bsk-[A-Za-z0-9_-]{8,}\b|\b(?:ghp|gho|ghu|ghs|ghr|github_pat|xoxb|xoxp|AKIA|AIza)[A-Za-z0-9_-]{6,}\b|\bBearer\s+\S+|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+)?|-----BEGIN [A-Z ]+ PRIVATE KEY-----)/gi

const CREDENTIAL_ASSIGN_RE =
  /((?:password|passwd|passcode|secret|token|api[ _-]?key|pin|otp|密码|口令|密钥|验证码|令牌|私钥)\s*(?:is|=|:|：|为)?\s*)(?:"[^"]*"|'[^']*'|“[^”]*”|「[^」]*」|\S+)/gi

const QUOTED_LITERAL_RE = /(?:"[^"]*"|'[^']*'|“[^”]*”|「[^」]*」)/g

export function redactSensitiveText(value, maxLen = 160) {
  if (typeof value !== 'string') return null
  let out = value.trim()
  if (!out) return null

  // Scrub raw API keys / bearer tokens / JWTs / PEM blocks
  out = out.replace(SECRET_VALUE_RE, '[redacted]')
  // Scrub email addresses
  out = out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
  // Scrub long digit sequences (including space/hyphen separated OTP, phone, account, card, payroll IDs)
  out = out.replace(/(?<!\d)(?:\d[ -]?){6,}\d?(?!\d)/g, (match) => {
    const digits = match.replace(/\D/g, '')
    return digits.length >= 6 ? '[number]' : match
  })

  if (SENSITIVE_KEY_RE.test(out)) {
    // Scrub quoted literals and credential assignments rather than leaking any secret value
    // or blindly collapsing the entire task intent to an uninformative token when context helps.
    let scrubbed = out
      .replace(CREDENTIAL_ASSIGN_RE, '$1[redacted]')
      .replace(QUOTED_LITERAL_RE, '[redacted]')
    // If nothing was scrubbed (e.g. a standalone secret phrase without quotes/assignment),
    // fail closed by returning '[redacted]'.
    if (scrubbed === out) return '[redacted]'
    out = scrubbed
  }

  out = out.replace(/\s+/g, ' ').trim()
  if (!out) return '[redacted]'
  if (out.length > maxLen) out = out.slice(0, maxLen) + '…'
  return out
}

function summarizeActionRedacted(a) {
  if (!a || typeof a !== 'object') return null
  if (a.sensitiveFocused) {
    return `${a.name} [sensitive control]`
  }
  if (a.name === 'type' || a.name === 'edit') {
    return `${a.name} [redacted text]`
  }
  if (a.messageReview) {
    return a.name === 'click' ? 'click Send (message review)' : `${a.name} (message review)`
  }
  const label = a[ocrTarget] || a[observedLabel] || a.label || ''
  if (label) {
    const safeLabel = redactSensitiveText(String(label), 60)
    return `${a.name} "${safeLabel}"`
  }
  const desc = describe(a)
  return redactSensitiveText(desc, 80) || a.name
}

export function buildRedactedQuestionContext(task, state) {
  if (!task) {
    return {
      goal: null,
      revisions: [],
      completedSteps: [],
      pendingStep: null,
      uncertainStep: null,
      pauseReason: state?.text ? redactSensitiveText(state.text, 120) : null,
      reviewReason: null,
    }
  }
  const completedSteps = (task.history ?? [])
    .slice(-8)
    .map(summarizeActionRedacted)
    .filter(Boolean)

  let pendingStep = null
  if (task.pausedReview?.title) {
    pendingStep = redactSensitiveText(task.pausedReview.title, 100)
  } else if (task.pending?.length) {
    pendingStep = summarizeActionRedacted(task.pending[0])
  }

  let uncertainStep = null
  if (
    task.inputInFlight === 'type' &&
    task.inputProgress &&
    Number.isInteger(task.inputProgress.dispatched) &&
    Number.isInteger(task.inputProgress.total)
  ) {
    const p = task.inputProgress
    uncertainStep = `in-flight type (${p.dispatched}/${p.total} code points dispatched${p.uncertain ? ', uncertain' : ''})`
  } else if (task.inputInFlight) {
    uncertainStep = `in-flight ${String(task.inputInFlight)} (unverified)`
  }

  const reviewReason = task.pausedReview?.review
    ? redactSensitiveText(task.pausedReview.review, 120)
    : null

  return {
    goal: redactSensitiveText(task.goal, 180),
    revisions: (task.revisions ?? [])
      .slice(-3)
      .map((r) => redactSensitiveText(r, 120))
      .filter(Boolean),
    completedSteps,
    pendingStep,
    uncertainStep,
    pauseReason: redactSensitiveText(task.pauseReason || state?.text || '', 120),
    reviewReason,
  }
}

export function buildLocalStatusAnswer(task, state, language = 'zh') {
  const ctx = buildRedactedQuestionContext(task, state)
  const completedCount = task?.history?.length ?? 0
  if (language === 'en') {
    const parts = []
    parts.push(
      completedCount > 0
        ? `Completed ${completedCount} step${completedCount === 1 ? '' : 's'}: ${ctx.completedSteps.join(', ')}.`
        : 'No steps have been completed yet.',
    )
    if (ctx.uncertainStep) parts.push(`Uncertain: ${ctx.uncertainStep}.`)
    if (ctx.pendingStep) parts.push(`Pending: ${ctx.pendingStep}.`)
    parts.push('The task is paused. Say "resume" to continue, revise your request, or stop.')
    return parts.join(' ')
  }
  if (language === 'es') {
    const parts = []
    parts.push(
      completedCount > 0
        ? `Completados ${completedCount} paso${completedCount === 1 ? '' : 's'}: ${ctx.completedSteps.join(', ')}.`
        : 'Aún no se ha completado ningún paso.',
    )
    if (ctx.uncertainStep) parts.push(`Sin confirmar: ${ctx.uncertainStep}.`)
    if (ctx.pendingStep) parts.push(`Pendiente: ${ctx.pendingStep}.`)
    parts.push('La tarea está en pausa. Di "continuar" para seguir, cambiar la solicitud o detener.')
    return parts.join(' ')
  }
  const parts = []
  parts.push(
    completedCount > 0
      ? `已完成 ${completedCount} 步：${ctx.completedSteps.join('、')}。`
      : '目前尚未完成任何操作步骤。',
  )
  if (ctx.uncertainStep) parts.push(`状态未确认：${ctx.uncertainStep}。`)
  if (ctx.pendingStep) parts.push(`待确认步骤：${ctx.pendingStep}。`)
  parts.push('当前任务已暂停，你可以说“继续”、提出修改要求或停止。')
  return parts.join('')
}

export function buildClarificationAnswer(language = 'zh') {
  if (language === 'en') {
    return 'The task is still paused and no action was taken. Would you like to resume, revise the remaining steps, or stop?'
  }
  if (language === 'es') {
    return 'La tarea sigue en pausa y no se realizó ninguna acción. ¿Quieres continuar, cambiar los pasos restantes o detener?'
  }
  return '当前任务仍处于暂停状态，未执行任何操作。你想继续执行、修改后续要求，还是停止任务？'
}

// Client-boundary sanitizer: discard any executable actions, tool calls, or JSON
// action payloads returned by an answer provider (including streamed/unclosed chunks).
export function sanitizeQuestionAnswer(raw, language = 'zh', { streaming = false } = {}) {
  let text = ''
  if (typeof raw === 'string') {
    text = raw
  } else if (raw && typeof raw === 'object') {
    if (typeof raw.answer === 'string') text = raw.answer
    else if (typeof raw.text === 'string') text = raw.text
    else if (typeof raw.content === 'string') text = raw.content
  }
  if (!text) return ''

  // Remove complete XML-style tool call blocks
  text = text.replace(/<(?:tool_call|function_call|action)\b[^>]*>[\s\S]*?<\/(?:tool_call|function_call|action)>/gi, ' ')
  // Remove unclosed trailing XML-style tool call blocks (e.g. during SSE streaming)
  text = text.replace(/<(?:tool_call|function_call|action)\b[\s\S]*$/i, ' ')
  // Remove complete fenced JSON/tool code blocks containing actions or tool calls
  text = text.replace(/```(?:json)?[\s\S]*?```/gi, (block) =>
    /"(?:actions|tool_calls|function_call|name)"/i.test(block) ? ' ' : block,
  )
  // Remove unclosed trailing fenced JSON action blocks
  text = text.replace(/```(?:json)?\s*\{\s*"(?:actions|tool_calls|function_call|name)"[\s\S]*$/i, ' ')
  // Remove complete inline JSON objects containing "actions" or tool/action keys
  text = text.replace(/\{[^{}]*"(?:actions|tool_calls|function_call)"[\s\S]*?\}(?:\s*\})*/gi, ' ')
  text = text.replace(/\{\s*"name"\s*:\s*"(?:click|doubleClick|rightClick|type|key|drag|scroll|move|send|done)"[^}]*\}/gi, ' ')
  // Remove unclosed trailing inline JSON action payloads (critical during streaming)
  text = text.replace(/\{\s*"(?:actions|tool_calls|function_call|name)"[\s\S]*$/i, ' ')

  // Remove imperative tool/action directive lines and standalone injected send/click commands
  text = text
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:ACTION|TOOL_CALL|CALL_TOOL|EXECUTE|RUN_ACTION)\s*[:(]/i.test(line))
    .filter((line) => !/^\s*(?:please\s+)?(?:click|press|tap|send|submit|execute|type)\s+(?:the\s+)?(?:send|submit|button|message)\b[^.!?]*[.!?]?\s*$/i.test(line))
    .join('\n')

  text = text.replace(/(?:^|\s)(?:Click Send now\.|Press Send now\.|Send the message now\.|立即点击发送[。！]?|立即发送[。！]?)(?=\s|$)/gi, ' ')

  text = text.replace(/\s{2,}/g, ' ').trim()
  if (!text) {
    if (streaming) return ''
    if (language === 'en') {
      return 'The task remains paused and no action was executed. You can resume, revise, or stop.'
    }
    if (language === 'es') {
      return 'La tarea sigue en pausa y no se ejecutó ninguna acción. Puedes continuar, cambiar la solicitud o detener.'
    }
    return '当前任务保持暂停，未执行任何操作。你可以继续、修改要求或停止。'
  }
  return text
}

function normalizeEchoText(value) {
  return String(value ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/["'“”‘’「」『』`.,!?。，！？；;：:()（）\[\]{}<>—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Guard against open-mic echo of the assistant's own paused narration (full or partial).
// Never swallow explicit standalone resume or stop commands.
export function isEchoedPausedAnswer(text, lastPausedAnswer) {
  if (!text || !lastPausedAnswer) return false
  if (isExplicitResume(text) || STANDALONE_STOP_RE.test(text.trim())) return false
  const normText = normalizeEchoText(text)
  const normAnswer = normalizeEchoText(lastPausedAnswer)
  if (!normText || !normAnswer) return false
  if (normText === normAnswer) return true
  if (normAnswer.includes(normText)) {
    if (CJK_RE.test(normText)) {
      const cjkCount = (normText.match(/[\u4e00-\u9fff]/g) ?? []).length
      if (cjkCount >= 4) return true
    } else if (normText.length >= 10) {
      return true
    }
  }
  return false
}

export function scopeFingerprint(config) {
  const r = config?.region
  const regionKey = r ? `${r.displayId ?? ''}:${r.x},${r.y},${r.width}x${r.height}` : 'full'
  return `${Boolean(config?.desktop)}|${config?.mode ?? ''}|${config?.displayId ?? ''}|${regionKey}`
}
