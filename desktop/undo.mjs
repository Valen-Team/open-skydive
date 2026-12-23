import { delay } from '../src/actions.mjs'
import { compareEvidence, inspectTarget } from './capture.mjs'

// Only the main process owns the prior target, distance and masked evidence.
export async function trackScroll(owner, action, signal, capture, perform) {
  const wheels = owner.driver.physicalWheels()
  const before = await capture(signal).catch(() => null)
  let target
  await perform((position) => {
    if (!before || !position) return
    try {
      const { id, bounds } = owner.assertDisplay()
      const windowId = owner.driver.trialWindowAt(position, id)
      if (windowId == null) return
      const { x, y, width, height } = owner.area
      const point = {
        x: Math.round(((position.x - x) * 1000) / (width - 1)),
        y: Math.round(((position.y - y) * 1000) / (height - 1)),
      }
      const screenPoint = { x: position.x, y: position.y }
      target = { targetId: id, windowId, bounds, screenPoint, point, overlap: bounds }
    } catch {
      target = null
    }
  })
  if (!target) return
  try {
    await delay(260, signal)
    owner.assertTrialTarget(target)
    const after = await capture(signal)
    owner.assertTrialTarget(target)
    if (!compareEvidence(before, after, target.point).target || !inspectTarget(after, after, target.point)) return
    if (owner.driver.physicalWheels() !== wheels) return
    const { dx = 0, dy = 0 } = action
    return {
      label:
        (owner.driver.focusName(target.targetId) || 'Window') +
        ' #' +
        target.windowId +
        ' · scroll (' +
        dx +
        ', ' +
        dy +
        ')',
      run(session, valid) {
        const check = (position = target.screenPoint) => {
          if (
            !valid() ||
            owner.closed ||
            owner.driver.physicalWheels() !== wheels ||
            Math.hypot(position.x - target.screenPoint.x, position.y - target.screenPoint.y) > 3
          )
            throw Error('滚动目标已变化')
          owner.assertTrialTarget(target, position)
        }
        check()
        return session.submitActions([{ name: 'scroll', ...target.point, dx: -dx, dy: -dy }], 'Undo scroll', {
          assertTarget: check,
          // Forces review even in Turbo. Recheck after approval and pointer travel.
          async checkClick(s) {
            check()
            const current = await capture(s)
            check()
            if (
              !inspectTarget(after, current, target.point) ||
              compareEvidence(after, current, target.point, { delta: 16 }).changed
            )
              throw Error('画面已变化，未反向滚动')
          },
        })
      },
    }
  } catch {
    return undefined
  }
}
