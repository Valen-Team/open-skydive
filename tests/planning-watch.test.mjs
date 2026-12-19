import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { visualEvidence } from '../desktop/capture.mjs'
import { watchPlanning } from '../desktop/planning-watch.mjs'
import { PlanningTurn } from '../src/planning-turn.mjs'
import { actionRisk, observedLabel, ocrTarget } from '../src/actions.mjs'
import { defaults, Session } from '../src/session.mjs'

function picture(kind = 'base', width = 160) {
  const height = 100
  const bitmap = Buffer.alloc(width * height * 4, 255)
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      const ink = kind !== 'covered' && Math.abs(x - 80) <= 4 && Math.abs(y - 50) <= 2
      const clock = kind === 'clock' && x < 8 && y < 5
      const modal = kind === 'modal' && x > 20 && x < 140 && y > 22 && y < 80
      const ring = kind === 'preview' && Math.abs(Math.hypot(x - 80, y - 50) - 5) < 1
      const value = ink || clock || modal || ring ? 24 : 240
      bitmap.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3)
    }
  }
  const source = { getSize: () => ({ width, height }), toBitmap: () => bitmap, isEmpty: () => false }
  return visualEvidence({ createFromDataURL: () => source }, 'frame')
}

const click = { name: 'click', x: 500, y: 500 }
const base = picture()
const stable = {
  initialFocus: 'window',
  focus: () => 'window',
  baseline: base,
  action: () => click,
  signal: new AbortController().signal,
  evidence: (f) => f,
  intervalMs: 10,
}

test('noise at the edge is ignored, but a new dialog, target occlusion, missing pixels or resize revokes once', async () => {
  for (const [frame, reason] of [
    [picture('modal'), 'body'],
    [picture('covered'), 'target'],
    [picture('base', 200), 'display'],
    [null, 'capture'],
  ]) {
    const events = []
    let next = picture('clock')
    const watcher = watchPlanning({ ...stable, read: async () => next, invalidate: (r) => events.push(r) })
    await watcher.check()
    assert.deepEqual(events, [])
    next = frame
    await watcher.check()
    await watcher.check()
    assert.deepEqual(events, [reason])
  }
})

test('the final check acquires after an earlier in-flight sample and evaluates the newly known target', async () => {
  let target,
    calls = 0,
    busy = false
  const events = []
  const first = Promise.withResolvers()
  const watcher = watchPlanning({
    ...stable,
    action: () => target,
    invalidate: (r) => events.push(r),
    async read() {
      assert(!busy)
      busy = true
      const frame = ++calls === 1 ? await first.promise : picture('covered')
      busy = false
      return frame
    },
  })
  const inFlight = watcher.check()
  target = click
  const final = watcher.check()
  first.resolve(base)
  await Promise.all([inFlight, final])
  assert.equal(calls, 2)
  assert.deepEqual(events, ['target'])
})

test('a stopped watcher can never invalidate the next plan even when capture ignores cancellation', async () => {
  const read = Promise.withResolvers(),
    events = []
  const controller = new AbortController()
  let child
  const watcher = watchPlanning({
    ...stable,
    signal: controller.signal,
    invalidate: (r) => events.push(r),
    read(signal) {
      child = signal
      return read.promise
    },
  })
  const sampling = watcher.check()
  controller.abort()
  assert(child.aborted)
  read.resolve(picture('modal'))
  await sampling
  assert.deepEqual(events, [])
})

test(
  'a real sampler invalidates during inference and schedules a new plan before a delayed old reply',
  { timeout: 2000 },
  async () => {
    let active = base,
      captures = 0,
      plans = 0
    const never = Promise.withResolvers()
    const inputs = []
    const session = new Session(
      {
        focusToken: stable.focus,
        watchPlanning(options) {
          return watchPlanning({
            ...stable,
            ...options,
            baseline: active,
            read: async () => {
              captures++
              return active
            },
          })
        },
        async plan(task, signal) {
          task.watchFrame('screen')
          if (++plans === 1) {
            const result = await never.promise
            signal.throwIfAborted()
            return result
          }
          return [{ name: 'done', text: 'Dialog visible' }]
        },
        perform: (a) => inputs.push(a),
      },
      () => {},
    )
    session.config = { ...defaults, desktop: true, mode: 'vision', quick: false }
    const job = session.submit('Describe the current page')
    await sleep(35)
    assert(captures > 0)
    active = picture('modal')
    await sleep(55)
    assert.equal(plans, 2)
    never.resolve([click])
    await job
    assert.equal(session.state.text, 'Dialog visible')
    assert.deepEqual(inputs, [])
    const stopped = captures
    await sleep(32)
    assert.equal(captures, stopped)
  },
)

test('a focus switch before or during capture pauses the turn without inspecting another window', async () => {
  for (const early of [false, true]) {
    const events = []
    let token = early ? 'elsewhere' : 'window'
    let reads = 0
    const watcher = watchPlanning({
      ...stable,
      focus: () => token,
      invalidate: (r) => events.push(r),
      async read() {
        reads++
        token = 'elsewhere'
        return base
      },
      evidence() {
        throw Error('unexpected pixels')
      },
    })
    await watcher.check()
    assert.equal(reads, early ? 0 : 1)
    assert.deepEqual(events, ['focus'])
  }
})

