import assert from 'node:assert/strict'
import test from 'node:test'
import { AudioCoordinator } from '../desktop/duplex.mjs'
import { createVoiceTest, normalizeTranscript, phraseMatch, testPhrase } from '../src/voice-test.mjs'

function harness(overrides = {}) {
  const events = []
  const audio = new AudioCoordinator()
  const speech = {
    run: null,
    samples: [],
    start(options) { this.run = options },
    push(samples) { this.samples.push(samples) },
    stop() { this.run = null },
  }
  const voiceTest = createVoiceTest({
    speech,
    audio,
    send(op, value) {
      assert.equal(op, 'voiceTest')
      events.push(value)
    },
    allowMic: () => true,
    busy: () => false,
    getConfig: () => ({ path: '/voice', speed: 'normal' }),
    ...overrides,
  })
  return { voiceTest, events, speech, audio }
}

test('normalizeTranscript lowercases and strips punctuation and spaces', () => {
  assert.equal(normalizeTranscript(' 打开浏览器。 '), '打开浏览器')
  assert.equal(normalizeTranscript('Open, the BROWSER!'), 'openthebrowser')
  assert.equal(normalizeTranscript(null), '')
})

test('the phrase must match the displayed language', () => {
  assert.ok(phraseMatch('嗯，打开浏览器。', testPhrase.zh))
  assert.ok(phraseMatch('Open the Browser!', testPhrase.en))
  assert.ok(!phraseMatch('打开浏览器', testPhrase.en))
  assert.ok(!phraseMatch('关闭浏览器', testPhrase.zh))
  assert.ok(!phraseMatch('', testPhrase.en))
})

test('busy desktop, meter, live voice and local mic refuse a phrase without taking over', async () => {
  const { voiceTest, audio, speech } = harness()
  const busy = harness({ busy: () => true })
  assert.equal(await busy.voiceTest.start(1), false)
  for (const id of ['local-mic', 'gemini-live']) {
    audio.claimInput({ id, stop: () => assert.fail('interrupted another input') })
    assert.equal(await voiceTest.start(2), false)
    assert.equal(audio.inputOwner.id, id)
    assert.equal(voiceTest.active, false)
    assert.equal(speech.run, null)
    audio.releaseInput(id)
  }
})

test('test audio reaches only the ready local recognizer and a final ends the test', async () => {
  const { voiceTest, speech, audio, events } = harness()
  assert.ok(await voiceTest.start(1))
  assert.equal(speech.run.path, '/voice')
  assert.equal(speech.run.speed, 'normal')
  voiceTest.push(1, [0])
  speech.run.onReady()
  voiceTest.push(9, [1])
  voiceTest.push(1, [2])
  speech.run.onText('open', false)
  speech.run.onText('Open the browser.', true)
  voiceTest.push(1, [3])
  assert.deepEqual(speech.samples, [[2]])
  assert.deepEqual(events, [
    { id: 1, ready: true },
    { id: 1, text: 'open', final: false },
    { id: 1, text: 'Open the browser.', final: true },
  ])
  assert.equal(voiceTest.active, false)
  assert.equal(speech.run, null)
  assert.equal(audio.inputOwner, null)
})

test('late permission after cancellation cannot reopen the test or stop a newer owner', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const { voiceTest, speech, events, audio } = harness({ allowMic: () => promise })
  const pending = voiceTest.start(3)
  voiceTest.stop(3)
  audio.claimInput({ id: 'local-mic', stop: () => assert.fail('stale test') })
  resolve(true)
  assert.equal(await pending, false)
  assert.equal(audio.inputOwner.id, 'local-mic')
  assert.equal(speech.run, null)
  assert.deepEqual(events, [])
})

test('denied permission returns the input and reports the denial', async () => {
  const { voiceTest, speech, audio, events } = harness({ allowMic: () => false })
  await voiceTest.start(1)
  assert.deepEqual(events, [{ id: 1, denied: true }])
  assert.equal(speech.run, null)
  assert.equal(audio.inputOwner, null)
})

test('stale callbacks, packets and stop after a restart cannot affect the next run', async () => {
  const { voiceTest, speech, events } = harness()
  await voiceTest.start(1)
  const previous = speech.run
  assert.equal(await voiceTest.start(2), false)
  voiceTest.stop(1)
  voiceTest.stop(1)
  await voiceTest.start(2)
  speech.run.onReady()
  previous.onReady()
  previous.onText('打开浏览器', true)
  previous.onError(Error('late'))
  voiceTest.stop(1)
  voiceTest.push(1, [1])
  assert.equal(voiceTest.active, true)
  assert.deepEqual(events, [{ id: 2, ready: true }])
  assert.deepEqual(speech.samples, [])
  voiceTest.stop()
})

test('a long ramble is clipped before it is sent', async () => {
  const { voiceTest, speech, events } = harness()
  await voiceTest.start(1)
  speech.run.onText('啊'.repeat(1000), true)
  assert.equal(events.at(-1).text.length, 240)
})

test('worker failure releases input and ignores subsequent messages', async () => {
  const { voiceTest, speech, events, audio } = harness()
  await voiceTest.start(1)
  const run = speech.run
  run.onError(Error('Speech worker exited'))
  run.onError(Error('late'))
  run.onText('打开浏览器', true)
  assert.deepEqual(events, [{ id: 1, error: true }])
  assert.equal(audio.inputOwner, null)
  assert.equal(voiceTest.active, false)
})

test('the main process enforces the 12 second limit even without a renderer stop', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { voiceTest, speech, events, audio } = harness()
  await voiceTest.start(1)
  speech.run.onReady()
  t.mock.timers.tick(11999)
  assert.equal(voiceTest.active, true)
  t.mock.timers.tick(1)
  assert.equal(voiceTest.active, false)
  assert.deepEqual(events.at(-1), { id: 1, timeout: true })
  assert.equal(audio.inputOwner, null)
  assert.equal(speech.run, null)
})

test('an input handoff cancels the test without forwarding queued audio', async () => {
  const { voiceTest, speech, events, audio } = harness()
  await voiceTest.start(1)
  speech.run.onReady()
  audio.claimInput({ id: 'gemini-live', stop: () => {} })
  voiceTest.push(1, [1])
  assert.deepEqual(events.at(-1), { id: 1, cancelled: true })
  assert.equal(audio.inputOwner.id, 'gemini-live')
  assert.deepEqual(speech.samples, [])
  assert.equal(speech.run, null)
})
