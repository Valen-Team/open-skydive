import assert from 'node:assert/strict'
import test from 'node:test'
import { Speech } from '../desktop/speech.mjs'

// Simulate a streaming transducer that needs future samples before it
// exposes an endpoint. Real microphone packets are always exactly 10 ms.
function fixture({ candidate = 'Click Sunset', final = 'Click Sunset', fast = true, enabled = true } = {}) {
  const streams = []
  const events = []
  const decoder = {
    createStream() {
      const stream = {
        queued: [],
        padded: false,
        acceptWaveform({ sampleRate, samples }) {
          assert.equal(sampleRate, 16000)
          if (samples.length > 16000) {
            this.padded = true
            const text = this === streams[0] ? final : candidate
            this.queued.push({ text }, { text }, { text, end: true })
          } else if (samples[0] > 0 && !this.current) this.queued.push({ text: 'Click' })
        },
      }
      streams.push(stream)
      return stream
    },
    isReady: (stream) => stream.queued.length > 0,
    decode: (stream) => (stream.current = stream.queued.shift()),
    getResult: (stream) => stream.current,
    isEndpoint: (stream) => !!stream.current.end,
  }
  const speech = Object.assign(Object.create(Speech.prototype), {
    recognizer: decoder,
    fast,
    onText(text, final) {
      events.push([text, final])
    },
  })
  speech.reset()
  speech.setLookahead(enabled)
  const feed = (ms, voiced = false) => {
    for (let n = 0; n < ms; n += 10) speech.push(new Float32Array(160).fill(voiced ? 0.1 : 0))
  }
  return { streams, events, feed, speech }
}

test('a disposable decoder stream may suggest a target but only the primary can finalize after real quiet', () => {
  const { streams, events, feed } = fixture()
  feed(360, true)
  feed(170)
  assert.deepEqual(events, [['Click', false]])
  feed(10)
  assert.equal(streams[1].padded, true)
  assert.deepEqual(events.at(-1), ['Click Sunset', false])
  feed(1010)
  assert.equal(streams[0].padded, false)
  assert.ok(events.every((e) => !e[1]))
  feed(10)
  assert.equal(streams[0].padded, true)
  assert.deepEqual(events.at(-1), ['Click Sunset', true])
  assert.equal(events.filter((e) => e[1]).length, 1)
})

test('a mismatched native ASR final always wins over the early hypothesis', () => {
  const { feed, events } = fixture({ final: 'Click Forest' })
  feed(300, true)
  feed(1220)
  assert.deepEqual(events.slice(-2), [
    ['Click Forest', false],
    ['Click Forest', true],
  ])
  assert.deepEqual(
    events.filter((e) => e[1]),
    [['Click Forest', true]],
  )
})

test('continued speech retracts a target immediately and leaves the real stream unpadded', () => {
  const { feed, events, streams } = fixture()
  feed(320, true)
  feed(240)
  assert.equal(events.at(-1)[0], 'Click Sunset')
  feed(10, true)
  assert.deepEqual(events.at(-1), ['Click', false])
  feed(500)
  assert.equal(streams[0].padded, false)
  assert.ok(events.every((e) => !e[1]))
})

test('ordinary settings, short noise, long requests and arbitrary or conditional labels get no early final', () => {
  for (const [options, ms] of [
    [{ fast: false }, 400],
    [{ enabled: false }, 400],
    [{}, 100],
    [{}, 2700],
    [{ candidate: 'Click New folder' }, 400],
    [{ candidate: 'Click Help if available' }, 400],
    [{ candidate: 'Circle Save' }, 400],
  ]) {
    const { feed, events, streams } = fixture(options)
    feed(ms, true)
    feed(450)
    assert.deepEqual(events, [['Click', false]])
    assert.equal(streams[0].padded, false)
    if (options.enabled === false || options.fast === false) assert.equal(streams.length, 1)
  }
})

test('reset drops the hint and starts a new primary without committing buffered words', () => {
  const { feed, events, speech } = fixture()
  feed(600, true)
  feed(240)
  speech.reset()
  feed(460)
  assert.ok(events.every((e) => !e[1]))
  assert.equal(speech.last, '')
})
