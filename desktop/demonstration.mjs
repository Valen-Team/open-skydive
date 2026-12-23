import { selectControlNumberTargets } from './control-numbers.mjs'
import {
  extractWorkflowDraft,
  isSensitiveWorkflowStep,
  MAX_WORKFLOW_STEPS,
  MAX_WORKFLOW_PARAMS,
} from '../src/workflows.mjs'

// Read the control before the click can replace its window. A click without
// a verified recent hover is skipped, never saved as a coordinate.
export function demonstrate(ax, publish, now = () => performance.now()) {
  const steps = []
  const controller = new AbortController()
  const { signal } = controller
  let hover,
    ready,
    reading,
    lastWheel = -Infinity,
    skipped = 0,
    params = 0
  const update = () => publish({ count: steps.length, ready: !!ready, skipped })
  async function inspect(point) {
    try {
      const { observation: obs, ok } = await ax.snapshot({}, signal)
      if (!ok || !obs || obs.sensitiveFocused || obs.sensitiveBoundaryUnknown || point !== hover || signal.aborted)
        return
      const list = selectControlNumberTargets(obs, { maxCount: Infinity })
      if (list.readOnly) return
      const hits = list.items.filter(
        ({ rawRect: r }) => point.x >= r.x && point.x < r.x + r.width && point.y >= r.y && point.y < r.y + r.height,
      )
      if (hits.length !== 1 || !hits[0].name || hits[0].nearProtected) return
      const item = hits[0]
      const candidate = obs.candidates.find((c) => c.id === item.id)
      const step = { name: 'click', target: item.name, role: candidate.role, context: candidate.context }
      if (isSensitiveWorkflowStep(step)) return
      const result = await ax.hitTest({ binding: obs.bindings[item.id], point: { x: point.x, y: point.y } }, signal)
      if (signal.aborted || hover !== point || !result.ok || !result.matched) return
      ready = { step, field: item.role === 'textbox', at: now() }
      update()
    } catch {
      // Missing permission or an obsolete AX snapshot leaves this hover unarmed.
    } finally {
      reading = false
    }
  }
  function invalidate() {
    hover = null
    if (ready) {
      ready = null
      update()
    }
  }
  let press, wheelFocus
  function sample({ x, y, focus, down, held, wheel }) {
    if (signal.aborted) return
    const time = now()
    if (!focus || x !== hover?.x || y !== hover?.y || focus !== hover?.focus || (ready && time - ready.at > 1500))
      invalidate()
    if (down || focus !== wheelFocus) lastWheel = -Infinity
    if (press) {
      const { hit } = press
      if (wheel || focus !== press.focus || Math.hypot(x - press.x, y - press.y) > 4) {
        press = null
        skipped++
        update()
        return
      }
      if (held) return
      press = null
      steps.push(hit.step)
      if (hit.field) steps.push({ ...hit.step, name: 'type', text: '{{input' + ++params + '}}' })
      update()
      return
    }
    if (!focus) return
    if (wheel) {
      wheelFocus = focus
      invalidate()
      if (time - lastWheel > 500) {
        // A physical wheel counter provides no signed delta. Require a choice in the editor.
        if (steps.length < MAX_WORKFLOW_STEPS) steps.push({ name: 'scroll', dy: 1 })
        else skipped++
        update()
      }
      lastWheel = time
    } else if (down) {
      if (
        !ready ||
        steps.length + (ready.field ? 2 : 1) > MAX_WORKFLOW_STEPS ||
        (ready.field && params >= MAX_WORKFLOW_PARAMS)
      )
        skipped++
      else press = { hit: ready, x, y, focus }
      ready = hover = null
      update()
    } else if (held) return
    else if (!hover) hover = { x, y, focus, at: time }
    else if (!reading && !ready && time - hover.at >= 220) {
      hover.at = time + 500
      reading = true
      return inspect(hover)
    }
  }
  return {
    sample,
    cancel: () => controller.abort(),
    finish() {
      signal.throwIfAborted()
      controller.abort()
      const draft = extractWorkflowDraft({ desktop: true, steps })
      for (const step of draft.workflow.steps) if (step.name === 'scroll') delete step.dy
      draft.warnings.push('检查录制步骤、输入参数和滚动距离。未识别或超限的操作已跳过 (' + skipped + ')。')
      return draft
    },
  }
}
