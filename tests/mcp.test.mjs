import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import manifest from '../package.json' with { type: 'json' }
import { createBridgeController, readBridgeDiscovery, startBridge } from '../desktop/bridge.mjs'
import {
  captureNative,
  createBridgeClient,
  createMcpServer,
  formatClientConfig,
  getMcpStatus,
  runCli,
  SUPPORTED_CLIENTS,
  TOOLS,
} from '../desktop/mcp.mjs'
import { askValen, decisionsUrl, locateWithValen } from '../desktop/valen-decision.mjs'
import { Session } from '../src/session.mjs'

const SAMPLE_IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test('Valen-Decision client builds /v1/decisions URLs and maps bbox to 0..1000 coordinates', async () => {
  assert.equal(decisionsUrl('https://api.valen-team.workers.dev'), 'https://api.valen-team.workers.dev/v1/decisions')
  assert.equal(decisionsUrl('http://127.0.0.1:8000/v1/'), 'http://127.0.0.1:8000/v1/decisions')
  assert.throws(() => decisionsUrl('https://user:pass@example.com'))

  let seen
  const fetcher = async (url, init) => {
    seen = { url, headers: init.headers, body: JSON.parse(init.body) }
    return {
      ok: true,
      json: async () => ({
        model: 'valen-2b',
        answers: [
          { name: 'target', type: 'bbox', bbox: [0.25, 0.4, 0.55, 0.6], point: [0.4, 0.5], confidence: 0.93 },
        ],
      }),
    }
  }
  const located = await locateWithValen({ image: SAMPLE_IMG, target: 'Save button', fetcher })
  assert.equal(seen.url, 'https://api.valen-team.workers.dev/v1/decisions')
  assert.equal(seen.headers.authorization, undefined)
  assert.equal(seen.body.input[0].content[0].type, 'input_image')
  assert.deepEqual(
    { x: located.x, y: located.y, width: located.width, height: located.height, confidence: located.confidence },
    { x: 400, y: 500, width: 300, height: 200, confidence: 0.93 },
  )

  const multi = await askValen({
    text: 'Dialog says Delete 3 files?',
    questions: [{ name: 'risky', type: 'predicate', instructions: 'This action is destructive.' }],
    apiKey: 'secret-key',
    fetcher: async (url, init) => {
      assert.equal(init.headers.authorization, 'Bearer secret-key')
      return {
        ok: true,
        json: async () => ({ model: 'valen-2b', answers: [{ name: 'risky', type: 'predicate', probability: 0.99 }] }),
      }
    },
  })
  assert.equal(multi.answers[0].probability, 0.99)
})

