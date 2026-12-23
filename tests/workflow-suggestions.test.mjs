import test from 'node:test'
import assert from 'node:assert/strict'
import { suggestWorkflow, extractWorkflowDraft } from '../src/workflows.mjs'
import { observedLabel } from '../src/actions.mjs'
import { Session } from '../src/session.mjs'
import { planWithGoalCheck } from '../desktop/goal-check.mjs'

function record(text = '2026-02-01', appHint = 'Reports') {
  return {
    desktop: true,
    appHint,
    steps: [
      { name: 'click', target: 'Date', role: 'textbox', context: 'Filter' },
      { name: 'type', text, target: 'Date' },
      { name: 'click', target: 'Export', role: 'button' },
    ],
  }
}

test('same controls and varying dates suggest one parameterized draft per session', () => {
  const patterns = new Map()
  assert.equal(suggestWorkflow(patterns, record()), false)
  assert.equal(suggestWorkflow(patterns, record('2026-03-01', 'Other')), false)
  const next = record('2026-04-01')
  next.steps[0].relativePos = { x: 400, y: 600 }
  assert.equal(suggestWorkflow(patterns, next), true)
  assert.equal(suggestWorkflow(patterns, record()), false)
  assert.doesNotMatch(JSON.stringify([...patterns]), /2026|400|600/)
  const draft = extractWorkflowDraft(next).workflow
  assert.equal(draft.params[0].required, true)
  assert.equal(draft.params[0].defaultValue, '')
})
test('unbound clicks and sensitive or incomplete drafts never become patterns', () => {
  for (const edit of [
    (r) => (r.steps[0].sensitiveFocused = true),
    (r) => (r.steps[0].target = 'Password'),
    (r) => (r.appHint = ''),
    (r) => delete r.steps[0].target,
  ]) {
    const r = record(),
      patterns = new Map()
    edit(r)
    assert.equal(suggestWorkflow(patterns, r), false)
    assert.equal(patterns.size, 0)
  }
})
test('only successful goal verification on the final turn can suggest, and forget resets', async () => {
  let verified = false
  const session = new Session(
    {
      anchors: () => ({ favorite: { x: 300, y: 200 } }),
      perform: async () => {},
      plan: async (task, signal) => {
        task.observe({ hash: task.history.length ? 'after' : 'before' })
        if (!task.history.length) return [{ name: 'click', x: 300, y: 200 }]
        return planWithGoalCheck({
          task,
          signal,
          localCompletion: verified,
          plan: async () => [{ name: 'done', text: 'complete' }],
        })
      },
    },
    () => {},
  )
  Object.assign(session.config, { mode: 'vision', quick: false, fastClicks: true })
  async function run() {
    const job = session.submit('mark this poster as favorite')
    await new Promise((resolve) => setImmediate(resolve))
    if (session.state.phase === 'review') session.review(session.state.id, true)
    await job
    assert.equal(session.state.phase, 'done', session.state.text)
    return !!session.state.suggestWorkflow
  }
  assert.equal(await run(), false)
  verified = true
  assert.equal(await run(), false)
  assert.equal(await run(), true)
  assert.equal(await run(), false)
  session.forget()
  assert.equal(await run(), false)
})

test('completion in a different app never counts as a matching desktop task', async () => {
  let app = 'Reports'
  const session = new Session({
    focusToken: () => 42,
    focusName: () => app,
    perform: async () => { app = 'Viewer' },
    plan: async (task, signal) => {
      task.observe({ hash: task.history.length ? 'after' : 'before' })
      if (!task.history.length) return [{ name: 'click', x: 300, y: 200, [observedLabel]: 'Export' }]
      return planWithGoalCheck({ task, signal, localCompletion: true })
    },
  }, () => {})
  Object.assign(session.config, { mode: 'vision', desktop: true, quick: false, fastClicks: true })
  const job = session.submit('Export')
  await new Promise(resolve => setImmediate(resolve))
  if (session.state.phase === 'review') session.review(session.state.id, true)
  await job
  assert.equal(session.state.phase, 'done', session.state.text)
  assert.equal(session.lastCompletedTask.appHint, 'Viewer')
  assert.equal(session.workflowPatterns.size, 0)
})
