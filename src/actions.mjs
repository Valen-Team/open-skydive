// The planner speaks in thousandths of the visible viewport, including both edges.
export const keys = new Set([
  'enter',
  'tab',
  'space',
  'escape',
  'backspace',
  'delete',
  'left',
  'right',
  'up',
  'down',
  'home',
  'end',
  'pageup',
  'pagedown',
  'shift+tab',
  'primary+a',
  'primary+c',
  'primary+z',
  'primary+shift+z',
  'primary+f',
  'primary+b',
  'primary+i',
  'primary+u',
  'primary+s',
  'primary+l',
  'primary+t',
  'primary+shift+t',
  'primary+n',
  'primary+tab',
  'primary+shift+tab',
])

// Only local code can bind an OCR observation to a click. Symbol keys survive
// validation here but never enter JSON model prompts or saved task history.
export const ocrTarget = Symbol('OCR target')

export const visibleOnly = new Set(['mark', 'arrow', 'draw', 'clear', 'wait', 'done'])
const pointerActions = new Set(['move', 'click', 'doubleClick', 'rightClick', 'drag', 'mark', 'arrow'])
const colors = new Set(['blue', 'red', 'green', 'amber', 'white', 'black'])
function number(n, min = 0, max = 1000) {
  if (!Number.isFinite(n) || n < min || n > max) throw Error('动作坐标或数值超出范围')
  return Math.round(n)
}
function string(s, max) {
  if (typeof s !== 'string' || !s.length || s.length > max || /[\u0000-\u001f\u007f]/.test(s)) {
    throw Error('文字为空、过长或含有控制字符')
  }
  return s
}

export function action(input) {
  if (!input || typeof input !== 'object' || typeof input.name !== 'string') throw Error('动作格式无效')
  const a = { name: input.name }
  if (pointerActions.has(a.name)) {
    a.x = number(input.x)
    a.y = number(input.y)
  }
  switch (a.name) {
    case 'move':
    case 'click':
    case 'doubleClick':
    case 'rightClick':
    case 'clear':
      break
    case 'drag':
    case 'arrow':
      a.x2 = number(input.x2)
      a.y2 = number(input.y2)
      break
    case 'draw':
      if (!Array.isArray(input.points) || input.points.length < 2 || input.points.length > 100) {
        throw Error('线条需要 2 到 100 个点')
      }
      a.points = input.points.map((p) => {
        if (!Array.isArray(p) || p.length !== 2) throw Error('动作格式无效')
        return [number(p[0]), number(p[1])]
      })
      break
    case 'mark':
      a.width = number(input.width ?? 110, 4)
      a.height = number(input.height ?? 100, 4)
      a.shape = ['box', 'label'].includes(input.shape) ? input.shape : 'circle'
      break
    case 'scroll':
      a.dy = number(input.dy, -1200, 1200)
      if (!a.dy) throw Error('滚动距离不能为零')
      if (input.x != null || input.y != null) {
        a.x = number(input.x)
        a.y = number(input.y)
      }
      break
    case 'type':
      a.text = string(input.text, 500)
      break
    case 'key':
      if (!keys.has(input.key)) throw Error('不支持这个按键组合')
      a.key = input.key
      break
    case 'wait':
      a.ms = number(input.ms ?? 450, 50, 3000)
      break
    case 'done':
      a.text = string(input.text || '已完成', 600)
      break
    default:
      throw Error('未知的动作类型')
  }
  if (['mark', 'arrow', 'draw'].includes(a.name)) {
    a.color = colors.has(input.color) ? input.color : 'blue'
    if (input.label) a.label = string(input.label, 100)
  }
  if (input.expectedEffect && !visibleOnly.has(a.name)) a.expectedEffect = string(input.expectedEffect, 240)
  if (input.review) a.review = string(input.review, 160)
  if (input[ocrTarget]) a[ocrTarget] = input[ocrTarget]
  return a
}

// Resolve both the streamed proposal and the final plan against the same
// local observation. A supplied control ID takes precedence over any x/y.
export function modelAction(input, controls) {
  if (!controls || input?.target == null || !['click', 'doubleClick', 'rightClick', 'mark'].includes(input.name))
    return action(input)
  const control = typeof input.target === 'string' && Object.hasOwn(controls, input.target) && controls[input.target]
  if (!control || !Number.isFinite(control.x) || !Number.isFinite(control.y))
    throw Error('模型返回了未知的画布控件')
  return action({ ...input, x: control.x, y: control.y })
}

