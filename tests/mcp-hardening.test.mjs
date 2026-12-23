import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { generateBridgeToken, startBridge, writeBridgeDiscovery } from '../desktop/bridge.mjs'
import { createBridgeClient, createMcpServer, getMcpStatus, MAX_IMAGE_BYTES, readImageFile, splitDataUrl } from '../desktop/mcp.mjs'
import { askValen, DEFAULT_VALEN_MODEL, DEFAULT_VALEN_URL, locateWithValen } from '../desktop/valen-decision.mjs'

const SAMPLE_IMG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function callTool(server, id, name, args) {
  return server.handleMessage({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  })
}

test('skydive_locate validates target, color, label, model and ocr_lang before capture or Valen call', async () => {
  const calls = []
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      calls.push('capture')
      return SAMPLE_IMG
    },
    ocr: {
      scan: async () => {
        calls.push('ocr')
        return []
      },
      clear() {},
    },
    valen: {
      locate: async () => {
        calls.push('valen.locate')
        return { x: 100, y: 100, width: 40, height: 20 }
      },
      ask: async () => {
        calls.push('valen.ask')
        return { answers: [] }
      },
    },
  })

  const cases = [
    [{}, /target must be a non-empty string/],
    [{ target: '' }, /target must be a non-empty string/],
    [{ target: '   ' }, /target must be a non-empty string/],
    [{ target: {} }, /target must be a non-empty string/],
    [{ target: 42 }, /target must be a non-empty string/],
    [{ target: 'Save', color: 'purple' }, /color must be one of/],
    [{ target: 'Save', color: 123 }, /color must be one of/],
    [{ target: 'Save', label: { bad: true } }, /label must be a string/],
    [{ target: 'Save', model: '' }, /model must be a non-empty string/],
    [{ target: 'Save', model: 99 }, /model must be a non-empty string/],
    [{ target: 'Save', ocr_lang: 123 }, /Invalid OCR language/],
    [{ target: 'Save', ocr_lang: '../bad' }, /Invalid OCR language/],
  ]

  let id = 1
  for (const [args, pattern] of cases) {
    const reply = await callTool(server, id++, 'skydive_locate', args)
    assert.equal(reply.result.isError, true)
    assert.match(reply.result.content[0].text, pattern)
  }
  assert.deepEqual(calls, [])
})

test('skydive_decide validates questions, text, temperature, model and ocr_lang before capture or Valen call', async () => {
  const calls = []
  const seen = []
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      calls.push('capture')
      return SAMPLE_IMG
    },
    valen: {
      ask: async (opts) => {
        seen.push(opts)
        return { model: opts.model, answers: [{ name: 'ok', type: 'predicate', probability: 0.9 }] }
      },
      locate: async () => {
        calls.push('locate')
        return {}
      },
    },
  })

  const validQ = [{ name: 'ok', type: 'predicate', instructions: 'Ready?' }]
  const invalidCases = [
    [{}, /questions must be an array/],
    [{ questions: [] }, /questions must be an array/],
    [{ questions: Array.from({ length: 9 }, () => ({ type: 'predicate' })) }, /questions must be an array/],
    [{ questions: [null] }, /questions must be an array/],
    [{ questions: ['not-an-object'] }, /questions must be an array/],
    [{ questions: [[]] }, /questions must be an array/],
    [{ questions: validQ, text: 123 }, /text must be a string/],
    [{ questions: validQ, text: { body: 'x' } }, /text must be a string/],
    [{ questions: validQ, text: 'Draft', temperature: -0.1 }, /temperature must be a finite number/],
    [{ questions: validQ, text: 'Draft', temperature: 2.1 }, /temperature must be a finite number/],
    [{ questions: validQ, text: 'Draft', temperature: Number.NaN }, /temperature must be a finite number/],
    [{ questions: validQ, text: 'Draft', temperature: Number.POSITIVE_INFINITY }, /temperature must be a finite number/],
    [{ questions: validQ, text: 'Draft', temperature: '0.5' }, /temperature must be a finite number/],
    [{ questions: validQ, text: 'Draft', model: '   ' }, /model must be a non-empty string/],
    [{ questions: validQ, text: 'Draft', ocr_lang: 123 }, /Invalid OCR language/],
    [{ questions: validQ, include_screen: false }, /requires an image or non-empty text/],
    [{ questions: validQ, text: '   ', include_screen: false }, /requires an image or non-empty text/],
  ]

  let id = 1
  for (const [args, pattern] of invalidCases) {
    const reply = await callTool(server, id++, 'skydive_decide', args)
    assert.equal(reply.result.isError, true)
    assert.match(reply.result.content[0].text, pattern)
  }
  assert.deepEqual(calls, [])
  assert.deepEqual(seen, [])

  // temperature: 0 is valid and must pass through cleanly.
  const zeroTemp = await callTool(server, id++, 'skydive_decide', {
    questions: validQ,
    text: 'Draft',
    temperature: 0,
  })
  assert.equal(zeroTemp.result.isError, undefined)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].temperature, 0)
  assert.deepEqual(calls, [])
})

test('skydive_observe validates ocr_lang before desktop capture or OCR scan', async () => {
  const calls = []
  const server = createMcpServer({
    bridge: null,
    env: { SKYDIVE_OCR_LANG: 'bad;lang' },
    capture: async () => {
      calls.push('capture')
      return SAMPLE_IMG
    },
    ocr: {
      scan: async () => {
        calls.push('ocr')
        return []
      },
      clear() {},
    },
  })

  for (const args of [
    { include_ocr: true, ocr_lang: 123 },
    { include_ocr: true, ocr_lang: '' },
    { include_ocr: true, ocr_lang: '../eng' },
    { include_ocr: false, ocr_lang: 123 },
    { include_ocr: true },
  ]) {
    const reply = await callTool(server, 1, 'skydive_observe', args)
    assert.equal(reply.result.isError, true)
    assert.match(reply.result.content[0].text, /Invalid OCR language/)
  }
  assert.deepEqual(calls, [])
})

test('skydive_act validates locate items, trailing actions and ocr_lang before capture or OCR scan', async () => {
  const calls = []
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      calls.push('capture')
      return SAMPLE_IMG
    },
    ocr: {
      scan: async (_img, _signal, lang) => {
        calls.push(['ocr', lang])
        return [{ text: 'Save', x: 300, y: 400, width: 60, height: 24 }]
      },
      clear() {},
    },
  })

  const invalidCases = [
    [{ actions: [{ name: 'locate', gesture: 'click' }] }, /non-empty string label/],
    [{ actions: [{ name: 'locate', label: '', gesture: 'click' }] }, /non-empty string label/],
    [{ actions: [{ name: 'locate', label: 123, gesture: 'click' }] }, /non-empty string label/],
    [{ actions: [{ name: 'locate', label: 'Save' }] }, /gesture must be one of/],
    [{ actions: [{ name: 'locate', label: 'Save', gesture: 'hover' }] }, /gesture must be one of/],
    [{ actions: [{ name: 'locate', label: 'Save', gesture: 123 }] }, /gesture must be one of/],
    [{ actions: [{ name: 'locate', label: 'Save', gesture: 'click' }, { name: 'bogus' }] }, /未知的动作类型/],
    [{ actions: [{ name: 'locate', label: 'Save', gesture: 'click' }], ocr_lang: '../bad' }, /Invalid OCR language/],
    [{ command: 'click "Save"', ocr_lang: 123 }, /Invalid OCR language/],
    [{ command: 123 }, /command must be a non-empty string/],
    [{ command: '   ' }, /command must be a non-empty string/],
    [{ actions: [{ name: 'scroll', dy: 20 }], goal: 42 }, /goal must be a string/],
  ]

  let id = 1
  for (const [args, pattern] of invalidCases) {
    const reply = await callTool(server, id++, 'skydive_act', args)
    assert.equal(reply.result.isError, true)
    assert.match(reply.result.content[0].text, pattern)
  }
  assert.deepEqual(calls, [])

  // Valid locate action still resolves cleanly in dry-run mode.
  const ok = await callTool(server, id++, 'skydive_act', {
    actions: [{ name: 'locate', label: 'Save', gesture: 'click' }],
    ocr_lang: 'eng+chi_sim',
  })
  assert.equal(ok.result.isError, undefined)
  const parsed = JSON.parse(ok.result.content[0].text)
  assert.equal(parsed.mode, 'dry-run')
  assert.equal(parsed.actions[0].name, 'click')
  assert.equal(parsed.actions[0].x, 300)
  assert.deepEqual(calls, ['capture', ['ocr', 'eng+chi_sim']])
})