test('MCP server handles initialize, tools/list, observe, locate, decide and safe dry-run act/annotate', async () => {
  const server = createMcpServer({
    capture: async () => SAMPLE_IMG,
    ocr: {
      scan: async () => [{ text: 'Save', x: 320, y: 410, width: 60, height: 24 }],
      clear() {},
    },
    bridge: null,
    valen: {
      locate: async ({ target }) => ({
        model: 'valen-2b',
        x: 500,
        y: 250,
        width: 80,
        height: 40,
        bbox: [0.46, 0.23, 0.54, 0.27],
        point: [0.5, 0.25],
        confidence: 0.91,
        target,
      }),
      ask: async ({ questions }) => ({
        model: 'valen-2b',
        answers: questions.map((q) => ({ name: q.name, type: q.type, probability: 0.87 })),
      }),
    },
  })

  const init = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  assert.equal(init.result.serverInfo.name, 'open-skydive')
  assert.equal(init.result.serverInfo.version, manifest.version)
  assert.equal(await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null)

  const listed = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  assert.equal(listed.result.tools.length, TOOLS.length)

  const obs = await server.handleMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'skydive_observe', arguments: { include_ocr: true } },
  })
  assert.equal(obs.result.content[0].type, 'image')
  assert.equal(JSON.parse(obs.result.content[1].text).ocr[0].text, 'Save')

  const loc = await server.handleMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'skydive_locate', arguments: { target: 'Settings gear', annotate: true } },
  })
  const locData = JSON.parse(loc.result.content[0].text)
  assert.equal(locData.x, 500)
  assert.equal(locData.annotated, false)
  assert.equal(locData.annotation.name, 'mark')

  const dec = await server.handleMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'skydive_decide',
      arguments: { questions: [{ name: 'done', type: 'predicate', instructions: 'Modal is closed.' }] },
    },
  })
  assert.equal(JSON.parse(dec.result.content[0].text).answers[0].probability, 0.87)

  const badAnn = await server.handleMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'skydive_annotate', arguments: { actions: [{ name: 'click', x: 100, y: 100 }] } },
  })
  assert.equal(badAnn.result.isError, true)

  const badAnnWait = await server.handleMessage({
    jsonrpc: '2.0',
    id: 61,
    method: 'tools/call',
    params: { name: 'skydive_annotate', arguments: { actions: [{ name: 'wait', ms: 100 }] } },
  })
  assert.equal(badAnnWait.result.isError, true)

  const unknownTool = await server.handleMessage({
    jsonrpc: '2.0',
    id: 62,
    method: 'tools/call',
    params: { name: 'no_such_tool', arguments: {} },
  })
  assert.equal(unknownTool.error.code, -32602)

  // IPv6 loopback URLs must be accepted by createBridgeClient
  assert.ok(createBridgeClient({ url: 'http://[::1]:8766', token: 'abc' }))
  assert.throws(() => createBridgeClient({ url: 'http://example.com:8766', token: 'abc' }))
  assert.throws(() => createBridgeClient({ url: 'http://127.0.0.1:8766', token: '   ' }), /token is required/i)

  const badImgUrl = await server.handleMessage({
    jsonrpc: '2.0',
    id: 63,
    method: 'tools/call',
    params: { name: 'skydive_observe', arguments: { image_url: 'data:image/svg+xml;base64,AAAA' } },
  })
  assert.equal(badImgUrl.result.isError, true)

  const badImgPath = await server.handleMessage({
    jsonrpc: '2.0',
    id: 64,
    method: 'tools/call',
    params: { name: 'skydive_observe', arguments: { image_path: 123 } },
  })
  assert.equal(badImgPath.result.isError, true)
  assert.match(badImgPath.result.content[0].text, /non-empty string/)

  // An explicit invalid input must never silently fall back to a desktop capture.
  for (const input of [{ image_path: '' }, { image_url: '' }, { image_path: null }])
    await assert.rejects(server.runTool('skydive_observe', input), /non-empty string|base64/)

  const bothActArgs = await server.handleMessage({
    jsonrpc: '2.0',
    id: 65,
    method: 'tools/call',
    params: { name: 'skydive_act', arguments: { actions: [{ name: 'scroll', dy: 20 }], command: 'scroll down' } },
  })
  assert.equal(bothActArgs.result.isError, true)
  assert.match(bothActArgs.result.content[0].text, /not both/)

  const dryAct = await server.handleMessage({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'skydive_act', arguments: { command: 'scroll down' } },
  })
  const dryData = JSON.parse(dryAct.result.content[0].text)
  assert.equal(dryData.mode, 'dry-run')
  assert.equal(dryData.actions[0].name, 'scroll')

  const liveNoBridge = await server.handleMessage({
    jsonrpc: '2.0',
    id: 8,
    method: 'tools/call',
    params: { name: 'skydive_act', arguments: { command: 'scroll down', live: true } },
  })
  assert.equal(liveNoBridge.result.isError, true)
})

test('MCP guard rejects non-boolean switches before capture or dispatch', async () => {
  const calls = []
  const record = async () => calls.push('called')
  const server = createMcpServer({
    capture: record,
    bridge: { observe: record, act: record, submit: record, stop: record },
    valen: { ask: record, locate: record },
  })
  for (const [name, args] of [
    ['skydive_act', { command: 'scroll down', live: 'false' }],
    ['skydive_act', { actions: [{ name: 'scroll', dy: 20 }], live: 1 }],
    ['skydive_decide', { text: 'Draft', include_screen: 'false' }],
    ['skydive_locate', { target: 'Save', annotate: 'true' }],
    ['skydive_observe', { include_ocr: null }],
    ['skydive_stop', { clear: 0 }],
  ]) {
    await assert.rejects(server.runTool(name, args), /must be a boolean/)
  }
  for (const live of [false, undefined]) {
    const reply = await server.runTool('skydive_act', { command: 'scroll down', live })
    assert.equal(JSON.parse(reply.content[0].text).mode, 'dry-run')
  }
  assert.deepEqual(calls, [])
  const standalone = createMcpServer({ bridge: null, capture: record })
  const stop = await standalone.runTool('skydive_stop')
  assert.deepEqual(JSON.parse(stop.content[0].text), { mode: 'dry-run', stopped: false })
})

test('MCP guard keeps text-only decisions off screen and prefers supplied images', async () => {
  let captures = 0
  const images = []
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      captures++
      return SAMPLE_IMG
    },
    valen: { ask: async ({ image }) => images.push(image) },
  })
  const decide = (args) => server.runTool('skydive_decide', { questions: [{ type: 'predicate' }], ...args })
  await decide({ text: 'Draft' })
  await decide({ text: 'Draft', include_screen: true })
  await decide({})
  await decide({ text: 'Draft', include_screen: false, image_url: SAMPLE_IMG })
  assert.equal(captures, 2)
  assert.deepEqual(images, [undefined, SAMPLE_IMG, SAMPLE_IMG, SAMPLE_IMG])
})

