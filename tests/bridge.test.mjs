import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import net from 'node:net'
import { readJson, startBridge } from '../desktop/bridge.mjs'
import { Session } from '../src/session.mjs'

const TOKEN = 'bridge-hardening-test-token-123456'
const AUTH = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }

test('readJson settles on aborted, premature close, and pre-aborted streams without leaking', async () => {
  // 1. Mid-body 'aborted' followed by 'error' (ECONNRESET) rejects cleanly without uncaught error.
  const abortedReq = new EventEmitter()
  abortedReq.complete = false
  const abortedPromise = readJson(abortedReq)
  abortedReq.emit('data', Buffer.from('{"actions":['))
  abortedReq.emit('aborted')
  abortedReq.emit('error', Object.assign(Error('aborted'), { code: 'ECONNRESET' }))
  abortedReq.emit('close')
  await assert.rejects(abortedPromise, (err) => err?.status === 400 && /aborted/i.test(err.message))
  assert.equal(abortedReq.listenerCount('data'), 0)
  assert.equal(abortedReq.listenerCount('end'), 0)
  assert.equal(abortedReq.listenerCount('aborted'), 0)
  assert.equal(abortedReq.listenerCount('close'), 0)

  // 2. Premature 'close' with !req.complete rejects cleanly even if 'aborted' never fires.
  const closedReq = new EventEmitter()
  closedReq.complete = false
  const closedPromise = readJson(closedReq)
  closedReq.emit('data', Buffer.from('{"partial":'))
  closedReq.emit('close')
  await assert.rejects(closedPromise, (err) => err?.status === 400 && /aborted/i.test(err.message))

  // 3. Already aborted or destroyed before readJson starts rejects immediately.
  const preAborted = new EventEmitter()
  preAborted.aborted = true
  preAborted.complete = false
  await assert.rejects(readJson(preAborted), (err) => err?.status === 400 && /aborted/i.test(err.message))

  const preDestroyed = new EventEmitter()
  preDestroyed.destroyed = true
  preDestroyed.complete = false
  await assert.rejects(readJson(preDestroyed), (err) => err?.status === 400 && /aborted/i.test(err.message))

  // 4. Empty stream resolves to {} (for /v1/stop compatibility).
  const emptyReq = new EventEmitter()
  emptyReq.complete = false
  const emptyPromise = readJson(emptyReq)
  emptyReq.complete = true
  emptyReq.emit('end')
  emptyReq.emit('close')
  assert.deepEqual(await emptyPromise, {})
})

test('bridge rejects non-plain-object JSON roots across endpoints while keeping empty /v1/stop working', async () => {
  const calls = []
  const bridge = await startBridge({
    port: 0,
    token: TOKEN,
    annotate: (a) => calls.push(['annotate', a]),
    act: (actions) => {
      calls.push(['act', actions])
      return { phase: 'idle' }
    },
    submit: (cmd) => {
      calls.push(['submit', cmd])
      return { phase: 'idle' }
    },
    stop: (opts) => calls.push(['stop', opts]),
  })

  try {
    const base = `http://127.0.0.1:${bridge.port}`
    for (const path of ['/v1/act', '/v1/annotate', '/v1/stop']) {
      for (const payload of ['null', '[]', '123', 'true', 'false', '"text"']) {
        const res = await fetch(`${base}${path}`, { method: 'POST', headers: AUTH, body: payload })
        assert.equal(res.status, 400, `${path} should reject ${payload} with 400`)
        assert.match((await res.json()).error, /JSON object/)
      }
    }
    assert.deepEqual(calls, [])

    // Empty body on /v1/stop still succeeds with clear: true.
    const emptyStop = await fetch(`${base}/v1/stop`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
    })
    assert.equal(emptyStop.status, 200)
    assert.deepEqual(await emptyStop.json(), { ok: true })
    assert.deepEqual(calls, [['stop', { clear: true }]])

    const keepStop = await fetch(`${base}/v1/stop`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ clear: false }),
    })
    assert.equal(keepStop.status, 200)
    assert.deepEqual(calls.at(-1), ['stop', { clear: false }])
  } finally {
    await bridge.close()
  }
})