export function parseResult(response, controls) {
  const raw = String(response)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw Error('模型没有返回有效的 JSON 动作，已停止')
  }
  if (!Array.isArray(data?.actions) || !data.actions.length || data.actions.length > 8) {
    throw Error('每次必须返回 1 到 8 个动作')
  }
  const list = data.actions.map((input) => modelAction(input, controls))
  if (list.slice(0, -1).some((a) => a.name === 'done')) throw Error('结束动作必须排在最后')
  return list
}

export function toPoint({ x, y }, rect) {
  return {
    x: Math.round(rect.x + (x / 1000) * (rect.width - 1)),
    y: Math.round(rect.y + (y / 1000) * (rect.height - 1)),
  }
}

export function describe(a) {
  const names = {
    click: '点击',
    doubleClick: '双击',
    rightClick: '右击',
    move: '移动',
    drag: '拖动',
    mark: '标注',
    arrow: '画箭头',
    draw: '绘制',
    clear: '清除标注',
    wait: '等待',
  }
  if (a.name === 'type') return '输入 “' + a.text + '”'
  if (a.name === 'key') return '按下 ' + a.key
  if (a.name === 'scroll') return a.dy > 0 ? '向下滚动' : '向上滚动'
  if (a.name === 'done') return a.text
  return (
    names[a.name] +
    (a.x == null ? '' : ' (' + a.x + ', ' + a.y + ')') +
    (a.x2 == null ? '' : ' → (' + a.x2 + ', ' + a.y2 + ')') +
    (a.label ? ' · ' + a.label : '')
  )
}

// A risk vote is a structured stop, separate from a routine OCR or voice label.
const riskVote = /(?:\bRisk unknown\b|\bRisk \d+%|需确认|风险待确认)/
// Payment and the same class of irreversible effects. Ordinary words such as
// 确认, 保存 and 提交 are intentionally absent.
const extremeText =
  /支付|付款|转账|汇款|结账|收银台|下单|购买|订阅|充值|提现|银行卡|信用卡|密码|验证码|口令|密钥|凭据|删除|清空|发送|paypal|checkout|\b(?:pay(?:ment|now)?|purchase|password|passcode|credential|secret|delete|erase|subscribe)\b/i

export function extremeAction(a) {
  if (!a || typeof a !== 'object') return false
  const review = typeof a.review === 'string' ? a.review : ''
  if (riskVote.test(review)) return true
  const parts = [a.label, a[ocrTarget], review.replace(/^(?:OCR|Voice) ·\s*/i, '')]
  // Typed notes can mention a payment without being one. Scan the reason, not the secret.
  if (a.name !== 'type' && typeof a.text === 'string') parts.push(a.text)
  return extremeText.test(parts.filter((part) => typeof part === 'string' && part).join('\n'))
}

export function needsReview(a, config) {
  if (!config.desktop || visibleOnly.has(a.name)) return false
  // Delegated control keeps moving. Only a payment-class action stops.
  if (config.delegate) return extremeAction(a)
  if (a.review) return true
  // The fast-click setting never authorizes keyboard input.
  return (
    ['key', 'type', 'drag', 'rightClick', 'doubleClick'].includes(a.name) ||
    (a.name === 'click' && !config.fastClicks)
  )
}

const navigationKeys = new Set([
  'tab', 'shift+tab', 'left', 'right', 'up', 'down', 'home', 'end', 'pageup', 'pagedown',
  'primary+a',
])

export function canShareTaskApproval(a) {
  // A foreground token cannot prove which window or button is under a click.
  if (a.review || a[ocrTarget]) return false
  return a.name === 'type' || (a.name === 'key' && navigationKeys.has(a.key))
}

export function delay(ms, signal) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export async function tween(from, to, speed, signal, move) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  const duration = Math.min(
    1400,
    Math.max(90, distance * ({ slow: 1.8, normal: 0.7, fast: 0.25 }[speed] ?? 0.7)),
  )
  const start = performance.now()
  for (;;) {
    signal.throwIfAborted()
    const u = Math.min(1, (performance.now() - start) / duration)
    const f = u * u * (3 - 2 * u)
    move({ x: Math.round(from.x + f * (to.x - from.x)), y: Math.round(from.y + f * (to.y - from.y)) })
    if (u === 1) return
    await delay(14, signal)
  }
}
