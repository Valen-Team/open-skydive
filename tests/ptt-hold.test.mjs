import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { PttSession } from '../desktop/ptt.mjs'
import { SpeechTurns } from '../desktop/duplex.mjs'
import { VoiceOnset } from '../desktop/incremental.mjs'
import { Session, defaults } from '../src/session.mjs'

function makeTypedReviewSession({ perform } = {}) {
  const clicks = []
  const chunks = []
  let released = false
  let frame = 0
  const session = new Session(
    {
      plan(task) {
        task.observe({ hash: `f-${++frame}` })
        task.recordEvidence({ frame })
        if (task.history.length > 0) return [{ name: 'done', text: 'Done' }]
        return [{ name: 'click', x: 300, y: 500 }]
      },
      revalidatePlan: () => true,
      recheck: () => {},
      perform: perform
        ? (a, cfg, signal, assertFocus, beforePress, verifyAx) =>
            perform(a, cfg, signal, assertFocus, beforePress, verifyAx, {
              clicks,
              chunks,
              markReleased: () => {
                released = true
              },
            })
        : (a) => {
            if (a.name === 'click') clicks.push(a)
            if (a.name === 'type') chunks.push(a.text)
          },
    },
    () => {},
  )
  session.config = {
    ...defaults,
    desktop: true,
    mode: 'vision',
    countdown: false,
    quick: false,
  }
  return {
    session,
    clicks,
    chunks,
    wasReleased: () => released,
  }
}

