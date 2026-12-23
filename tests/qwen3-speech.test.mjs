import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runDoctor } from '../desktop/doctor.mjs'
import {
  DEFAULT_SPEECH_PACK,
  QWEN3_ASR_MODEL_NAME,
  QWEN3_SPEECH_PACK,
  SILERO_VAD_FILE,
  SILERO_VAD_SPEC,
  detectVoiceFiles,
  installSpeechPack,
  listSpeechPacks,
  normalizeSpeechHotwords,
  packModelFiles,
  parseSpeechPackId,
  qwen3ModelFiles,
  resolveSpeechSelection,
  resolveVoice,
} from '../desktop/speech-packs.mjs'
import { Qwen3Speech, Speech } from '../desktop/speech.mjs'
import { SpeechPool } from '../desktop/speech-pool.mjs'
import { runSpeechWorker } from '../desktop/speech-worker.mjs'

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function tempDir(t, prefix = 'skydive-qwen3-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeQwen3Dir(dir, tag = 'v1', { withVad = true } = {}) {
  mkdirSync(join(dir, 'tokenizer'), { recursive: true })
  writeFileSync(join(dir, 'conv_frontend.onnx'), `conv-${tag}`)
  writeFileSync(join(dir, 'encoder.int8.onnx'), `enc-${tag}`)
  writeFileSync(join(dir, 'decoder.int8.onnx'), `dec-${tag}`)
  writeFileSync(join(dir, 'tokenizer', 'vocab.json'), `{"v":"${tag}"}`)
  writeFileSync(join(dir, 'tokenizer', 'merges.txt'), `merges-${tag}\n`)
  writeFileSync(join(dir, 'tokenizer', 'tokenizer_config.json'), '{}')
  if (withVad) writeFileSync(join(dir, SILERO_VAD_FILE), `vad-${tag}`)
  return dir
}

test('Qwen3 pack metadata, aliases, hotwords sanitization, and file validation', (t) => {
  for (const alias of ['qwen3', 'qwen3-asr', 'qwen3-asr-0.6b', 'accurate', 'high-accuracy', QWEN3_ASR_MODEL_NAME]) {
    assert.equal(parseSpeechPackId(alias), QWEN3_SPEECH_PACK)
  }

  assert.equal(normalizeSpeechHotwords(' 京me，飞书、Turbo\nPR;\tGitHub '), '京me, 飞书, Turbo, PR, GitHub')
  assert.equal(normalizeSpeechHotwords('a'.repeat(700)).length, 500)
  assert.equal(normalizeSpeechHotwords(null), '')

  const root = tempDir(t)
  const dir = makeQwen3Dir(join(root, QWEN3_ASR_MODEL_NAME))
  const files = qwen3ModelFiles(dir)
  assert.ok(files)
  assert.equal(files.convFrontend, join(dir, 'conv_frontend.onnx'))
  assert.equal(files.encoder, join(dir, 'encoder.int8.onnx'))
  assert.equal(files.decoder, join(dir, 'decoder.int8.onnx'))
  assert.equal(files.tokenizer, join(dir, 'tokenizer'))
  assert.equal(files.vad, join(dir, SILERO_VAD_FILE))
  assert.equal(detectVoiceFiles(dir)?.pack, QWEN3_SPEECH_PACK)
  assert.equal(packModelFiles(QWEN3_SPEECH_PACK, dir)?.encoder, files.encoder)

  // Missing required tokenizer file or VAD fails closed.
  const noTok = makeQwen3Dir(join(root, 'no-tok'))
  rmSync(join(noTok, 'tokenizer', 'merges.txt'))
  assert.equal(qwen3ModelFiles(noTok), undefined)

  const noVad = makeQwen3Dir(join(root, 'no-vad'), 'v1', { withVad: false })
  assert.equal(qwen3ModelFiles(noVad), undefined)
  assert.ok(qwen3ModelFiles(noVad, { vadPath: join(dir, SILERO_VAD_FILE) }))

  // Symlinked tokenizer directory is rejected.
  const symTok = makeQwen3Dir(join(root, 'sym-tok'))
  rmSync(join(symTok, 'tokenizer'), { recursive: true, force: true })
  symlinkSync(join(dir, 'tokenizer'), join(symTok, 'tokenizer'))
  assert.equal(qwen3ModelFiles(symTok), undefined)

  // Explicit SKYDIVE_ASR_DIR resolves Qwen3 cleanly via resolveVoice().
  const fromEnv = resolveVoice({ env: { HOME: root, SKYDIVE_ASR_DIR: dir } })
  assert.equal(fromEnv?.pack, QWEN3_SPEECH_PACK)
  assert.equal(fromEnv?.source, 'env')
  assert.equal(fromEnv?.dir, dir)
})