// A real pending fetch keeps the event loop alive. AbortSignal.timeout alone
// does not, so a promise-only mock can exit before the timeout on Node 22.
function waitForAbort(signal) {
  signal.throwIfAborted()
  return new Promise((_, reject) => {
    const deadline = setTimeout(() => reject(Error('Bridge did not cancel the request')), 1500)
    signal.addEventListener('abort', () => {
      clearTimeout(deadline)
      reject(signal.reason)
    }, { once: true })
  })
}

test('createBridgeClient enforces redirect: error, timeout, caller signal abort, and env validation', async () => {
  const seenInits = []
  const client = createBridgeClient({
    url: 'http://127.0.0.1:8766',
    token: 'secret-token',
    timeoutMs: 40,
    stopTimeoutMs: 30,
    fetcher: async (_url, init) => {
      seenInits.push(init)
      return waitForAbort(init.signal)
    },
  })

  // Timeout aborts a hung bridge call even with no caller signal.
  await assert.rejects(client.status(), (err) => err?.name === 'TimeoutError')
  assert.equal(seenInits[0].redirect, 'error')

  // Caller signal combines safely with timeout and aborts immediately.
  const ac = new AbortController()
  const pending = client.observe(ac.signal)
  ac.abort(Error('caller cancelled'))
  await assert.rejects(pending, /caller cancelled/)
  assert.equal(seenInits[1].redirect, 'error')

  // Invalid SKYDIVE_MCP_PORT and missing token from env fail cleanly.
  for (const badPort of ['abc', '0', '70000', '80.5']) {
    assert.throws(
      () => createBridgeClient({ env: { SKYDIVE_MCP_PORT: badPort, SKYDIVE_MCP_TOKEN: 'tok' } }),
      /SKYDIVE_MCP_PORT must be an integer/,
    )
  }
  assert.throws(
    () => createBridgeClient({ env: { SKYDIVE_MCP_PORT: '8766' } }),
    /Bridge token is required/,
  )
  assert.equal(createBridgeClient({ env: {} }), null)
})

test('hung bridge.stop times out instead of deadlocking the stdio request queue', { timeout: 3000 }, async () => {
  const bridge = createBridgeClient({
    url: 'http://127.0.0.1:8766',
    token: 'secret-token',
    stopTimeoutMs: 40,
    fetcher: async (_url, init) => waitForAbort(init.signal),
  })
  const server = createMcpServer({ bridge })
  const input = new PassThrough()
  const output = new PassThrough()
  const replies = new Map()
  let buf = ''
  output.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    for (const line of buf.split('\n').slice(0, -1)) {
      if (!line.trim()) continue
      const msg = JSON.parse(line)
      replies.get(msg.id)?.resolve(msg)
    }
    buf = buf.slice(buf.lastIndexOf('\n') + 1)
  })
  const rl = server.startStdio(input, output)
  const send = (msg) => {
    const p = Promise.withResolvers()
    replies.set(msg.id, p)
    input.write(JSON.stringify(msg) + '\n')
    return p.promise
  }

  try {
    const stopReply = await send({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skydive_stop', arguments: {} },
    })
    assert.equal(stopReply.result.isError, true)

    // A queued non-immediate request must still resolve after the timed-out stop.
    const listReply = await send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    assert.ok(Array.isArray(listReply.result.tools))
    assert.ok(listReply.result.tools.length > 0)
  } finally {
    rl.close()
  }
})

test('createMcpServer isolates injected env from global process.env for bridge and VALEN_* settings', async () => {
  const saved = {
    SKYDIVE_MCP_PORT: process.env.SKYDIVE_MCP_PORT,
    SKYDIVE_MCP_TOKEN: process.env.SKYDIVE_MCP_TOKEN,
    VALEN_API_URL: process.env.VALEN_API_URL,
    VALEN_API_KEY: process.env.VALEN_API_KEY,
    VALEN_MODEL: process.env.VALEN_MODEL,
  }
  process.env.SKYDIVE_MCP_PORT = '9876'
  process.env.SKYDIVE_MCP_TOKEN = 'global-bridge-token'
  process.env.VALEN_API_URL = 'https://leaked.example'
  process.env.VALEN_API_KEY = 'leaked-secret-key'
  process.env.VALEN_MODEL = 'leaked-model'

  try {
    const fetched = []
    const fetcher = async (url, init) => {
      fetched.push({ url, headers: init.headers, body: JSON.parse(init.body) })
      return {
        ok: true,
        json: async () => ({
          model: DEFAULT_VALEN_MODEL,
          answers: [
            { name: 'target', type: 'bbox', bbox: [0.2, 0.2, 0.4, 0.4], point: [0.3, 0.3], confidence: 0.9 },
            { name: 'ok', type: 'predicate', probability: 0.8 },
          ],
        }),
      }
    }

    // Passing env: {} without bridge must NOT construct a bridge from process.env or leak VALEN_*.
    const isolated = createMcpServer({
      env: {},
      capture: async () => SAMPLE_IMG,
      valen: {
        ask: (opts) => askValen({ ...opts, fetcher }),
        locate: (opts) => locateWithValen({ ...opts, fetcher }),
      },
    })

    const stop = await isolated.runTool('skydive_stop')
    assert.deepEqual(JSON.parse(stop.content[0].text), { mode: 'dry-run', stopped: false })

    await isolated.runTool('skydive_locate', { target: 'Save' })
    await isolated.runTool('skydive_decide', {
      text: 'Hello',
      questions: [{ name: 'ok', type: 'predicate', instructions: 'Greeting?' }],
    })

    assert.equal(fetched.length, 2)
    for (const req of fetched) {
      assert.equal(req.url, `${DEFAULT_VALEN_URL}/v1/decisions`)
      assert.equal(req.headers.authorization, undefined)
      assert.equal(req.body.model, DEFAULT_VALEN_MODEL)
    }

    // Passing bridge credentials inside injected env wires the default bridge client.
    let stoppedViaBridge = false
    const liveBridge = await startBridge({
      port: 0,
      token: 'injected-bridge-token',
      status: () => ({ desktop: true }),
      observe: async () => SAMPLE_IMG,
      annotate: () => {},
      act: () => ({ phase: 'idle' }),
      submit: () => ({ phase: 'idle' }),
      stop: () => {
        stoppedViaBridge = true
      },
    })
    try {
      const wired = createMcpServer({
        env: { SKYDIVE_MCP_PORT: String(liveBridge.port), SKYDIVE_MCP_TOKEN: 'injected-bridge-token' },
        capture: async () => SAMPLE_IMG,
      })
      const liveStop = await wired.runTool('skydive_stop', { clear: false })
      assert.deepEqual(JSON.parse(liveStop.content[0].text), { mode: 'live', stopped: true })
      assert.equal(stoppedViaBridge, true)
    } finally {
      await liveBridge.close()
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('startStdio handles output EPIPE and close by aborting pending calls and closing rl without crashing', { timeout: 3000 }, async () => {
  for (const mode of ['epipe', 'destroyed', 'close']) {
    const started = Promise.withResolvers()
    const aborted = Promise.withResolvers()
    const server = createMcpServer({
      bridge: null,
      capture: async (signal) => {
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

    const input = new PassThrough()
    const output = new PassThrough()
    const rl = server.startStdio(input, output)
    let rlClosed = false
    rl.once('close', () => {
      rlClosed = true
    })

    input.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'skydive_observe', arguments: {} },
      }) + '\n',
    )
    await started.promise

    if (mode === 'epipe') {
      output.emit('error', Object.assign(Error('write EPIPE'), { code: 'EPIPE' }))
      // A second EPIPE must also remain handled without throwing uncaught.
      output.emit('error', Object.assign(Error('write EPIPE again'), { code: 'EPIPE' }))
    } else if (mode === 'destroyed') {
      output.emit('error', Object.assign(Error('stream destroyed'), { code: 'ERR_STREAM_DESTROYED' }))
    } else {
      output.destroy()
    }

    await aborted.promise
    assert.equal(rlClosed, true)
    input.destroy()
  }
})

test('startStdio guards emit when output.writableEnded is true', { timeout: 3000 }, async () => {
  const gate = Promise.withResolvers()
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      await gate.promise
      return SAMPLE_IMG
    },
  })

  const input = new PassThrough()
  const output = new EventEmitter()
  output.destroyed = false
  output.writable = true
  output.writableEnded = false
  let writes = 0
  output.write = () => {
    writes++
    return true
  }

  const rl = server.startStdio(input, output)
  try {
    input.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'skydive_observe', arguments: {} },
      }) + '\n',
    )
    await new Promise((r) => setTimeout(r, 10))
    output.writableEnded = true
    gate.resolve()
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(writes, 0)
  } finally {
    rl.close()
  }
})

