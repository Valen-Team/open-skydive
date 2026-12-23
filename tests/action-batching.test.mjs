import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../src/session.mjs'

const click = (x, y) => ({ name: 'click', x, y })
const done = { name: 'done', text: 'OK' }

function run(host, config = {}) {
  const actions = []
  const session = new Session({ perform: (a) => actions.push(a), ...host }, (s) => {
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
  return { session, actions }
}

test('adaptive batching runs a same-screen click/drag run in one round and stops at a different family', async () => {
  let rounds = 0
  const { session, actions } = run({
    async plan(task) {
      await task.observeAfterInput(async () => 'frame-' + task.rounds, String)
      rounds = task.rounds
      if (task.rounds > 1) return [done]
      return [click(10, 10), click(40, 40), { name: 'drag', x: 60, y: 60, x2: 80, y2: 80 }, { name: 'scroll', dy: 100 }]
    },
  })
  await session.submit('press the keypad and scroll')
  assert.equal(rounds, 2)
  assert.deepEqual(
    actions.map((a) => a.name),
    ['click', 'click', 'drag'],
  )
})

test('adaptive batching keeps a repeated key run but stops before a send key', async () => {
  const key = (k) => ({ name: 'key', key: k })
  const { session, actions } = run({
    async plan(task) {
      await task.observeAfterInput(async () => 'frame-' + task.rounds, String)
      if (task.rounds > 1) return [done]
      return [key('left'), key('right'), key('up'), key('enter')]
    },
  })
  await session.submit('move the cursor and submit')
  assert.equal(actions.length, 3)
  assert.ok(actions.every((a) => a.name === 'key'))
  assert.ok(!actions.some((a) => a.key === 'enter'))
})

test('adaptive batching caps a run at eight actions and leaves the rest for the next round', async () => {
  const { session, actions } = run({
    async plan(task) {
      await task.observeAfterInput(async () => 'frame-' + task.rounds, String)
      if (task.rounds > 1) return [done]
      return Array.from({ length: 10 }, (_, i) => click(10 + i * 20, 20))
    },
  })
  await session.submit('click every item')
  assert.equal(actions.length, 8)
  assert.deepEqual(
    actions.map((a) => a.x),
    [10, 30, 50, 70, 90, 110, 130, 150],
  )
})

test('without an adaptive observation the whole plan still runs unchanged', async () => {
  const { session, actions } = run({
    plan(task) {
      if (task.rounds > 1) return [done]
      return [click(10, 10), click(20, 20)]
    },
  })
  await session.submit('click twice')
  assert.deepEqual(
    actions.map((a) => a.name),
    ['click', 'click'],
  )
})