test('resolveSpeechSelection keeps explicit qwen3 across all languages and doctor reports it', async (t) => {
  const root = tempDir(t)
  const qwenDir = makeQwen3Dir(join(root, '.cache', 'open-skydive', QWEN3_ASR_MODEL_NAME))
  const packs = listSpeechPacks({ env: { HOME: root }, resourcesPath: '', appRoot: root })
  const byId = Object.fromEntries(packs.map((p) => [p.id, p]))
  assert.equal(byId.qwen3.installed, true)
  assert.equal(byId.qwen3.supportsHotwords, true)
  assert.equal(byId.qwen3.dir, qwenDir)

  for (const lang of ['zh', 'en', 'bn', 'hi', 'pl', 'auto']) {
    const sel = resolveSpeechSelection({ pack: QWEN3_SPEECH_PACK, language: lang, packs: byId })
    assert.equal(sel.effectivePack, QWEN3_SPEECH_PACK)
    assert.equal(sel.ready, true)
  }

  // Implicit fallback selects installed qwen3 when default zh-en is absent.
  assert.equal(resolveSpeechSelection({ language: 'zh', packs: byId }).effectivePack, QWEN3_SPEECH_PACK)

  const report = await runDoctor({
    platform: 'darwin',
    env: { HOME: root },
    config: {},
    resourcesPath: '',
    appRoot: root,
    exec: async () => {
      throw Error('skip')
    },
    checkTts: async () => ({ available: false, reason: 'missing_engine', voices: [] }),
  })
  const speechCheck = report.checks.find((c) => c.id === 'speech')
  assert.equal(speechCheck.status, 'ok')
  assert.match(speechCheck.detail, /Qwen3-ASR 0\.6B \+ Silero VAD/)
})

test('Qwen3Speech configures qwen3Asr with hotwords, scopes Chinese language option, and handles drain/unrecognized', (t) => {
  const dir = makeQwen3Dir(join(tempDir(t), QWEN3_ASR_MODEL_NAME))
  const calls = { recConfigs: [], vadConfigs: [], streamOptions: [], flushed: 0, resets: 0 }
  const segments = []
  const outputs = ['打开京me', '', 'Open GitHub in Chrome.']

  const sherpa = {
    Vad: class {
      constructor(cfg) {
        calls.vadConfigs.push(cfg)
      }
      acceptWaveform(samples) {
        if (samples[0] > 0.5) segments.push({ samples: new Float32Array(3200).fill(0.2) })
      }
      isEmpty() {
        return segments.length === 0
      }
      front(enableExternalBuffer) {
        assert.equal(enableExternalBuffer, false)
        return segments[0]
      }
      pop() {
        segments.shift()
      }
      flush() {
        calls.flushed++
        segments.push({ samples: new Float32Array(3200).fill(0.3) })
      }
      clear() {
        segments.length = 0
      }
      reset() {
        calls.resets++
      }
    },
    OfflineRecognizer: class {
      constructor(cfg) {
        calls.recConfigs.push(cfg)
      }
      createStream() {
        const opts = {}
        return {
          options: opts,
          setOption(k, v) {
            opts[k] = v
            calls.streamOptions.push([k, v])
          },
          acceptWaveform() {},
        }
      }
      decode(stream) {
        stream.text = outputs.shift() ?? ''
      }
      getResult(stream) {
        return { text: stream.text }
      }
    },
  }

  const emitted = []
  let unrecognized = 0
  const speech = new Qwen3Speech(dir, (text, final) => emitted.push([text, final]), 'fast', {
    language: 'zh',
    hotwords: '京me，飞书, Turbo',
    sherpa,
    onUnrecognized: () => unrecognized++,
  })
  assert.equal(calls.recConfigs[0].modelConfig.qwen3Asr.hotwords, '京me, 飞书, Turbo')
  assert.equal(calls.vadConfigs[0].sileroVad.minSilenceDuration, 0.5)

  // Chinese sets stream option language=Chinese.
  speech.push(new Float32Array([0.8, 0.8]))
  assert.deepEqual(emitted, [['打开京me', true]])
  assert.deepEqual(calls.streamOptions, [['language', 'Chinese']])

  // Blank decode emits unrecognized instead of empty text.
  speech.push(new Float32Array([0.8]))
  assert.equal(unrecognized, 1)

  // Switching to English/auto leaves stream language unset to avoid forced translation.
  assert.equal(speech.setLanguage('en'), true)
  speech.drain()
  assert.equal(calls.flushed, 1)
  assert.equal(calls.resets, 1)
  assert.equal(calls.streamOptions.length, 2) // 1 for cmd1 (zh), 1 for blank (zh), 0 for en!
  assert.deepEqual(emitted, [
    ['打开京me', true],
    ['Open GitHub in Chrome.', true],
  ])

  assert.equal(new Speech(dir, () => {}, 'normal', { pack: QWEN3_SPEECH_PACK, sherpa }).engine, 'qwen3')
})

