import { accessSync, constants, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { voiceDraft } from './voice-intent.mjs'

export const modelName = 'sherpa-onnx-x-asr-160ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05'
export const modelSha256 = '8a6fca056e1a342546edd78be4d50274e2c01898e7b8ae8fc336f6410319c399'
// Extracted from the pinned archive. Check sizes on lookup and hashes during
// packaging so the desktop main thread never hashes a full model on startup.
export const modelManifest = {
  'tokens.txt': [58806, 'b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c'],
  'encoder.int8.onnx': [155278641, '68633dced8b8891be5b9309496cd939bbeba9188f1c1774957196f11a491aa25'],
  'decoder.onnx': [11309084, 'a1cbc9eac2d5e3fb6617a218c67ad6daaa7f4e0fd225f08b2c22ab0413c8c257'],
  'joiner.int8.onnx': [2581422, 'aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3'],
  'bpe.model': [119265, 'f87a38025a5fdd1e4e9591f6a44bb81295097ce0b80df6f4ab9f44e52c64ca5f'],
}
export const voiceHome = join(homedir(), '.cache', 'open-skydive')
export const defaultModel = join(voiceHome, modelName)
const defaultAppRoot = dirname(dirname(fileURLToPath(import.meta.url)))

export function modelFiles(dir = defaultModel, { pinned = false, followDirectory = false } = {}) {
  if (!dir || typeof dir !== 'string') return
  try {
    const info = lstatSync(dir, { throwIfNoEntry: false })
    if (followDirectory && info?.isSymbolicLink()) dir = realpathSync(dir)
    else if (!info?.isDirectory()) return
    const names = pinned ? Object.keys(modelManifest) : readdirSync(dir)
    const files = { tokens: join(dir, 'tokens.txt') }
    for (const component of ['encoder', 'decoder', 'joiner']) {
      const match = names.find((s) => s.startsWith(component) && s.endsWith('.onnx'))
      if (!match) return
      files[component] = join(dir, match)
    }
    const paths = Object.values(files)
    if (names.includes('bpe.model')) paths.push(join(dir, 'bpe.model'))
    for (const path of paths) {
      const file = lstatSync(path, { throwIfNoEntry: false })
      if (!file?.isFile() || !file.size || (pinned && file.size !== modelManifest[basename(path)][0])) return
      accessSync(path, constants.R_OK)
    }
    return files
  } catch (error) {
    // An inaccessible or disappearing candidate must not prevent app boot.
    if (!error.code) throw error
  }
}

export function bundledVoiceDirs({ resourcesPath, appRoot } = {}) {
  const candidates = []
  const add = (dir) => {
    if (dir && !candidates.includes(dir)) candidates.push(dir)
  }
  const resolvedResources =
    resourcesPath === undefined
      ? typeof process.resourcesPath === 'string' && process.resourcesPath
        ? process.resourcesPath
        : ''
      : typeof resourcesPath === 'string'
        ? resourcesPath.trim()
        : ''
  if (resolvedResources) add(join(resolvedResources, 'voice', modelName))

  const resolvedAppRoot =
    appRoot === undefined ? defaultAppRoot : typeof appRoot === 'string' ? appRoot.trim() : ''
  if (resolvedAppRoot) {
    // Support packaged CLI/worker invocations (e.g. ELECTRON_RUN_AS_NODE=1) where
    // process.resourcesPath may be absent while appRoot is <resources>/app.
    if (basename(resolvedAppRoot) === 'app' && /^resources$/i.test(basename(dirname(resolvedAppRoot)))) {
      add(join(dirname(resolvedAppRoot), 'voice', modelName))
    }
    add(join(resolvedAppRoot, 'resources', 'voice', modelName))
  }
  return candidates
}

function resolveUserCacheDir({ env = process.env } = {}) {
  const baseHome =
    env === process.env
      ? homedir()
      : (typeof env?.HOME === 'string' && env.HOME.trim()) ||
        (typeof env?.USERPROFILE === 'string' && env.USERPROFILE.trim()) ||
        ''
  return baseHome ? join(baseHome, '.cache', 'open-skydive', modelName) : ''
}

// Strict resolution priority:
// 1. Explicit SKYDIVE_ASR_DIR override (never silently falls back when misconfigured)
// 2. User cache (~/.cache/open-skydive/<modelName>) validated by modelFiles()
// 3. Bundled voice resource directory (process.resourcesPath/voice/<modelName> or app resources/voice/<modelName>)
export function resolveVoice(input = {}) {
  const opts = typeof input === 'string' ? { voicePath: input } : input || {}
  const env = opts.env ?? process.env
  const rawExplicit =
    typeof opts.voicePath === 'string'
      ? opts.voicePath
      : typeof env?.SKYDIVE_ASR_DIR === 'string'
        ? env.SKYDIVE_ASR_DIR
        : ''
  const explicit = rawExplicit.trim()
  if (explicit) {
    // Workers receive just the selected directory. Keep the pinned filenames
    // even if an older encoder is also present, while allowing custom models.
    const files =
      modelFiles(explicit, { pinned: true, followDirectory: true }) ??
      modelFiles(explicit, { followDirectory: true })
    return files ? { dir: dirname(files.tokens), source: 'env', files } : null
  }

  const cachedDir = resolveUserCacheDir({ env })
  if (cachedDir) {
    const cachedFiles = modelFiles(cachedDir, { pinned: true })
    if (cachedFiles) return { dir: cachedDir, source: 'cache', files: cachedFiles }
  }

  for (const bundledDir of bundledVoiceDirs({ resourcesPath: opts.resourcesPath, appRoot: opts.appRoot })) {
    const bundledFiles = modelFiles(bundledDir, { pinned: true })
    if (bundledFiles) return { dir: bundledDir, source: 'bundled', files: bundledFiles }
  }
  return null
}

export function resolveVoiceDir(input = {}) {
  return resolveVoice(input)?.dir
}

export function endpointSilence(speed) {
  return speed === 'fast' ? 0.4 : 0.55
}

const rate = 16000
const padding = new Float32Array(rate * 1.2)

// The decoder can mark an endpoint on a repair word while the user is
// already speaking the replacement. Preserve that context for at most
// five 160 ms strides. A real pause, stop or cancellation always wins.
export function pendingRepair(text, quietSamples, deferred) {
  return quietSamples < rate * endpointSilence('fast') && deferred < 5 &&
    /(?:\bactually|\bcorrection|改成|改为|换成|换为|不对)[,，。.!！]?$/iu.test(text)
}

// Keep one encoder stride of very quiet lead-in, independent of the delay
// between opening the mic and speaking. Preserve the actual consonant onset.
// This is only used before the first sound. Pauses inside a turn go to the
// recognizer unchanged, and no synthetic silence contributes to endpointing.
export class SpeechLead {
  #tail = new Float32Array(rate * 0.16)
  #count = 0

  take(samples) {
    const at = samples.findIndex((sample) => Math.abs(sample) >= 0.003)
    const quiet = at < 0 ? samples : samples.subarray(0, at)
    const n = Math.min(quiet.length, this.#tail.length)
    if (n) {
      this.#tail.copyWithin(0, n)
      this.#tail.set(quiet.subarray(quiet.length - n), this.#tail.length - n)
      this.#count = Math.min(this.#tail.length, this.#count + n)
    }
    if (at < 0) return null
    const onset = new Float32Array(this.#count + samples.length - at)
    onset.set(this.#tail.subarray(this.#tail.length - this.#count))
    onset.set(samples.subarray(at), this.#count)
    this.#tail.fill(0)
    this.#count = 0
    return onset
  }
}

// Use a disposable stream of the same recognizer to ask what a short,
// uninterrupted command would mean if speech ended here. Keep microphone
// samples out of JS history. Only the primary stream may emit a final.
class ShortCommandHint {
  voiced = 0
  quiet = 0
  used = false
  text = ''

  push(decoder, samples, prefix, emit, continuous) {
    let energy = 0
    for (const value of samples) energy += value * value
    if (energy >= samples.length * 0.01 ** 2) {
      if (this.text) {
        this.text = ''
        emit(prefix, false)
      }
      this.quiet = 0
      this.voiced += samples.length
      if (this.voiced > rate * 2.5) this.used = true
    } else this.quiet += samples.length
    if (!this.voiced) return false
    if (!this.used) {
      if (!this.stream) {
        this.stream = decoder.createStream()
        this.stream.acceptWaveform({ sampleRate: rate, samples: padding.subarray(0, rate * 0.16) })
      }
      this.stream.acceptWaveform({ sampleRate: rate, samples })
      const atPause = this.quiet >= rate * 0.18 && this.voiced >= rate * 0.24 && prefix
      if (atPause) this.stream.acceptWaveform({ sampleRate: rate, samples: padding })
      let candidate
      while (decoder.isReady(this.stream)) {
        decoder.decode(this.stream)
        const end = decoder.isEndpoint(this.stream)
        if (!atPause && !end) continue
        const text = decoder.getResult(this.stream).text.trim()
        const allowed = atPause && voiceDraft(text) && text.toLowerCase().startsWith(prefix.toLowerCase())
        if (allowed && (end || candidate === text)) {
          this.text = text
          if (prefix !== text) emit(text, false)
        } else if (!end) {
          candidate = text
          continue
        }
        this.used = true
        break
      }
      if (atPause) this.used = true
    }
    if (this.used) this.stream = null
    // Real silence must reach Fast's ordinary threshold before flushing the
    // primary decoder's remaining lookahead. No synthetic time counts here.
    // A long phrase can use the primary recognizer's own prefix to flush
    // acoustic lookahead. It still needs a real pause and its own endpoint.
    const spoken = continuous && prefix && this.voiced >= rate * 0.24
    if ((this.text || spoken) && !this.flushed && this.quiet >= rate * endpointSilence('fast')) {
      this.flushed = true
      return true
    }
    return false
  }
}

export class Speech {
  constructor(dir, onText, speed = 'normal') {
    const files = resolveVoice(dir || {})?.files
    if (!files) throw Error('缺少本地语音包，请运行 npm run voice:install')
    const { tokens, ...transducer } = files
    const { OnlineRecognizer } = createRequire(import.meta.url)('sherpa-onnx-node')
    this.recognizer = new OnlineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: { transducer, tokens, numThreads: 2, provider: 'cpu', debug: 0 },
      decodingMethod: 'greedy_search',
      enableEndpoint: true,
      rule1MinTrailingSilence: 1.5,
      rule2MinTrailingSilence: endpointSilence(speed),
      rule3MinUtteranceLength: 18,
    })
    this.onText = onText
    this.fast = speed === 'fast'
    this.reset()
  }

  setLookahead(enabled) {
    this.lookahead = this.fast && enabled
    this.lead = this.lookahead === 'continuous' ? new SpeechLead() : null
    this.hint = this.lookahead ? new ShortCommandHint() : null
  }

  reset() {
    this.stream = this.recognizer.createStream()
    this.lead = this.lookahead === 'continuous' ? new SpeechLead() : null
    this.last = ''
    this.deferred = 0
    this.hint = this.lookahead ? new ShortCommandHint() : null
  }

  push(samples) {
    if (!samples.length) return
    const { recognizer: decoder, stream } = this
    const onset = this.lead ? this.lead.take(samples) : samples
    if (!onset) return
    this.lead = null
    stream.acceptWaveform({ sampleRate: rate, samples: onset })
    if (this.hint?.push(decoder, samples, this.last, this.onText, this.lookahead === 'continuous'))
      stream.acceptWaveform({ sampleRate: rate, samples: padding })
    while (decoder.isReady(stream)) {
      decoder.decode(stream)
      const { text } = decoder.getResult(stream)
      const clean = text.trim()
      if (clean && clean !== this.last) {
        this.last = clean
        if (!this.hint?.text.toLowerCase().startsWith(clean.toLowerCase())) {
          if (this.hint) this.hint.text = ''
          this.onText(clean, false)
        }
      }
      if (decoder.isEndpoint(stream)) {
        if (this.lookahead === 'continuous' && pendingRepair(this.last, this.hint.quiet, this.deferred)) {
          this.deferred++
          continue
        }
        if (this.last) this.onText(this.last, true)
        if (this.hint) {
          this.reset()
          return
        }
        decoder.reset(stream)
        this.last = ''
      }
    }
  }

  drain() {
    const { recognizer: decoder, stream } = this
    if (!stream) return
    stream.acceptWaveform({ sampleRate: rate, samples: padding })
    while (decoder.isReady(stream)) {
      decoder.decode(stream)
      const { text } = decoder.getResult(stream)
      const clean = text.trim()
      if (clean) this.last = clean
    }
    const finalText = this.last
    this.reset()
    if (finalText) this.onText(finalText, true)
  }
}
