import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { startBridge } from '../desktop/bridge.mjs'
import { createBridgeClient, createMcpServer } from '../desktop/mcp.mjs'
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
