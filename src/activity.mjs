// A single run, held in memory. Only timings, action kinds, outcomes and token counts.
// Never retain a model response, prompt, screen, keyboard content or coordinates.
export function tokenCounts(usage) {
  const input = usage?.input_tokens ?? usage?.prompt_tokens
  const output = usage?.output_tokens ?? usage?.completion_tokens
  if (![input, output, input + output].every((n) => Number.isSafeInteger(n) && n >= 0)) return null
  return { input, output }
}

export class Activity {
  constructor(clock = () => performance.now()) {
    this.clock = clock
    this.start = clock()
    this.events = []
    this.calls = []
    this.timeline = []
  }
  propose(kind) {
    this.interruptStep()
    this.timeline.push({ kind, outcome: 'proposed' })
    if (this.timeline.length > 180) this.timeline.shift()
  }
  dispatch(kind) {
    const last = this.timeline.at(-1)
    if (last?.outcome !== 'proposed' || last.kind !== kind) this.propose(kind)
    const step = this.timeline.at(-1)
    step.outcome = 'uncertain'
    return step
  }
  interruptStep() {
    const step = this.timeline.at(-1)
    if (step?.outcome === 'proposed') step.outcome = 'cancelled'
  }
  request() {
    const call = { usage: null, started: this.clock() }
    this.calls.push(call)
    return (usage) => {
      call.usage = tokenCounts(usage)
      call.ms = Math.round(this.clock() - call.started)
    }
  }
  change(phase, kind) {
    const now = this.clock()
    if (this.current) this.current.ms = Math.round(now - this.current.started)
    this.current = null
    if (['thinking', 'running', 'paused', 'review'].includes(phase)) {
      this.current = { phase, kind, started: now }
      this.events.push(this.current)
    }
  }
  report() {
    const now = this.clock()
    const steps = this.events.map(({ phase, kind, started, ms }) => ({
      phase,
      kind,
      ms: ms ?? Math.round(now - started),
    }))
    const total = (phase) => steps.filter((s) => s.phase === phase).reduce((t, s) => t + s.ms, 0)
    const requests = this.calls.map(({ ms, usage }) => ({
      ms: ms ?? null,
      usage,
    }))
    const count = (key) => requests.reduce((n, r) => n + (r.usage?.[key] ?? 0), 0)
    const input = count('input'),
      output = count('output')
    const reported = requests.filter((r) => r.usage).length
    return {
      route: this.route,
      elapsedMs: Math.round(now - this.start),
      actions: steps.filter((s) => s.phase === 'running').length,
      observingMs: total('thinking'),
      reviewMs: total('review'),
      pausedMs: total('paused'),
      actingMs: total('running'),
      requests,
      steps,
      timeline: this.timeline.map(({ kind, outcome }) => ({ kind, outcome })),
      tokens: reported || !requests.length ? { input, output, total: input + output } : null,
      reported,
    }
  }
}
