import assert from 'node:assert/strict'
import test from 'node:test'
import { createVoiceTest, normalizeTranscript, phraseMatch, testPhrase } from '../src/voice-test.mjs'

function harness({ busy } = {}) {
  const events = []
  let run = null
  const speech = {
    start(options) {
      run = options
    },
    stop() {
      run = null
    },
  }
  const voiceTest = createVoiceTest({
    speech,
    send: (op, value) => events.push({ op, value }),
    busy,
    getConfig: () => ({ path: '/voice', speed: 'normal' }),
  })
  return { voiceTest, events, get run() { return run } }
}

test('normalizeTranscript lowercases and strips punctuation and spaces', () => {
  assert.equal(normalizeTranscript(' 打开浏览器。 '), '打开浏览器')
  assert.equal(normalizeTranscript('Open, the BROWSER!'), 'openthebrowser')
  assert.equal(normalizeTranscript(null), '')
})

test('phraseMatch accepts the local phrase with punctuation and case', () => {
  assert.ok(phraseMatch('打开浏览器'))
  assert.ok(phraseMatch('嗯，打开浏览器，然后呢'))
  assert.ok(phraseMatch('Open the Browser!', testPhrase.en))
  assert.ok(!phraseMatch('关闭浏览器'))
  assert.ok(!phraseMatch('', testPhrase.en))
})

test('start refuses while the mic or desktop control is busy', () => {
  const { voiceTest } = harness({ busy: () => true })
  assert.throws(() => voiceTest.start(), /请先停止当前的语音或桌面控制/)
  assert.equal(voiceTest.active, false)
})

test('start forwards local config and reports ready', () => {
  const h = harness()
  const { voiceTest, events } = h
  voiceTest.start()
  assert.equal(h.run.path, '/voice')
  assert.equal(h.run.speed, 'normal')
  h.run.onReady()
  assert.deepEqual(events, [{ op: 'voiceTest', value: { ready: true } }])
  voiceTest.stop()
})

test('onText shows a local transcript with its match verdict and stops on success', () => {
  const h = harness()
  const { voiceTest, events } = h

  voiceTest.start()
  h.run.onText('打开', false)
  h.run.onText('打开浏览器。', true)
  assert.deepEqual(events.map((e) => e.value), [
    { text: '打开', final: false, matched: false },
    { text: '打开浏览器。', final: true, matched: true },
  ])
  voiceTest.stop()
  assert.equal(h.run, null)
})

test('late text after stop never leaves the machine', () => {
  const h = harness()
  const { voiceTest, events } = h

  voiceTest.start()
  const late = h.run.onText
  voiceTest.stop()
  late('打开浏览器', true)
  assert.deepEqual(events, [])
})

test('a long ramble is clipped before it is sent', () => {
  const h = harness()
  const { voiceTest, events } = h

  voiceTest.start()
  h.run.onText('啊'.repeat(1000), true)
  assert.equal(events.at(-1).value.text.length, 240)
  voiceTest.stop()
})

test('an error deactivates the test and reports once', () => {
  const h = harness()
  const { voiceTest, events } = h

  voiceTest.start()
  h.run.onError(Error('Speech worker exited: 1'))
  h.run.onError(Error('late'))
  h.run.onText('打开浏览器', true)
  assert.deepEqual(events.map((e) => e.value), [{ error: 'Speech worker exited: 1' }])
  assert.equal(voiceTest.active, false)
})

test('double start and double stop are no-ops', () => {
  let starts = 0
  const speech = { start() { starts++ }, stop() {} }
  const voiceTest = createVoiceTest({ speech, send: () => {}, getConfig: () => ({}) })
  voiceTest.start()
  voiceTest.start()
  assert.equal(starts, 1)
  voiceTest.stop()
  voiceTest.stop()
  assert.equal(voiceTest.active, false)
})
