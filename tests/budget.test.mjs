import test from 'node:test'
import assert from 'node:assert/strict'
import { Activity, TaskBudget, parseBudget } from '../src/activity.mjs'
import { Session } from '../src/session.mjs'
import { infer, responseEstimate } from '../desktop/vision.mjs'
import { createDecider } from '../desktop/dual-brain.mjs'
import { requestPlan } from '../desktop/action-stream.mjs'
const cfg = { model: 'gpt-6.1-terra', responses: 'https://api.openai.com/v1/responses', token: 'fixture' }
const done = [{ name: 'done', text: 'OK' }]
test('monetary reservations count overlapping work and settle only once', () => {
  const activity = new Activity()
  const warnings = []
  const estimate = responseEstimate(cfg, { text: '按钮' })
  const b = (activity.budget = new TaskBudget({ unit: 'usd', limit: estimate.reserve * 2 }, (...args) =>
    warnings.push(args),
  ))
  const complete = activity.request(estimate)
  const second = activity.request(estimate)
  assert.match(warnings[0][0], /80%/)
  assert.equal(b.used, b.limit)
  assert.throws(() => activity.request(estimate))
  assert.equal(activity.calls.length, 2)
  complete({ input_tokens: 100, output_tokens: 100 })
  complete({ input_tokens: 0, output_tokens: 0 })
  assert.equal(b.used, 950 + estimate.reserve)
  second()
  assert.match(b.summary, /无法估算/)
  assert.throws(() => b.change({ unit: 'usd', limit: 500000 }))
  b.change({ unit: 'calls', limit: 3 })
  activity.request()
  assert.equal(b.used, 3)
})
test('priced image request pauses before dispatch then settles reported tokens', async () => {
  let sent = 0
  const session = new Session({
    plan: (task, signal) => infer(cfg, task, 'data:image/png;base64,eA==', signal, async (_, options) => {
      sent++
      assert.equal(JSON.parse(options.body).max_output_tokens, 4096)
      return Response.json({
        status: 'completed',
        usage: { input_tokens: 100, output_tokens: 100 },
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ actions: done }) }] }],
      })
    }),
  }, () => {})
  session.config.mode = 'vision'
  await session.budgetCommand(parseBudget('/budget usd 0.01 Explain screen'))
  assert.equal(session.state.phase, 'paused')
  assert.equal(sent, 0)
  await session.budgetCommand(parseBudget('/budget usd 0.50'))
  assert.equal(sent, 1)
  assert.equal(session.state.report.budget, '~$0.000950 / $0.5 · 1 call')
})
test('unknown pricing refuses before transport and explicit call budget resumes the same task', async () => {
  const sent = []
  const host = {
    plan: (task, signal) =>
      infer(
        { ...cfg, responses: 'https://proxy.invalid/v1/responses' },
        task,
        'data:image/png;base64,eA==',
        signal,
        async (url, options) => {
          sent.push(JSON.parse(options.body))
          return Response.json({
            status: 'completed',
            output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ actions: done }) }] }],
          })
        },
      ),
  }
  const s = new Session(host, () => {})
  s.config.mode = 'vision'
  await s.budgetCommand(parseBudget('/budget usd 1 Explain screen'))
  assert.equal(s.state.phase, 'paused', s.state.text)
  assert.match(s.state.text, /无法估算/)
  await s.resume()
  assert.equal(sent.length, 0)
  await s.budgetCommand(parseBudget('/budget calls 1'))
  assert.equal(sent.length, 1)
  assert.equal(s.state.phase, 'done', s.state.text)
  assert.equal(s.state.report.budget, '1/1 calls')
  assert.ok(!JSON.stringify(sent).includes('/budget'))
})
test('dual planner and independent decision share one counter even before either resolves', async () => {
  const states = []
  let queries = 0
  const decide = createDecider({
    query: async () => {
      queries++
      return { answers: [] }
    },
  })
  const s = new Session(
    {
      plan: async ({ activity }, signal) => {
        const primary = activity.request()
        await decide({ input: {}, questions: [{ name: 'risk' }], activity, signal })
        primary()
        return done
      },
    },
    (state) => states.push(state),
  )
  s.config.mode = 'vision'
  await s.budgetCommand(parseBudget('/budget calls 1 Inspect document'))
  assert.equal(s.state.phase, 'paused', s.state.text)
  assert.equal(queries, 0)
  assert.ok(states.some((st) => st.text.includes('80%')))
  await s.budgetCommand(parseBudget('/budget calls 3'))
  assert.equal(queries, 1)
  assert.equal(s.state.report.budget, '3/3 calls')
})
test('transport fallback must reserve a second attempt before retrying', async () => {
  let count = 0
  const activity = new Activity()
  activity.budget = new TaskBudget(parseBudget('/budget calls 1'), () => {})
  await assert.rejects(
    requestPlan(
      { activity, config: { speed: 'fast' }, onStreamAction() {} },
      new AbortController().signal,
      async () => {
        count++
        return Response.json({ error: { message: 'stream is not supported', param: 'stream' } }, { status: 400 })
      },
      { protocol: 'responses' },
    ),
    /budget/,
  )
  assert.equal(count, 1)
})
test('limits are explicit, positive and never guessed for another origin', () => {
  for (const text of ['/budget calls 0', '/budget calls 1.5', '/budget usd -2', '/budget usd NaN'])
    assert.throws(() => parseBudget(text))
  assert.equal(responseEstimate({ ...cfg, responses: 'https://proxy.invalid' }, {}), undefined)
  assert.equal(responseEstimate({ ...cfg, model: 'unknown' }, {}), undefined)
  assert.equal(parseBudget('/budget usd 0.123456 task').limit, 123456)
})