test('MCP guard stops queued work and late annotations without blocking new calls', { timeout: 3000 }, async () => {
  const started = Promise.withResolvers()
  const late = Promise.withResolvers()
  const events = []
  const server = createMcpServer({
    bridge: {
      observe: async () => SAMPLE_IMG,
      annotate: async () => events.push('annotation'),
      submit: async (cmd) => events.push(cmd),
      stop: async () => events.push('stop'),
    },
    valen: {
      locate: async () => {
        started.resolve()
        return late.promise // Deliberately ignore cancellation.
      },
    },
  })
  const input = new PassThrough()
  const output = new PassThrough()
  const replies = new Map()
  output.on('data', (chunk) => {
    const { id, result } = JSON.parse(chunk.toString())
    replies.get(id).resolve(result)
  })
  const rl = server.startStdio(input, output)
  const call = (id, name, args = {}) => {
    const reply = Promise.withResolvers()
    replies.set(id, reply)
    const params = { name, arguments: args }
    input.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }) + '\n')
    return reply.promise
  }
  try {
    const mark = call(1, 'skydive_locate', { target: 'Save', annotate: true })
    await started.promise
    const queued = call(2, 'skydive_act', { command: 'scroll down', live: true })
    const stop = await call(3, 'skydive_stop')
    assert.equal(JSON.parse(stop.content[0].text).stopped, true)
    const fresh = await call(4, 'skydive_act', { command: 'scroll up', live: true })
    assert.equal(JSON.parse(fresh.content[0].text).mode, 'live')
    late.resolve({ x: 10, y: 10, width: 30, height: 30 })
    for (const result of await Promise.all([mark, queued])) {
      assert.equal(result.isError, true)
      assert.match(result.content[0].text, /Cancelled by skydive_stop/)
    }
    assert.deepEqual(events, ['stop', 'scroll up'])
  } finally {
    rl.close()
  }
})

test('Loopback bridge enforces Bearer auth and routes annotate/act/submit/stop through Session', async () => {
  const marked = []
  const performed = []
  const submitted = []
  const session = new Session(
    {
      perform: async (a) => performed.push(a),
      plan: async () => [],
    },
    () => {},
  )
  session.config = { ...session.config, desktop: true, fastClicks: true }

  assert.throws(() =>
    session.submitActions([
      { name: 'done', text: 'early' },
      { name: 'click', x: 10, y: 10 },
    ]),
  )

  // External batches must never replay stale coordinates after user takeover + resume.
  let hold
  const slowSession = new Session(
    {
      perform: async (a, _cfg, signal) => {
        if (a.name === 'move') await new Promise((r, j) => {
          hold = r
          signal.addEventListener('abort', () => j(signal.reason), { once: true })
        })
      },
      plan: async () => [],
    },
    () => {},
  )
  slowSession.config = { ...slowSession.config, desktop: true, fastClicks: true }
  const run = slowSession.submitActions([
    { name: 'move', x: 100, y: 100 },
    { name: 'click', x: 100, y: 100 },
  ])
  slowSession.takeOver()
  slowSession.resume()
  assert.equal(slowSession.state.phase, 'idle')
  await run

  const token = 'test-bridge-secret-token-123456'
  const bridge = await startBridge({
    port: 0,
    token,
    status: () => ({ desktop: true, phase: session.state.phase }),
    observe: async () => SAMPLE_IMG,
    annotate: (a) => marked.push(a),
    act: (actions, goal) => {
      session.submitActions(actions, goal)
      return session.state
    },
    submit: (command) => {
      submitted.push(command)
      return session.state
    },
    stop: ({ clear }) => {
      session.stop()
      if (clear) marked.push({ name: 'clear' })
    },
  })

  try {
    const base = `http://127.0.0.1:${bridge.port}`
    const unauth = await fetch(`${base}/v1/status`)
    assert.equal(unauth.status, 401)
    const wrong = await fetch(`${base}/v1/status`, { headers: { authorization: 'Bearer wrong' } })
    assert.equal(wrong.status, 401)
    for (const payload of ['null', '[]', '"text"']) {
      const badBody = await fetch(`${base}/v1/act`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: payload,
      })
      assert.equal(badBody.status, 400)
      assert.match((await badBody.json()).error, /JSON object/)
    }

    const ambiguous = await fetch(`${base}/v1/act`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ actions: [{ name: 'scroll', dy: 20 }], command: 'scroll down' }),
    })
    assert.equal(ambiguous.status, 400)
    assert.deepEqual(submitted, [])

    const client = createBridgeClient({ url: base, token })
    const server = createMcpServer({
      bridge: client,
      valen: {
        locate: async () => ({
          model: 'valen-2b',
          x: 200,
          y: 300,
          width: 60,
          height: 30,
          bbox: [0.17, 0.285, 0.23, 0.315],
          point: [0.2, 0.3],
          confidence: 0.95,
        }),
        ask: async () => ({ model: 'valen-2b', answers: [] }),
      },
    })

    const loc = await server.runTool('skydive_locate', { target: 'Play\nicon', annotate: true })
    assert.equal(JSON.parse(loc.content[0].text).annotated, true)
    assert.equal(marked.length, 1)
    assert.equal(marked[0].name, 'mark')
    assert.equal(marked[0].label, 'Play icon')

    const cmdAct = await server.runTool('skydive_act', { command: 'click "Save"', live: true })
    assert.equal(JSON.parse(cmdAct.content[0].text).command, 'click "Save"')
    assert.deepEqual(submitted, ['click "Save"'])

    const act = await server.runTool('skydive_act', {
      actions: [{ name: 'click', x: 200, y: 300 }],
      live: true,
    })
    assert.equal(JSON.parse(act.content[0].text).mode, 'live')
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(performed.length, 1)
    assert.equal(performed[0].name, 'click')

    await server.runTool('skydive_stop', { clear: true })
    assert.equal(marked.at(-1).name, 'clear')
  } finally {
    await bridge.close()
  }
})

