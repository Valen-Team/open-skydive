import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createOcrReader } from '../desktop/ocr.mjs'
import { StalePlan } from '../src/planning-turn.mjs'

test('reuse only the latest identical frame in the same language until expiry or memory reset', async () => {
  const signal = new AbortController().signal
  let calls = 0
  const reader = createOcrReader(async () => [{ x: ++calls }], 1000)
  const scan = async (text, lang) => (await reader.scan(text, signal, lang))[0].x
  assert.equal(await scan('frame'), 1)
  assert.equal(await scan('frame'), 1)
  assert.equal(await scan('Frame'), 2)
  assert.equal(await scan('frame'), 3)
  assert.equal(await scan('frame', 'eng+chi_sim'), 4)
  reader.clear()
  assert.equal(await scan('frame', 'eng+chi_sim'), 5)
  const short = createOcrReader(async () => ++calls, 3)
  assert.equal(await short.scan('same', signal), 6)
  await delay(10)
  assert.equal(await short.scan('same', signal), 7)
})
test('aborted, failed and stale OCR reads never seed another task', async () => {
  const gate = Promise.withResolvers()
  const c = new AbortController()
  const valid = new AbortController().signal
  let runs = 0
  const reader = createOcrReader(async () => {
    runs++
    if (runs === 1) return gate.promise
    if (runs === 2) throw Error('bad read')
    return runs
  })
  const stale = reader.scan('a', valid)
  reader.clear()
  await assert.rejects(reader.scan('a', valid), /bad read/)
  assert.equal(await reader.scan('a', valid), 3)
  gate.resolve(1)
  await stale
  assert.equal(await reader.scan('a', valid), 3)
  c.abort()
  await assert.rejects(reader.scan('a', c.signal), { name: 'AbortError' })
})

test('concurrent calls for the same frame and language coalesce into a single run without listener leaks', async () => {
  const gate = Promise.withResolvers()
  const ac1 = new AbortController()
  const ac2 = new AbortController()
  let calls = 0
  const reader = createOcrReader(async () => {
    calls++
    return gate.promise
  }, 1000)

  const p1 = reader.scan('same-frame', ac1.signal)
  const p2 = reader.scan('same-frame', ac2.signal, 'eng')
  assert.equal(calls, 1)

  const expected = [{ text: 'Save', x: 100, y: 200, width: 40, height: 18 }]
  gate.resolve(expected)
  const [r1, r2] = await Promise.all([p1, p2])
  assert.equal(r1, expected)
  assert.equal(r2, expected)
  assert.equal(calls, 1)
  assert.equal(getEventListeners(ac1.signal, 'abort').length, 0)
  assert.equal(getEventListeners(ac2.signal, 'abort').length, 0)

  // Subsequent scan hits the populated cache instead of invoking read again.
  assert.equal(await reader.scan('same-frame', ac1.signal, 'eng'), expected)
  assert.equal(calls, 1)
})

test('concurrent calls on the same frame with different languages do not collide', async () => {
  const gates = { eng: Promise.withResolvers(), chi: Promise.withResolvers() }
  const seen = []
  const reader = createOcrReader(async (_image, _signal, lang) => {
    seen.push(lang)
    return gates[lang === 'eng' ? 'eng' : 'chi'].promise
  }, 1000)

  const s1 = new AbortController().signal
  const s2 = new AbortController().signal
  const s3 = new AbortController().signal
  const pEng1 = reader.scan('frame', s1, 'eng')
  const pChi = reader.scan('frame', s2, 'eng+chi_sim')
  const pEng2 = reader.scan('frame', s3, 'eng')
  assert.deepEqual(seen, ['eng', 'eng+chi_sim'])

  const engBoxes = [{ text: 'OK' }]
  const chiBoxes = [{ text: '确定' }]
  gates.eng.resolve(engBoxes)
  gates.chi.resolve(chiBoxes)

  assert.equal(await pEng1, engBoxes)
  assert.equal(await pEng2, engBoxes)
  assert.equal(await pChi, chiBoxes)
})