test('bridge /v1/annotate rejects non-array body.actions instead of falling back to action or body', async () => {
  const marked = []
  const bridge = await startBridge({
    port: 0,
    token: TOKEN,
    annotate: (a) => marked.push(a),
  })

  try {
    const base = `http://127.0.0.1:${bridge.port}`
    const badPayloads = [
      { actions: null },
      { actions: null, action: { name: 'clear' } },
      { actions: 'mark', name: 'clear' },
      { actions: 123, action: { name: 'mark', x: 100, y: 100 } },
      { actions: false, name: 'clear' },
      { actions: { name: 'clear' } },
      { actions: { name: 'mark', x: 100, y: 100 }, action: { name: 'clear' } },
    ]
    for (const payload of badPayloads) {
      const res = await fetch(`${base}/v1/annotate`, {
        method: 'POST',
        headers: AUTH,
        body: JSON.stringify(payload),
      })
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(payload)}`)
      assert.match((await res.json()).error, /array/i)
    }
    assert.deepEqual(marked, [])

    // Valid forms remain accepted: actions array, single action property, and bare action object.
    for (const payload of [
      { actions: [{ name: 'mark', x: 100, y: 200 }] },
      { action: { name: 'clear' } },
      { name: 'clear' },
    ]) {
      const res = await fetch(`${base}/v1/annotate`, {
        method: 'POST',
        headers: AUTH,
        body: JSON.stringify(payload),
      })
      assert.equal(res.status, 200)
      assert.equal((await res.json()).count, 1)
    }
    assert.equal(marked.length, 3)
  } finally {
    await bridge.close()
  }
})

test('bridge returns 413 with Connection: close and closes oversized streams cleanly', { timeout: 5000 }, async () => {
  let called = 0
  const bridge = await startBridge({
    port: 0,
    token: TOKEN,
    act: () => {
      called++
      return { phase: 'idle' }
    },
    status: () => ({ ok: true }),
  })

  try {
    const base = `http://127.0.0.1:${bridge.port}`

    // 1. Oversized Content-Length request gets 413 + Connection: close.
    const bigRes = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ command: 'a'.repeat(70 * 1024) }),
    })
    assert.equal(bigRes.status, 413)
    assert.equal(bigRes.headers.get('connection')?.toLowerCase(), 'close')
    assert.match((await bigRes.json()).error, /too large/i)

    // 2. Oversized chunked stream (client never finishes writing) gets 413 + Connection: close and socket closes.
    const chunked = await new Promise((resolve, reject) => {
      const sock = net.connect(bridge.port, '127.0.0.1')
      let raw = ''
      let closed = false
      sock.on('data', (d) => {
        raw += d.toString('utf8')
      })
      sock.on('error', () => {})
      sock.on('close', () => {
        closed = true
        resolve({ raw, closed })
      })
      const chunk = 'x'.repeat(40 * 1024)
      const hex = chunk.length.toString(16)
      sock.write(
        `POST /v1/act HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${TOKEN}\r\nTransfer-Encoding: chunked\r\n\r\n`,
      )
      sock.write(`${hex}\r\n${chunk}\r\n`)
      sock.write(`${hex}\r\n${chunk}\r\n`)
      setTimeout(() => {
        if (!closed) {
          sock.destroy()
          reject(Error('Oversized chunked connection was not closed by bridge'))
        }
      }, 2000).unref()
    })
    assert.match(chunked.raw, /^HTTP\/1\.1 413 /)
    assert.match(chunked.raw, /\r\nconnection: close\r\n/i)
    assert.match(chunked.raw, /Request body too large/)
    assert.equal(chunked.closed, true)

    // 3. Abrupt TCP disconnect mid-body does not hang or break subsequent requests.
    await new Promise((resolve) => {
      const sock = net.connect(bridge.port, '127.0.0.1', () => {
        sock.write(
          `POST /v1/act HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${TOKEN}\r\nContent-Length: 200\r\n\r\n{"actions":[`,
        )
        setTimeout(() => {
          sock.destroy()
          resolve()
        }, 20)
      })
      sock.on('error', () => {})
    })

    // 4. Bridge remains healthy after oversized & aborted requests.
    const ok = await fetch(`${base}/v1/status`, { headers: { authorization: `Bearer ${TOKEN}` } })
    assert.equal(ok.status, 200)
    assert.equal(called, 0)
  } finally {
    await bridge.close()
  }
})

test('bridge act and submit only supersede speech after Session accepts the request', async () => {
  const performed = []
  let superseded = 0
  const session = new Session({ perform: async (a) => performed.push(a), plan: async () => [] }, () => {})
  session.config = { ...session.config, desktop: true, fastClicks: true, guide: true, localOcr: false }

  const bridge = await startBridge({
    port: 0,
    token: TOKEN,
    act: (actions, goal) => {
      session.submitActions(actions, goal, { onAccepted: () => superseded++ })
      return session.state
    },
    submit: (command) => {
      session.submitLocalCommand(command, { onAccepted: () => superseded++ })
      return session.state
    },
  })

  try {
    const base = `http://127.0.0.1:${bridge.port}`

    // Rejected by guide mode (actions)
    const guideAct = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ actions: [{ name: 'click', x: 100, y: 100 }] }),
    })
    assert.equal(guideAct.status, 400)
    assert.equal(superseded, 0)

    // A stale observation must not turn into an ordinary coordinate action.
    const stale = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ actions: [{ name: 'mark', observationId: 'old', x: 10, y: 20 }] }),
    })
    assert.equal(stale.status, 400)
    assert.equal(superseded, 0)
    assert.deepEqual(performed, [])

    // Rejected by action ordering (done not last)
    const badOrder = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ actions: [{ name: 'done', text: 'early' }, { name: 'mark', x: 50, y: 50 }] }),
    })
    assert.equal(badOrder.status, 400)
    assert.equal(superseded, 0)

    // Rejected by invalid local command syntax
    const badCmd = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ command: 'totally invalid gibberish command' }),
    })
    assert.equal(badCmd.status, 400)
    assert.equal(superseded, 0)

    // Rejected by localOcr disabled
    const noOcrCmd = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ command: 'circle "Save"' }),
    })
    assert.equal(noOcrCmd.status, 400)
    assert.equal(superseded, 0)

    // Rejected by guide mode (local command)
    const guideCmd = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ command: 'scroll down' }),
    })
    assert.equal(guideCmd.status, 400)
    assert.equal(superseded, 0)

    // Accepted visual action in guide mode DOES supersede speech once.
    const okAct = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ actions: [{ name: 'mark', x: 100, y: 200 }] }),
    })
    assert.equal(okAct.status, 200)
    assert.equal(superseded, 1)

    // Accepted local command in guide mode DOES supersede speech once.
    const okCmd = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ command: 'mark 300,400' }),
    })
    assert.equal(okCmd.status, 200)
    assert.equal(superseded, 2)
  } finally {
    await bridge.close()
  }
})
