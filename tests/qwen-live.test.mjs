import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { setImmediate as tick, setTimeout as delay } from 'node:timers/promises'
import { qwenConfig, publicQwenConfig } from '../desktop/live/config.mjs'
import { liveOptions, LiveSession, submitLiveProposal } from '../desktop/live/index.mjs'
import { executionSettings } from '../desktop/native-route.mjs'
import { Session } from '../src/session.mjs'
import { LIVE_TOOL_NAME } from '../desktop/live/tools.mjs'
import { synthesize } from '../desktop/live/streams/synthetic.mjs'

const env = { DASHSCOPE_API_KEY: 'test-only', DASHSCOPE_WORKSPACE_ID: 'ws-123' }
const frame = 'data:image/jpeg;base64,YWJj'

test('Qwen requires a destination, validates configuration and keeps keys out of renderer IPC', () => {
  assert.equal(qwenConfig({}), null)
  assert.equal(qwenConfig({ DASHSCOPE_API_KEY: 'test-only' }), null)
  const cfg = qwenConfig({ ...env, LIVE_VIDEO_FPS: '2', LIVE_VIDEO_QUALITY: '500', LIVE_INPUT_MODE: 'invalid' })
  assert.equal(cfg.endpoint, 'wss://ws-123.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime')
  assert.equal(cfg.model, 'qwen3.8-omni-flash-realtime')
  assert.equal(cfg.inputMode, 'text')
  assert.equal(cfg.frameIntervalMs, 500)
  assert.equal(cfg.quality, 84)
  assert(!JSON.stringify(publicQwenConfig(cfg)).includes(env.DASHSCOPE_API_KEY))
  assert.throws(() => qwenConfig({ ...env, DASHSCOPE_WORKSPACE_ID: 'other.example/path' }))
  assert.throws(() => qwenConfig({ ...env, QWEN_REALTIME_MODEL: 'other/model' }))
  assert.throws(() => qwenConfig({ DASHSCOPE_API_KEY: 'test', QWEN_REALTIME_URL: 'wss://other.example' }))
  assert.throws(() => liveOptions({ qwenLive: cfg }, { provider: 'qwen', inputMode: 'bad' }))
  const url = 'wss://cn-beijing.maas.qianwenaiapi.com/api-ws/v1/realtime'
  assert.equal(qwenConfig({ DASHSCOPE_API_KEY: 'test', QWEN_REALTIME_URL: url }).endpoint, url)
  assert.throws(() => qwenConfig({ ...env, QWEN_REALTIME_URL: url }))
})

class Socket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  sent = []
  constructor(url, { headers }) {
    super()
    assert.equal(headers.Authorization, 'Bearer test-only')
    assert(!url.includes('test-only'))
  }
  send(data) {
    const event = JSON.parse(data)
    this.sent.push(event)
    if (event.type === 'response.create') this.emit('next')
  }
  close() {
    this.readyState = 3
  }
  async deliver(type, fields = {}) {
    this.emit('message', JSON.stringify({ type, ...fields }))
    await tick()
  }
}

async function connect(t, handlers = {}, inputMode = 'text') {
  const errors = []
  const options = liveOptions({ qwenLive: qwenConfig(env) }, { provider: 'qwen', inputMode }, null, () =>
    live.sendFrame(frame, { force: true }),
  )
  const live = new LiveSession(
    { ...options, Socket, tagFrame: (image) => ({ image, scaleY: 1 }) },
    { onError: (message) => errors.push(message), ...handlers },
  )
  t.after(() => live.close())
  const pending = live.connect()
  const socket = live.socket
  socket.emit('open')
  await socket.deliver('session.updated')
  await pending
  const start = async (id) => {
    await live.protocol.submit('Click the button')
    await socket.deliver('response.created', { response: { id } })
  }
  const finish = (id, output) => socket.deliver('response.done', { response: { id, status: 'completed', output } })
  const call = (
    id,
    args = JSON.stringify({
      frameId: live.frameContext?.frameId,
      goal: 'click',
      actions: [{ name: 'click', x: 500, y: 500 }],
    }),
  ) => ({ type: 'function_call', name: LIVE_TOOL_NAME, call_id: id, arguments: args })
  const results = () =>
    socket.sent.filter((e) => e.item?.type === 'function_call_output').map((e) => JSON.parse(e.item.output))
  return { live, socket, start, finish, call, results, errors }
}

