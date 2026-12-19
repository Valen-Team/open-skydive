// Push-to-talk (PTT) utterance coordinator for the desktop main process.
// Buffers ASR segments while the user holds the in-panel trigger, commits at
// most once on clean release, and discards incomplete/cancelled speech on any
// abort (blur, Esc, suspend, mic disconnect, key-up loss).
import { cancelled, unfinished } from './voice-intent.mjs'
import { amendSpeech, awaitingReplacement } from './voice-flow.mjs'

function joinUtteranceParts(parts) {
  let out = ''
  for (const raw of parts) {
    const part = typeof raw === 'string' ? raw.trim() : ''
    if (!part) continue
    if (!out) {
      out = part
      continue
    }
    const needsSpace = /[a-z0-9]$/i.test(out) && /^[a-z0-9]/i.test(part)
    out += (needsSpace ? ' ' : '') + part
  }
  return out.trim()
}

export class PttSession {
  constructor({ onPartial, onCommit, onDiscard, onCancel } = {}) {
    this.onPartial = onPartial
    this.onCommit = onCommit
    this.onDiscard = onDiscard
    this.onCancel = onCancel
    this.active = null
  }

  isActive() {
    return this.active !== null
  }

  state() {
    return this.active ? this.active.state : 'idle'
  }

  currentId() {
    return this.active ? this.active.id : null
  }

  begin(id) {
    if (this.active) this.cancel('superseded')
    const pttId = id ?? Symbol('ptt')
    this.active = {
      id: pttId,
      state: 'holding',
      segments: [],
      partial: '',
      cancelled: false,
    }
    return pttId
  }

  previewText() {
    if (!this.active) return ''
    return joinUtteranceParts([...this.active.segments, this.active.partial])
  }

  onTranscript(text, final) {
    const hold = this.active
    if (!hold || hold.cancelled || !['holding', 'committing'].includes(hold.state)) return false
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!clean) return false
    if (final) {
      hold.segments.push(clean)
      hold.partial = ''
    } else {
      hold.partial = clean
    }
    const preview = this.previewText()
    if (preview && hold.state === 'holding') this.onPartial?.(preview)
    return true
  }

  async commit(id, { drain } = {}) {
    const hold = this.active
    if (!hold || hold.cancelled) return { committed: false, reason: 'idle' }
    if (id !== undefined && id !== null && hold.id !== id) {
      return { committed: false, reason: 'stale-id' }
    }
    if (hold.state !== 'holding') {
      return { committed: false, reason: 'already-committing' }
    }
    hold.state = 'committing'
    let drained = true
    try {
      if (drain) drained = (await drain()) !== false
    } catch {
      drained = false
    }
    if (this.active !== hold || hold.cancelled) {
      return { committed: false, reason: 'cancelled' }
    }
    // The undecoded tail could withdraw or correct an otherwise complete command.
    if (!drained) {
      this.active = null
      this.onDiscard?.('incomplete', '')
      return { committed: false, reason: 'incomplete' }
    }
    const combined = joinUtteranceParts([...hold.segments, hold.partial])
    // Clear active hold BEFORE invoking callbacks so stale speech can never leak.
    this.active = null
    if (!combined) {
      this.onDiscard?.('empty', '')
      return { committed: false, reason: 'empty', text: '' }
    }
    if (cancelled(combined)) {
      this.onDiscard?.('cancelled', combined)
      return { committed: false, reason: 'cancelled', text: combined }
    }
    if (unfinished(combined) || awaitingReplacement(combined)) {
      this.onDiscard?.('incomplete', combined)
      return { committed: false, reason: 'incomplete', text: combined }
    }
    const edit = amendSpeech(combined)
    const finalText = (edit.revised ? edit.text : combined).trim()
    if (!finalText || cancelled(finalText) || unfinished(finalText)) {
      this.onDiscard?.('incomplete', combined)
      return { committed: false, reason: 'incomplete', text: combined }
    }
    this.onCommit?.(finalText)
    return { committed: true, text: finalText }
  }

  cancel(reason = 'cancelled') {
    const hold = this.active
    if (!hold) return false
    hold.cancelled = true
    hold.segments = []
    hold.partial = ''
    this.active = null
    this.onCancel?.(reason)
    return true
  }
}