test('PttSession holds immediately on begin, dispatches pause/stop controls, and preserves button-name commands', async () => {
  const events = []
  const holds = []
  let released = 0
  const ptt = new PttSession({
    holdInput: (pttId) => {
      holds.push(pttId)
      events.push(['hold', pttId])
      return () => {
        released++
        events.push(['release', pttId])
      }
    },
    onPause: (reason) => events.push(['pause', reason]),
    onControl: (control, text, meta) => events.push(['control', control, text, meta]),
    onCommit: (text) => events.push(['commit', text]),
    onDiscard: (reason, text) => events.push(['discard', reason, text]),
    onCancel: (reason) => events.push(['cancel', reason]),
  })

  // 1. "暂停", "pause", "Wait." invoke onControl('pause'), NOT onDiscard('cancelled')
  for (const [idx, word] of [
    [1, '暂停'],
    [2, 'pause'],
    [3, 'Wait.'],
  ]) {
    events.length = 0
    ptt.begin(idx)
    assert.deepEqual(events[0], ['hold', idx])
    ptt.onTranscript(word, true)
    const res = await ptt.commit(idx)
    assert.equal(res.committed, false)
    assert.equal(res.reason, 'pause')
    assert.equal(res.control, 'pause')
    assert.equal(res.text, word)
    assert.equal(events.some((e) => e[0] === 'discard'), false)
    assert.deepEqual(
      events.find((e) => e[0] === 'control'),
      ['control', 'pause', word, { active: true, sameTask: true }],
    )
    assert.ok(events.some((e) => e[0] === 'release' && e[1] === idx))
  }

  // 2. "停止", "stop" invoke onControl('stop'), NOT onDiscard('cancelled')
  for (const [idx, word] of [
    [4, '停止'],
    [5, 'stop'],
  ]) {
    events.length = 0
    ptt.begin(idx)
    ptt.onTranscript(word, true)
    const res = await ptt.commit(idx)
    assert.equal(res.committed, false)
    assert.equal(res.reason, 'stop')
    assert.equal(res.control, 'stop')
    assert.equal(events.some((e) => e[0] === 'discard'), false)
    assert.deepEqual(
      events.find((e) => e[0] === 'control'),
      ['control', 'stop', word, { active: true, sameTask: true }],
    )
    assert.ok(events.some((e) => e[0] === 'release' && e[1] === idx))
  }

  // 3. "click Stop" and "点击停止按钮" commit cleanly as commands
  for (const [idx, phrase] of [
    [6, 'click Stop'],
    [7, '点击停止按钮'],
  ]) {
    events.length = 0
    ptt.begin(idx)
    ptt.onTranscript(phrase, true)
    const res = await ptt.commit(idx)
    assert.equal(res.committed, true)
    assert.equal(res.text, phrase)
    assert.deepEqual(
      events.find((e) => e[0] === 'commit'),
      ['commit', phrase],
    )
  }

  // 4. Draft withdrawal still discards and pauses an active task
  for (const [idx, phrase] of [
    [8, '算了'],
    [9, 'click Save, nevermind'],
  ]) {
    events.length = 0
    ptt.begin(idx)
    ptt.onTranscript(phrase, true)
    const res = await ptt.commit(idx)
    assert.equal(res.committed, false)
    assert.equal(res.reason, 'cancelled')
    assert.ok(events.some((e) => e[0] === 'pause' && e[1] === 'cancelled'))
    assert.deepEqual(
      events.find((e) => e[0] === 'discard'),
      ['discard', 'cancelled', phrase],
    )
  }

  // 5. Empty press and pure echo release hold once without pausing or starting a task
  events.length = 0
  ptt.begin(10)
  const emptyRes = await ptt.commit(10)
  assert.equal(emptyRes.committed, false)
  assert.equal(emptyRes.reason, 'empty')
  assert.equal(events.some((e) => e[0] === 'pause'), false)
  assert.equal(events.some((e) => e[0] === 'commit'), false)
  assert.equal(events.filter((e) => e[0] === 'release' && e[1] === 10).length, 1)

  events.length = 0
  ptt.begin(11)
  assert.equal(ptt.onEcho('Please confirm the action.'), true)
  const echoRes = await ptt.commit(11)
  assert.equal(echoRes.committed, false)
  assert.equal(echoRes.reason, 'echo')
  assert.equal(events.some((e) => e[0] === 'pause'), false)
  assert.equal(events.some((e) => e[0] === 'commit'), false)
  assert.equal(events.filter((e) => e[0] === 'release' && e[1] === 11).length, 1)

  // 6. Failed drain, incomplete speech, and cancel('keyup-lost') pause active task
  events.length = 0
  ptt.begin(12)
  ptt.onTranscript('click Save', false)
  const failDrain = await ptt.commit(12, { drain: async () => false })
  assert.equal(failDrain.committed, false)
  assert.equal(failDrain.reason, 'incomplete')
  assert.ok(events.some((e) => e[0] === 'pause' && e[1] === 'incomplete'))

  events.length = 0
  ptt.begin(13)
  ptt.onTranscript('click Save', false)
  const throwDrain = await ptt.commit(13, {
    drain: async () => {
      throw Error('decoder crashed')
    },
  })
  assert.equal(throwDrain.committed, false)
  assert.equal(throwDrain.reason, 'incomplete')
  assert.ok(events.some((e) => e[0] === 'pause' && e[1] === 'incomplete'))

  events.length = 0
  ptt.begin(14)
  ptt.onTranscript('点击', false)
  const incRes = await ptt.commit(14)
  assert.equal(incRes.committed, false)
  assert.equal(incRes.reason, 'incomplete')
  assert.ok(events.some((e) => e[0] === 'pause' && e[1] === 'incomplete'))

  events.length = 0
  ptt.begin(15)
  assert.equal(ptt.cancel('keyup-lost'), true)
  assert.ok(events.some((e) => e[0] === 'pause' && e[1] === 'keyup-lost'))
  assert.ok(events.some((e) => e[0] === 'cancel' && e[1] === 'keyup-lost'))

  // 7. Stale active() callback never pauses a newer task; late commit(oldId) is rejected
  events.length = 0
  let isOriginalActive = true
  ptt.begin(16, { active: () => isOriginalActive, sameTask: () => isOriginalActive })
  isOriginalActive = false
  ptt.cancel('blur')
  assert.equal(events.some((e) => e[0] === 'pause'), false)

  events.length = 0
  ptt.begin(17)
  const staleCommit = await ptt.commit(16)
  assert.equal(staleCommit.committed, false)
  assert.equal(staleCommit.reason, 'stale-id')
  assert.equal(ptt.currentId(), 17)
  assert.ok(released >= 16)
})