test('Live errors identify Qwen, including before a session opens', () => {
  const options = liveOptions({ qwenLive: qwenConfig(env) }, { provider: 'qwen' })
  assert.throws(() => new LiveSession({ ...options, apiKey: '' }), /Qwen Live/)
  const live = new LiveSession(options)
  assert.throws(() => live.setScreenSharing(true), /Qwen Live/)
  assert.throws(() => live.protocol.audio('abc'), /断开/)
})

test('Qwen translates setup, text and screen input, audio and transcript events', async (t) => {
  const audio = [],
    texts = []
  const { live, socket, start, finish } = await connect(t, {
    onAudioChunk: (chunk) => audio.push(chunk),
    onText: (entry) => texts.push(entry.text),
  })
  assert.equal(socket.sent[0].session.tools[0].name, LIVE_TOOL_NAME)
  assert.equal(socket.sent[0].session.tools[0].parameters.type, 'object')
  assert.equal(live.sendFrame(frame), null)
  live.setScreenSharing(true)
  assert.throws(() => live.sendFrame('bad'), /Qwen Live/)
  await start('r')
  assert.deepEqual(
    socket.sent.slice(1).map((e) => e.type),
    [
      'input_audio_buffer.append',
      'input_image_buffer.append',
      'input_audio_buffer.commit',
      'conversation.item.create',
      'response.create',
    ],
  )
  await socket.deliver('response.audio.delta', { response_id: 'r', delta: 'AAAA' })
  await socket.deliver('response.text.done', { response_id: 'r', text: 'hello' })
  assert.equal(audio[0].sampleRate, 24000)
  assert.deepEqual(texts, ['hello'])
  await finish('r', [])
  assert.equal(live.protocol.busy, false)
  live.close()
  assert.throws(() => live.protocol.audio('abc'), /断开/)
})

test('malformed arguments reject one tool only and malformed output leaves the socket usable', async (t) => {
  let proposals = 0
  const { live, start, finish, call, results } = await connect(t, { onProposeActions: () => proposals++ })
  live.setScreenSharing(true)
  await start('first')
  await finish('first', [call('broken', '{')])
  assert.equal(results()[0].reason, 'invalid_actions')
  assert.equal(results()[0].status, 'rejected')
  await start('second')
  await finish('second', {})
  await start('third')
  await finish('third', [])
  assert.equal(proposals, 0)
  assert(live.ready && !live.protocol.busy)
})

test('interrupted and stale response IDs cannot act on the next turn', async (t) => {
  let proposals = 0
  const { live, socket, start, finish, call } = await connect(t, { onProposeActions: () => proposals++ })
  live.setScreenSharing(true)
  await start('old')
  live.interrupt('user_interrupt')
  assert.equal(socket.sent.at(-1).type, 'response.cancel')
  await start('current')
  await finish('old', [call('late')])
  assert.equal(live.protocol.request.id, 'current')
  await finish('current', [])
  assert.equal(proposals, 0)
})

for (const [status, reason] of [
  ['rejected', 'user_rejected'],
  ['cancelled', 'cancelled'],
]) {
  test('intentional ' + status + ' returns a result without an error or retry', async (t) => {
    const { live, start, finish, call, results, errors } = await connect(t, {
      onProposeActions: () => ({ status, reason, executed: false }),
    })
    live.setScreenSharing(true)
    await start('r')
    await finish('r', [call('stop')])
    assert.equal(results()[0].status, status)
    assert.deepEqual(errors, [])
    assert(live.ready && !live.protocol.busy)
  })
}

