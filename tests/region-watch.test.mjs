import test from 'node:test'
import assert from 'node:assert/strict'
import { watchRegion } from '../desktop/ocr.mjs'
import { Session } from '../src/session.mjs'

const command = '/watch Exported | Failed'
function frames(...values) {
  return {
    interval: 0,
    capture: async () => values.shift() ?? 'Waiting',
    scan: async (frame) => frame.split(',').map(text => ({ text })),
  }
}

test('ignores existing matches, static frames and unrelated text, then stops on the first new match', async () => {
  const opts = frames('Exported', 'Exported', 'Exported,Notify', 'Not Exported', 'EXPORTED', 'Failed')
  let reads = 0
  const scan = opts.scan
  opts.scan = frame => { reads++; return scan(frame) }
  assert.equal(await watchRegion(command, new AbortController().signal, opts), 'success')
  assert.equal(reads, 4)
  assert.equal(await opts.capture(), 'Failed')
})

test('failure wins ties and invalid keywords never start a capture', async () => {
  assert.equal(await watchRegion('/提醒 完成 | 失败', new AbortController().signal, frames('20%', '完 成,失败')), 'failure')
  for (const bad of ['/watch', '/watch a |', '/watch A | a', '/watch a | b | c'])
    await assert.rejects(watchRegion(bad, new AbortController().signal, {}), /watch/)
})

test('deadline interrupts a stalled read without reporting success', async () => {
  const opts = frames()
  opts.timeout = 15
  opts.scan = (_, signal) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason)))
  assert.equal(await watchRegion(command, new AbortController().signal, opts), 'timeout')
})

test('stop, scope reset and takeover discard even late results', async () => {
  for (const method of ['stop', 'forget', 'takeOver']) {
    const session = new Session({}, () => {})
    let active
    const late = Promise.withResolvers()
    const job = session.observeRegion(signal => { active = signal; return late.promise })
    await assert.rejects(session.observeRegion(() => {}), /停止/)
    session[method]()
    late.resolve('late')
    await job
    assert.equal(active.aborted, true)
    assert.equal(session.state.phase, 'idle')
    assert.equal(session.task, null)
  }
})
