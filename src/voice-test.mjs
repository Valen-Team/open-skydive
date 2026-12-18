// The local test phrase verifies the microphone and the offline recognizer
// before any session starts. Recognition stays on this machine: transcripts
// are only shown locally, never uploaded, and never reach desktop control.
export const testPhrase = { zh: '打开浏览器', en: 'open the browser' }

export function normalizeTranscript(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '')
}

export function phraseMatch(text, phrase) {
  const heard = normalizeTranscript(text)
  const wanted = normalizeTranscript(phrase ?? testPhrase.zh)
  return Boolean(wanted) && heard.includes(wanted)
}

// A long ramble must never grow the in-memory transcript or the IPC payload.
const MAX_TRANSCRIPT = 240

export function createVoiceTest({ speech, send, busy, getConfig }) {
  let active = false
  return {
    get active() {
      return active
    },
    start() {
      if (active) return
      if (busy?.()) throw Error('请先停止当前的语音或桌面控制')
      active = true
      speech.start({
        ...getConfig(),
        onReady() {
          if (active) send('voiceTest', { ready: true })
        },
        onError(error) {
          if (!active) return
          active = false
          send('voiceTest', { error: String(error?.message ?? error).slice(0, 160) })
        },
        onText(text, final) {
          if (!active) return
          const clipped = String(text ?? '').slice(0, MAX_TRANSCRIPT)
          send('voiceTest', { text: clipped, final: final === true, matched: phraseMatch(clipped) })
        },
      })
    },
    stop() {
      if (!active) return
      active = false
      speech.stop()
    },
  }
}
