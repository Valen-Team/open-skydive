import test from 'node:test'
import assert from 'node:assert/strict'
import { createGrid, gridCells, parseGrid } from '../desktop/grid.mjs'
import { Session } from '../src/session.mjs'

function setup() {
  const env = { focus: 7, screen: 'A', window: 123, marks: [], errors: [], actions: [] }
  const owner = {
    area: { x: -300, y: 0, width: 900, height: 900 },
    assertDisplay() {},
    driver: { trialWindowAt: () => env.window },
  }
  const grid = createGrid({
    scope: () => ({ owner, focus: env.focus }),
    capture: async () => env.screen,
    unchanged: (a, b) => a === b,
    mark: (m) => env.marks.push(m),
    failed: (error) => env.errors.push(error),
    click: (point, options) => session.submitActions([{ name: 'click', ...point }], 'grid', options),
  })
  const session = new Session(
    {
      gridCommand: (text) => grid.command(text),
      cancel: grid.clear,
      async perform(a, cfg, signal, check, beforePress) {
        await beforePress()
        check()
        env.actions.push(a)
      },
    },
    () => {},
  )
  Object.assign(session.config, { desktop: true, fastClicks: true, countdown: true })
  return Object.assign(env, { session, grid })
}

test('recursive reading order, explicit activation and bounded depth', () => {
  assert.equal(parseGrid('显示网格，五、三、七', false), '537')
  assert.equal(parseGrid('537', false), null)
  assert.equal(parseGrid('grid 537 click', true), 'invalid')
  assert.equal(parseGrid('9', true), '9')
  assert.deepEqual(gridCells('5').center, { x: 500, y: 500 })
  assert.deepEqual(gridCells('537').center, { x: 574, y: 426 })
  assert.equal(gridCells().items.length, 9)
  assert.throws(() => gridCells('12345'))
})
test('voice and typed digits aim only and a separate grid click needs manual approval even with fast clicks', async () => {
  const e = setup()
  await e.session.submit('显示网格', { voice: true })
  for (const digit of ['五', '三', '七']) await e.session.submit(digit, { voice: true })
  assert.deepEqual(e.marks.at(-1), { name: 'pointer', state: 'aim', x: 574, y: 426 })
  assert.deepEqual(e.actions, [])
  const job = e.session.submit('grid click')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(e.session.state.phase, 'review')
  assert.ok(!e.session.state.countdownMs)
  assert.equal(e.actions.length, 0)
  e.session.review(e.session.state.id, true)
  await job
  assert.equal(e.actions.length, 1)
  assert.equal(e.actions[0].x, 574)
})
test('changed scene, focus or window during approval veto the actual press', async () => {
  for (const change of [{ screen: 'B' }, { focus: 2 }, { window: 32 }]) {
    const e = setup()
    await e.session.submit('grid 53')
    const job = e.session.submit('网格点击')
    await new Promise((resolve) => setImmediate(resolve))
    Object.assign(e, change)
    e.session.review(e.session.state.id, true)
    await job
    assert.equal(e.actions.length, 0)
    assert.equal(e.session.state.phase, 'error')
  }
})
test('screen changes and escape invalidate old numbers', async () => {
  const e = setup()
  await e.session.submit('grid 1')
  e.screen = 'B'
  await e.session.submit('2')
  assert.equal(e.errors.length, 1)
  await e.session.submit('grid 1')
  e.session.escape()
  await e.session.submit('grid click')
  assert.equal(e.errors.length, 2)
  assert.deepEqual(e.actions, [])
})

test('a different window in the same foreground application cannot reuse a grid location', async () => {
  const e = setup()
  await e.session.submit('grid 55')
  e.window = 456
  await e.session.submit('grid click')
  assert.equal(e.errors.length, 1)
  assert.equal(e.actions.length, 0)
})
