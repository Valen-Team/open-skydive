import { delay } from '../src/actions.mjs'

// The renderer can ask to undo, but cannot supply the original window, point or distance.
export async function runTrialScroll(session, control, request, capture) {
  const undo = request?.undo === true
  const last = control.trialUndo
  control.trialUndo = null
  if (undo && (!last || last.state !== session.state)) throw Error('目标已变化，请重新下令')
  const target = undo ? last.target : control.verifyTargetInArea()
  if (undo) control.assertTrialTarget(target)
  const distance = request?.distance ?? 200
  if (!undo && (!Number.isInteger(distance) || distance <= 0)) throw Error('动作坐标或数值超出范围')
  const dy = undo ? -last.dy : request?.direction === 'up' ? -distance : distance
  const action = { name: 'scroll', dy, ...target.point }
  const sample = async (signal) => {
    try {
      return await capture(AbortSignal.any([signal, AbortSignal.timeout(2500)]))
    } catch {
      return null
    }
  }
  let before, signal
  await session.submitActions([action], dy < 0 ? '向上滚动' : '向下滚动', {
    async prepare(parent) {
      signal = parent
      before = await sample(parent)
    },
    assertTarget: (position) => control.assertTrialTarget(target, position),
  })
  const state = session.state
  if (state.phase !== 'done' || signal.aborted || control.closed) {
    return { ok: false, executed: false, dryRun: false, reason: state.phase, message: state.text || '操作未完成' }
  }
  await delay(160, signal)
  const cancelled = { ok: false, executed: true, dryRun: false, reason: 'cancelled', message: '已取消操作' }
  if (control.closed || session.state !== state) return cancelled
  control.assertTrialTarget(target)
  const after = before == null ? null : await sample(signal)
  if (control.closed || session.state !== state) return cancelled
  control.assertTrialTarget(target)
  const observedChange = after == null ? null : after !== before
  if (observedChange === false) {
    return {
      ok: false,
      executed: true,
      dryRun: false,
      observedChange,
      reason: 'no_visible_change',
      message: '未观察到目标窗口发生可见滚动，请确认所选窗口处于可滚动位置后重试',
    }
  }
  if (!undo) control.trialUndo = { state, target, dy }
  return { ok: true, executed: true, dryRun: false, observedChange, targetName: target.targetName, dy }
}
