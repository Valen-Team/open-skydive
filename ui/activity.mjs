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
  if (report.timeline?.length) {
    const count = report.timeline.length
    parts[0] = pick('Step history', '步骤回看', 'Historial de pasos') + ' (' + count + ')'
  }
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
  if (report.timeline?.length) {
    const outcomes = {
      proposed: pick('Proposed', '已提议', 'Propuesto'),
      cancelled: pick('Cancelled before action', '执行前已取消', 'Cancelado antes de ejecutar'),
      uncertain: pick('Interrupted · check result', '已中断 · 请核对结果', 'Interrumpido · revisar'),
      executed: pick('Executed', '已执行', 'Ejecutado'),
      previewed: pick('Preview only', '仅预演', 'Solo vista previa'),
      verified: pick('Verified', '已核验', 'Verificado'),
    }
    const history = document.createElement('ol')
    history.className = 'stepHistory'
    history.reversed = true
    history.setAttribute('aria-label', pick('Latest step first', '最近的步骤在前', 'Último paso primero'))
    for (const { kind, outcome } of report.timeline) {
      const entry = document.createElement('li')
      const result = document.createElement('strong')
      result.dataset.outcome = outcome
      result.textContent = outcomes[outcome]
      entry.append(t(name(kind) ?? kind), result)
      history.prepend(entry)
    }
    $('workflow').append(history)
  }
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
