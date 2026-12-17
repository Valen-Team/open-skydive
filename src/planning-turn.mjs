import { action, sameAction, visibleOnly } from './actions.mjs'

// Each observation owns its planner, candidates and read-only checks. The
// task outlives a cancelled observation. Never share a channel across retries.
export class StalePlan extends Error {
  constructor(reason, feedback = null) {
    super('界面已变化，正在重新规划')
    this.reason = reason
    this.feedback = feedback
  }
}

export function untilAbort(work, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve(work)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort))
    if (signal.aborted) abort()
  })
}

export class PlanningTurn {
  constructor(parent, timing) {
    this.controller = new AbortController()
    this.signal = AbortSignal.any([parent, this.controller.signal])
    this.started = performance.now()
    this.timing = timing
    this.signal.addEventListener(
      'abort',
      () => {
        this.stopWatching()
        this.axContext?.invalidate()
        this.axContext = null
      },
      { once: true },
    )
  }

  watch(start) {
    this.signal.throwIfAborted()
    this.stopWatching()
    this.target = null
    this.preview = false
    this.watcher = start({
      signal: this.signal,
      // The approval overlay covers the click point. Keep checking the
      // background and focus while it is visible, then recheck the original
      // point after the overlay has actually disappeared.
      // A streamed shape can appear in our own capture. Its coordinates
      // are not a pending input. Still watch the body, focus and display.
      action: () => (this.preview || visibleOnly.has(this.target?.name) ? undefined : this.target),
      invalidate: (reason) => this.abort(new StalePlan(reason)),
    })
  }

  stopWatching() {
    this.watcher?.stop()
    this.watcher = null
  }

  async check(candidate) {
    this.signal.throwIfAborted()
    this.target = candidate
    if (this.watcher) await untilAbort(this.watcher.check(), this.signal)
    this.signal.throwIfAborted()
  }

  abort(reason) {
    this.controller.abort(reason)
  }

  // The planner can lose a race to a verifier or be replaced by a corrective
  // plan. Only the returned array, by identity, can claim its own stream.
  async stream(run, requestSignal, guarded = false, preview) {
    requestSignal.throwIfAborted()
    this.signal.throwIfAborted()
    this.channel?.controller.abort()
    const started = performance.now()
    const controller = new AbortController()
    const signal = AbortSignal.any([this.signal, controller.signal])
    const cancel = () => controller.abort(requestSignal.reason)
    requestSignal.addEventListener('abort', cancel, { once: true })
    const pending = Promise.withResolvers()
    const channel = { items: [], controller, cursor: 0, wake: null }
    // Only leading annotations can be previewed. Text, clear operations
    // and permanent ink wait for the complete, validated response.
    let annotating = !!preview
    let painted = false
    const clear = () => {
      if (painted) preview.clear()
      painted = false
    }
    signal.addEventListener('abort', clear, { once: true })
    this.channel = channel
    const notify = (raw, index) => {
      signal.throwIfAborted()
      if (channel !== this.channel || channel.closed || index !== channel.items.length || index >= 8)
        throw Error('流式动作序号无效')
      const next = action(raw)
      channel.items.push(next)
      if (annotating && ['mark', 'arrow', 'draw'].includes(next.name)) {
        painted = true
        preview.draw({ ...next, label: '', preview: true })
      } else annotating = false
      if (!index) {
        this.timing?.('streamFirstAction', started)
        this.target = next
        // Completion and post-input evidence must go through the full plan.
        // Guarded turns can start checking a concrete input, never a partial
        // success claim preceded by an annotation or wait.
        if (next.name !== 'done' && !(preview && visibleOnly.has(next.name) && next.name !== 'wait') &&
            (!guarded || (!visibleOnly.has(next.name) && next.name !== 'move'))) {
          channel.first = [action(next)]
          channel.cursor = 1
          pending.resolve(channel.first)
        }
      }
      channel.wake?.()
    }
    const finish = async () => {
      const result = await run(notify, signal)
      signal.throwIfAborted()
      if (
        channel.items.length &&
        (channel.items.length !== result.length ||
          channel.items.some((item, i) => !sameAction(item, action(result[i]))))
      )
        throw Error('流式动作与最终计划不一致')
      channel.closed = true
      this.timing?.('planComplete', started)
      return result
    }
    channel.result = finish()
      .then(
        (plan) => {
          pending.resolve(plan)
          return { plan }
        },
        (error) => {
          pending.reject(error)
          if (channel.selected) this.abort(error)
          channel.error = error
          return { error }
        },
      )
      .finally(() => channel.wake?.())
    try {
      return await untilAbort(pending.promise, signal)
    } finally {
      // Ownership transfers to this observation once a prefix is available.
      // An unclaimed stream is cancelled in select(), including verifier wins.
      signal.removeEventListener('abort', clear)
      clear()
      requestSignal.removeEventListener('abort', cancel)
    }
  }

  // A first streamed click may still acquire a dependent field edit.
  // Only a closed one-object response is a known standalone action.
  isPrefix(actions) {
    const c = this.channel
    return !!c && c.first === actions && (!c.closed || c.items.length !== actions.length)
  }

  get streaming() {
    return !!this.channel?.selected
  }

  select(plan) {
    const channel = this.channel
    if (!channel) return
    if (channel.first !== plan) {
      channel.controller.abort()
      this.channel = null
      return
    }
    if (channel.error) throw channel.error
    channel.selected = true
  }

  // Non-mutating annotations can be displayed in order while the model
  // continues generating. Even an early done has to wait for the terminator.
  async next() {
    const c = this.channel
    if (!c?.selected) return
    while (c.cursor === c.items.length && !c.closed) {
      await untilAbort(
        new Promise((resolve) => {
          c.wake = resolve
        }),
        this.signal,
      )
    }
    this.signal.throwIfAborted()
    const item = c.items[c.cursor++]
    if (item?.name === 'done') await this.finish()
    // A reviewer may attach local risk or OCR metadata to its copy.
    return item && action(item)
  }

  async finish() {
    const c = this.channel
    if (!c?.selected) return
    const { plan, error } = await untilAbort(c.result, this.signal)
    if (error) throw error
    this.signal.throwIfAborted()
    this.channel = null
    return plan.slice(c.cursor - 1).map(action)
  }
}
