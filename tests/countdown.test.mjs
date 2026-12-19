import test from 'node:test'
import assert from 'node:assert/strict'
import { observedLabel, ocrTarget } from '../src/actions.mjs'
import { canCountdown, Session } from '../src/session.mjs'

test('canCountdown permits only unflagged ordinary single clicks on desktop', () => {
  const desktop = { desktop: true, countdown: true }
  assert.equal(canCountdown({ name: 'click', x: 100, y: 100 }, desktop), true)
  assert.equal(canCountdown({ name: 'click', x: 100, y: 100, review: 'Valen · Risk 92%' }, desktop), false)
  assert.equal(canCountdown({ name: 'click', x: 100, y: 100, [ocrTarget]: 'Save' }, desktop), false)
  assert.equal(canCountdown({ name: 'doubleClick', x: 100, y: 100 }, desktop), false)
  assert.equal(canCountdown({ name: 'rightClick', x: 100, y: 100 }, desktop), false)
  assert.equal(canCountdown({ name: 'type', text: 'hi' }, desktop), false)
  assert.equal(canCountdown({ name: 'key', key: 'enter' }, desktop), false)
  assert.equal(canCountdown({ name: 'drag', x: 10, y: 10, x2: 50, y2: 50 }, desktop), false)
  assert.equal(canCountdown({ name: 'click', x: 100, y: 100 }, { desktop: false, countdown: true }), false)
  assert.equal(
    canCountdown({ name: 'click', x: 100, y: 100 }, { desktop: true, countdown: true, brain: 'dual' }),
    false,
  )
})

test('low-risk single click auto-approves after countdown and publishes countdownMs', async () => {
  const performed = []
  const states = []
  let frame = 'before'
  const session = new Session(
    {
      async plan(task) {
        task.observe({ hash: frame })
        if (task.history.length) return [{ name: 'done', text: 'Done' }]
        return [{ name: 'click', x: 300, y: 400 }]
      },
      async perform(a) {
        performed.push(a)
        frame = 'after'
      },
    },
    (s) => states.push(s),
    { countdownMs: 40 },
  )
  session.config = { ...session.config, desktop: true, mode: 'vision', fastClicks: false }

  await session.submit('Click settings')
  const review = states.find((s) => s.phase === 'review')
  assert.equal(review.countdownMs, 40)
  assert.equal(performed.length, 1)
  assert.equal(performed[0].name, 'click')
  assert.equal(states.at(-1).phase, 'done')
})

test('takeOver, Escape, and Cancel abort countdown before click executes', async () => {
  for (const abortKind of ['takeOver', 'escape', 'deny']) {
    const performed = []
    let session
    session = new Session(
      {
        async plan(task) {
          task.observe({ hash: 'f1' })
          return [{ name: 'click', x: 300, y: 400 }]
        },
        async perform(a) {
          performed.push(a)
        },
      },
      (s) => {
        if (s.phase === 'review') {
          if (abortKind === 'takeOver') session.takeOver()
          else if (abortKind === 'escape') session.escape()
          else session.review(s.id, false)
        }
      },
      { countdownMs: 35 },
    )
    session.config = { ...session.config, desktop: true, mode: 'vision', fastClicks: false }
    await session.submit('Click button')
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(performed.length, 0, `${abortKind} must cancel countdown without clicking`)
  }
})

test('high-risk Valen clicks and typing NEVER start a countdown', async () => {
  const performed = []
  const reviewStates = []
  let session
  session = new Session(
    {
      async plan(task) {
        task.observe({ hash: 'f1' })
        return [{ name: 'click', x: 500, y: 500, review: 'Valen · Risk 95%' }]
      },
      async perform(a) {
        performed.push(a)
      },
    },
    (s) => {
      if (s.phase === 'review') reviewStates.push(s)
    },
    { countdownMs: 25 },
  )
  session.config = { ...session.config, desktop: true, mode: 'vision', fastClicks: false }

  const run = session.submit('Click Delete')
  await new Promise((r) => setTimeout(r, 65))
  assert.equal(reviewStates.length, 1)
  assert.equal(reviewStates[0].countdownMs, 0)
  assert.equal(performed.length, 0)
  session.stop()
  await run
})

test('askPolicy always, smart, and turbo disable countdown and safety-floor clicks never start a countdown', async () => {
  for (const askPolicy of ['always', 'smart', 'turbo']) {
    assert.equal(canCountdown({ name: 'click', x: 100, y: 100 }, { desktop: true, countdown: true, askPolicy }), false)
  }
  assert.equal(
    canCountdown({ name: 'click', x: 100, y: 100, [observedLabel]: 'Delete' }, { desktop: true, countdown: true }),
    false,
  )
  assert.equal(
    canCountdown({ name: 'click', x: 100, y: 100, [observedLabel]: 'Send' }, { desktop: true, countdown: true }),
    false,
  )

  const performed = []
  const reviewStates = []
  const session = new Session(
    {
      focusToken: () => 'browser',
      focusName: () => 'Firefox',
      async plan(task) {
        task.observe({ hash: 'f1' })
        return [{ name: 'click', x: 300, y: 400, [observedLabel]: 'Bookmarks' }]
      },
      async perform(a) {
        performed.push(a)
      },
    },
    (s) => {
      if (s.phase === 'review') reviewStates.push(s)
    },
    { countdownMs: 25 },
  )
  session.config = { ...session.config, desktop: true, mode: 'vision', askPolicy: 'always', countdown: true }
  const run = session.submit('Open Bookmarks')
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(reviewStates.length, 1)
  assert.equal(reviewStates[0].countdownMs, 0)
  assert.equal(performed.length, 0)
  session.stop()
  await run
})
