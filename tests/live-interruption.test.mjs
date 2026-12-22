import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate as tick } from 'node:timers/promises'
import { GeminiLiveSession, LIVE_TOOL_NAME, submitLiveProposal } from '../desktop/gemini-live.mjs'
import { OpenAiRealtimeSession, submitRealtimeProposal } from '../desktop/openai-realtime.mjs'
import { Session, defaults } from '../src/session.mjs'

class Socket extends EventEmitter {
  readyState = 1
  sent = []
  send(data) { this.sent.push(JSON.parse(data)) }
  close() { this.readyState = 3 }
  async deliver(event) {
    this.emit('message', JSON.stringify(event))
    await tick()
  }
}

async function connect(t, provider, host = {}) {
  const openai = provider === 'OpenAI'
  const Transport = openai ? OpenAiRealtimeSession : GeminiLiveSession
  const submit = openai ? submitRealtimeProposal : submitLiveProposal
  const events = []
  let result
  const session = new Session({
    focusToken: () => 'window',
    plan(task) {
      task.observe({ hash: 'frame-' + task.rounds })
      return task.rounds === 1 ? task.live.actions : [{ name: 'done', text: 'done' }]
    },
    async assessAction(a) { return a },
    async perform(a, cfg) { events.push(cfg.dryRun ? 'preview' : a.name) },
    ...host,
  }, () => {}, { countdownMs: 0 })
  session.config = { ...defaults, mode: 'vision', desktop: true, brain: 'single', countdown: false }
  const live = new Transport({
    apiKey: 'test-key', Socket, tagFrame: (image) => ({ image, scaleY: 1 }),
  }, {
    onAudioChunk() { events.push('audio') },
    onStopAudio() { events.push('silence') },
    onProposeActions(entry) {
      events.push('proposal ' + entry.callId)
      result = submit(session, entry)
      return result
    },
  })
  t.after(() => live.close())
  const ready = live.connect()
  const socket = live.socket
  socket.emit('open')
  await socket.deliver(openai ? { type: 'session.updated' } : { setupComplete: {} })
  await ready
  live.setMicActive(true)
  live.setScreenSharing(true)
  const frame = () => live.sendFrame('data:image/jpeg;base64,YWJj', { force: true, displayId: 1 }).frameId
  let seq = 0
  async function commit() {
    const id = 'input-' + ++seq
    if (openai) await socket.deliver({ type: 'input_audio_buffer.committed', item_id: id })
    return id
  }
  async function say(text, id) {
    id ??= await commit()
    if (!openai) return socket.deliver({ serverContent: { inputTranscription: { text } } })
    await socket.deliver({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, transcript: text })
  }
  async function speak() {
    const data = Buffer.alloc(48000).toString('base64')
    if (!openai) return socket.deliver({
      serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm', data } }] } },
    })
    await socket.deliver({ type: 'response.created', response: { id: 'speaking' } })
    await socket.deliver({ type: 'response.output_audio.delta', response_id: 'speaking', item_id: 'audio', delta: data })
  }
  async function propose(callId, goal, actions = [{ name: 'click', x: 100, y: 100 }], frameId = frame()) {
    const args = { frameId, goal, actions }
    const name = LIVE_TOOL_NAME
    if (!openai) return socket.deliver({ toolCall: { functionCalls: [{ name, id: callId, args }] } })
    const id = 'response-' + ++seq
    await socket.deliver({ type: 'response.created', response: { id } })
    const output = [{ type: 'function_call', call_id: callId, name, arguments: JSON.stringify(args) }]
    await socket.deliver({ type: 'response.done', response: { id, status: 'completed', output } })
  }
  return { settled: () => result, live, session, events, frame, commit, say, speak, propose, socket }
}

for (const [first, last] of [[false, true], [undefined, true], [undefined, undefined]]) {
  test(`Gemini summarizes split goals with finished flags ${first}, ${last}`, async (t) => {
    for (const [start, end, goal] of [
      ['Type', ' blue umbrella into the note', '[redacted]'],
      ['Choose ', 'Completed', 'Choose Completed'],
    ]) {
      const { live, socket, speak } = await connect(t, 'Gemini')
      await socket.deliver({ serverContent: { inputTranscription: { text: start, finished: first } } })
      await socket.deliver({ serverContent: { inputTranscription: { text: end, finished: last } } })
      await speak()
      live.interrupt()
      assert.deepEqual(live.status().pausedTask, { goal, effects: [] })
    }
  })
}