test('aborting one waiter rejects it immediately without aborting the shared run for other waiters', async () => {
  const gate = Promise.withResolvers()
  const acA = new AbortController()
  const acB = new AbortController()
  let innerSignal
  let calls = 0
  const reader = createOcrReader(async (_image, signal) => {
    calls++
    innerSignal = signal
    return gate.promise
  }, 1000)

  const pA = reader.scan('shared-frame', acA.signal)
  const pB = reader.scan('shared-frame', acB.signal)
  assert.equal(calls, 1)

  const stale = new StalePlan('focus')
  acA.abort(stale)
  await assert.rejects(pA, (err) => err === stale)
  assert.equal(innerSignal.aborted, false)
  assert.equal(getEventListeners(acA.signal, 'abort').length, 0)

  const expected = [{ text: 'Continue' }]
  gate.resolve(expected)
  assert.equal(await pB, expected)
  assert.equal(getEventListeners(acB.signal, 'abort').length, 0)

  // Shared run succeeded for Waiter B, so cache is seeded.
  assert.equal(await reader.scan('shared-frame', new AbortController().signal), expected)
  assert.equal(calls, 1)
})

test('aborting all waiters aborts the underlying run and allows a clean retry immediately', async () => {
  const firstGate = Promise.withResolvers()
  const signals = []
  let calls = 0
  const reader = createOcrReader(async (_image, signal) => {
    calls++
    signals.push(signal)
    if (calls === 1) return firstGate.promise
    return [{ text: 'Recovered' }]
  }, 1000)

  const acA = new AbortController()
  const acB = new AbortController()
  const pA = reader.scan('retry-frame', acA.signal)
  const pB = reader.scan('retry-frame', acB.signal)
  assert.equal(calls, 1)

  acA.abort()
  await assert.rejects(pA, { name: 'AbortError' })
  assert.equal(signals[0].aborted, false)

  const lastReason = new StalePlan('body')
  acB.abort(lastReason)
  await assert.rejects(pB, (err) => err === lastReason)
  assert.equal(signals[0].aborted, true)
  assert.equal(signals[0].reason, lastReason)
  assert.equal(getEventListeners(acA.signal, 'abort').length, 0)
  assert.equal(getEventListeners(acB.signal, 'abort').length, 0)

  // Retry immediately even before the abandoned first promise settles.
  const recovered = await reader.scan('retry-frame', new AbortController().signal)
  assert.deepEqual(recovered, [{ text: 'Recovered' }])
  assert.equal(calls, 2)

  // Late resolution of the aborted first run never overwrites the recovered cache entry.
  firstGate.resolve([{ text: 'Stale' }])
  await delay(0)
  assert.deepEqual(await reader.scan('retry-frame', new AbortController().signal), [{ text: 'Recovered' }])
  assert.equal(calls, 2)
})

test('pre-aborted signal rejects immediately without spawning a run or cancelling an in-flight scan', async () => {
  const gate = Promise.withResolvers()
  let innerSignal
  let calls = 0
  const reader = createOcrReader(async (_image, signal) => {
    calls++
    innerSignal = signal
    return gate.promise
  }, 1000)

  const preAborted = new AbortController()
  preAborted.abort()
  await assert.rejects(reader.scan('frame', preAborted.signal), { name: 'AbortError' })
  assert.equal(calls, 0)

  const liveAc = new AbortController()
  const inFlightScan = reader.scan('frame', liveAc.signal)
  assert.equal(calls, 1)

  // Pre-aborted caller for the same frame must not cancel or spawn.
  await assert.rejects(reader.scan('frame', preAborted.signal), { name: 'AbortError' })
  assert.equal(calls, 1)
  assert.equal(innerSignal.aborted, false)

  const expected = [{ text: 'Submit' }]
  gate.resolve(expected)
  assert.equal(await inFlightScan, expected)
})

test('shared failure rejects all waiters and clears in-flight state so the next call retries cleanly', async () => {
  const gate = Promise.withResolvers()
  let calls = 0
  const reader = createOcrReader(async () => {
    calls++
    if (calls === 1) return gate.promise
    return [{ text: 'OK' }]
  }, 1000)

  const acA = new AbortController()
  const acB = new AbortController()
  const pA = reader.scan('flaky-frame', acA.signal)
  const pB = reader.scan('flaky-frame', acB.signal)
  assert.equal(calls, 1)

  gate.reject(Error('ocr crash'))
  await assert.rejects(pA, /ocr crash/)
  await assert.rejects(pB, /ocr crash/)
  assert.equal(getEventListeners(acA.signal, 'abort').length, 0)
  assert.equal(getEventListeners(acB.signal, 'abort').length, 0)

  const retry = await reader.scan('flaky-frame', new AbortController().signal)
  assert.deepEqual(retry, [{ text: 'OK' }])
  assert.equal(calls, 2)
})