test('startStdio drains queued slow tool replies after single-shot piped stdin EOF', { timeout: 3000 }, async () => {
  const gate = Promise.withResolvers()
  const server = createMcpServer({
    bridge: null,
    capture: async (signal) => {
      await gate.promise
      signal.throwIfAborted()
      return SAMPLE_IMG
    },
  })

  const input = new PassThrough()
  const output = new PassThrough()
  const chunks = []
  output.on('data', (c) => chunks.push(c.toString('utf8')))

  const rl = server.startStdio(input, output)
  const rlClosed = new Promise((resolve) => rl.once('close', resolve))

  input.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: { name: 'skydive_observe', arguments: {} },
    }) + '\n',
  )
  input.end()

  // stdin EOF closes rl before the queued tool completes, yet must NOT abort the reply.
  await rlClosed
  gate.resolve()

  await new Promise((resolve) => setTimeout(resolve, 25))
  const reply = JSON.parse(chunks.join('').trim())
  assert.equal(reply.id, 42)
  assert.equal(reply.result.isError, undefined)
  assert.equal(reply.result.content[0].type, 'image')
})

test('startStdio keeps error listeners through the last asynchronous write after EOF', async () => {
  for (const line of ['{"jsonrpc":"2.0","id":1,"method":"ping"}', '{']) {
    for (const fail of [false, true]) {
      const input = new PassThrough()
      const pending = Promise.withResolvers()
      const output = new Writable({
        write(_chunk, _encoding, callback) {
          pending.resolve(callback)
        },
      })
      const rl = createMcpServer({ bridge: null }).startStdio(input, output)
      const eof = new Promise((resolve) => rl.once('close', resolve))
      input.end(line + '\n')
      const complete = await pending.promise
      await eof
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(output.listenerCount('error'), 1)
      complete(fail ? Object.assign(Error('write EPIPE'), { code: 'EPIPE' }) : null)
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(output.listenerCount('error'), 0)
      assert.equal(output.listenerCount('close'), 0)
      output.destroy()
    }
  }
})

test('startStdio still aborts draining work if output closes after stdin EOF', { timeout: 3000 }, async () => {
  const started = Promise.withResolvers()
  const aborted = Promise.withResolvers()
  const server = createMcpServer({
    bridge: null,
    capture: async (signal) => {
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

  const input = new PassThrough()
  const output = new PassThrough()
  const rl = server.startStdio(input, output)
  const rlClosed = new Promise((resolve) => rl.once('close', resolve))

  input.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: { name: 'skydive_observe', arguments: {} },
    }) + '\n',
  )
  input.end()

  await started.promise
  await rlClosed
  output.destroy()
  await aborted.promise
})

test('skydive_verify validates expected, context, include_ocr, ocr_lang and model before capture or Valen call', async () => {
  const calls = []
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      calls.push('capture')
      return SAMPLE_IMG
    },
    ocr: {
      scan: async () => {
        calls.push('ocr')
        return []
      },
      clear() {},
    },
    valen: {
      ask: async () => {
        calls.push('valen.ask')
        return { answers: [] }
      },
      locate: async () => {
        calls.push('valen.locate')
        return {}
      },
    },
  })

  const cases = [
    [{}, /expected must be a non-empty string/],
    [{ expected: '' }, /expected must be a non-empty string/],
    [{ expected: '   ' }, /expected must be a non-empty string/],
    [{ expected: 42 }, /expected must be a non-empty string/],
    [{ expected: 'a'.repeat(2001), include_ocr: true }, /expected.*2000/],
    [{ expected: 'Saved', context: 123 }, /context must be a string/],
    [{ expected: 'Saved', context: '字'.repeat(2001), include_ocr: true }, /context.*2000/],
    [{ expected: 'Saved', include_ocr: 'true' }, /include_ocr must be a boolean/],
    [{ expected: 'Saved', model: '' }, /model must be a non-empty string/],
    [{ expected: 'Saved', model: 99 }, /model must be a non-empty string/],
    [{ expected: 'Saved', ocr_lang: '../bad' }, /Invalid OCR language/],
  ]

  let id = 1
  for (const [args, pattern] of cases) {
    const reply = await callTool(server, id++, 'skydive_verify', args)
    assert.equal(reply.result.isError, true)
    assert.match(reply.result.content[0].text, pattern)
  }
  assert.deepEqual(calls, [])
})

test('skydive_verify advertises and forwards 2000 Unicode characters per field without truncation', async () => {
  const expected = 'a'.repeat(1998) + '✅📋'
  const context = '行'.repeat(1998) + '📋末'
  let evidence
  const server = createMcpServer({
    bridge: null,
    capture: async () => SAMPLE_IMG,
    valen: {
      async ask({ text }) {
        evidence = JSON.parse(text)
        return { answers: [] }
      },
    },
  })
  const reply = await callTool(server, 1, 'skydive_verify', { expected, context })
  assert.deepEqual(evidence, { expected, context })
  assert.equal(JSON.parse(reply.result.content[0].text).expected, expected)
  const list = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const { properties } = list.result.tools.find((tool) => tool.name === 'skydive_verify').inputSchema
  assert.equal(properties.expected.maxLength, 2000)
  assert.equal(properties.context.maxLength, 2000)
})