test('typed task is paused by PTT press during review and through async drain; empty press releases once', async () => {
  // Case A: PTT press during review, approve while held, drain pending, then "pause"
  {
    const { session, clicks } = makeTypedReviewSession()
    const ptt = new PttSession({
      holdInput: (pttId) => session.holdVoiceInput({ pttId }),
      onPause: () => session.takeOver('语音已暂停当前操作'),
      onControl: (control, _text, { active = true, sameTask = active } = {}) => {
        if (control === 'pause' && active) session.takeOver('语音暂停')
        if (control === 'stop' && sameTask) session.stop()
      },
    })
    const run = session.submit('Send the drafted report', { voice: false })
    await flush()
    assert.equal(session.state.phase, 'review')
    const id = session.state.id

    const heldTask = session.task
    const heldController = session.controller
    ptt.begin(1, {
      active: () => Boolean(heldTask && session.task === heldTask && session.controller === heldController),
      sameTask: () => Boolean(heldTask && session.task === heldTask),
    })
    assert.ok(session.voiceHold)
    session.review(id, true)
    await flush()
    assert.deepEqual(clicks, [])

    const drainGate = Promise.withResolvers()
    ptt.onTranscript('暂停', true)
    const committing = ptt.commit(1, { drain: () => drainGate.promise })
    await flush()
    assert.deepEqual(clicks, [])
    assert.ok(session.voiceHold)

    drainGate.resolve(true)
    const res = await committing
    await run
    assert.equal(res.control, 'pause')
    assert.equal(session.state.phase, 'paused')
    assert.equal(session.voiceHold, null)
    assert.deepEqual(clicks, [])
  }

  // Case B: transient empty press during review releases hold once so approved click proceeds once
  {
    const { session, clicks } = makeTypedReviewSession()
    const ptt = new PttSession({
      holdInput: (pttId) => session.holdVoiceInput({ pttId }),
      onPause: () => session.takeOver('语音已暂停当前操作'),
    })
    const run = session.submit('Click Submit', { voice: false })
    await flush()
    assert.equal(session.state.phase, 'review')

    ptt.begin(2)
    session.review(session.state.id, true)
    await flush()
    assert.deepEqual(clicks, [])

    const res = await ptt.commit(2)
    assert.equal(res.reason, 'empty')
    await run
    assert.equal(session.state.phase, 'done')
    assert.equal(clicks.length, 1)
  }
})

test('PTT press during pointer travel and between typing chunks blocks further input while allowing release', async () => {
  // Case A: pointer travel
  {
    const travelGate = Promise.withResolvers()
    let heldButton = false
    const { session, clicks, wasReleased } = makeTypedReviewSession({
      perform: async (a, _cfg, _sig, assertFocus, _beforePress, _verifyAx, ctx) => {
        heldButton = true
        try {
          await travelGate.promise
          assertFocus()
          ctx.clicks.push(a)
        } finally {
          heldButton = false
          ctx.markReleased()
        }
      },
    })
    const ptt = new PttSession({
      holdInput: (pttId) => session.holdVoiceInput({ pttId }),
      onPause: () => session.takeOver('语音暂停'),
    })
    const run = session.submit('Click Send', { voice: false })
    await flush()
    assert.equal(session.state.phase, 'review')
    session.review(session.state.id, true)
    await flush()

    ptt.begin(3)
    travelGate.resolve()
    await run
    assert.equal(clicks.length, 0)
    assert.equal(heldButton, false)
    assert.equal(wasReleased(), true)
    assert.equal(session.state.phase, 'error')
    ptt.cancel('done')
  }

  // Case B: between typing chunks
  {
    const chunkGate = Promise.withResolvers()
    let keyReleased = false
    const sentChunks = []
    const session = new Session(
      {
        plan(task) {
          task.observe({ hash: 'f-1' })
          task.recordEvidence({ frame: 1 })
          return [{ name: 'type', text: 'Hello world from Open Skydive' }]
        },
        revalidatePlan: () => true,
        recheck: () => {},
        perform: async (a, _cfg, _sig, assertFocus) => {
          try {
            assertFocus()
            sentChunks.push(a.text.slice(0, 12))
            await chunkGate.promise
            assertFocus()
            sentChunks.push(a.text.slice(12))
          } finally {
            keyReleased = true
          }
        },
      },
      () => {},
    )
    session.config = { ...defaults, desktop: true, mode: 'vision', countdown: false, quick: false }
    const ptt = new PttSession({
      holdInput: (pttId) => session.holdVoiceInput({ pttId }),
      onPause: () => session.takeOver('语音暂停'),
    })
    const run = session.submit('Type message', { voice: false })
    await flush()
    assert.equal(session.state.phase, 'review')
    session.review(session.state.id, true)
    await flush()
    assert.deepEqual(sentChunks, ['Hello world '])

    ptt.begin(4)
    chunkGate.resolve()
    await run
    assert.deepEqual(sentChunks, ['Hello world '])
    assert.equal(keyReleased, true)
    ptt.cancel('done')
  }
})

