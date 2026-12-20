// Exclusive PCM16 playback queue for Live / Realtime downlink audio (24 kHz default).
export function decodePcm16Base64(base64) {
  if (typeof base64 !== 'string' || !base64) return new Float32Array(0)
  let bytes
  if (typeof atob === 'function') {
    const binary = atob(base64)
    bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  } else {
    bytes = Uint8Array.from(Buffer.from(base64, 'base64'))
  }
  const count = Math.floor(bytes.length / 2)
  const out = new Float32Array(count)
  const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2)
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768
  }
  return out
}

export class LiveAudioPlayer {
  constructor(AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext, options = {}) {
    this.AudioContextCtor = AudioContextCtor
    this.onIdle = typeof options?.onIdle === 'function' ? options.onIdle : null
    this.context = null
    this.sampleRate = 24000
    this.nextTime = 0
    this.turnStartTime = null
    this.itemId = ''
    this.itemBufferedSamples = 0
    this.sessionId = ''
    this.turnId = ''
    this.sources = new Set()
    this.playing = false
  }

  enqueue({ data, sampleRate = 24000, sessionId = '', turnId = '', itemId = '' } = {}) {
    const samples = decodePcm16Base64(data)
    if (!samples.length || typeof this.AudioContextCtor !== 'function') return false
    if (sessionId !== this.sessionId || turnId !== this.turnId) {
      this.stop()
      this.sessionId = sessionId
      this.turnId = turnId
    }
    if (!this.context || this.sampleRate !== sampleRate) {
      this.close()
      this.sessionId = sessionId
      this.turnId = turnId
      this.sampleRate = sampleRate
      this.context = new this.AudioContextCtor({ sampleRate })
    }
    if (this.context.state === 'suspended') {
      this.context.resume?.().catch?.(() => {})
    }
    const buffer = this.context.createBuffer(1, samples.length, sampleRate)
    if (typeof buffer.copyToChannel === 'function') {
      buffer.copyToChannel(samples, 0)
    } else {
      buffer.getChannelData(0).set(samples)
    }
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.context.destination)
    const now = this.context.currentTime ?? 0
    const startAt = Math.max(now, this.nextTime)
    if (itemId && itemId !== this.itemId) {
      this.itemId = itemId
      this.turnStartTime = startAt
      this.itemBufferedSamples = 0
    } else if (this.turnStartTime == null) {
      if (itemId) this.itemId = itemId
      this.turnStartTime = startAt
    }
    this.itemBufferedSamples += samples.length
    this.nextTime = startAt + samples.length / sampleRate
    this.sources.add(source)
    this.playing = true
    source.onended = () => {
      this.sources.delete(source)
      if (!this.sources.size) {
        this.playing = false
        this.onIdle?.({ sessionId: this.sessionId, turnId: this.turnId })
      }
      try {
        source.disconnect?.()
      } catch {}
    }
    source.start(startAt)
    return true
  }

  playedMs() {
    if (!this.context || this.turnStartTime == null || this.itemBufferedSamples <= 0) return 0
    const now = this.context.currentTime ?? 0
    const maxMs = Math.floor((this.itemBufferedSamples * 1000) / this.sampleRate)
    const elapsedMs = Math.floor(Math.max(0, now - this.turnStartTime) * 1000)
    return Math.max(0, Math.min(maxMs, elapsedMs))
  }

  stop() {
    for (const source of [...this.sources]) {
      this.sources.delete(source)
      try {
        source.onended = null
        source.stop?.()
        source.disconnect?.()
      } catch {}
    }
    this.nextTime = 0
    this.turnStartTime = null
    this.itemId = ''
    this.itemBufferedSamples = 0
    this.playing = false
  }

  close() {
    this.stop()
    const ctx = this.context
    this.context = null
    if (ctx && typeof ctx.close === 'function') {
      Promise.resolve(ctx.close()).catch(() => {})
    }
  }
}