function openStdioHarness(server) {
  const input = new PassThrough()
  const output = new PassThrough()
  const messages = []
  const waiters = new Map()
  let buf = ''
  output.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    const parts = buf.split('\n')
    buf = parts.pop()
    for (const line of parts) {
      if (!line.trim()) continue
      const msg = JSON.parse(line)
      messages.push(msg)
      const key = `${typeof msg.id}:${msg.id}`
      const waiter = waiters.get(key)
      if (waiter) {
        waiters.delete(key)
        waiter.resolve(msg)
      }
    }
  })
  const rl = server.startStdio(input, output)
  const write = (msg) => {
    input.write(JSON.stringify(msg) + '\n')
  }
  const request = (msg) => {
    const p = Promise.withResolvers()
    waiters.set(`${typeof msg.id}:${msg.id}`, p)
    write(msg)
    return p.promise
  }
  return { input, output, rl, messages, write, request }
}

test('MCP rejects invalid JSON-RPC request ids with -32600 and id: null while allowing valid ids and notifications', async () => {
  let called = 0
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      called++
      return SAMPLE_IMG
    },
  })

  for (const badId of [null, true, false, [], {}, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const pingReply = await server.handleMessage({ jsonrpc: '2.0', id: badId, method: 'ping' })
    assert.equal(pingReply.id, null)
    assert.equal(pingReply.error.code, -32600)

    const toolReply = await server.handleMessage({
      jsonrpc: '2.0',
      id: badId,
      method: 'tools/call',
      params: { name: 'skydive_observe', arguments: {} },
    })
    assert.equal(toolReply.id, null)
    assert.equal(toolReply.error.code, -32600)
  }

  // Invalid envelopes must never echo non-primitive ids.
  for (const invalidEnvelope of [
    null,
    [],
    'not-an-object',
    { jsonrpc: '1.0', id: { nested: true }, method: 'ping' },
    { jsonrpc: '2.0', id: [1], method: 123 },
    { jsonrpc: '1.0', id: null, method: 'ping' },
  ]) {
    const reply = await server.handleMessage(invalidEnvelope)
    assert.equal(reply.id, null)
    assert.equal(reply.error.code, -32600)
  }

  // Valid envelope with wrong jsonrpc version still echoes a valid request id.
  const wrongVersion = await server.handleMessage({ jsonrpc: '1.0', id: 'req-1', method: 'ping' })
  assert.equal(wrongVersion.id, 'req-1')
  assert.equal(wrongVersion.error.code, -32600)

  // Valid ids (including 0 and empty string) succeed.
  for (const validId of [0, '', 'req-1', 42]) {
    const reply = await server.handleMessage({ jsonrpc: '2.0', id: validId, method: 'ping' })
    assert.deepEqual(reply, { jsonrpc: '2.0', id: validId, result: {} })
  }

  // Notifications have omitted id or id: undefined and return null.
  assert.equal(await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null)
  assert.equal(await server.handleMessage({ jsonrpc: '2.0', id: undefined, method: 'notifications/initialized' }), null)
  assert.equal(called, 0)
})

test('MCP uniformly rejects non-object params with -32602 for requests and ignores invalid notification params', async () => {
  let called = 0
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      called++
      return SAMPLE_IMG
    },
  })

  for (const method of ['initialize', 'ping', 'tools/list', 'tools/call']) {
    for (const badParams of [null, [], 'x', 123, true]) {
      const reply = await server.handleMessage({ jsonrpc: '2.0', id: 1, method, params: badParams })
      assert.equal(reply.id, 1)
      assert.equal(reply.error.code, -32602)
      assert.match(reply.error.message, /params must be an object/)
    }
  }

  // tools/call also requires params object when omitted.
  const missingToolParams = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call' })
  assert.equal(missingToolParams.id, 2)
  assert.equal(missingToolParams.error.code, -32602)

  // initialize, ping, and tools/list still allow omitted params or empty object params.
  for (const method of ['initialize', 'ping', 'tools/list']) {
    const omitted = await server.handleMessage({ jsonrpc: '2.0', id: 3, method })
    assert.equal(omitted.error, undefined)
    const emptyObj = await server.handleMessage({ jsonrpc: '2.0', id: 4, method, params: {} })
    assert.equal(emptyObj.error, undefined)
  }

  // Invalid notification params are ignored without crashing.
  for (const badParams of [
    undefined,
    null,
    [],
    'x',
    123,
    true,
    {},
    { requestId: null },
    { requestId: true },
    { requestId: [] },
    { requestId: {} },
    { requestId: Number.NaN },
    { requestId: Number.POSITIVE_INFINITY },
    { requestId: 'unknown-id' },
  ]) {
    assert.equal(
      await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: badParams }),
      null,
    )
  }
  assert.equal(await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized', params: null }), null)
  assert.equal(await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized', params: [] }), null)
  assert.equal(called, 0)
})

test('notifications/cancelled aborts an in-flight tool call immediately and suppresses late responses and annotations', { timeout: 3000 }, async () => {
  // 1. Cooperative in-flight tool receives abort signal immediately and emits no reply.
  const started = Promise.withResolvers()
  const aborted = Promise.withResolvers()
  const server = createMcpServer({
    bridge: null,
    capture: async (signal) => {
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

  const stdio = openStdioHarness(server)
  try {
    stdio.write({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skydive_observe', arguments: {} },
    })
    await started.promise
    stdio.write({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 1, reason: 'User interrupted' },
    })
    const reason = await aborted.promise
    assert.match(String(reason?.message || reason), /User interrupted/)

    // Follow-up queued request runs cleanly and proves no late reply was sent for id: 1.
    const followUp = await stdio.request({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    assert.equal(followUp.id, 2)
    assert.ok(Array.isArray(followUp.result.tools))
    assert.deepEqual(
      stdio.messages.map((m) => m.id),
      [2],
    )
  } finally {
    stdio.rl.close()
  }

  // 2. Uncooperative tool that ignores signal still has its late reply and late annotation suppressed.
  const lateStarted = Promise.withResolvers()
  const lateResult = Promise.withResolvers()
  const annotations = []
  const lateServer = createMcpServer({
    bridge: {
      observe: async () => SAMPLE_IMG,
      annotate: async (actions) => annotations.push(actions),
    },
    valen: {
      locate: async () => {
        lateStarted.resolve()
        return lateResult.promise
      },
    },
  })

  const lateStdio = openStdioHarness(lateServer)
  try {
    lateStdio.write({
      jsonrpc: '2.0',
      id: 'slow-1',
      method: 'tools/call',
      params: { name: 'skydive_locate', arguments: { target: 'Save', annotate: true } },
    })
    await lateStarted.promise
    lateStdio.write({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 'slow-1' },
    })
    // ping remains responsive while uncooperative locate is still settling.
    const pong = await lateStdio.request({ jsonrpc: '2.0', id: 'p', method: 'ping' })
    assert.deepEqual(pong, { jsonrpc: '2.0', id: 'p', result: {} })

    lateResult.resolve({ x: 100, y: 100, width: 40, height: 20 })
    const after = await lateStdio.request({ jsonrpc: '2.0', id: 'after', method: 'tools/list' })
    assert.equal(after.id, 'after')
    assert.deepEqual(annotations, [])
    assert.deepEqual(
      lateStdio.messages.map((m) => m.id),
      ['p', 'after'],
    )
  } finally {
    lateStdio.rl.close()
  }
})

test('notifications/cancelled cancels a queued request before it executes and suppresses its reply', { timeout: 3000 }, async () => {
  const firstStarted = Promise.withResolvers()
  const releaseFirst = Promise.withResolvers()
  const ranTargets = []
  const server = createMcpServer({
    bridge: null,
    capture: async () => SAMPLE_IMG,
    valen: {
      locate: async ({ target }) => {
        ranTargets.push(target)
        if (target === 'First') {
          firstStarted.resolve()
          await releaseFirst.promise
        }
        return { x: 10, y: 20, width: 30, height: 40 }
      },
    },
  })

  const stdio = openStdioHarness(server)
  try {
    const first = stdio.request({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'skydive_locate', arguments: { target: 'First' } },
    })
    await firstStarted.promise

    // Queue id: 11 (to be cancelled) and id: 12 (should still run).
    stdio.write({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'skydive_locate', arguments: { target: 'Skipped' } },
    })
    const third = stdio.request({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'skydive_locate', arguments: { target: 'Third' } },
    })

    // Cancel id: 11 while id: 10 is still in flight.
    stdio.write({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 11 },
    })

    releaseFirst.resolve()
    const [r1, r3] = await Promise.all([first, third])
    assert.equal(r1.id, 10)
    assert.equal(r1.result.isError, undefined)
    assert.equal(r3.id, 12)
    assert.equal(r3.result.isError, undefined)
    assert.deepEqual(ranTargets, ['First', 'Third'])
    assert.deepEqual(
      stdio.messages.map((m) => m.id),
      [10, 12],
    )
  } finally {
    stdio.rl.close()
  }
})

