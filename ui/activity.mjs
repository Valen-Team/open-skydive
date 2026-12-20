import { lang, pick, t } from './language.mjs'
const $ = (id) => document.getElementById(id)
const time = (ms) => (ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(2) + ' s')
export function showReport(report) {
  const area = $('activity')
  area.hidden = !report
  area.open = false
  $('workflow').replaceChildren()
  if (!report) return
  const { actions, elapsedMs, reported, requests, tokens } = report
  const number = (val) => val.toLocaleString(lang === 'zh' ? 'zh-CN' : lang === 'es' ? 'es-419' : 'en')
  const parts = [actions + pick(actions === 1 ? ' action' : ' actions', ' 步', actions === 1 ? ' acción' : ' acciones'), time(elapsedMs)]
  if (report.route === 'local') parts.unshift(pick('Local', '本地执行', 'Local'))
  if (requests.length)
    parts.push(
      (tokens ? number(tokens.total) : '—') +
        ' tokens' +
        (reported === requests.length ? '' : pick(' (partial)', '（未完整上报）', ' (parcial)')),
    )
  $('runSummary').textContent = parts.join('   ·   ')
  function row(name, value, ms) {
    const item = document.createElement('div')
    const text = document.createElement('span')
    const data = document.createElement('b')
    const bar = document.createElement('i')
    text.textContent = name
    data.textContent = value
    bar.style.setProperty('--progress', Math.min(100, Math.round((100 * ms) / Math.max(1, elapsedMs))) + '%')
    item.append(text, bar, data)
    $('workflow').append(item)
  }
  if (requests.length) {
    const label =
      pick('Model calls ', '模型调用 ', 'Llamadas al modelo ') +
      reported +
      ' / ' +
      requests.length +
      pick(' metered', ' 有用量', ' medidas')
    row(label, tokens ? '↑ ' + number(tokens.input) + '  ↓ ' + number(tokens.output) : '—', 0)
  }
  const name = (kind) =>
    ({
      click: '点击',
      doubleClick: '双击',
      rightClick: '右击',
      drag: '拖动',
      key: '按下',
      type: '输入',
      move: '移动',
      mark: '标注',
      clear: '清除标注',
      draw: '绘制',
      arrow: '画箭头',
      wait: '等待',
      scroll: '滚动',
    })[kind]
  const phases =
    lang === 'zh'
      ? { thinking: '观察与规划', paused: '暂停', review: '等待确认' }
      : lang === 'es'
        ? { thinking: 'Observar', paused: 'En pausa', review: 'Revisar' }
        : { thinking: 'Observe', paused: 'Paused', review: 'Review' }
  for (const step of report.steps) {
    row(phases[step.phase] ?? t(name(step.kind)) ?? pick('Act', '执行', 'Ejecutar'), time(step.ms), step.ms)
  }
}
