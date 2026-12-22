import { newTask } from '../../src/session.mjs'
import { questionKind } from '../../src/paused-questions.mjs'
import { isSensitiveLabel } from '../../src/safety-floor.mjs'
import { containsSecretOrSensitive } from '../../src/workflows.mjs'
import { isLiveInput } from './tools.mjs'

function summary(text) {
  if (isSensitiveLabel(text) || containsSecretOrSensitive(text)) return '[redacted]'
  if (/\b(?:type|write|enter)\s|输入|写入/i.test(text)) return '[redacted]'
  return text.replace(/\s+/g, ' ').trim().slice(0, 200)
}

// Keep a description of the request, never the live entry, frame or approval.
// One spoken request may produce several single-interaction tool calls.
export class LiveGoal {
  constructor() {
    this.clear()
  }

  clear() {
    this.goal = ''
    this.effects = []
    this.paused = false
    this.pendingSpeech = null
    this.inputId = null
    this.turnEnded = false
  }

  hear(text) {
    if (this.paused) {
      const replacement = newTask.exec(text.trim())
      if (!replacement || questionKind(replacement[1])) return
      this.clear()
      this.goal = summary(replacement[1])
      return true
    }
    // Transcription can finish after the tool, even during playback. It
    // must not restore a masked payload or erase that turn's dispatches.
    if (this.goal !== '[redacted]') this.goal = summary(text)
  }

  propose(entry) {
    this.goal ||= summary(entry.goal)
    // The transcript or step description can repeat the entire payload.
    if (entry.actions.some((a) => a.name === 'type' || a.messageReview)) this.goal = '[redacted]'
  }

  record(entry, outcome) {
    const inputs = entry.actions.filter(isLiveInput)
    const dispatched = (outcome?.executedActions ?? entry.executedActions).filter(isLiveInput).length
    const verified = outcome?.verified === true && outcome.executed && !outcome.uncertain
    const confirmedCount = !verified ? 0 : outcome.status === 'executed' ? inputs.length : dispatched
    // A dispatched prefix is not proof that the target changed. A later input
    // may still be in flight and will not yet appear in executedActions.
    const inFlight = entry.inputStarted || (!dispatched && (outcome?.uncertain || outcome?.executed))
    const attempted = outcome?.dryRun ? 0 : dispatched + (inFlight ? 1 : 0)
    for (const [i, action] of inputs.entries()) {
      const status = i < confirmedCount ? 'confirmed' : i < attempted ? 'uncertain' : 'cancelled'
      this.effects.push({ name: action.name, status })
    }
    this.effects = this.effects.slice(-8)
  }

  pause() {
    this.pendingSpeech = null
    this.inputId = null
    if (this.goal) this.paused = true
  }

  snapshot() {
    if (this.paused) return { goal: this.goal, effects: this.effects.map((effect) => ({ ...effect })) }
  }
}
