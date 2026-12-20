// Deterministic commands for offline use. No eval, OS shell or arbitrary key codes.
import { action } from './actions.mjs'

const point = /(-?\d+)\s*[,， ]\s*(-?\d+)/g
const themes = [
  ['dusk', /日落|夕阳|橙|晚霞|黄昏|sunset|dusk|orange/i],
  ['sea', /海蓝|天空|蓝色|蓝天|清晨|blue|ocean|sea/i],
  ['forest', /森林|松林|绿色|松绿|绿意|forest|green/i],
]

const shortcuts = [
  [/^(?:new tab|open a new tab|(?:新建(?:一个)?|打开(?:一个)?新)标签页)$/i, 'primary+t'],
  [/^(?:(?:go to (?:the )?)?next tab|(?:切换到)?下一个标签页)$/i, 'primary+tab'],
  [/^(?:(?:go to (?:the )?)?previous tab|(?:切换到)?上一个标签页)$/i, 'primary+shift+tab'],
  [/^(?:reopen (?:closed )?tab|恢复标签页)$/i, 'primary+shift+t'],
  [/^(?:bold(?: the selection)?|加粗)$/i, 'primary+b'],
  [/^(?:italic|斜体)$/i, 'primary+i'],
  [/^(?:underline|下划线)$/i, 'primary+u'],
  [/^(?:select all|全选)$/i, 'primary+a'],
  [/^(?:undo|撤销)$/i, 'primary+z'],
  [/^(?:redo|重做)$/i, 'primary+shift+z'],
  [
    /^(?:find(?: on (?:this |the )?page)?|search (?:this |the )?page|查找|(?:在)?(?:本页|网页|页面)内?查找)$/i,
    'primary+f',
  ],
  [/^(?:scroll to (?:the )?top|(?:回到|滚到|滚动到)(?:页面)?顶部)$/i, 'home'],
  [/^(?:scroll to (?:the )?bottom|(?:滚到|滚动到)(?:页面)?底部)$/i, 'end'],
  [/^(?:page up|上一页|向上翻页)$/i, 'pageup'],
  [/^(?:page down|下一页|向下翻页)$/i, 'pagedown'],
]
// Only strip known request forms. Match the entire remaining command so
// trailing conditions, changes of mind and multi-step requests cannot match.
export function shortcut(text) {
  const raw = text.trim()
  if (
    /[?？]$/.test(raw) &&
    !/^(?:(?:could|can|would) you |please |能不能|可以|能否|请|麻烦|帮我)|(?:please|好吗|可以吗)[?？]$/i.test(
      raw,
    )
  )
    return null
  const s = raw
    .replace(/^(?:could|can|would) you (?:please )?|^please[ ,]+/i, '')
    .replace(/^(?:能不能|可以|能否)?(?:请|麻烦你?)?(?:帮我)?\s*/, '')
    .replace(/(?:,? please|好吗|可以吗|一下)?[。.!！?？]?$/i, '')
    .trim()
  const key = shortcuts.find(([pattern]) => pattern.test(s))
  if (key) return { name: 'key', key: key[1] }
  if (/^(?:清除标注|清空标注|clear marks)$/i.test(s)) return { name: 'clear' }
  const dir =
    /^(?:scroll (?:the page )?(up|down|left|right)|(?:把页面)?[向往]([上下左右])滚动?)(?:\s*(?:(-?\d+)(?:\s*(?:px|pixels?|像素))?|(一点点?|一小段|a (?:little|bit))))?$/i.exec(
      s,
    )
  if (!dir) return null
  const distance = Number(dir[3] ?? (dir[4] ? 200 : 380))
  if (distance < 0) throw Error('滚动距离不能为负数')
  const axis = dir[1] ?? dir[2]
  if (/^(left|right|左|右)$/i.test(axis)) {
    return { name: 'scroll', dx: /^(left|左)$/i.test(axis) ? -distance : distance }
  }
  return { name: 'scroll', dy: /^(up|上)$/i.test(axis) ? -distance : distance }
}

