import { cancelled, unfinished } from './voice-intent.mjs'

// Exactly one utterance may submit a task. A draft can prepare but never submit.
// Keep its identity after commit so a late withdrawal can stop that same task.
export class SpeechTurns {
  constructor({ preview, takeover, transcript, submit, stop, timing, prepare, incomplete, createFlow }) {
    Object.assign(this, {
      preview,
      takeover,
      transcript,
      submit,
      stop,
      timing,
      prepare,
      incomplete,
      createFlow,
    })
  }

  begin() {
    this.reset()
    this.takeover()
    const turn = (this.current = { start: performance.now(), committed: false })
    turn.draft = this.prepare?.(turn)
    turn.flow = this.createFlow?.(turn)
    return turn
  }

  // Keep the same draft budget across an ASR endpoint that splits an
  // unfinished sentence. Never dispatch a dangling "click" or "and then".
  local(text, final) {
    if (typeof text !== 'string') return
    const empty = !text.trim()
    if (empty && (final || !this.current || this.current.committed)) return
    const turn = this.current && !this.current.committed ? this.current : this.begin()
    clearTimeout(turn.wait)
    if (turn.draft && final && cancelled(text.trim())) {
      this.reset()
      return this.stop()
    }
    if (turn.prefix) {
      const gap = /[a-z]$/i.test(turn.prefix) && /^[a-z]/i.test(text) ? ' ' : ''
      text = turn.prefix + gap + text
    }
    if (!final) return this.partial(text, turn)
    if (turn.draft && unfinished(text)) {
      turn.prefix = text.replace(/[。.!！]$/, '')
      turn.wait = setTimeout(() => {
        if (turn !== this.current || turn.committed) return
        this.reset()
        this.incomplete?.()
      }, 1200)
      return
    }
    this.finish(turn, text)
  }

  partial(text, turn) {
    if (!turn || turn !== this.current || turn.committed) return
    if (!turn.heard) {
      this.timing('firstPartial', turn.start)
      turn.heard = true
    }
    this.transcript(text, false)
    turn.flow?.update(text)
    if (turn.flow?.started || turn.flow?.closed) return
    if (turn.draft) turn.draft.partial(text)
    else this.preview.partial(text)
  }

  finish(turn, text) {
    if (!turn || turn !== this.current || turn.committed) return
    turn.committed = true
    turn.draft?.seal(text)
    this.preview.cancel()
    this.transcript('', true)
    this.timing('speechEndpoint', turn.start)
    turn.flow?.finish(text)
    if (turn.flow?.started || turn.flow?.closed) return
    this.submit(text)
  }

  cancel(turn) {
    if (!turn || turn !== this.current) return
    this.reset()
    if (turn.committed || turn.flow?.started) this.stop()
  }

  reset() {
    if (!this.current) return
    clearTimeout(this.current.wait)
    this.current.flow?.cancel()
    this.current.draft?.cancel()
    this.current = null
    this.preview.cancel()
    this.transcript('', true)
  }
}
