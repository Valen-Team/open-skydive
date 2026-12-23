import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../src/session.mjs'
import { GuidedWalkthrough } from '../desktop/walkthrough.mjs'
import { parseTutorial, tutorialReader } from '../desktop/tutorials.mjs'

test('a target confirmed while paused is counted exactly once at resume', async () => {
  let text = 'Settings'
  const engine = new GuidedWalkthrough({
    backoffMs: [0], maxIdlePolls: 1,
    observe: () => ({ hash: text, labels: [box(text)] }),
    inspect: (ctx, obs) => session.task.tutorial(ctx, obs.labels, session.task.completedSteps),
    overlay() {},
  })
  const session = new Session({ walkthrough: { run: opts => engine.run(opts) } }, () => {})
  session.config.guide = true
  await session.startTutorial('OBS', tutorialReader(parseTutorial('obs')))
  assert.equal(session.state.phase, 'paused')
  text = 'Output'
  await session.resume()
  assert.equal(session.task.completedSteps.length, 1)
  await session.resume()
  assert.equal(session.task.completedSteps.length, 1)
  text = 'Recording Quality'
  await session.resume()
  assert.equal(session.state.phase, 'done')
  assert.equal(session.state.walkthrough.completedSteps, 2)
})

const box = (text) => ({ text, x: 450, y: 200, width: 100, height: 30 })
for (const key of ['browser', 'python', 'obs'])
  test(key + ' advances only on fresh visible evidence through the local session', async () => {
    const tutorial = parseTutorial(key)
    const frames = [...tutorial.steps.map((s) => s.target), tutorial.steps.at(-1).expect]
    const marks = []
    const engine = new GuidedWalkthrough({
      backoffMs: [0],
      observe: () => {
        const text = frames.shift()
        return { hash: text, labels: [box(text)] }
      },
      inspect: (ctx, obs) => session.task.tutorial(ctx, obs.labels),
      overlay: (a) => marks.push(a.name),
    })
    const session = new Session(
      { walkthrough: { run: (opts) => engine.run(opts) }, perform: assert.fail, plan: assert.fail },
      () => {},
    )
    const start = () => session.startTutorial(tutorial.title, tutorialReader(tutorial))
    assert.throws(start)
    Object.assign(session.config, { mode: 'vision', guide: true })
    await start()
    assert.equal(session.state.phase, 'done', session.state.text)
    assert.equal(session.state.walkthrough.completedSteps, tutorial.steps.length)
    assert.equal(session.memory.length, 0)
    assert.equal(marks.filter((m) => m === 'mark').length, tutorial.steps.length)
    assert.ok(marks.every((m) => ['mark', 'clear'].includes(m)))
  })
test('strict, bounded text import rejects unknown keys and executable payloads', () => {
  const step = { target: 'Help', expect: 'About', instruction: 'Open Help' }
  const data = { title: 'Help', steps: [step] }
  assert.deepEqual(parseTutorial(JSON.stringify(data)), data)
  for (const invalid of [
    { ...data, script: 'click()' },
    { ...data, steps: [{ ...step, action: 'click' }] },
    { ...data, steps: [] },
    { ...data, steps: Array(13).fill(step) },
    { ...data, title: '<script>' },
    { ...data, steps: [null] },
  ])
    assert.throws(() => parseTutorial(JSON.stringify(invalid)))
  for (const key of ['__proto__', '{', '/click', 'browser now']) assert.throws(() => parseTutorial(key))
})
test('mismatch, duplicate, preexisting evidence, unrelated changes and resume', () => {
  const read = tutorialReader(parseTutorial('browser'))
  const inspect = (...texts) => read({ completedSteps: [] }, texts.map(box))
  const a = 'Privacy and security',
    b = 'Site settings'
  for (const texts of [[], [a, a], [a, b], [b]]) assert.equal(inspect(...texts).status, 'paused')
  assert.equal(inspect(a).stepNumber, 1)
  assert.equal(inspect(a, 'notification').stepNumber, 1)
  assert.equal(inspect(b, b).status, 'paused')
  assert.equal(inspect(b).stepNumber, 2)
  assert.equal(inspect('Camera').stepNumber, 3)
  assert.equal(inspect('Sites can ask to use your camera').status, 'complete')
})