test('offline Whisper pack (streaming: false) holds immediately on onset, survives 4.5s delay, keeps final once, and handles echoes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const makeReview = async () => {
    const submitted = []
    const stops = []
    let classifyCalls = 0
    const { session, clicks } = makeTypedReviewSession()
    const turns = new SpeechTurns({
      preview: { partial: () => {}, cancel: () => {} },
      takeover: () => session.takeOver('语音暂停'),
      transcript: () => {},
      submit: (text, route) => submitted.push([text, route]),
      stop: () => {
        stops.push('stop')
        session.stop()
      },
      timing: () => {},
      holdInput: (owner) => session.holdVoiceInput(owner),
      onBargeIn: () => {},
      isEcho: (text) => text === 'Please confirm the action.',
    })
    const run = session.submit('Click Send', { voice: false })
    await flush()
    assert.equal(session.state.phase, 'review')
    return {
      session,
      turns,
      clicks,
      run,
      submitted,
      stops,
      classifyCalls: () => classifyCalls,
      approve: () => session.review(session.state.id, true),
    }
  }

  // Case 1: delayed 4.5s control word ('pause')
  {
    const { session, turns, clicks, run, submitted, approve } = await makeReview()
    const onset = new VoiceOnset()
    const packet = new Float32Array(160).fill(0.05)
    for (let i = 0; i < 4; i++) assert.equal(onset.push(packet), false)
    assert.equal(onset.push(packet), true)

    const { task, controller } = session
    assert.equal(turns.onset(() => session.task === task && session.controller === controller, { streaming: false }), true)
    const hold = session.voiceHold
    assert.ok(hold)
    approve()
    await flush()
    assert.deepEqual(clicks, [])

    t.mock.timers.tick(4500)
    assert.equal(turns.discardSegment, false)
    assert.equal(session.voiceHold, hold)
    assert.deepEqual(clicks, [])

    await turns.local('pause', true)
    await run
    assert.equal(session.state.phase, 'paused')
    assert.equal(session.voiceHold, null)
    assert.deepEqual(clicks, [])
    assert.deepEqual(submitted, [])
  }

  // Case 2: delayed 4.5s normal command ('Click Help') submitted exactly once
  {
    const { session, turns, clicks, run, submitted, approve } = await makeReview()
    const { task, controller } = session
    assert.equal(turns.onset(() => session.task === task && session.controller === controller, { streaming: false }), true)
    approve()
    t.mock.timers.tick(4500)
    assert.equal(turns.discardSegment, false)
    assert.deepEqual(clicks, [])

    await turns.local('Click Help', true)
    await run
    assert.equal(session.state.phase, 'paused')
    assert.deepEqual(clicks, [])
    assert.deepEqual(submitted, [['Click Help', undefined]])
  }

  // Case 3: delayed 4.5s echo transcript releases the hold once and lets the approved click proceed once
  {
    const { session, turns, clicks, run, submitted, approve } = await makeReview()
    const { task, controller } = session
    assert.equal(turns.onset(() => session.task === task && session.controller === controller, { streaming: false }), true)
    approve()
    t.mock.timers.tick(4500)
    assert.deepEqual(clicks, [])

    await turns.local('Please confirm the action.', true)
    await flush()
    t.mock.timers.tick(200)
    await run
    assert.equal(session.state.phase, 'done')
    assert.equal(session.voiceHold, null)
    assert.equal(clicks.length, 1)
    assert.deepEqual(submitted, [])
  }
})
