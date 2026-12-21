// Push-to-talk (PTT) utterance coordinator for the desktop main process.
// Buffers ASR segments while the user holds the in-panel trigger, holds pending
// input immediately from press through drain, resolves explicit whole-utterance
// pause/stop controls locally, commits at most once on clean release, and
// discards incomplete/cancelled speech on any abort (blur, Esc, suspend, mic
// disconnect, key-up loss).
import { cancelled, unfinished } from './voice-intent.mjs'
import { amendSpeech, awaitingReplacement } from './voice-flow.mjs'
import { localControl } from './duplex.mjs'

function joinUtteranceParts(parts) {
  let out = ''
  for (const raw of parts) {
    const part = typeof raw === 'string' ? raw.trim() : ''
    if (!part) continue
    if (!out) {
      out = part
      continue
    }
    // Keep the repair marker distinct from a short label or stop command.
    const needsSpace =
      (/[a-z0-9]$/i.test(out) && /^[a-z0-9]/i.test(part)) ||
      (out.endsWith('不对') && awaitingReplacement(out))
    out += (needsSpace ? ' ' : '') + part
  }
  return out.trim()
}

function isNamedControlAction(text) {
  if (typeof text !== 'string') return false
  const phrase = text.normalize('NFC').trim().replace(/[。.!！]+$/u, '').trim()
  return (
    /^(?:please\s+)?(?:click|double[- ]?click|right[- ]?click|tap|press|circle|mark|highlight|point\s+to)\s+(?:on\s+)?(?:the\s+)?["'“「]?(?:stop|pause|cancel)["'”」]?(?:\s+(?:button|icon|link|tab))?$/iu.test(
      phrase,
    ) ||
    /^(?:请?(?:帮我)?)?(?:点击|单击|双击|右击|点一下|圈出|指出|标注)\s*["'“「]?(?:停止|暂停|取消)["'”」]?(?:按钮|图标)?$/u.test(
      phrase,
    )
  )
}

export class PttSession {
  constructor({ onPartial, onCommit, onDiscard, onCancel, onControl, holdInput, onPause } = {}) {
    this.onPartial = onPartial
    this.onCommit = onCommit
    this.onDiscard = onDiscard
    this.onCancel = onCancel
    this.onControl = onControl
    this.holdInput = holdInput
    this.onPause = onPause
    this.active = null
  }

  #releaseHold(hold) {
    const release = hold?.release
    if (!release) return
    hold.release = null
    release()
  }

  #pauseAndRelease(hold, reason) {
    if (hold?.release && hold.activeOwner()) {
      this.onPause?.(reason)
    }
    this.#releaseHold(hold)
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

  begin(id, { active, sameTask } = {}) {
    const pttId = id ?? Symbol('ptt')
    // Acquire the new hold BEFORE retiring any superseded hold so Session
    // rebinds waiters atomically without leaving an unguarded window.
    const release = this.holdInput?.(pttId) ?? null
    if (this.active) {
      const prev = this.active
      prev.cancelled = true
      prev.segments = []
      prev.partial = ''
      this.active = null
      this.onCancel?.('superseded')
      this.#releaseHold(prev)
    }
    this.active = {
      id: pttId,
      state: 'holding',
      segments: [],
      partial: '',
      heard: false,
      sawEcho: false,
      cancelled: false,
      release,
      activeOwner: typeof active === 'function' ? active : () => true,
      sameTask: typeof sameTask === 'function' ? sameTask : null,
    }
    return pttId
  }

  previewText() {
    if (!this.active) return ''
    return joinUtteranceParts([...this.active.segments, this.active.partial])
  }

  onEcho(text) {
    const hold = this.active
    if (!hold || hold.cancelled || !['holding', 'committing'].includes(hold.state)) return false
    if (typeof text !== 'string' || !text.trim()) return false
    hold.sawEcho = true
    return true
  }

  onTranscript(text, final) {
    const hold = this.active
    if (!hold || hold.cancelled || !['holding', 'committing'].includes(hold.state)) return false
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!clean) return false
    hold.heard = true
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
      this.#releaseHold(hold)
      return { committed: false, reason: 'cancelled' }
    }
    // The undecoded tail could withdraw or correct an otherwise complete command.
    if (!drained) {
      this.active = null
      this.#pauseAndRelease(hold, 'incomplete')
      this.onDiscard?.('incomplete', '')
      return { committed: false, reason: 'incomplete' }
    }
    const combined = joinUtteranceParts([...hold.segments, hold.partial])
    // Clear active hold BEFORE invoking callbacks so stale speech can never leak.
    this.active = null
    if (!combined) {
      this.#releaseHold(hold)
      const reason = hold.sawEcho ? 'echo' : 'empty'
      this.onDiscard?.(reason, '')
      return { committed: false, reason, text: '' }
    }
    const control = localControl(combined)
    if (control === 'pause' || control === 'stop') {
      const isActive = hold.activeOwner()
      const isSameTask = hold.sameTask ? hold.sameTask() : isActive
      try {
        this.onControl?.(control, combined, { active: isActive, sameTask: isSameTask })
      } finally {
        this.#releaseHold(hold)
      }
      return { committed: false, reason: control, control, text: combined }
    }
    if (!isNamedControlAction(combined) && cancelled(combined)) {
      this.#pauseAndRelease(hold, 'cancelled')
      this.onDiscard?.('cancelled', combined)
      return { committed: false, reason: 'cancelled', text: combined }
    }
    if (unfinished(combined) || awaitingReplacement(combined)) {
      this.#pauseAndRelease(hold, 'incomplete')
      this.onDiscard?.('incomplete', combined)
      return { committed: false, reason: 'incomplete', text: combined }
    }
    const edit = amendSpeech(combined)
    const finalText = (edit.revised ? edit.text : combined).trim()
    if (!finalText || (!isNamedControlAction(finalText) && cancelled(finalText)) || unfinished(finalText)) {
      this.#pauseAndRelease(hold, 'incomplete')
      this.onDiscard?.('incomplete', combined)
      return { committed: false, reason: 'incomplete', text: combined }
    }
    try {
      this.onCommit?.(finalText)
    } finally {
      this.#releaseHold(hold)
    }
    return { committed: true, text: finalText }
  }

  cancel(reason = 'cancelled') {
    const hold = this.active
    if (!hold) return false
    hold.cancelled = true
    hold.segments = []
    hold.partial = ''
    this.active = null
    if (reason !== 'superseded') this.#pauseAndRelease(hold, reason)
    else this.#releaseHold(hold)
    this.onCancel?.(reason)
    return true
  }
}