test('MCP stdio transport parses newline-delimited JSON-RPC frames cleanly', async () => {
  const input = new PassThrough()
  const output = new PassThrough()
  const lines = []
  output.on('data', (chunk) => lines.push(chunk.toString('utf8')))

  const server = createMcpServer({ capture: async () => SAMPLE_IMG, bridge: null })
  const rl = server.startStdio(input, output)
  input.write(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' }) + '\n')
  input.write('not-json\n')
  input.end()

  await new Promise((r) => rl.once('close', () => setTimeout(r, 20)))
  const replies = lines
    .join('')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  assert.deepEqual(
    replies.find((r) => r.id === 10),
    { jsonrpc: '2.0', id: 10, result: {} },
  )
  assert.equal(replies.find((r) => r.id === null)?.error?.code, -32700)
})

test('captureNative enables Per-Monitor-V2 DPI awareness, windowsHide, escaping and readFile abort on Windows', async () => {
  const ac = new AbortController()
  const file = "C:\\Users\\O'Brien\\AppData\\Local\\Temp\\open-skydive-mcp-test.jpg"
  const calls = {}
  const removed = []
  const data = await captureNative(ac.signal, {
    platform: 'win32',
    file,
    exec: async (cmd, args, opts) => {
      calls.exec = { cmd, args, opts }
    },
    read: async (target, opts) => {
      calls.read = { target, opts }
      return Buffer.from('jpeg-bytes')
    },
    remove: async (target) => {
      removed.push(target)
    },
  })

  assert.equal(calls.exec.cmd, 'powershell')
  assert.deepEqual(calls.exec.args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command'])
  assert.equal(calls.exec.opts.windowsHide, true)
  assert.equal(calls.exec.opts.signal, ac.signal)
  assert.equal(calls.exec.opts.timeout, 10000)

  const ps = calls.exec.args[3]
  const dpiDefIdx = ps.indexOf('SetProcessDpiAwarenessContext((IntPtr)(-4))')
  const dpiFallbackIdx = ps.indexOf('SetProcessDPIAware()', dpiDefIdx)
  const dpiEnableIdx = ps.indexOf('[SkyDpi]::Enable();')
  const formsIdx = ps.indexOf('Add-Type -AssemblyName System.Windows.Forms,System.Drawing;')
  const boundsIdx = ps.indexOf('[System.Windows.Forms.Screen]::PrimaryScreen.Bounds')
  assert.ok(dpiDefIdx >= 0, 'expected Per-Monitor-V2 DPI P/Invoke')
  assert.ok(dpiFallbackIdx > dpiDefIdx, 'expected SetProcessDPIAware fallback')
  assert.ok(dpiEnableIdx > dpiFallbackIdx, 'expected DPI shim to be enabled after Add-Type')
  assert.ok(dpiEnableIdx < formsIdx && formsIdx < boundsIdx, 'expected DPI awareness before WinForms Screen bounds')
  assert.ok(
    ps.includes("$bmp.Save('C:\\Users\\O''Brien\\AppData\\Local\\Temp\\open-skydive-mcp-test.jpg',[System.Drawing.Imaging.ImageFormat]::Jpeg);"),
    'expected single quotes in temp path to be escaped',
  )

  assert.equal(calls.read.target, file)
  assert.equal(calls.read.opts.signal, ac.signal)
  assert.equal(data, `data:image/jpeg;base64,${Buffer.from('jpeg-bytes').toString('base64')}`)
  assert.deepEqual(removed, [file])
})

test('captureNative forwards abort signal to readFile and always cleans up temp file on error or abort', async () => {
  const file = 'C:\\Temp\\cap-cleanup.jpg'

  // Exec failure cleans up temp file without reading.
  const removedOnExecErr = []
  let readCalled = false
  await assert.rejects(
    captureNative(undefined, {
      platform: 'win32',
      file,
      exec: async () => {
        throw Error('powershell failed')
      },
      read: async () => {
        readCalled = true
        return Buffer.alloc(0)
      },
      remove: async (target) => {
        removedOnExecErr.push(target)
      },
    }),
    /powershell failed/,
  )
  assert.equal(readCalled, false)
  assert.deepEqual(removedOnExecErr, [file])

  // Abort during readFile rejects cleanly and still removes temp file.
  const ac = new AbortController()
  const removedOnAbort = []
  await assert.rejects(
    captureNative(ac.signal, {
      platform: 'win32',
      file,
      exec: async () => {
        ac.abort(Error('cancelled during capture'))
      },
      read: async (_target, opts) => {
        opts.signal.throwIfAborted()
        return Buffer.alloc(0)
      },
      remove: async (target) => {
        removedOnAbort.push(target)
      },
    }),
    /cancelled during capture/,
  )
  assert.deepEqual(removedOnAbort, [file])

  // Non-Windows file-based paths (darwin, linux scrot fallback) also forward signal to readFile and clean up.
  for (const [platform, execFn] of [
    ['darwin', async () => {}],
    [
      'linux',
      async (cmd) => {
        if (cmd === 'import') throw Error('import missing')
      },
    ],
  ]) {
    const sig = new AbortController().signal
    let seenSignal
    const cleaned = []
    await captureNative(sig, {
      platform,
      file: '/tmp/cap.jpg',
      exec: execFn,
      read: async (_target, opts) => {
        seenSignal = opts.signal
        return Buffer.from('ok')
      },
      remove: async (target) => {
        cleaned.push(target)
      },
    })
    assert.equal(seenSignal, sig)
    assert.deepEqual(cleaned, ['/tmp/cap.jpg'])
  }
})

test('skydive_verify reports failed, verified, and uncertain outcomes without repeating desktop actions', async () => {
  let fixed = false
  const bridgeCalls = []
  const server = createMcpServer({
    bridge: {
      observe: async () => {
        bridgeCalls.push('observe')
        return SAMPLE_IMG
      },
      act: async () => {
        bridgeCalls.push('act')
        throw Error('should never act during verify')
      },
      submit: async () => {
        bridgeCalls.push('submit')
        throw Error('should never submit during verify')
      },
      annotate: async () => {
        bridgeCalls.push('annotate')
        throw Error('should never annotate during verify')
      },
      stop: async () => {
        bridgeCalls.push('stop')
      },
    },
    ocr: {
      scan: async () =>
        fixed
          ? [
              { text: 'Filter: Active', x: 140, y: 80, width: 120, height: 24 },
              { text: 'Task A · Active', x: 240, y: 180, width: 180, height: 24 },
            ]
          : [
              { text: 'Filter: Active', x: 140, y: 80, width: 120, height: 24 },
              { text: 'Task A · Draft', x: 240, y: 180, width: 180, height: 24 },
              { text: 'Task B · Archived', x: 240, y: 220, width: 180, height: 24 },
            ],
      clear() {},
    },
    valen: {
      ask: async ({ text, questions }) => {
        const evidence = JSON.parse(text)
        const rows = evidence.ocr.map((item) => item.text).join(' | ')
        const mismatch = rows.includes('Draft') || rows.includes('Archived')
        return {
          model: 'valen-2b',
          answers: [
            {
              name: questions[0].name,
              type: 'choice',
              choice: mismatch ? 'failed' : 'verified',
              probabilities: mismatch
                ? [
                    { value: 'failed', probability: 0.94 },
                    { value: 'verified', probability: 0.04 },
                    { value: 'uncertain', probability: 0.02 },
                  ]
                : [
                    { value: 'verified', probability: 0.96 },
                    { value: 'failed', probability: 0.02 },
                    { value: 'uncertain', probability: 0.02 },
                  ],
            },
          ],
        }
      },
      locate: async () => {
        throw Error('should not locate')
      },
    },
  })

  const expected = 'Active filter is selected and only Active rows are shown'
  const firstReply = await server.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'skydive_verify', arguments: { expected, include_ocr: true } },
  })
  const first = JSON.parse(firstReply.result.content[0].text)
  assert.equal(first.status, 'failed')
  assert.match(first.explanation, /Mismatch.*Task A · Draft/)
  assert.equal(first.source, 'bridge')
  assert.equal(first.confidence, 0.94)
  assert.deepEqual(bridgeCalls, ['observe'])

  // After a coding agent fixes the filter, run the exact same check again.
  fixed = true
  const secondReply = await server.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'skydive_verify', arguments: { expected, include_ocr: true } },
  })
  const second = JSON.parse(secondReply.result.content[0].text)
  assert.equal(second.status, 'verified')
  assert.match(second.explanation, /Verified.*Task A · Active/)
  assert.equal(second.confidence, 0.96)
  assert.deepEqual(bridgeCalls, ['observe', 'observe'])

  // Low-confidence, explicit uncertain, or malformed choice distributions map to uncertain.
  for (const answer of [
    {
      name: 'outcome',
      type: 'choice',
      choice: 'uncertain',
      probabilities: [
        { value: 'uncertain', probability: 0.7 },
        { value: 'verified', probability: 0.2 },
        { value: 'failed', probability: 0.1 },
      ],
      explanation: 'Modal covers the table rows.',
    },
    {
      name: 'outcome',
      type: 'choice',
      choice: 'verified',
      probabilities: [
        { value: 'verified', probability: 0.55 },
        { value: 'failed', probability: 0.25 },
        { value: 'uncertain', probability: 0.2 },
      ],
      explanation: 'All rows match.',
    },
    {
      name: 'outcome',
      type: 'choice',
      choice: 'verified',
      probability: 0.99,
      explanation: 'Scalar probability without distribution.',
    },
    {
      name: 'outcome',
      type: 'choice',
      choice: 'verified',
      probabilities: [{ value: 'verified', probability: '0.99' }],
    },
  ]) {
    const uncertainServer = createMcpServer({
      bridge: null,
      capture: async () => SAMPLE_IMG,
      valen: { ask: async () => ({ model: 'valen-2b', answers: [answer] }), locate: async () => ({}) },
    })
    const reply = await uncertainServer.runTool('skydive_verify', { expected })
    const parsed = JSON.parse(reply.content[0].text)
    assert.equal(parsed.status, 'uncertain')
    if (answer.choice === 'uncertain' && answer.explanation) {
      assert.equal(parsed.confidence, 0.7)
      assert.equal(parsed.explanation, answer.explanation)
    } else {
      assert.equal(parsed.confidence, undefined)
      assert.match(parsed.explanation, /Uncertain:/)
    }
  }

  // Duplicate outcome answers fail closed to uncertain.
  const dupServer = createMcpServer({
    bridge: null,
    capture: async () => SAMPLE_IMG,
    valen: {
      ask: async () => ({
        model: 'valen-2b',
        answers: [
          {
            name: 'outcome',
            type: 'choice',
            choice: 'verified',
            probabilities: [
              { value: 'verified', probability: 0.95 },
              { value: 'failed', probability: 0.03 },
              { value: 'uncertain', probability: 0.02 },
            ],
            explanation: 'Duplicate verified answer.',
          },
          {
            name: 'outcome',
            type: 'choice',
            choice: 'failed',
            probabilities: [
              { value: 'failed', probability: 0.95 },
              { value: 'verified', probability: 0.03 },
              { value: 'uncertain', probability: 0.02 },
            ],
          },
        ],
      }),
      locate: async () => ({}),
    },
  })
  const dupReply = await dupServer.runTool('skydive_verify', { expected })
  const dupParsed = JSON.parse(dupReply.content[0].text)
  assert.equal(dupParsed.status, 'uncertain')
  assert.equal(dupParsed.confidence, undefined)
  assert.match(dupParsed.explanation, /Uncertain/)
})