test('Qwen keeps local execution errors out of tool results', async (t) => {
  const { live, start, finish, call, results } = await connect(t, {
    onProposeActions() {
      throw Error('private window title')
    },
  })
  live.setScreenSharing(true)
  await start('failed')
  await finish('failed', [call('fail')])
  assert.equal(results()[0].status, 'failed')
  assert.doesNotMatch(JSON.stringify(results()), /private window title/)
})

test('Qwen microphone takeover cancels approval and stops the next step after an approved click', async (t) => {
  const clicks = []
  const session = new Session({
    focusToken: () => 'window',
    plan(task) {
      task.observe({ hash: 'screen-' + clicks.length })
      return task.rounds === 1 ? task.live.actions : [{ name: 'done', text: 'OK' }]
    },
    perform: (action) => clicks.push(action.name),
  }, () => {})
  session.config = executionSettings(
    { mode: 'qwen-live', desktop: true, askPolicy: 'turbo' },
    { qwenLive: qwenConfig(env) },
  )
  assert.equal(session.config.askPolicy, 'always')
  t.after(() => session.stop())
  let proposal
  const { live, socket, call, finish, results } = await connect(t, {
    onProposeActions: (entry) => (proposal = submitLiveProposal(session, entry)),
  }, 'microphone')
  live.setMicActive(true)
  live.setScreenSharing(true)
  const speech = new Float32Array(1600).fill(0.1)
  live.pushAudio(speech)
  async function propose(id) {
    live.pushAudio(new Float32Array(12800))
    await tick()
    assert.equal(socket.sent.at(-1).type, 'response.create')
    await socket.deliver('response.created', { response: { id } })
    await finish(id, [call('call-' + id)])
    assert.equal(session.state.phase, 'review')
    return session.state.id
  }
  const stale = await propose('first')
  live.pushAudio(speech)
  session.review(stale, true)
  await tick()
  assert.deepEqual(clicks, [])
  assert.equal(live.pendingCalls.size, 0)

  const current = await propose('second')
  session.review(current, true)
  await proposal
  await tick()
  assert.deepEqual(clicks, ['click'])
  assert.equal(results().at(-1).status, 'executed')
  // Interruption during the repaint delay must cancel the queued follow-up.
  live.pushAudio(speech)
  await delay(400)
  assert.equal(socket.sent.filter((e) => e.type === 'response.create').length, 2)
  assert.equal(live.protocol.recording, true)
})

test('12 successful interactions stop before requesting a thirteenth response', async (t) => {
  const { live, socket, start, finish, call, results, errors } = await connect(t, {
    onProposeActions: (entry) => ({
      status: 'executed',
      executed: true,
      verified: true,
      executedActions: entry.actions,
    }),
  })
  live.setScreenSharing(true)
  await start('r0')
  for (let i = 0; i < 12; i++) {
    if (i) {
      await new Promise((resolve) => socket.once('next', resolve))
      await socket.deliver('response.created', { response: { id: 'r' + i } })
    }
    await finish('r' + i, [call('call' + i)])
  }
  assert.equal(results().length, 12)
  assert.equal(socket.sent.filter((e) => e.type === 'response.create').length, 12)
  assert.match(errors[0], /上限/)
  assert(!live.protocol.busy)
})

test('synthetic input uses the Windows fallback and passes text only via stdin', async () => {
  const text = '中文 $example'
  const launch = (exe, args, options) => {
    assert.match(exe.replaceAll('\\', '/'), /^C:\/Windows\/System32\/WindowsPowerShell\/v1\.0\/powershell\.exe$/)
    assert.equal(options.windowsHide, true)
    assert(!args.join(' ').includes(text))
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() })
    child.stdin.on('data', (chunk) => assert.equal(Buffer.from(chunk.toString(), 'base64').toString(), text))
    setImmediate(() => {
      child.stdout.end(Buffer.from([1, 2]))
      child.emit('close', 0)
    })
    return child
  }
  const runtime = { platform: 'win32', systemRoot: '', launch }
  assert.deepEqual(await synthesize(text, undefined, runtime), Buffer.from([1, 2]))
  assert.throws(() => synthesize('x'.repeat(301), undefined, runtime))
  assert.throws(() => synthesize(text, undefined, { platform: 'linux' }))
})
