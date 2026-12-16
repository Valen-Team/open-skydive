import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { SpeechTurns } from '../desktop/duplex.mjs'

function setup() {
  const events = []
  const turns = new SpeechTurns({
    preview: { partial: (text) => events.push(text), cancel: () => events.push('clear') },
    takeover: () => events.push('takeover'),
    transcript: () => {},
    submit: (text) => events.push('submit ' + text),
    stop: () => events.push('stop'),
    timing: () => {},
  })
  return { events, turns }
}

test('a revised command owns preview and commit, including a late withdrawal', () => {
  const { turns, events } = setup()
  const old = turns.begin()
  turns.partial('click no', old)
  const current = turns.begin()
  turns.partial('click yes', current)
  turns.finish(old, 'no')
  turns.finish(current, 'yes')
  turns.finish(current, 'yes')
  turns.partial('stale', current)
  turns.cancel(old)
  turns.cancel(current)
  turns.cancel(current)
  assert.deepEqual(events, [
    'takeover',
    'click no',
    'clear',
    'takeover',
    'click yes',
    'clear',
    'submit yes',
    'clear',
    'stop',
  ])
})

test('stop or manual takeover invalidates both buffered and committed speech', () => {
  const { turns, events } = setup()
  const old = turns.begin()
  turns.reset()
  turns.finish(old, 'late voice')
  const next = turns.begin()
  turns.finish(next, 'ok')
  turns.reset()
  turns.cancel(next)
  assert.deepEqual(events, ['takeover', 'clear', 'takeover', 'clear', 'submit ok', 'clear'])
})

test('10 ms audio packets preserve every sample across audio render quanta', () => {
  const script = readFileSync(new URL('../ui/audio-worklet.js', import.meta.url), 'utf8')
  for (const sampleRate of [16000, 24000]) {
    let worklet
    const packets = []
    runInNewContext(script, {
      AudioWorkletProcessor: class {},
      sampleRate,
      registerProcessor: (_, Processor) => {
        worklet = new Processor()
      },
    })
    worklet.port = { postMessage: (chunk) => packets.push([...chunk]) }
    const input = Float32Array.from({ length: sampleRate / 5 }, (_, i) => i)
    for (let i = 0; i < input.length; i += 128) worklet.process([[input.subarray(i, i + 128)]])
    assert.equal(packets.length, 20)
    assert.ok(packets.every((packet) => packet.length === sampleRate / 100))
    assert.deepEqual(packets.flat(), [...input])
  }
})

test('empty or whitespace transcripts never trigger takeover or submit empty commands', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = []
  const turns = new SpeechTurns({
    preview: { partial: (text) => events.push('preview ' + text), cancel: () => events.push('clear') },
    takeover: () => events.push('takeover'),
    transcript: (text, final) => events.push(['transcript', text, final]),
    submit: (text) => events.push('submit ' + text),
    stop: () => events.push('stop'),
    timing: () => {},
    prepare: () => ({ partial: () => {}, cancel: () => {}, seal: () => {} }),
  })
  for (const [text, final] of [
    [null, false],
    ['', false],
    ['   ', true],
  ]) {
    turns.local(text, final)
  }
  assert.deepEqual(events, [])

  // An empty final packet while waiting on an unfinished prefix must not flush a dangling verb.
  turns.local('Click', false)
  turns.local('Click', true)
  turns.local('   ', true)
  assert.equal(
    events.some((e) => typeof e === 'string' && e.startsWith('submit')),
    false,
  )
  turns.local('Save', true)
  assert.equal(events.at(-1), 'submit Click Save')
})