test('single MCP client handles full discovery lifecycle: off -> on -> connect -> restart -> revoke -> reconnect without silent full-screen fallback', async () => {
  const base = mkdtempSync(join(tmpdir(), 'skydive-mcp-lifecycle-'))
  const env = { LOCALAPPDATA: base }
  const dir = join(base, 'mcp')
  let nativeCaptures = 0
  const marked = []
  const performed = []
  let sharedRegion = { width: 480, height: 320 }
  let desktopSharing = true
  let session = new Session(
    {
      perform: async (a) => performed.push(a),
      plan: async () => [],
    },
    () => {},
  )
  session.config = { ...session.config, desktop: true, guide: true, fastClicks: true, region: sharedRegion }

  const makeController = () =>
    createBridgeController({
      env,
      dir,
      handlers: {
        status: () => ({
          desktop: desktopSharing,
          sharing: desktopSharing,
          scope: desktopSharing ? 'region' : 'none',
          region: desktopSharing ? sharedRegion : null,
          guide: session.config.guide,
          localOcr: session.config.localOcr,
          phase: session.state.phase,
          pid: process.pid,
        }),
        observe: async () => {
          if (!desktopSharing) throw Error('请先开启桌面控制或桌面标注')
          return SAMPLE_IMG
        },
        annotate: (a) => marked.push(a),
        act: (actions, goal) => {
          session.submitActions(actions, goal)
          return session.state
        },
        submit: (command) => {
          session.submitLocalCommand(command)
          return session.state
        },
        stop: ({ clear }) => {
          session.stop()
          if (clear) marked.push({ name: 'clear' })
        },
      },
    })

  let ctrl = makeController()
  const server = createMcpServer({
    env,
    bridgeDir: dir,
    capture: async () => {
      nativeCaptures++
      return SAMPLE_IMG
    },
  })

  try {
    // 1. Bridge OFF initially: live act rejected, annotate dry-run.
    await assert.rejects(
      server.runTool('skydive_act', { actions: [{ name: 'click', x: 50, y: 50 }], live: true }),
      /Desktop bridge not configured/,
    )
    const dryAnn = await server.runTool('skydive_annotate', { actions: [{ name: 'mark', x: 100, y: 100 }] })
    assert.equal(JSON.parse(dryAnn.content[0].text).mode, 'dry-run')

    // 2. Enable bridge discovery in desktop -> same MCP client discovers and connects automatically.
    const st1 = await ctrl.setDiscovery(true)
    const rec1 = readBridgeDiscovery({ dir, env })
    assert.equal(rec1.ok, true)

    const obs1 = await server.runTool('skydive_observe', {})
    const obsMeta1 = JSON.parse(obs1.content[1].text)
    assert.equal(obsMeta1.source, 'bridge')
    assert.equal(obsMeta1.captureScope, 'desktop-shared')
    assert.equal(nativeCaptures, 0)
    // Shared desktop region must never be expanded by MCP.
    assert.deepEqual(session.config.region, { width: 480, height: 320 })

    // Live annotation works.
    const liveAnn = await server.runTool('skydive_annotate', { actions: [{ name: 'mark', x: 120, y: 140 }] })
    assert.equal(JSON.parse(liveAnn.content[0].text).mode, 'live')
    assert.equal(marked.length, 1)

    // Guide-only mode strictly blocks live non-visual actions.
    await assert.rejects(
      server.runTool('skydive_act', { actions: [{ name: 'click', x: 100, y: 100 }], live: true }),
      /仅标注/,
    )
    assert.equal(performed.length, 0)

    // Disabling Guide-only allows live action through Session (still keeping region unchanged).
    session.config = { ...session.config, guide: false }
    const liveAct = await server.runTool('skydive_act', {
      actions: [{ name: 'click', x: 100, y: 100 }],
      live: true,
    })
    assert.equal(JSON.parse(liveAct.content[0].text).mode, 'live')
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(performed.length, 1)
    assert.deepEqual(session.config.region, { width: 480, height: 320 })

    // 3. Desktop restarts on a new port & new token -> old token returns 401, same MCP client reconnects.
    await ctrl.close()
    ctrl = makeController()
    const st2 = await ctrl.setDiscovery(true)
    const rec2 = readBridgeDiscovery({ dir, env })
    assert.equal(rec2.ok, true)
    assert.notEqual(rec2.token, rec1.token)
    assert.notEqual(st2.port, st1.port)

    const oldTokenCheck = await fetch(`http://127.0.0.1:${st2.port}/v1/status`, {
      headers: { authorization: `Bearer ${rec1.token}` },
    })
    assert.equal(oldTokenCheck.status, 401)

    const obs2 = await server.runTool('skydive_observe', {})
    assert.equal(JSON.parse(obs2.content[1].text).source, 'bridge')
    assert.equal(nativeCaptures, 0)

    // 4. User disables bridge (revokes access) -> same MCP client MUST NOT fall back to full-screen capture!
    await ctrl.setDiscovery(false)
    assert.equal(readBridgeDiscovery({ dir, env }).reason, 'missing')
    await assert.rejects(server.runTool('skydive_observe', {}), /refusing to fall back to standalone full-screen/i)
    await assert.rejects(
      server.runTool('skydive_act', { actions: [{ name: 'click', x: 100, y: 100 }], live: true }),
      /offline|turned off/i,
    )
    assert.equal(nativeCaptures, 0)

    // 5. User re-enables bridge -> same MCP client reconnects seamlessly.
    await ctrl.setDiscovery(true)
    const obs3 = await server.runTool('skydive_observe', {})
    assert.equal(JSON.parse(obs3.content[1].text).source, 'bridge')
    assert.equal(nativeCaptures, 0)
  } finally {
    await ctrl.close()
    rmSync(base, { recursive: true, force: true })
  }
})

