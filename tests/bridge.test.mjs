import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import {
  createBridgeController,
  generateBridgeToken,
  readBridgeDiscovery,
  readJson,
  removeBridgeDiscovery,
  startBridge,
  verifyWindowsSddl,
  writeBridgeDiscovery,
} from '../desktop/bridge.mjs'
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

test('bridge discovery enforces 0700/0600 POSIX permissions, rejects symlinks and stale PIDs, and cleans up only matching instance', () => {
  const base = mkdtempSync(join(tmpdir(), 'skydive-bridge-disc-'))
  const env = { LOCALAPPDATA: base }
  try {
    const dir = join(base, 'mcp')
    const tokenA = generateBridgeToken()
    const tokenB = generateBridgeToken()
    assert.match(tokenA, /^[0-9a-f]{64}$/)
    assert.notEqual(tokenA, tokenB)

    const written = writeBridgeDiscovery({ dir, env, pid: process.pid, port: 41234, token: tokenA })
    assert.equal(written.port, 41234)
    if (process.platform !== 'win32') {
      assert.equal(lstatSync(dir).mode & 0o777, 0o700)
      assert.equal(lstatSync(written.file).mode & 0o777, 0o600)
    }

    const ok = readBridgeDiscovery({ dir, env })
    assert.equal(ok.ok, true)
    assert.equal(ok.port, 41234)
    assert.equal(ok.token, tokenA)
    assert.equal(ok.pid, process.pid)

    // Wrong token or wrong PID must never remove another instance's discovery file.
    assert.equal(removeBridgeDiscovery({ dir, pid: process.pid + 1, token: tokenA }), false)
    assert.equal(removeBridgeDiscovery({ dir, pid: process.pid, token: tokenB }), false)
    assert.equal(existsSync(written.file), true)

    if (process.platform !== 'win32') {
      // Broad file permissions (0644) must be rejected.
      chmodSync(written.file, 0o644)
      const broadFile = readBridgeDiscovery({ dir, env })
      assert.equal(broadFile.ok, false)
      assert.equal(broadFile.reason, 'insecure')
      chmodSync(written.file, 0o600)

      // Broad directory permissions (0755) must be rejected.
      chmodSync(dir, 0o755)
      const broadDir = readBridgeDiscovery({ dir, env })
      assert.equal(broadDir.ok, false)
      assert.equal(broadDir.reason, 'insecure')
      assert.throws(() => writeBridgeDiscovery({ dir, env, port: 41235, token: tokenB }), /SKYDIVE_MCP_PORT/)
      assert.equal(lstatSync(dir).mode & 0o777, 0o755)
      chmodSync(dir, 0o700)

      // Symlinked bridge.json must be rejected for both read and write.
      const realTarget = join(base, 'other.json')
      writeFileSync(realTarget, readFileSync(written.file), { mode: 0o600 })
      const symDir = join(base, 'sym-mcp')
      mkdirSync(symDir, { mode: 0o700 })
      symlinkSync(realTarget, join(symDir, 'bridge.json'))
      const symRead = readBridgeDiscovery({ dir: symDir })
      assert.equal(symRead.ok, false)
      assert.equal(symRead.reason, 'insecure')
      assert.throws(() => writeBridgeDiscovery({ dir: symDir, pid: process.pid, port: 41235, token: tokenB }))

      // Symlinked directory must be rejected.
      const linkDir = join(base, 'link-mcp')
      symlinkSync(dir, linkDir)
      assert.equal(readBridgeDiscovery({ dir: linkDir }).reason, 'insecure')
      assert.throws(() => writeBridgeDiscovery({ dir: linkDir, pid: process.pid, port: 41235, token: tokenB }))
    }

    // Stale PID is flagged as stale.
    const stale = readBridgeDiscovery({ dir, env, pidAlive: () => false })
    assert.equal(stale.ok, false)
    assert.equal(stale.reason, 'stale')

    // Matching PID + token deletes only this instance's file.
    assert.equal(removeBridgeDiscovery({ dir, pid: process.pid, token: tokenA }), true)
    assert.equal(existsSync(written.file), false)
    assert.equal(readBridgeDiscovery({ dir, env }).reason, 'missing')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('icacls descriptor parsing distinguishes a D: drive path from the DACL', () => {
  const sid = 'S-1-5-21-111111111-222222222-333333333-1001'
  const path = 'D:\\a\\_temp\\mcp'
  const dacl = `D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;${sid})`
  const saved = (descriptor) => `\uFEFF${path}\r\n${descriptor}\r\n`
  assert.equal(verifyWindowsSddl(saved(dacl), sid).ok, true)
  assert.equal(verifyWindowsSddl(saved(dacl + '(A;;FR;;;WD)'), sid).ok, false)
  assert.equal(verifyWindowsSddl(saved(''), sid).ok, false)
  assert.equal(verifyWindowsSddl(`${path}(A;;FA;;;${sid})\r\nD:P(A;;FA;;;BA)`, sid).ok, false)
})

test('the LA trustee must resolve to the exact current Windows identity', () => {
  const local = 'S-1-5-21-111111111-222222222-333333333-500'
  const other = 'S-1-5-21-111111111-222222222-444444444-500'
  const dacl = 'D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;LA)'
  assert.equal(verifyWindowsSddl(dacl, local, () => local).ok, true)
  assert.equal(verifyWindowsSddl(dacl, other, () => local).ok, false)
  const unresolved = verifyWindowsSddl(dacl, local, () => '')
  assert.equal(unresolved.ok, false)
  assert.match(unresolved.error, /could not resolve/i)
  assert.equal(verifyWindowsSddl(dacl + '(A;;FR;;;WD)', local, () => local).ok, false)
})

test('Windows SDDL verifier and Windows ACL discovery checks accept private user ACLs and reject broad ACLs', () => {
  const sid = 'S-1-5-21-111111111-222222222-333333333-1001'
  assert.equal(verifyWindowsSddl(`D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;${sid})`, sid).ok, true)
  assert.equal(verifyWindowsSddl(`D:P(A;;FA;;;${sid})(A;;FR;;;WD)`, sid).ok, false)
  assert.equal(verifyWindowsSddl(`D:P(A;;FA;;;${sid})(A;;FR;;;BU)`, sid).ok, false)
  assert.equal(verifyWindowsSddl('D:P(A;;FA;;;SY)(A;;FA;;;BA)', sid).ok, false)
  assert.equal(verifyWindowsSddl('NO_ACCESS_CONTROL', sid).ok, false)

  const base = mkdtempSync(join(tmpdir(), 'skydive-win-acl-'))
  try {
    const dir = join(base, 'mcp')
    const token = generateBridgeToken()
    let sddl = `D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${sid})`
    const restrictedDirs = []
    const mockAcl = {
      getCurrentUserSid: () => sid,
      restrict: (target, isDir) => {
        if (isDir) restrictedDirs.push(target)
      },
      readSddl: () => sddl,
    }
    const env = { LOCALAPPDATA: base }

    const written = writeBridgeDiscovery({
      dir,
      pid: process.pid,
      port: 49999,
      token,
      platform: 'win32',
      env,
      windowsAcl: mockAcl,
    })
    assert.equal(written.port, 49999)
    assert.equal(
      readBridgeDiscovery({ dir, platform: 'win32', env, windowsAcl: mockAcl }).ok,
      true,
    )

    // Broad ACL (Everyone / WD) fails read and refuses write.
    sddl = `D:P(A;;FA;;;${sid})(A;;FR;;;WD)`
    assert.equal(
      readBridgeDiscovery({ dir, platform: 'win32', env, windowsAcl: mockAcl }).reason,
      'insecure',
    )
    assert.throws(
      () =>
        writeBridgeDiscovery({
          dir,
          pid: process.pid,
          port: 49999,
          token,
          platform: 'win32',
          env,
          windowsAcl: mockAcl,
        }),
      /SKYDIVE_MCP_PORT/,
    )

    // A pre-existing directory must be checked without rewriting its ACL.
    assert.deepEqual(restrictedDirs, [dir])

    // Directory outside user private profile is rejected on Windows.
    sddl = `D:P(A;;FA;;;${sid})`
    assert.throws(
      () =>
        writeBridgeDiscovery({
          dir,
          pid: process.pid,
          port: 49999,
          token,
          platform: 'win32',
          env: { LOCALAPPDATA: 'C:\\Users\\SomeoneElse\\AppData\\Local' },
          windowsAcl: mockAcl,
        }),
      /SKYDIVE_MCP_PORT/,
    )
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('bridge close immediately revokes token and aborts in-flight requests', { timeout: 5000 }, async () => {
  const started = Promise.withResolvers()
  const aborted = Promise.withResolvers()
  const bridge = await startBridge({
    port: 0,
    token: TOKEN,
    observe: (signal) => {
      started.resolve()
      return new Promise((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            aborted.resolve(signal.reason)
            reject(signal.reason)
          },
          { once: true },
        )
      })
    },
  })

  const pending = fetch(`http://127.0.0.1:${bridge.port}/v1/observe`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  })
  await started.promise
  await bridge.close()
  const reason = await aborted.promise
  assert.match(String(reason?.message || reason), /Bridge stopped/)
  await pending.then(
    (res) => assert.equal(res.status, 401),
    () => {},
  )
})

test('createBridgeController defaults off, rotates tokens, keeps env priority, and never leaks token in status', async () => {
  const base = mkdtempSync(join(tmpdir(), 'skydive-bridge-ctrl-'))
  const env = { LOCALAPPDATA: base }
  const dir = join(base, 'mcp')
  const controller = createBridgeController({
    env,
    dir,
    handlers: {
      status: () => ({ desktop: true, guide: true, phase: 'idle' }),
      observe: async () => 'data:image/png;base64,AA==',
      annotate: () => {},
      act: () => ({ phase: 'idle' }),
      submit: () => ({ phase: 'idle' }),
      stop: () => {},
    },
  })
  try {
    // Default off, no bridge.json written.
    assert.deepEqual(controller.status(), {
      enabled: false,
      mode: 'off',
      port: null,
      startedAt: null,
      file: null,
    })
    assert.equal(readBridgeDiscovery({ dir, env }).reason, 'missing')

    // Enable discovery -> writes 0600 bridge.json, status has no token.
    const on1 = await controller.setDiscovery(true)
    assert.equal(on1.enabled, true)
    assert.equal(on1.mode, 'discovery')
    assert.ok(on1.port > 0)
    assert.equal('token' in on1, false)
    const rec1 = readBridgeDiscovery({ dir, env })
    assert.equal(rec1.ok, true)
    assert.equal(rec1.port, on1.port)
    assert.equal(JSON.stringify(on1).includes(rec1.token), false)

    // Disable -> revokes token and removes own bridge.json.
    const off = await controller.setDiscovery(false)
    assert.equal(off.enabled, false)
    assert.equal(off.mode, 'off')
    assert.equal(readBridgeDiscovery({ dir, env }).reason, 'missing')

    // Re-enable -> fresh token generated; old token rejected with 401.
    const on2 = await controller.setDiscovery(true)
    const rec2 = readBridgeDiscovery({ dir, env })
    assert.equal(rec2.ok, true)
    assert.notEqual(rec2.token, rec1.token)
    const oldTokRes = await fetch(`http://127.0.0.1:${on2.port}/v1/status`, {
      headers: { authorization: `Bearer ${rec1.token}` },
    })
    assert.equal(oldTokRes.status, 401)
    const newTokRes = await fetch(`http://127.0.0.1:${on2.port}/v1/status`, {
      headers: { authorization: `Bearer ${rec2.token}` },
    })
    assert.equal(newTokRes.status, 200)

    // If a newer instance overwrites bridge.json, closing the old controller must NOT delete the new file.
    const newerToken = generateBridgeToken()
    writeBridgeDiscovery({ dir, env, pid: process.pid + 1, port: 54321, token: newerToken })
    await controller.close()
    const remaining = readBridgeDiscovery({ dir, env, pidAlive: () => true })
    assert.equal(remaining.ok, true)
    assert.equal(remaining.token, newerToken)

    // Explicit env mode takes priority and refuses discovery toggle.
    const envController = createBridgeController({
      env: { SKYDIVE_MCP_PORT: '0', SKYDIVE_MCP_TOKEN: 'explicit-env-secret-token-123456' },
      dir: join(base, 'env-mcp'),
      handlers: { status: () => ({ desktop: false }) },
    })
    try {
      const envStatus = await envController.startFromEnv()
      assert.equal(envStatus.enabled, true)
      assert.equal(envStatus.mode, 'env')
      assert.equal(envStatus.file, null)
      assert.equal(readBridgeDiscovery({ dir: join(base, 'env-mcp') }).reason, 'missing')
      await assert.rejects(envController.setDiscovery(true), /SKYDIVE_MCP_PORT/)
    } finally {
      await envController.close()
    }
  } finally {
    await controller.close()
    rmSync(base, { recursive: true, force: true })
  }
})

test('removeBridgeDiscovery refuses symlinked parent dirs, disposeSync prevents mid-start orphan bridge.json, and revoke stops queued external MCP tasks', async () => {
  const base = mkdtempSync(join(tmpdir(), 'skydive-bridge-edge-'))
  const env = { LOCALAPPDATA: base }
  try {
    // 1. removeBridgeDiscovery must never follow a symlinked parent dir.
    if (process.platform !== 'win32') {
      const realDir = join(base, 'real-mcp')
      const linkDir = join(base, 'link-mcp')
      const tok = generateBridgeToken()
      const written = writeBridgeDiscovery({ dir: realDir, pid: process.pid, port: 43210, token: tok })
      symlinkSync(realDir, linkDir)
      assert.equal(removeBridgeDiscovery({ dir: linkDir, pid: process.pid, token: tok }), false)
      assert.equal(existsSync(written.file), true)
    }

    // 2. disposeSync() called while setDiscovery(true) is awaiting start() leaves no orphan server or bridge.json.
    const startGate = Promise.withResolvers()
    const started = Promise.withResolvers()
    let orphanClosed = false
    const raceDir = join(base, 'race-mcp')
    const raceCtrl = createBridgeController({
      env,
      dir: raceDir,
      start: async () => {
        started.resolve()
        await startGate.promise
        return {
          port: 44444,
          close: async () => {
            orphanClosed = true
          },
        }
      },
    })
    const pendingEnable = raceCtrl.setDiscovery(true)
    await started.promise
    raceCtrl.disposeSync()
    startGate.resolve()
    const afterRace = await pendingEnable
    assert.equal(afterRace.enabled, false)
    assert.equal(orphanClosed, true)
    assert.equal(readBridgeDiscovery({ dir: raceDir, env }).reason, 'missing')

    // 3. platform option is resolved before default dir in createBridgeController.
    const winSid = 'S-1-5-21-111111111-222222222-333333333-1001'
    const winRoot = join(base, 'win-local')
    const winCtrl = createBridgeController({
      env: { LOCALAPPDATA: winRoot },
      platform: 'win32',
      windowsAcl: {
        getCurrentUserSid: () => winSid,
        restrict: () => {},
        readSddl: () => `D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${winSid})`,
      },
      handlers: { status: () => ({ desktop: false }) },
    })
    try {
      const winStatus = await winCtrl.setDiscovery(true)
      assert.equal(winStatus.enabled, true)
      assert.ok(winStatus.file.includes('open-skydive'))
    } finally {
      await winCtrl.close()
      // A simulated Windows path is a single directory name on POSIX.
      if (process.platform !== 'win32') rmdirSync(win32.join(winRoot, 'open-skydive', 'mcp'))
    }

    // 4. Revoking discovery via setDiscovery(false) stops a queued external MCP Session task immediately.
    const performed = []
    let cleared = 0
    const session = new Session(
      {
        perform: async (a) => performed.push(a),
        plan: async () => [],
      },
      () => {},
    )
    session.config = { ...session.config, desktop: true, guide: false, fastClicks: false }
    const taskDir = join(base, 'task-mcp')
    const taskCtrl = createBridgeController({
      env,
      dir: taskDir,
      onRevoke: () => {
        if (session.task?.external && !session.task.navigation) {
          session.stop()
          cleared++
        }
      },
      handlers: {
        act: (actions, goal) => {
          session.submitActions(actions, goal)
          return session.state
        },
      },
    })
    try {
      const on = await taskCtrl.setDiscovery(true)
      const rec = readBridgeDiscovery({ dir: taskDir, env })
      const res = await fetch(`http://127.0.0.1:${on.port}/v1/act`, {
        method: 'POST',
        headers: { authorization: `Bearer ${rec.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ actions: [{ name: 'click', x: 100, y: 100 }] }),
      })
      assert.equal(res.status, 200)
      assert.equal(session.task?.external, true)
      assert.equal(session.state.phase, 'review')

      await taskCtrl.setDiscovery(false)
      assert.equal(session.task, null)
      assert.equal(session.state.phase, 'idle')
      assert.equal(cleared, 1)
      assert.deepEqual(performed, [])
    } finally {
      await taskCtrl.close()
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