test('notifications/cancelled separates string "1" from number 1 requestIds and ignores malformed cancel frames', { timeout: 3000 }, async () => {
  const numStarted = Promise.withResolvers()
  const releaseNum = Promise.withResolvers()
  const ranTargets = []
  const server = createMcpServer({
    bridge: null,
    capture: async () => SAMPLE_IMG,
    valen: {
      locate: async ({ target, signal }) => {
        ranTargets.push(target)
        if (target === 'NumberOne') {
          numStarted.resolve()
          await new Promise((resolve, reject) => {
            releaseNum.promise.then(resolve)
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        }
        return { x: 50, y: 60, width: 20, height: 20 }
      },
    },
  })

  const stdio = openStdioHarness(server)
  try {
    const numReq = stdio.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skydive_locate', arguments: { target: 'NumberOne' } },
    })
    await numStarted.promise

    // Queue string "1" behind numeric 1.
    stdio.write({
      jsonrpc: '2.0',
      id: '1',
      method: 'tools/call',
      params: { name: 'skydive_locate', arguments: { target: 'StringOne' } },
    })

    // Malformed notifications/cancelled frames (invalid params or having an id) must NOT cancel numeric 1.
    stdio.write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: null })
    stdio.write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: ['1'] })
    const badNullIdCancel = stdio.request({
      jsonrpc: '2.0',
      id: null,
      method: 'notifications/cancelled',
      params: { requestId: 1 },
    })
    const badReqCancel = stdio.request({
      jsonrpc: '2.0',
      id: 99,
      method: 'notifications/cancelled',
      params: { requestId: 1 },
    })

    // Cancel string "1" ONLY; numeric 1 must remain running and succeed.
    stdio.write({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: '1' },
    })

    releaseNum.resolve()
    const [rNum, rNull, r99] = await Promise.all([numReq, badNullIdCancel, badReqCancel])
    assert.equal(rNum.id, 1)
    assert.equal(rNum.result.isError, undefined)
    assert.equal(rNull.id, null)
    assert.equal(rNull.error.code, -32600)
    assert.equal(r99.id, 99)
    assert.equal(r99.error.code, -32601)
    assert.deepEqual(ranTargets, ['NumberOne'])

    // Verify numeric 1 vs string "1" in the reverse direction: cancelling number 1 leaves string "1" intact.
    const strStarted = Promise.withResolvers()
    const releaseStr = Promise.withResolvers()
    const revTargets = []
    const revServer = createMcpServer({
      bridge: null,
      capture: async () => SAMPLE_IMG,
      valen: {
        locate: async ({ target, signal }) => {
          revTargets.push(target)
          if (target === 'StrInFlight') {
            strStarted.resolve()
            await new Promise((resolve, reject) => {
              releaseStr.promise.then(resolve)
              signal.addEventListener('abort', () => reject(signal.reason), { once: true })
            })
          }
          return { x: 50, y: 60, width: 20, height: 20 }
        },
      },
    })
    const revStdio = openStdioHarness(revServer)
    try {
      const strReq = revStdio.request({
        jsonrpc: '2.0',
        id: '1',
        method: 'tools/call',
        params: { name: 'skydive_locate', arguments: { target: 'StrInFlight' } },
      })
      await strStarted.promise
      revStdio.write({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'skydive_locate', arguments: { target: 'NumQueued' } },
      })
      revStdio.write({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 1 },
      })
      releaseStr.resolve()
      const strReply = await strReq
      assert.equal(strReply.id, '1')
      assert.equal(strReply.result.isError, undefined)
      const done = await revStdio.request({ jsonrpc: '2.0', id: 0, method: 'ping' })
      assert.deepEqual(done, { jsonrpc: '2.0', id: 0, result: {} })
      assert.deepEqual(revTargets, ['StrInFlight'])
      assert.deepEqual(
        revStdio.messages.map((m) => m.id),
        ['1', 0],
      )
    } finally {
      revStdio.rl.close()
    }
  } finally {
    stdio.rl.close()
  }
})