test('a desktop mark cannot revoke its own stream, but a changed body or a subsequent click still can', async () => {
  for (const reason of ['target', 'body']) {
    const turn = new PlanningTurn(new AbortController().signal)
    const mark = { name: 'mark', x: 500, y: 500 }
    let frame = base
    turn.watch(options => watchPlanning({ ...stable, ...options, read: async () => frame }))
    try {
      const plan = await turn.stream(async notify => {
        notify(mark, 0)
        await turn.watcher.check()
        turn.signal.throwIfAborted()
        return [mark]
      }, turn.signal, false, {
        draw: () => { frame = picture('preview') },
        clear() {},
      })
      turn.select(plan)
      await turn.check(mark)
      if (reason === 'body') frame = picture('modal')
      await assert.rejects(turn.check(reason === 'body' ? mark : click), e => e.reason === reason)
    } finally {
      turn.abort()
    }
  }
})

test('ordinary clicks tolerate minor distant activity and blinking text carets while sensitive actions stay strict', async () => {
  // Construct a 768x512 textured input field at center + a ~4.5% distant activity band spanning 4 grid cells.
  const paintField = (mode) => {
    const width = 768,
      height = 512
    const bitmap = Buffer.alloc(width * height * 4, 248)
    for (let y = 0; y < height; ++y) {
      for (let x = 0; x < width; ++x) {
        const border = (y === 246 || y === 266) && x >= 364 && x <= 404
        const placeholder = y >= 253 && y <= 259 && x >= 372 && x <= 394 && (x + y) % 3 === 0
        const caret = mode === 'caret' && x === 370 && y >= 251 && y <= 261
        // 4.5% distant band in top-left/mid-left cells (outside the center target box).
        const sideFeed = mode === 'sideFeed' && x >= 80 && x < 240 && y >= 60 && y < 170
        if (mode === 'mask' && x >= 376 && x <= 386 && y >= 254 && y <= 263) {
          bitmap.set([239, 233, 228], (y * width + x) * 4)
        } else if (mode === 'dot' && x === 380 && y === 261) {
          bitmap.fill(16, (y * width + x) * 4, (y * width + x) * 4 + 3)
        } else if (border || placeholder || caret || sideFeed) {
          const v = sideFeed ? 110 : 28
          bitmap.fill(v, (y * width + x) * 4, (y * width + x) * 4 + 3)
        }
      }
    }
    const source = { getSize: () => ({ width, height }), toBitmap: () => bitmap, isEmpty: () => false }
    return visualEvidence({ createFromDataURL: () => source }, 'frame-' + mode)
  }
  const fieldBase = paintField('base')
  const fieldCaret = paintField('caret')
  const fieldSide = paintField('sideFeed')

  const inspect = async (next, candidate, options) => {
    const events = []
    const watcher = watchPlanning({
      ...stable,
      baseline: fieldBase,
      action: () => candidate,
      read: async () => next,
      invalidate: (r) => events.push(r),
      ...options,
    })
    await watcher.check()
    watcher.stop()
    return events
  }

  assert.deepEqual(await inspect(fieldCaret, click), [])
  assert.deepEqual(await inspect(fieldSide, click), [])
  assert.deepEqual(await inspect(fieldSide, undefined), [])
  assert.deepEqual(await inspect(paintField('mask'), click), ['target'])
  assert.deepEqual(await inspect(paintField('dot'), click), ['target'])
  assert.deepEqual(await inspect(fieldCaret, click, { strict: () => true }), ['target'])
  assert.deepEqual(await inspect(fieldSide, undefined, { strict: () => true }), ['body'])
  for (const candidate of [
    { ...click, messageReview: { recipient: 'Team', text: 'Hello' } },
    { ...click, review: 'Confirm' },
    { ...click, [observedLabel]: 'Delete' },
    { ...click, [ocrTarget]: 'Settings' },
    { ...click, [actionRisk]: 'needs_review' },
    { ...click, name: 'rightClick' },
    { ...click, name: 'doubleClick' },
  ]) {
    assert.deepEqual(await inspect(fieldCaret, candidate), ['target'])
    assert.deepEqual(await inspect(fieldSide, candidate), ['body'])
  }
  assert.deepEqual(await inspect(fieldSide, { name: 'key', key: 'enter' }), ['body'])
  assert.deepEqual(await inspect(fieldSide, { name: 'type', text: 'draft' }), ['body'])
})

test('a hanging capture releases the final check and invalidates exactly once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const timedOut = []
  const capture = Promise.withResolvers()
  const hanging = watchPlanning({
    ...stable,
    captureTimeoutMs: 30,
    read: () => capture.promise,
    invalidate: (r) => timedOut.push(r),
  })
  const check = hanging.check()
  t.mock.timers.tick(30)
  assert.deepEqual(timedOut, ['capture_timeout'])
  await check
  capture.resolve(picture('modal'))
  await hanging.check()
  assert.deepEqual(timedOut, ['capture_timeout'])
})