test('explicit SKYDIVE_MCP_PORT and SKYDIVE_MCP_TOKEN take priority over bridge.json discovery', async () => {
  const base = mkdtempSync(join(tmpdir(), 'skydive-mcp-env-prio-'))
  const env = { LOCALAPPDATA: base }
  const dir = join(base, 'mcp')
  const hits = []
  const discCtrl = createBridgeController({
    env,
    dir,
    handlers: {
      observe: async () => {
        hits.push('discovery')
        return SAMPLE_IMG
      },
    },
  })
  const envBridge = await startBridge({
    port: 0,
    token: 'explicit-env-priority-token-123456',
    observe: async () => {
      hits.push('env')
      return SAMPLE_IMG
    },
  })
  try {
    await discCtrl.setDiscovery(true)
    const server = createMcpServer({
      env: {
        SKYDIVE_MCP_PORT: String(envBridge.port),
        SKYDIVE_MCP_TOKEN: 'explicit-env-priority-token-123456',
      },
      bridgeDir: dir,
    })
    await server.runTool('skydive_observe', {})
    assert.deepEqual(hits, ['env'])
  } finally {
    await discCtrl.close()
    await envBridge.close()
    rmSync(base, { recursive: true, force: true })
  }
})

test('CLI --status and --print-config report accurate read-only status and client snippets without leaking secrets', async () => {
  const base = mkdtempSync(join(tmpdir(), 'skydive-mcp-cli-'))
  const env = { LOCALAPPDATA: base }
  const dir = join(base, 'mcp')
  let observeCalls = 0
  const ctrl = createBridgeController({
    env,
    dir,
    handlers: {
      status: () => ({
        desktop: true,
        sharing: true,
        scope: 'region',
        region: { width: 640, height: 400 },
        guide: true,
        localOcr: false,
        phase: 'idle',
        pid: process.pid,
      }),
      observe: async () => {
        observeCalls++
        return SAMPLE_IMG
      },
    },
  })
  try {
    const valenSecret = 'super-secret-valen-api-key-99999'
    const fakeExec = async () => ({ stdout: 'List of available languages (2):\neng\nchi_sim\n' })

    // Offline / standalone status
    const offStatus = await getMcpStatus({
      env: { ...env, VALEN_API_KEY: valenSecret, SKYDIVE_OCR_LANG: 'eng+chi_sim' },
      bridgeDir: dir,
      exec: fakeExec,
    })
    assert.equal(offStatus.bridge.online, false)
    assert.equal(offStatus.bridge.source, 'none')
    assert.equal(offStatus.desktop, null)
    assert.equal(offStatus.permissions.observe, 'standalone-full-screen')
    assert.equal(offStatus.permissions.act, 'dry-run-only')
    assert.equal(offStatus.permissions.remoteVerify.apiKeyConfigured, true)
    assert.equal(offStatus.tesseract.available, true)
    assert.deepEqual(offStatus.tesseract.languages, ['eng', 'chi_sim'])
    assert.equal(JSON.stringify(offStatus).includes(valenSecret), false)

    // Discovery online status
    await ctrl.setDiscovery(true)
    const rec = readBridgeDiscovery({ dir, env })
    const onStatus = await getMcpStatus({
      env: { ...env, VALEN_API_KEY: valenSecret },
      bridgeDir: dir,
      exec: fakeExec,
    })
    assert.equal(onStatus.bridge.online, true)
    assert.equal(onStatus.bridge.source, 'discovery')
    assert.equal(onStatus.bridge.port, rec.port)
    assert.equal(onStatus.desktop.sharing, true)
    assert.equal(onStatus.desktop.scope, 'region')
    assert.equal(onStatus.desktop.guideOnly, true)
    assert.equal(onStatus.permissions.observe, 'desktop-shared-region')
    assert.equal(onStatus.permissions.annotate, 'live')
    assert.equal(onStatus.permissions.act, 'blocked-guide-only')
    assert.equal(observeCalls, 0)
    const serialized = JSON.stringify(onStatus)
    assert.equal(serialized.includes(rec.token), false)
    assert.equal(serialized.includes(valenSecret), false)

    // --print-config for all 4 clients + invalid client error
    for (const client of SUPPORTED_CLIENTS) {
      const cfg = formatClientConfig(client, { scriptPath: '/opt/open-skydive/desktop/mcp.mjs' })
      assert.ok(cfg.includes('/opt/open-skydive/desktop/mcp.mjs'))
      assert.match(cfg, /Speech and action options/)
      assert.match(cfg, /auto-discovery/i)
      assert.match(cfg, /SKYDIVE_MCP_PORT/)
      assert.match(cfg, /v0\.6\.0-v0\.6\.1/)
      assert.match(cfg, /packaged desktop installers/i)
      assert.equal(cfg.includes(rec.token), false)
    }

    let out = ''
    let errOut = ''
    const bad = await runCli(['--print-config', 'unknown-client'], {
      stdout: { write: (s) => (out += s) },
      stderr: { write: (s) => (errOut += s) },
    })
    assert.equal(bad.handled, true)
    assert.equal(bad.exitCode, 1)
    assert.equal(out, '')
    assert.match(errOut, /Unsupported client/)
  } finally {
    await ctrl.close()
    rmSync(base, { recursive: true, force: true })
  }
})

test('CLI status preserves unknown legacy scope and OCR and distinguishes blocked annotations from dry runs', async () => {
  const exec = async () => ({ stdout: '' })
  const legacy = await getMcpStatus({
    env: { SKYDIVE_MCP_PORT: '43210', SKYDIVE_MCP_TOKEN: 'fixture' },
    fetcher: async () => Response.json({ ok: true, desktop: true, guide: true, phase: 'idle' }),
    exec,
  })
  assert.equal(legacy.desktop.scope, 'unknown')
  assert.equal(legacy.desktop.localOcr, null)
  assert.equal(legacy.permissions.observe, 'desktop-shared')
  const env = { SKYDIVE_MCP_BRIDGE_ONLY: '1' }
  const blocked = await getMcpStatus({ env, exec })
  assert.equal(blocked.permissions.annotate, 'blocked-bridge-unavailable')
  const args = { actions: [{ name: 'mark', x: 100, y: 100 }] }
  await assert.rejects(createMcpServer({ env }).runTool('skydive_annotate', args), /offline/)
  const standalone = await getMcpStatus({ env: {}, exec })
  assert.equal(standalone.permissions.annotate, 'dry-run-only')
})
