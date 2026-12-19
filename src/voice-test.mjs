// The launch page checks a short phrase locally, outside the command session.
export const testPhrase = { zh: '打开浏览器', en: 'open the browser' }

export function normalizeTranscript(text) {
  return String(text ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

export function phraseMatch(text, phrase) {
  const wanted = normalizeTranscript(phrase)
  return Boolean(wanted) && normalizeTranscript(text).includes(wanted)
}

export function createVoiceTest({ speech, audio, send, busy, allowMic, getConfig }) {
  let run

  function stop(id = run?.id, result) {
    if (!run || id !== run.id) return
    clearTimeout(run.timer)
    run = null
    audio.releaseInput('voice-test')
    speech.stop()
    if (result) send('voiceTest', { id, ...result })
  }

  return {
    get active() {
      return Boolean(run)
    },
    async start(id) {
      if (run || audio.inputOwner || busy()) return false
      const current = (run = { id })
      const finish = (result) => {
        if (run === current) stop(id, result)
      }
      audio.claimInput({ id: 'voice-test', stop: () => finish({ cancelled: true }) })
      try {
        const allowed = await allowMic()
        if (run !== current) return false
        if (!allowed) {
          finish({ denied: true })
          return false
        }
        speech.start({
          ...getConfig(),
          onReady() {
            if (run !== current) return
            current.timer = setTimeout(() => finish({ timeout: true }), 12000)
            send('voiceTest', { id, ready: true })
          },
          onError: () => finish({ error: true }),
          onText(text, final) {
            if (run !== current) return
            const clipped = String(text ?? '').slice(0, 240)
            if (final && clipped) finish({ text: clipped, final: true })
            else if (clipped) send('voiceTest', { id, text: clipped, final: false })
          },
        })
        return true
      } catch {
        finish({ error: true })
        return false
      }
    },
    push(id, samples) {
      if (run?.timer && run.id === id) speech.push(samples)
    },
    stop,
  }
}
