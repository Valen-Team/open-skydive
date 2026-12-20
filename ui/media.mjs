let microphone,
  audioContext,
  deviceRun = 0
const stopTracks = (s) => s?.getTracks().forEach((t) => t.stop())

const BASE_AUDIO_CONSTRAINTS = {
  channelCount: 1,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
}

const FALLBACK_ERRORS = new Set([
  'OverconstrainedError',
  'NotFoundError',
  'ConstraintNotSatisfiedError',
])

function normalizeDeviceId(deviceId) {
  if (typeof deviceId !== 'string') return ''
  const trimmed = deviceId.trim()
  return !trimmed || trimmed === 'default' ? '' : trimmed
}

function audioConstraints(deviceId) {
  const id = normalizeDeviceId(deviceId)
  return id ? { ...BASE_AUDIO_CONSTRAINTS, deviceId: { exact: id } } : { ...BASE_AUDIO_CONSTRAINTS }
}

function isUnavailableDeviceError(error) {
  return FALLBACK_ERRORS.has(error?.name)
}

export async function listMicrophones(mediaDevices = globalThis.navigator?.mediaDevices) {
  if (typeof mediaDevices?.enumerateDevices !== 'function') return []
  let devices
  try {
    devices = await mediaDevices.enumerateDevices()
  } catch {
    return []
  }
  if (!Array.isArray(devices)) return []
  const seen = new Set()
  const inputs = []
  for (const device of devices) {
    if (!device || device.kind !== 'audioinput') continue
    const deviceId = normalizeDeviceId(device.deviceId)
    if (!deviceId || seen.has(deviceId)) continue
    seen.add(deviceId)
    inputs.push({
      deviceId,
      label: typeof device.label === 'string' ? device.label.trim() : '',
    })
  }
  return inputs
}

export function endMic() {
  deviceRun++
  stopTracks(microphone)
  microphone = null
  if (audioContext) audioContext.close().catch(() => {})
  audioContext = null
}
export async function openMic(rate, options = {}) {
  const run = ++deviceRun
  const id = normalizeDeviceId(options?.deviceId)
  let stream
  let fallbackError = null
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints(id),
      video: false,
    })
  } catch (error) {
    if (run !== deviceRun) return
    if (!id || !isUnavailableDeviceError(error)) throw error
    fallbackError = error
    stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints(''),
      video: false,
    })
  }
  if (run !== deviceRun) {
    stopTracks(stream)
    return
  }
  if (fallbackError) options?.onFallback?.(id, fallbackError)
  microphone = stream
  const context = (audioContext = new AudioContext({ sampleRate: rate }))
  await context.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url))
  if (run !== deviceRun) return
  const source = context.createMediaStreamSource(stream)
  const processor = new AudioWorkletNode(context, 'microphone', { numberOfOutputs: 1, channelCount: 1 })
  const silent = context.createGain()
  silent.gain.value = 0
  processor.port.onmessage = ({ data }) => {
    if (run !== deviceRun) return
    if (options.onSamples) options.onSamples(data)
    else window.sky.audio(data)
  }
  const [track] = stream.getAudioTracks()
  if (track) track.onended = options.onEnded ?? (() => window.sky.call('mic', false))
  source.connect(processor).connect(silent).connect(context.destination)
  await context.resume()
  if (run !== deviceRun) return
  return true
}
