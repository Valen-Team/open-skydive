// Reliable in-panel Push-to-Talk (PTT) controller.
// Uses paired pointer/keyboard down & up events with strict anti-stuck guards
// (blur, visibilitychange, pagehide, pointercancel, lostpointercapture, Esc,
// mic disconnect, power suspend, and max-hold watchdog).

export const DEFAULT_PTT_MAX_HOLD_MS = 45000

export function createPttController({
  maxHoldMs = DEFAULT_PTT_MAX_HOLD_MS,
  onStart,
  onCommit,
  onCancel,
  onStateChange,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let state = 'idle' // 'idle' | 'arming' | 'holding' | 'committing'
  let trigger = null // { kind: 'pointer' | 'key', token: number | string }
  let generation = 0
  let activeId = null
  let watchdog = null

  function clearWatchdog() {
    if (watchdog != null) {
      clearTimer(watchdog)
      watchdog = null
    }
  }

  function setState(next, detail = {}) {
    if (state === next && !detail.force) return
    state = next
    onStateChange?.({ state, trigger: trigger?.kind ?? null, pttId: activeId, ...detail })
  }

  function armWatchdog(gen) {
    clearWatchdog()
    if (!Number.isFinite(maxHoldMs) || maxHoldMs <= 0) return
    watchdog = setTimer(() => {
      if (gen === generation && (state === 'arming' || state === 'holding')) {
        void cancel('watchdog-timeout')
      }
    }, maxHoldMs)
    watchdog?.unref?.()
  }

  async function start(kind, token = null) {
    if (state !== 'idle') return false
    const gen = ++generation
    const pttId = gen
    trigger = { kind, token }
    activeId = pttId
    setState('arming')
    armWatchdog(gen)
    try {
      const ok = await onStart?.(pttId)
      if (gen !== generation) return false
      if (!ok) {
        clearWatchdog()
        trigger = null
        activeId = null
        setState('idle', { reason: 'start-rejected' })
        return false
      }
      setState('holding')
      return true
    } catch (error) {
      if (gen === generation) {
        clearWatchdog()
        trigger = null
        activeId = null
        setState('idle', { reason: 'start-error', error })
      }
      return false
    }
  }

  async function release(kind = null, token = null) {
    if (state === 'idle' || state === 'committing') return false
    if (kind && trigger && trigger.kind !== kind) return false
    if (token !== null && trigger && trigger.token !== null && trigger.token !== token) return false
    if (state === 'arming') return cancel('released-before-ready')
    const gen = generation
    const pttId = activeId
    clearWatchdog()
    trigger = null
    setState('committing')
    try {
      await onCommit?.(pttId)
    } finally {
      if (gen === generation) {
        activeId = null
        setState('idle', { reason: 'committed' })
      }
    }
    return true
  }

  async function cancel(reason = 'cancelled') {
    if (state === 'idle') return false
    const pttId = activeId
    generation++
    clearWatchdog()
    trigger = null
    activeId = null
    setState('idle', { reason })
    await Promise.resolve(onCancel?.(reason, pttId)).catch(() => {})
    return true
  }

  function handlePointerMove(buttons) {
    if (trigger?.kind === 'pointer' && buttons === 0) {
      void cancel('pointer-lost')
      return true
    }
    return false
  }

  return {
    start,
    release,
    cancel,
    handlePointerMove,
    state: () => state,
    isActive: () => state !== 'idle',
    activeId: () => activeId,
    triggerKind: () => trigger?.kind ?? null,
  }
}
