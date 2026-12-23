import test from 'node:test'
import assert from 'node:assert/strict'
import { demonstrate } from '../desktop/demonstration.mjs'
import { matchSemanticControl, validateWorkflow } from '../src/workflows.mjs'

function setup() {
  let time = 0
  const rawRect = { x: 100, y: 100, width: 80, height: 24 }
  const item = { id: 'c1', name: 'Date', role: 'textbox', x: 140, y: 112, context: 'Report' }
  const observation = {
    candidates: [item],
    bindings: { c1: { ...item, rawRect } },
    scope: { area: { x: 0, y: 0, width: 1000, height: 800 } },
  }
  const states = []
  const ax = {
    snapshot: async () => ({ ok: true, observation }),
    hitTest: async () => ({ ok: true, matched: true }),
  }
  const demo = demonstrate(
    ax,
    (state) => states.push(state),
    () => time,
  )
  const sample = (extra = {}, delta = 250) => {
    time += delta
    return demo.sample({ x: 140, y: 112, focus: 42, ...extra })
  }
  async function click(change = {}) {
    sample()
    await sample()
    sample({ down: true, held: true, ...change })
    sample({}, 20)
  }
  return { demo, ax, item, observation, states, sample, click }
}

test('a verified field becomes a semantic click and a required empty parameter, never input content', async () => {
  const { demo, click, observation, item } = setup()
  await click({ text: 'my private draft' })
  const { workflow } = demo.finish()
  assert.equal(workflow.scope, 'desktop')
  assert.deepEqual(
    workflow.steps.map((s) => s.name),
    ['click', 'type'],
  )
  assert.equal(workflow.params[0].defaultValue, '')
  assert.equal(workflow.params[0].required, true)
  assert.doesNotMatch(JSON.stringify(workflow), /private|relativePos|rawRect/)
  item.x = 490
  assert.equal(matchSemanticControl(workflow.steps[0], observation).status, 'matched')
  observation.candidates.push({ ...item, id: 'c2' })
  observation.bindings.c2 = { ...observation.bindings.c1, id: 'c2' }
  assert.equal(matchSemanticControl(workflow.steps[0], observation).status, 'ambiguous')
})
test('skips sensitive, covered, stale and unverified targets', async () => {
  for (const edit of [
    (e) => (e.item.name = 'Password'),
    (e) => (e.observation.sensitiveFocused = true),
    (e) => (e.observation.protectedRects = [{ rawRect: e.observation.bindings.c1.rawRect }]),
    (e) => (e.observation.readOnly = true),
    (e) => (e.ax.hitTest = async () => ({ ok: false })),
  ]) {
    const env = setup()
    edit(env)
    await env.click()
    assert.throws(() => env.demo.finish())
  }
  for (const change of [{ focus: 13 }, { x: 900 }]) {
    const env = setup()
    await env.click(change)
    assert.throws(() => env.demo.finish())
  }
})
test('wheel events are grouped and require an explicit signed distance before save', () => {
  const { demo, sample } = setup()
  sample({ wheel: true })
  sample({ wheel: true })
  const { workflow } = demo.finish()
  assert.equal(workflow.steps.length, 1)
  assert.throws(() => validateWorkflow(workflow))
  workflow.steps[0].dy = -400
  assert.equal(validateWorkflow(workflow).steps[0].dy, -400)
})
test('late readings do not arm a cancelled capture', async () => {
  const { demo, sample, states } = setup()
  sample()
  const pending = sample()
  demo.cancel()
  await pending
  assert.deepEqual(states, [])
  assert.throws(() => demo.finish())
})

test('dragging and leaving focus before release never create click or input steps', async () => {
  for (const move of [{ x: 200 }, { focus: null }]) {
    const { demo, sample } = setup()
    sample()
    await sample()
    sample({ down: true, held: true })
    sample({ held: true, ...move })
    sample()
    assert.throws(() => demo.finish())
  }
})
test('a click ends the previous scroll group even within half a second', async () => {
  const { demo, sample, item, observation } = setup()
  observation.bindings.c1.role = item.role = 'button'
  sample({ wheel: true })
  sample({}, 10)
  await sample({}, 230)
  sample({ down: true, held: true }, 10)
  sample({}, 30)
  sample({ wheel: true }, 20)
  assert.deepEqual(
    demo.finish().workflow.steps.map((s) => s.name),
    ['scroll', 'click', 'scroll'],
  )
})