test('SpeechPool hot-switches qwen3 hotwords and uses offline 5s drain timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const workers = []
  const events = []

  class MockWorker extends EventEmitter {
    incoming = []
    outgoing = []
    port = new EventEmitter()
    terminated = false
    constructor(_url, { workerData }) {
      super()
      this.workerData = workerData
      workers.push(this)
      this.port.postMessage = (data) => this.outgoing.push(data)
      this.port.close = () => {
        this.terminated = true
      }
      runSpeechWorker(
        this.port,
        workerData,
        class {
          constructor(_path, emit, _speed, opts) {
            this.emit = emit
            this.hotwords = opts?.hotwords || ''
            this.buf = ''
          }
          setLanguage() {}
          setLookahead(flag) {
            assert.equal(flag, false)
          }
          reset() {
            this.buf = ''
          }
          push(samples) {
            this.buf = `${this.hotwords}:${samples[0]}`
          }
          drain() {
            if (this.buf) this.emit(this.buf, true)
          }
        },
      )
    }
    postMessage(data) {
      this.incoming.push(data)
    }
    flush() {
      for (const data of this.incoming.splice(0)) this.port.emit('message', data)
      for (const data of this.outgoing.splice(0)) this.emit('message', data)
    }
    terminate() {
      this.terminated = true
    }
  }

  const pool = new SpeechPool(MockWorker)
  t.after(() => pool.close())

  pool.start({
    path: '/qwen3',
    speed: 'fast',
    pack: QWEN3_SPEECH_PACK,
    language: 'zh',
    hotwords: '京me, 飞书',
    lookahead: true,
    onText: (text, final) => events.push([text, final]),
  })
  pool.push(Float32Array.of(1))
  workers[0].flush()

  // Drain waits past Zipformer's 350ms timeout (up to 5s offline timeout).
  const draining = pool.drain()
  t.mock.timers.tick(2000)
  assert.equal(pool.state, 'running')
  workers[0].flush()
  assert.equal(await draining, true)
  assert.deepEqual(events, [['京me, 飞书:1', true]])

  // Updating hotwords respawns the worker cleanly.
  pool.start({
    path: '/qwen3',
    speed: 'fast',
    pack: QWEN3_SPEECH_PACK,
    language: 'zh',
    hotwords: '京me, 飞书, Turbo',
    onText: (text, final) => events.push([text, final]),
  })
  workers[0].flush()
  assert.equal(workers.length, 2)
  assert.equal(workers[0].terminated, true)
  assert.equal(workers[1].workerData.hotwords, '京me, 飞书, Turbo')
})

test('installSpeechPack installs qwen3 archive atomically with verified Silero VAD', async (t) => {
  const home = tempDir(t)
  const payload = Buffer.from('mock-qwen3-tar-bz2')
  const sha = sha256(payload)
  const vadFile = join(home, 'bad-vad.onnx')
  writeFileSync(vadFile, 'not-real-vad')

  // Rejects bad VAD digest without touching target.
  await assert.rejects(
    installSpeechPack({
      pack: QWEN3_SPEECH_PACK,
      home,
      expectedSha256: sha,
      vadFile,
      allowVadDownload: false,
      archive: (() => {
        const p = join(home, 'qwen3.tar.bz2')
        writeFileSync(p, payload)
        return p
      })(),
      exec: (_cmd, args) => makeQwen3Dir(join(args[args.indexOf('-C') + 1], QWEN3_ASR_MODEL_NAME), 'v1', { withVad: false }),
      log: () => {},
    }),
    /VAD 模型校验失败/,
  )
  assert.equal(qwen3ModelFiles(join(home, QWEN3_ASR_MODEL_NAME)), undefined)
  assert.equal(SILERO_VAD_SPEC.fileName, SILERO_VAD_FILE)
  assert.notEqual(DEFAULT_SPEECH_PACK, QWEN3_SPEECH_PACK)
})