test('handleMessage supports notifications/cancelled directly for in-flight requests', { timeout: 3000 }, async () => {
  const started = Promise.withResolvers()
  const aborted = Promise.withResolvers()
  const server = createMcpServer({
    bridge: null,
    capture: async (signal) => {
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

  const pending = server.handleMessage({
    jsonrpc: '2.0',
    id: 0,
    method: 'tools/call',
    params: { name: 'skydive_observe', arguments: {} },
  })
  await started.promise
  const cancelReply = await server.handleMessage({
    jsonrpc: '2.0',
    method: 'notifications/cancelled',
    params: { requestId: 0, reason: 'Direct cancel' },
  })
  assert.equal(cancelReply, null)
  const reason = await aborted.promise
  assert.match(String(reason?.message || reason), /Direct cancel/)
  assert.equal(await pending, null)
})

test('unusable discovery files (broad perms, stale PID, invalid JSON) fail closed with zero fallback to full-screen capture', async () => {
  const base = mkdtempSync(join(tmpdir(), 'skydive-mcp-harden-disc-'))
  const env = { LOCALAPPDATA: base }
  const dir = join(base, 'mcp')
  let captures = 0
  const valen = {
    locate: async () => ({ x: 100, y: 100, width: 40, height: 20 }),
    ask: async () => ({ model: 'valen-2b', answers: [] }),
  }

  try {
    // 1. Stale PID in bridge.json fails closed across observe, locate, decide, verify, annotate, live act.
    writeBridgeDiscovery({ dir, env, pid: 999999999, port: 45555, token: generateBridgeToken() })
    const staleServer = createMcpServer({
      env,
      bridgeDir: dir,
      capture: async () => {
        captures++
        return SAMPLE_IMG
      },
      valen,
    })
    for (const [tool, args] of [
      ['skydive_observe', {}],
      ['skydive_locate', { target: 'Save' }],
      ['skydive_decide', { questions: [{ type: 'predicate' }] }],
      ['skydive_verify', { expected: 'Ready' }],
      ['skydive_annotate', { actions: [{ name: 'mark', x: 10, y: 10 }] }],
      ['skydive_act', { actions: [{ name: 'scroll', dy: 20 }], live: true }],
    ]) {
      const reply = await callTool(staleServer, 1, tool, args)
      assert.equal(reply.result.isError, true, `${tool} should fail closed on stale discovery`)
      assert.match(reply.result.content[0].text, /exited process|Refusing to fall back/i)
    }
    assert.equal(captures, 0)

    // Supplied image_url still works without touching desktop screen capture.
    const supplied = await staleServer.runTool('skydive_observe', { image_url: SAMPLE_IMG })
    const suppliedMeta = JSON.parse(supplied.content[1].text)
    assert.equal(suppliedMeta.source, 'input')
    assert.equal(suppliedMeta.captureScope, 'supplied-image')
    assert.equal(captures, 0)

    // 2. Broad file permissions (0644 on POSIX) fail closed without fallback.
    if (process.platform !== 'win32') {
      const { file } = writeBridgeDiscovery({ dir, env, pid: process.pid, port: 45556, token: generateBridgeToken() })
      chmodSync(file, 0o644)
      const permServer = createMcpServer({
        env,
        bridgeDir: dir,
        capture: async () => {
          captures++
          return SAMPLE_IMG
        },
        valen,
      })
      const reply = await callTool(permServer, 2, 'skydive_observe', {})
      assert.equal(reply.result.isError, true)
      assert.match(reply.result.content[0].text, /0600|Refusing to fall back/i)
      assert.equal(captures, 0)
      chmodSync(file, 0o600)
    }

    // 3. Corrupt JSON fails closed without fallback.
    writeFileSync(join(dir, 'bridge.json'), '{not-valid-json', { mode: 0o600 })
    const badJsonServer = createMcpServer({
      env,
      bridgeDir: dir,
      capture: async () => {
        captures++
        return SAMPLE_IMG
      },
      valen,
    })
    const badReply = await callTool(badJsonServer, 3, 'skydive_observe', {})
    assert.equal(badReply.result.isError, true)
    assert.match(badReply.result.content[0].text, /invalid JSON|Refusing to fall back/i)
    assert.equal(captures, 0)

    // 4. SKYDIVE_MCP_BRIDGE_ONLY=1 refuses standalone capture even when bridge.json is absent.
    const emptyDir = join(base, 'empty-mcp')
    const strictServer = createMcpServer({
      env: { SKYDIVE_MCP_BRIDGE_ONLY: '1' },
      bridgeDir: emptyDir,
      capture: async () => {
        captures++
        return SAMPLE_IMG
      },
    })
    const strictReply = await callTool(strictServer, 4, 'skydive_observe', {})
    assert.equal(strictReply.result.isError, true)
    assert.match(strictReply.result.content[0].text, /refusing to fall back/i)
    assert.equal(captures, 0)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('discovery retries once when bridge.json rotates mid-call after a desktop restart', async () => {
  const token1 = generateBridgeToken()
  const token2 = generateBridgeToken()
  const bridge2 = await startBridge({
    port: 0,
    token: token2,
    observe: async () => SAMPLE_IMG,
  })
  try {
    let reads = 0
    const server = createMcpServer({
      env: {},
      bridgeDir: '/virtual/mcp',
      discovery: () => {
        reads++
        if (reads === 1) {
          // Simulate stale first read right before desktop restarted with new token on same/new port.
          return { ok: true, host: '127.0.0.1', pid: process.pid, port: bridge2.port, token: token1, startedAt: new Date().toISOString() }
        }
        return { ok: true, host: '127.0.0.1', pid: process.pid, port: bridge2.port, token: token2, startedAt: new Date().toISOString() }
      },
      capture: async () => {
        throw Error('must never fall back to captureNative')
      },
    })
    const obs = await server.runTool('skydive_observe', {})
    assert.equal(JSON.parse(obs.content[1].text).source, 'bridge')
    assert.equal(reads, 2)
  } finally {
    await bridge2.close()
  }
})

test('setting SKYDIVE_MCP_TOKEN without SKYDIVE_MCP_PORT fails closed without falling back to standalone capture or leaking token', async () => {
  const token = 'token-without-port-secret-1234567890'
  assert.throws(
    () => createBridgeClient({ env: { SKYDIVE_MCP_TOKEN: token } }),
    /SKYDIVE_MCP_PORT is required/,
  )
  assert.throws(
    () =>
      createMcpServer({
        env: { SKYDIVE_MCP_TOKEN: token },
        capture: async () => {
          throw Error('must never fall back to standalone capture')
        },
      }),
    /SKYDIVE_MCP_PORT is required/,
  )

  const st = await getMcpStatus({
    env: { SKYDIVE_MCP_TOKEN: token },
    bridgeDir: null,
    exec: async () => {
      throw Error('no tesseract')
    },
  })
  assert.equal(st.bridge.source, 'env')
  assert.equal(st.bridge.online, false)
  assert.equal(st.bridge.discoveryState, 'not-used')
  assert.match(st.bridge.error, /SKYDIVE_MCP_PORT is required/)
  assert.equal(st.permissions.observe, 'blocked-bridge-unavailable')
  assert.equal(JSON.stringify(st).includes(token), false)
})

test('a lost response never replays a desktop operation after discovery rotates', async () => {
  for (const [tool, args] of [
    ['skydive_act', { live: true, actions: [{ name: 'scroll', dy: 20 }] }],
    ['skydive_act', { live: true, command: 'scroll down' }],
    ['skydive_annotate', { actions: [{ name: 'mark', x: 120, y: 140 }] }],
    ['skydive_stop', {}],
  ]) {
    const deliveries = []
    let port = 43210
    const server = createMcpServer({
      env: {},
      bridgeDir: '/virtual/mcp',
      discovery: () => ({ ok: true, port, token: 'fixture' }),
      fetcher: async (url, init) => {
        assert.equal(init.method, 'POST')
        deliveries.push(new URL(url).port)
        if (deliveries.length === 1) {
          port++
          throw new TypeError('Response lost after acceptance')
        }
        return Response.json({ ok: true, count: 1 })
      },
    })
    await assert.rejects(server.runTool(tool, args), /Response lost/)
    assert.deepEqual(deliveries, ['43210'])
    // A separate, intentional request can use the new bridge.
    await server.runTool(tool, args)
    assert.deepEqual(deliveries, ['43210', '43211'])
  }
})

test('locate never annotates a new session with coordinates from a previous capture', async () => {
  let token = 'first'
  const sent = []
  const server = createMcpServer({
    env: {},
    bridgeDir: '/virtual/mcp',
    discovery: () => ({ ok: true, port: 43210, token }),
    fetcher: async (url, init) => {
      sent.push(init.method)
      return Response.json({ ok: true, image: SAMPLE_IMG, count: 1 })
    },
    valen: {
      locate: async () => {
        token = 'second'
        return { x: 100, y: 80, width: 40, height: 30 }
      },
    },
  })
  const args = { target: 'Save', annotate: true }
  await assert.rejects(server.runTool('skydive_locate', args), /bridge changed/i)
  assert.deepEqual(sent, ['GET'])
  await server.runTool('skydive_locate', args)
  assert.deepEqual(sent, ['GET', 'GET', 'POST'])
})

test('splitDataUrl and image_url enforce type, canonical base64, MIME normalization, and 10 MiB limit', async () => {
  // Exact 10 MiB boundary (10,485,760 bytes => 13,981,014 base64 chars + "==") is allowed.
  const exactMaxData = 'A'.repeat((Math.floor(MAX_IMAGE_BYTES / 3) * 4) + 2) + '=='
  const exactParsed = splitDataUrl(`data:image/png;base64,${exactMaxData}`)
  assert.equal(exactParsed.mimeType, 'image/png')
  assert.equal(exactParsed.data.length, exactMaxData.length)

  // 10 MiB + 1 byte and 10 MiB + 2 bytes must be rejected before decoding or forwarding.
  const overByOne = `data:image/png;base64,${'A'.repeat((Math.floor(MAX_IMAGE_BYTES / 3) * 4) + 3)}=`
  const overByTwo = `data:image/png;base64,${'A'.repeat((Math.floor(MAX_IMAGE_BYTES / 3) + 1) * 4)}`
  assert.throws(() => splitDataUrl(overByOne), /10 MiB/)
  assert.throws(() => splitDataUrl(overByTwo), /10 MiB/)

  // Non-string values must never be coerced via String(...).
  const spoofingObj = { toString: () => SAMPLE_IMG }
  for (const bad of [null, undefined, 123, true, {}, [], [SAMPLE_IMG], spoofingObj]) {
    assert.throws(() => splitDataUrl(bad), /base64/)
  }

  // Malformed base64 payloads, padding, whitespace, empty payloads, and disallowed MIME types must be rejected.
  for (const badUrl of [
    '',
    'data:image/png;base64,',
    'data:image/png;base64,A',
    'data:image/png;base64,AA',
    'data:image/png;base64,AAA',
    'data:image/png;base64,A==',
    'data:image/png;base64,AA=',
    'data:image/png;base64,====',
    'data:image/png;base64,A===',
    'data:image/png;base64,AA=A',
    'data:image/png;base64,==AA',
    'data:image/png;base64,AAAA=',
    'data:image/png;base64,AA== ',
    'data:image/png;base64, AA==',
    'data:image/png;base64,AA\n==',
    'data:image/png;base64,not!!valid==',
    'data:image/png;base64,AA-_',
    'data:image/svg+xml;base64,AAAA',
    'data:image/gif;base64,AAAA',
    'data:image/png;charset=utf-8;base64,AAAA',
  ]) {
    assert.throws(() => splitDataUrl(badUrl), /base64/, `Expected rejection for ${JSON.stringify(badUrl)}`)
  }

  // image/jpg (including mixed case) normalizes to image/jpeg across splitDataUrl, skydive_observe, and skydive_locate.
  assert.deepEqual(splitDataUrl('DATA:IMAGE/JPG;BASE64,AQID'), { mimeType: 'image/jpeg', data: 'AQID' })
  assert.deepEqual(splitDataUrl('data:image/webp;base64,AA=='), { mimeType: 'image/webp', data: 'AA==' })

  const calls = []
  const locatedImages = []
  const server = createMcpServer({
    bridge: null,
    capture: async () => {
      calls.push('capture')
      return SAMPLE_IMG
    },
    ocr: {
      scan: async () => {
        calls.push('ocr')
        return []
      },
      clear() {},
    },
    valen: {
      locate: async ({ image }) => {
        locatedImages.push(image)
        return { x: 10, y: 20, width: 30, height: 40 }
      },
    },
  })

  await assert.rejects(
    server.runTool('skydive_locate', { target: 'Save', image_url: overByOne }),
    /10 MiB/,
  )
  await assert.rejects(
    server.runTool('skydive_observe', { image_url: spoofingObj }),
    /base64/,
  )
  await assert.rejects(
    server.runTool('skydive_observe', { image_url: 'data:image/png;base64,A===' }),
    /base64/,
  )
  assert.deepEqual(calls, [])
  assert.deepEqual(locatedImages, [])

  const observed = await server.runTool('skydive_observe', { image_url: 'data:image/jpg;base64,AQID' })
  assert.equal(observed.content[0].mimeType, 'image/jpeg')
  assert.equal(observed.content[0].data, 'AQID')
  assert.equal(JSON.parse(observed.content[1].text).mimeType, 'image/jpeg')

  await server.runTool('skydive_locate', { target: 'Save', image_url: 'data:image/jpg;base64,AQID' })
  assert.deepEqual(locatedImages, ['data:image/jpeg;base64,AQID'])
})

test('readImageFile accepts normal tmpdir images and rejects symlinks, symlinked parents, and empty files', async () => {
  const base = await mkdtemp(join(tmpdir(), 'skydive-mcp-img-'))
  try {
    const realDir = join(base, 'real')
    const nestedDir = join(realDir, 'nested')
    await mkdir(nestedDir, { recursive: true })

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    const pngFile = join(realDir, 'ok.png')
    const jpgFile = join(nestedDir, 'photo.JPG')
    const emptyFile = join(realDir, 'empty.png')
    await writeFile(pngFile, pngBytes)
    await writeFile(jpgFile, Buffer.from('jpeg-data'))
    await writeFile(emptyFile, Buffer.alloc(0))

    // Normal tmpdir paths work directly and through skydive_observe.
    assert.equal(await readImageFile(pngFile), `data:image/png;base64,${pngBytes.toString('base64')}`)
    assert.equal(
      await readImageFile(jpgFile),
      `data:image/jpeg;base64,${Buffer.from('jpeg-data').toString('base64')}`,
    )

    const server = createMcpServer({
      bridge: null,
      capture: async () => {
        throw Error('capture should not run')
      },
    })
    const obs = await server.runTool('skydive_observe', { image_path: pngFile })
    assert.equal(obs.content[0].mimeType, 'image/png')
    assert.equal(obs.content[0].data, pngBytes.toString('base64'))
    assert.equal(JSON.parse(obs.content[1].text).source, 'input')

    // Reject empty 0-byte file and invalid paths/extensions.
    await assert.rejects(readImageFile(emptyFile), /empty/)
    await assert.rejects(readImageFile(''), /non-empty string/)
    await assert.rejects(readImageFile('   '), /non-empty string/)
    await assert.rejects(readImageFile(null), /non-empty string/)
    await assert.rejects(readImageFile(join(realDir, 'note.svg')), /Unsupported image extension/)

    // Reject symlinked parent directories (junction on Windows, dir symlink on POSIX).
    const linkDir = join(base, 'link-dir')
    await symlink(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')
    await assert.rejects(readImageFile(join(linkDir, 'ok.png')), /symlinked directories/)
    await assert.rejects(readImageFile(join(linkDir, 'nested', 'photo.JPG')), /symlinked directories/)
    await assert.rejects(
      server.runTool('skydive_observe', { image_path: join(linkDir, 'ok.png') }),
      /symlinked directories/,
    )

    // Reject leaf file symlink on OSes that allow creating file symlinks, plus via injected lstat everywhere.
    const leafLink = join(base, 'leaf-link.png')
    let createdLeafLink = false
    try {
      await symlink(pngFile, leafLink)
      createdLeafLink = true
    } catch (err) {
      if (process.platform !== 'win32' || (err.code !== 'EPERM' && err.code !== 'EACCES')) throw err
    }
    if (createdLeafLink) {
      await assert.rejects(readImageFile(leafLink), /regular file/)
    }
    await assert.rejects(
      readImageFile(pngFile, undefined, {
        lstat: async (p) =>
          p.endsWith('ok.png')
            ? { isFile: () => false, isSymbolicLink: () => true, size: 4 }
            : { isFile: () => false, isSymbolicLink: () => false, size: 0 },
        read: async () => {
          throw Error('read must not be called for leaf symlink')
        },
      }),
      /regular file/,
    )

    // On POSIX, verify macOS /var system symlink exemption allows /var/folders/... while still blocking user symlinks.
    if (process.platform !== 'win32') {
      const macPath = '/var/folders/xx/T/ok.png'
      const macUrl = await readImageFile(macPath, undefined, {
        platform: 'darwin',
        lstat: async (p) =>
          p === macPath
            ? { isFile: () => true, isSymbolicLink: () => false, size: 3 }
            : { isFile: () => false, isSymbolicLink: () => p === '/var', size: 0 },
        read: async () => Buffer.from([1, 2, 3]),
      })
      assert.equal(macUrl, 'data:image/png;base64,AQID')

      await assert.rejects(
        readImageFile('/var/folders/xx/link/ok.png', undefined, {
          platform: 'darwin',
          lstat: async (p) => ({
            isFile: () => p.endsWith('ok.png'),
            isSymbolicLink: () => p === '/var' || p === '/var/folders/xx/link',
            size: 3,
          }),
          read: async () => Buffer.from([1, 2, 3]),
        }),
        /symlinked directories/,
      )
    }
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('readImageFile enforces post-read TOCTOU size/empty guards and propagates AbortSignal', async () => {
  const dirStat = { isFile: () => false, isSymbolicLink: () => false, size: 0 }
  const fakePath = join(tmpdir(), 'skydive-toctou.png')

  // Pre-read oversized file rejects before calling read.
  let preReadCalled = false
  await assert.rejects(
    readImageFile(fakePath, undefined, {
      lstat: async (p) => (p.endsWith('skydive-toctou.png') ? { isFile: () => true, isSymbolicLink: () => false, size: MAX_IMAGE_BYTES + 1 } : dirStat),
      read: async () => {
        preReadCalled = true
        return Buffer.alloc(1)
      },
    }),
    /10 MiB/,
  )
  assert.equal(preReadCalled, false)

  // Post-read TOCTOU growth (lstat saw 16 bytes, read returned > 10 MiB) must be rejected.
  await assert.rejects(
    readImageFile(fakePath, undefined, {
      lstat: async (p) => (p.endsWith('skydive-toctou.png') ? { isFile: () => true, isSymbolicLink: () => false, size: 16 } : dirStat),
      read: async () => Buffer.alloc(MAX_IMAGE_BYTES + 1),
    }),
    /10 MiB/,
  )

  // Post-read TOCTOU truncation to 0 bytes must be rejected.
  await assert.rejects(
    readImageFile(fakePath, undefined, {
      lstat: async (p) => (p.endsWith('skydive-toctou.png') ? { isFile: () => true, isSymbolicLink: () => false, size: 16 } : dirStat),
      read: async () => Buffer.alloc(0),
    }),
    /empty/,
  )

  // AbortSignal is forwarded to readFile and aborts mid-read cleanly.
  const controller = new AbortController()
  const readStarted = Promise.withResolvers()
  let receivedSignal = null
  const pendingRead = readImageFile(fakePath, controller.signal, {
    lstat: async (p) => (p.endsWith('skydive-toctou.png') ? { isFile: () => true, isSymbolicLink: () => false, size: 16 } : dirStat),
    read: async (_file, opts) => {
      receivedSignal = opts?.signal
      readStarted.resolve()
      return new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true })
      })
    },
  })
  await readStarted.promise
  assert.equal(receivedSignal, controller.signal)
  controller.abort(Error('aborted image read'))
  await assert.rejects(pendingRead, /aborted image read/)

  // Pre-aborted signal aborts before stat or read is called.
  const preAborted = new AbortController()
  preAborted.abort(Error('already cancelled'))
  let touchedFs = false
  await assert.rejects(
    readImageFile(fakePath, preAborted.signal, {
      lstat: async () => {
        touchedFs = true
        return dirStat
      },
      read: async () => {
        touchedFs = true
        return Buffer.alloc(1)
      },
    }),
    /already cancelled/,
  )
  assert.equal(touchedFs, false)

  // End-to-end tool call propagates signal into getImage -> readImageFile.
  const server = createMcpServer({ bridge: null, capture: async () => SAMPLE_IMG })
  await assert.rejects(
    server.runTool('skydive_observe', { image_path: fakePath }, preAborted.signal),
    /already cancelled/,
  )
})

test('skydive_locate with annotate: true and supplied image fails fast on bridge error before uploading to Valen', async () => {
  const base = await mkdtemp(join(tmpdir(), 'skydive-mcp-annotate-err-'))
  try {
    const imgPath = join(base, 'supplied.png')
    await writeFile(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    let valenCalls = 0
    const strictServer = createMcpServer({
      env: { SKYDIVE_MCP_BRIDGE_ONLY: '1' },
      bridgeDir: join(base, 'missing-bridge-dir'),
      valen: {
        locate: async () => {
          valenCalls++
          return { x: 10, y: 20, width: 30, height: 40 }
        },
      },
    })

    await assert.rejects(
      strictServer.runTool('skydive_locate', { target: 'Save', image_url: SAMPLE_IMG, annotate: true }),
      /refusing to fall back/i,
    )
    await assert.rejects(
      strictServer.runTool('skydive_locate', { target: 'Save', image_path: imgPath, annotate: true }),
      /refusing to fall back/i,
    )
    assert.equal(valenCalls, 0)

    // Untrusted/corrupted discovery file also fails fast before uploading to Valen.
    const corruptServer = createMcpServer({
      env: {},
      bridgeDir: '/virtual/mcp',
      discovery: () => ({ ok: false, reason: 'invalid', error: 'Corrupt bridge discovery file.' }),
      valen: {
        locate: async () => {
          valenCalls++
          return { x: 10, y: 20, width: 30, height: 40 }
        },
      },
    })

    await assert.rejects(
      corruptServer.runTool('skydive_locate', { target: 'Save', image_url: SAMPLE_IMG, annotate: true }),
      /Corrupt bridge discovery file/,
    )
    await assert.rejects(
      corruptServer.runTool('skydive_locate', { target: 'Save', image_path: imgPath, annotate: true }),
      /Corrupt bridge discovery file/,
    )
    assert.equal(valenCalls, 0)

    // Without annotate: true, supplied image still succeeds without needing a bridge.
    const okRes = await corruptServer.runTool('skydive_locate', {
      target: 'Save',
      image_url: SAMPLE_IMG,
      annotate: false,
    })
    assert.equal(valenCalls, 1)
    assert.equal(JSON.parse(okRes.content[0].text).source, 'input')
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
