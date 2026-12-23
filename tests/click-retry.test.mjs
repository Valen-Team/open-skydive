import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../src/session.mjs'

const click = { name: 'click', x: 100, y: 100 }
const done = { name: 'done', text: 'OK' }

function run(plan, controls, config = {}) {
  const actions = []
  const session = new Session({ perform: (a) => actions.push(a), plan }, (s) => {
    if (s.phase === 'review') session.review(s.id, true)
  })
  session.config = {
    ...session.config,
    mode: 'vision',
    desktop: true,
    speed: 'fast',
    quick: false,
    countdown: false,
    ...config,
  }
  if (controls) {
    const original = plan
    session.host.plan = (task, signal) => {
      session.task.controls = controls
      return original(task, signal)
    }
  }
  return { session, actions }
}

test('one identical retry of a swallowed click on a tool-like control is allowed', async () => {
  let rounds = 0
  const { session, actions } = run(
    (task) => {
      task.observe({ hash: 'frame-' + task.rounds })
      rounds = task.rounds
      return task.rounds === 1 ? [click, click] : [done]
    },
    { u1: { x: 100, y: 100, name: 'Pencil', role: 'Button' } },
  )
  await session.submit('pick the pencil tool')
  assert.equal(rounds, 2)
  assert.equal(actions.length, 2)
})

test('a third identical click on a tool-like control is still blocked', async () => {
  let rounds = 0
  const { session, actions } = run(
    (task) => {
      task.observe({ hash: 'frame-' + task.rounds })
      rounds = task.rounds
      return task.rounds === 1 ? [click, click, click] : [done]
    },
    { u1: { x: 100, y: 100, name: 'Pencil', role: 'Button' } },
  )
  await session.submit('pick the pencil tool')
  assert.equal(actions.length, 2)
  assert.ok(rounds >= 2)
})

test('identical clicks without a tool-like listed control keep the original repeat guard', async () => {
  let rounds = 0
  const { session, actions } = run(
    (task) => {
      task.observe({ hash: 'frame-' + task.rounds })
      rounds = task.rounds
      return task.rounds === 1 ? [click, click] : [done]
    },
    { u1: { x: 100, y: 100, name: 'Canvas', role: 'Group' } },
  )
  await session.submit('click the same spot twice')
  assert.equal(actions.length, 1)
  assert.ok(rounds >= 2)
})

test('a different listed control at another spot is not treated as a retry', async () => {
  const other = { name: 'click', x: 400, y: 400 }
  const { session, actions } = run(
    (task) => {
      task.observe({ hash: 'frame-' + task.rounds })
      return task.rounds === 1 ? [click, other] : [done]
    },
    { u1: { x: 100, y: 100, name: 'Pencil', role: 'Button' }, u2: { x: 400, y: 400, name: 'Brush', role: 'Button' } },
  )
  await session.submit('pick two tools')
  assert.equal(actions.length, 2)
})