for (const provider of ['Gemini', 'OpenAI']) {
  test(provider + ' starts a replacement request with its own effects', async (t) => {
    const { live, session, say, propose } = await connect(t, provider)
    await say('Choose Completed')
    await propose('old', 'Click Completed')
    live.interrupt()
    await say('New task: Open calendar')
    await propose('calendar', 'Open calendar')
    assert.equal(session.state.phase, 'review')
    live.interrupt()
    assert.deepEqual(live.status().pausedTask, {
      goal: 'Open calendar', effects: [{ name: 'click', status: 'cancelled' }],
    })
  })

  test(provider + ' masks dictated text during playback before the first tool call', async (t) => {
    const { live, say, speak } = await connect(t, provider)
    await say('Type the private draft into the note')
    await speak()
    live.interrupt()
    assert.deepEqual(live.status().pausedTask, { goal: '[redacted]', effects: [] })
  })

  test(provider + ' retains the spoken request across playback and review cancellation', async (t) => {
    const { live, events, session, say, speak, propose } = await connect(t, provider)
    await say('Choose Completed')
    await speak()
    live.pushAudio(new Float32Array(1600).fill(0.25))
    assert.deepEqual(events, ['audio', 'silence'])
    assert.equal(live.status().pausedTask?.goal, 'Choose Completed')
    await say('Wait. What did you just click?')
    assert.equal(live.status().pausedTask.goal, 'Choose Completed')
    live.setScreenSharing(false)
    assert.equal(live.status().pausedTask, undefined)
    live.setScreenSharing(true)
    await say('Choose Active')
    await propose('old', 'Click a filter')
    assert.equal(session.state.phase, 'review')
    const approval = session.state.id
    live.interrupt()
    session.review(approval, true)
    assert.deepEqual(live.status().pausedTask, {
      goal: 'Choose Active', effects: [{ name: 'click', status: 'cancelled' }],
    })
    assert.equal(events.includes('click'), false)
  })

  test(provider + ' retains verified effects during the spoken reply', async (t) => {
    const { live, session, propose, speak, settled, commit, say } = await connect(t, provider)
    const id = await commit()
    await propose('done', 'Choose Completed')
    assert.equal(session.state.phase, 'review')
    session.review(session.state.id, true)
    await settled()
    await tick()
    assert.equal(session.state.phase, 'done')
    await speak()
    await say('Choose Completed', id)
    live.interrupt()
    assert.deepEqual(live.status().pausedTask, {
      goal: 'Choose Completed', effects: [{ name: 'click', status: 'confirmed' }],
    })
  })

  test(provider + ' separates dispatched input from the rest of a cancelled batch', async (t) => {
    const sent = Promise.withResolvers()
    const { live, session, propose, events } = await connect(t, provider, {
      async perform(a) { events.push(a.name); sent.resolve() },
    })
    await propose('batch', 'Fill in the field', [
      { name: 'click', x: 100, y: 100 }, { name: 'type', text: 'private' },
    ])
    session.review(session.state.id, true)
    await sent.promise
    await tick()
    live.interrupt()
    assert.deepEqual(live.status().pausedTask?.effects, [
      { name: 'click', status: 'uncertain' }, { name: 'type', status: 'cancelled' },
    ])
    assert.deepEqual(events, ['proposal batch', 'click', 'silence'])
  })

  test(provider + ' does not count a preview as native input', async (t) => {
    const { live, session, propose, events } = await connect(t, provider)
    session.config.dryRun = true
    await propose('preview', 'Choose Completed')
    session.review(session.state.id, true)
    await tick()
    assert.ok(events.includes('preview'))
    live.interrupt()
    assert.deepEqual(live.status().pausedTask?.effects, [{ name: 'click', status: 'cancelled' }])
    assert.equal(events.includes('click'), false)
  })

  test(provider + ' never promotes interrupted dispatch or retains typed data', async (t) => {
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const { live, session, propose, say, commit } = await connect(t, provider, {
      perform() { entered.resolve(); return release.promise },
    })
    const id = await commit()
    await propose('typing', 'Type the reply', [{ name: 'type', text: 'private' }])
    assert.equal(session.state.phase, 'review')
    session.review(session.state.id, true)
    await entered.promise
    await say('Type private', id)
    live.interrupt()
    release.resolve()
    await tick()
    assert.deepEqual(live.status().pausedTask, {
      goal: '[redacted]', effects: [{ name: 'type', status: 'uncertain' }],
    })
    live.close()
    assert.equal(live.status().pausedTask, undefined)
  })
}
