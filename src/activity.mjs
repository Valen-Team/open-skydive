// A single run, held in memory. Only timings, action kinds, outcomes and token counts.
// Never retain a model response, prompt, screen, keyboard content or coordinates.
export function tokenCounts(usage) {
  const input = usage?.input_tokens ?? usage?.prompt_tokens
  const output = usage?.output_tokens ?? usage?.completion_tokens
  if (![input, output, input + output].every((n) => Number.isSafeInteger(n) && n >= 0)) return null
  return { input, output }
}

export function parseBudget(text) {
  const parts = text.trim().match(/^\/budget\s+(calls|usd)\s+(\d{1,4}(?:\.\d{1,6})?)(?:\s+([\s\S]+))?$/i)
  if (!parts) throw Error('/budget calls 5 <task> · /budget usd 0.25 <task>')
  const unit = parts[1].toLowerCase()
  const value = Number(parts[2])
  if (!(value > 0) || (unit === 'calls' && !Number.isInteger(value))) throw Error('请输入正数预算或整数次数')
  return { unit, limit: unit === 'calls' ? value : Math.round(value * 1e6), goal: parts[3] }
}

// One ledger per user task. Integer microdollars, including pending requests.
// Reserve synchronously before any await so concurrent reviewers share the cap.
export class TaskBudget {
  constructor({ unit, limit }, notify) {
    this.unit = unit
    this.limit = limit
    this.notify = notify
    this.calls = this.cost = 0
  }
  get used() { return this.unit === 'calls' ? this.calls : this.cost }
  get summary() {
    if (this.unit === 'calls') return this.calls + '/' + this.limit + ' calls'
    return (this.unknown ? '无法估算 · /budget calls N' : '~$' + (this.cost / 1e6).toFixed(6)) +
      ' / $' + this.limit / 1e6 + ' · ' + this.calls + (this.calls === 1 ? ' call' : ' calls')
  }
  change({ unit, limit }) {
    if ((unit !== this.unit && unit !== 'calls') || (unit === 'usd' && this.unknown) ||
        limit <= (unit === 'calls' ? this.calls : this.cost))
      throw Error('请提高预算或改用 /budget calls N，已发请求仍计入')
    this.unit = unit
    this.limit = limit
    this.blocked = this.warned = false
  }
  reserve(estimate) {
    const priced = this.unit === 'usd'
    const amount = priced ? estimate?.reserve : 1
    if (priced && !Number.isSafeInteger(amount)) this.unknown = true
    if (this.blocked || (priced && this.unknown) || this.used + amount > this.limit) {
      this.blocked = true
      const message = this.summary + ' · 已暂停，请输入 /budget calls N 或提高美元预算 /budget usd N'
      this.notify(message, true)
      throw Error(message)
    }
    this.calls++
    if (priced) this.cost += amount
    const warn = () => {
      if (!this.warned && this.used >= 0.8 * this.limit) {
        this.warned = true
        this.notify('预算已达 80% · ' + this.summary, false)
      }
    }
    warn()
    let settled = false
    return usage => {
      if (!priced || settled || this.unit !== 'usd') return
      settled = true
      if (!usage) {
        this.unknown = true
        this.notify(this.summary, false)
        return
      }
      this.cost += Math.ceil(usage.input * estimate.input + usage.output * estimate.output) - amount
      warn()
    }
  }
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
  request(estimate) {
    const settle = this.budget?.reserve(estimate)
    const call = { usage: null, started: this.clock() }
    this.calls.push(call)
    return (usage) => {
      call.usage = tokenCounts(usage)
      settle?.(call.usage)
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
      ...(this.budget && { budget: this.budget.summary }),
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