function unquoted(text) {
  return text.replace(/"[^"]*"|“[^”]*”|「[^」]*」/g, '""')
}

export function withdrawn(text) {
  return /(?:算了|等等|先别|不要|别点|别动|别滚|取消|停一下|先停|\b(?:never ?mind|do not|don['’]t|cancel|hold on|stop|actually no)\b)/i.test(
    unquoted(text),
  )
}

function stripPolite(text, voice = false) {
  const raw = String(text ?? '')
    .trim()
    .replace(/[。！!]+$/, '')
  const trimmed = voice ? raw.replace(/(?<!\.)\.$/, '') : raw
  return trimmed
    .replace(/^(?:could|can|would) you (?:please )?|^please[ ,]+/i, '')
    .replace(/^(?:能不能|可以|能否)?(?:请|麻烦你?)?(?:帮我)?\s*/, '')
    .replace(/(?:,? please|好吗|可以吗|一下)?[。.!！?？]?$/i, '')
    .trim()
}

const SHOW_NUMBERS_RE =
  /^(?:显示(?:控件)?编号|打开(?:控件)?编号|开启(?:控件)?编号|控件编号|show (?:control )?numbers?|show control labels?|control numbers?)$/i
const HIDE_NUMBERS_RE =
  /^(?:隐藏(?:控件)?编号|清除(?:控件)?编号|清空(?:控件)?编号|关闭(?:控件)?编号|hide (?:control )?numbers?|clear (?:control )?numbers?)$/i
const NUMBER_ACTION_RE =
  /^(click|double[ -]?click|right[ -]?click|circle|mark|highlight|点击|单击|点一下|双击|右击|右键|圈出|标注|标出)\s*(?:(编号|number|no\.?|num|#)\s*)?(\d+)$/i

export function parseControlNumberCommand(text, { voice = false } = {}) {
  if (typeof text !== 'string') return null
  const raw = text.trim()
  if (!raw) return null
  if (withdrawn(raw) || /如果|除非|假如|要是|仅当|只在|\b(?:if|unless|when|provided that)\b/i.test(unquoted(raw))) {
    return null
  }
  const s = stripPolite(raw, voice)
  if (!s) return null
  if (SHOW_NUMBERS_RE.test(s)) return { name: 'controlNumbers', action: 'show', explicit: true }
  if (HIDE_NUMBERS_RE.test(s)) return { name: 'controlNumbers', action: 'hide', explicit: true }
  const match = NUMBER_ACTION_RE.exec(s)
  if (!match) return null
  const verb = match[1]
  const explicit = Boolean(match[2])
  const number = Number(match[3])
  if (!Number.isSafeInteger(number)) return null
  const gesture = /^double|双击/i.test(verb)
    ? 'doubleClick'
    : /^right|右击|右键/i.test(verb)
      ? 'rightClick'
      : /^(?:click|点击|单击|点一下)/i.test(verb)
        ? 'click'
        : 'mark'
  return { name: 'controlNumber', gesture, number, explicit }
}

function unquote(value) {
  return value
    .replace(/^"([^"]*)"$/, '$1')
    .replace(/^“([^”]*)”$/, '$1')
    .replace(/^「([^」]*)」$/, '$1')
}
function annotationColor(text) {
  if (/红|\bred\b/i.test(text)) return 'red'
  if (/绿|\bgreen\b/i.test(text)) return 'green'
  if (/黄|橙|\bamber\b/i.test(text)) return 'amber'
  if (/白色|白箭头|(?:^|\s)白(?:\s|$)|\bwhite\b/i.test(text)) return 'white'
  if (/黑色|黑箭头|(?:^|\s)黑(?:\s|$)|\bblack\b/i.test(text)) return 'black'
  return 'blue'
}

function single(text, anchors, voice) {
  // ASR can add a final period to a key or label. Keep ellipses, quoted
  // labels and the original text used by dictation intact.
  const raw = text.trim().replace(/[。！!]+$/, '')
  const s = voice ? raw.replace(/(?<!\.)\.$/, '') : raw
  const fast = shortcut(s)
  if (fast) return [fast]
  if (withdrawn(s) || /如果|除非|假如|要是|仅当|只在|\b(?:if|unless|when|provided that)\b/i.test(unquoted(s)))
    throw Error('指令包含撤回或条件，请明确要执行的操作')
  const points = [...s.matchAll(point)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }))
  const [p, end] = points
  if (!p) {
    const numbered = parseControlNumberCommand(s, { voice })
    if (numbered && (!anchors || numbered.name === 'controlNumbers' || numbered.explicit)) {
      const { explicit: _e, ...cmd } = numbered
      return [cmd]
    }
  }
  const color = annotationColor(s)
  if (/^clear$/i.test(s)) return [{ name: 'clear' }]
  if (/^(输入|type )/i.test(s))
    return [{ name: 'type', text: unquote(text.trim().replace(/^(输入|type )\s*/i, '')) }]
  if (/^(按下|按|key |press )/i.test(s)) {
    const key = s
      .replace(/^(按下|按|key |press )\s*/i, '')
      .toLowerCase()
      .replace(/^(control|ctrl|command|cmd) ([a-z])$/, 'primary+$2')
      .replace(/^page (up|down)$/, 'page$1')
      .replace(/^(cmd|ctrl|command)\+/, 'primary+')
    return [{ name: 'key', key: { 回车: 'enter', 空格: 'space', 退格: 'backspace' }[key] || key }]
  }
  const wait = /^(?:等待|wait)(?:\s*(\d+)(?:\s*(?:ms|毫秒))?)?$/i.exec(s)
  if (wait) return [{ name: 'wait', ms: Number(wait[1] ?? 600) }]
  if (/^(滚动|[往向][上下]滚|scroll)/i.test(s)) throw Error('请指定向上或向下滚动')
  if (!anchors && (!p || /["“「]/.test(s))) {
    const found = s.match(
      /^(?:(?:please |请(?:帮我)?\s*|帮我\s*))?(click |double[ -]?click |right[ -]?click |circle |mark |highlight |point to |圈出|标注|标出|点击|单击|双击|右击|右键)\s*(.+)$/i,
    )
    if (found) {
      const raw = found[2].trim()
      const label = unquote(raw)
      if (label === raw && /["“”「」]/.test(raw)) throw Error('请提供简短的控件文字')
      if (!label || label.length > 90) throw Error('请提供简短的控件文字')
      const gesture = /^double|双击/i.test(found[1])
        ? 'doubleClick'
        : /^right|右击|右键/i.test(found[1])
          ? 'rightClick'
          : /click|点击|单击/i.test(found[1])
            ? 'click'
            : 'mark'
      return [{ name: 'locate', gesture, label }]
    }
    if (/^(label |标签)/i.test(s))
      return [
        { name: 'mark', x: 500, y: 500, shape: 'label', label: s.replace(/^(label |标签)\s*/i, ''), color },
      ]
  }
  // Replacing each whole pair with a placeholder lets us check every
  // character around the coordinates, even when shortcuts are disabled.
  const shape = s.replace(point, '#')
  if (
    points.length === 2 &&
    /^(?:拖动?|drag|(?:画\s*)?(?:[红绿蓝橙黄白黑]色?\s*)?箭头|用[红绿蓝橙黄白黑]色画箭头|(?:draw\s+(?:an?\s+)?)?(?:(?:red|green|blue|amber|white|black)\s+)?arrow)\s*(?:从|from )?\s*#\s*(?:到|至|to|->|\s)\s*#$/i.test(
      shape,
    )
  ) {
    return [{ name: /^(拖|drag)/i.test(s) ? 'drag' : 'arrow', ...p, x2: end.x, y2: end.y, color }]
  }
  if (
    points.length === 1 &&
    /^(?:点击?|单击|双击|右击|移动?到?|click|double[ -]?click|right[ -]?click|move(?: to)?)\s*#$/i.test(shape)
  ) {
    const name = /^移|^move/i.test(s)
      ? 'move'
      : /^双|^double/i.test(s)
        ? 'doubleClick'
        : /^右|^right/i.test(s)
          ? 'rightClick'
          : 'click'
    return [{ name, ...p }]
  }
  if (p && /^(?:拖|drag|点|单击|双击|右击|移|click|double|right|move)/i.test(s))
    throw Error('请明确给出坐标，不要添加其他条件')
  const mark = /圈|标注|标出|指出|哪里|怎么|circle|highlight|mark|where|show me/i.test(s)
  if (mark && p) {
    return [
      {
        name: 'mark',
        ...p,
        color,
        label: s.replace(/^.*?\d{1,4}\s*[,， ]\s*\d{1,4}/, '').trim() || undefined,
      },
    ]
  }
  if (anchors) {
    const theme = !p && themes.find(([, re]) => re.test(s))?.[0]
    const target = /标题|title/i.test(s)
      ? 'title'
      : /还原|重置|reset/i.test(s)
        ? 'reset'
        : /星|收藏|favorite|star/i.test(s)
          ? 'star'
          : theme || (/颜色|主题|色板|colour|color/i.test(s) ? 'swatches' : null)
    const pos = anchors[target]
    if (pos && mark)
      return [
        {
          name: 'mark',
          ...pos,
          color,
          label:
            {
              title: '在这里修改标题',
              swatches: '在这里切换配色',
              star: '点这里收藏',
              reset: '恢复初始画面',
            }[target] ?? '试试这个配色',
        },
      ]
    if (pos && target === 'title') {
      const value = s
        .match(/(?:改成|改为|设置为|换成|写上|叫做|title\s+(?:to\s+)?)(.+)$/i)?.[1]
        ?.trim()
        .replace(/^[“「"]|[”」"]$/g, '')
      if (value)
        return [
          { name: 'click', ...pos },
          { name: 'key', key: 'primary+a' },
          { name: 'type', text: value },
        ]
    }
    if (pos && target !== 'swatches') return [{ name: 'click', ...pos }]
  }
  throw Error(
    anchors
      ? '本地模式支持换配色、改标题、收藏和标注。试试下方示例。'
      : '试试「圈出 500,500 中心」「点击 250,400」或「向下滚动」。自然语言需要视觉模型。',
  )
}

export function planLocal(text, anchors, { voice = false } = {}) {
  // Leave separators in quoted field values intact.
  const parts = []
  let start = 0
  const separator = /"[^"]*"|“[^”]*”|「[^」]*」|\s*[;；]\s*|，?然后|,?\s+then,?\s+/gi
  for (const match of text.matchAll(separator)) {
    if (/^["“「]/.test(match[0])) continue
    // A comma after “then” can be ASR punctuation in a key sequence,
    // but is also ordinary prose in a dictated value.
    if (/\bthen,/i.test(match[0]) && (!voice || /^\s*(type |输入)/i.test(text.slice(start)))) continue
    parts.push(text.slice(start, match.index))
    start = match.index + match[0].length
  }
  parts.push(text.slice(start))
  const plan = parts
    .filter((s) => s.trim())
    .flatMap((s) => single(s, anchors, voice))
    .map((a) => (['locate', 'controlNumbers', 'controlNumber'].includes(a.name) ? a : action(a)))
  if (!plan.length || plan.length > 16) throw Error('本地指令需包含 1 到 16 个动作')
  return [...plan, { name: 'done', text: '已完成' }]
}
