import assert from 'node:assert/strict'
import test from 'node:test'
import { Activity, tokenCounts } from '../src/activity.mjs'
import { Session } from '../src/session.mjs'

test('time spent reviewing and paused is independent of model and execution time', () => {
  let time = 0
  const activity = new Activity(() => time)
  activity.change('thinking')
  const first = activity.request()
  time = 120
  first({ input_tokens: 420, output_tokens: 15 })
  activity.change('review')
  time = 680
  activity.change('running', 'click')
  time = 810
  activity.change('paused')
  time = 850
  activity.change('thinking')
  const second = activity.request()
  time = 900
  second({ prompt_tokens: 317, completion_tokens: 28 })
  activity.change('done')
  const report = activity.report()
  assert.deepEqual(report.tokens, { input: 737, output: 43, total: 780 })
  assert.deepEqual(
    report.requests.map((call) => call.ms),
    [120, 50],
  )
  assert.equal(report.elapsedMs, 900)
  assert.equal(report.actingMs, 130)
  assert.equal(report.observingMs, 170)
  assert.equal(report.reviewMs, 560)
  assert.equal(report.pausedMs, 40)
  assert.equal(report.actions, 1)
})

test('missing usage stays unreported, including requests cancelled before a response', () => {
  const a = new Activity()
  a.request()
  assert.equal(a.report().tokens, null)
  a.request()({ prompt_tokens: 0, completion_tokens: 0 })
  assert.equal(a.report().tokens.total, 0)
  assert.equal(a.report().reported, 1)
  assert.equal(a.report().requests.length, 2)
  for (const input_tokens of [-2, 1.5, '16', Number.MAX_SAFE_INTEGER]) {
    assert.equal(tokenCounts({ input_tokens, output_tokens: 3 }), null)
  }
})

test('a report includes only action kinds, timing and usage', async () => {
  const s = new Session({ perform() {} }, () => {})
  await s.submit('type "private content"')
  const { report } = s.state
  assert.equal(report.actions, 1)
  assert.ok(report.steps.some((step) => step.kind === 'type'))
  assert.deepEqual(report.timeline, [{ kind: 'type', outcome: 'executed' }])
  assert.ok(!JSON.stringify(report).includes('private'))
  s.forget()
  assert.equal(s.state.report, undefined)
})

test('pausing during approval records a cancellation without a dispatch or target data', async () => {
  const calls = []
  const s = new Session({ perform: a => calls.push(a) }, () => {})
  s.config = { ...s.config, desktop: true, countdown: false }
  const pending = s.submitActions([{ name: 'click', x: 338, y: 779 }])
  assert.equal(s.state.phase, 'review')
  const id = s.state.id
  s.takeOver()
  await pending
  assert.deepEqual(s.state.report.timeline, [{ kind: 'click', outcome: 'cancelled' }])
  s.review(id, true)
  assert.deepEqual(calls, [])
  assert.equal(s.state.phase, 'paused')
})

test('a takeover inside the driver leaves uncertain input in the read-only report', async () => {
  const s = new Session({ perform: () => s.takeOver() }, () => {})
  await s.submit('type "private content"')
  assert.deepEqual(s.state.report.timeline, [{ kind: 'type', outcome: 'uncertain' }])
  assert.ok(!JSON.stringify(s.state.report).includes('private'))
})

test('dry runs stay distinct and later actions cannot rewrite a snapshot', async () => {
  const s = new Session({}, () => {})
  s.config.dryRun = true
  await s.submit('type "private content"')
  assert.deepEqual(s.state.report.timeline, [{ kind: 'type', outcome: 'previewed' }])
  const a = new Activity()
  a.propose('scroll')
  const before = a.report()
  a.dispatch('scroll').outcome = 'executed'
  assert.equal(before.timeline[0].outcome, 'proposed')
  assert.deepEqual(a.report().timeline, [{ kind: 'scroll', outcome: 'executed' }])
})
