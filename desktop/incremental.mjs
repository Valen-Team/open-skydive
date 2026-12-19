import { action } from '../src/actions.mjs'
import { Activity } from '../src/activity.mjs'
import { quickPlan } from '../src/fast.mjs'
import { resolveLabel } from './ocr.mjs'
import { voiceDraft, voiceIntent, voicePreview } from './voice-intent.mjs'

export function speechRoute(settings, provider) {
  if (!settings.incremental || settings.verifyGoal || settings.mode !== 'vision') return null
  if (provider?.textOnly) return ['primary', 'alternate'].includes(settings.modelSlot) ? 'text' : null
  return 'vision'
}

// Local energy can pause an active task before the first ASR hypothesis.
// An onset cannot start a task. Re-arm only after quiet, not between words.
export class VoiceOnset {
  voiced = 0
  quiet = 0
  active = false

  constructor(timing) {
    this.timing = timing
  }

  push(samples) {
    if (!samples.length) return false
    let energy = 0
    for (const sample of samples) energy += sample * sample
    // Use the replay meter's first audible packet as the latency origin.
    // No PCM is retained. Drop an unmatched burst after a long silence.
    if (this.timing) {
      if (energy >= samples.length * 0.01 ** 2) {
        this.firstPacket ??= performance.now()
        this.silence = 0
      } else if (this.firstPacket != null && (this.silence += samples.length) >= 16000 * 1.5) {
        this.firstPacket = undefined
      }
    }
    if (energy < samples.length * 0.015 ** 2) {
      this.voiced = 0
      this.quiet += samples.length
      if (this.quiet >= 16000 * 0.2) this.active = false
      return false
    }
    if (!this.voiced && !this.active && this.timing) this.burst = this.inSpeech ? performance.now() : this.firstPacket
    this.quiet = 0
    this.voiced += samples.length
    if (this.active || this.voiced < 16000 * 0.05) return false
    this.active = true
    return true
  }

  held() {
    if (this.burst != null) this.timing?.('voiceToHold', this.burst)
  }

  transcript(final) {
    if (!final && !this.inSpeech && this.firstPacket != null)
      this.timing?.('voiceToFirstPartial', this.firstPacket)
    this.inSpeech = !final
    if (final) this.firstPacket = undefined
  }
}

function locate(intent, observation) {
  if (!intent || intent.target === 'reset') return null
  const { controls, labels } = observation
  if (controls) {
    const box = intent.target && controls[intent.target]
    if (!box || (intent.desired && controls.selected === intent.target)) return null
    const { x, y, width, height } = box
    return action({ name: intent.gesture, x, y, width, height })
  }
  if (!labels || intent.desired) return null
  try {
    return resolveLabel(intent, labels)
  } catch {
    // A missing or ambiguous label provides no authority for a shortcut.
    return null
  }
}

function eligible(intent, guide) {
  return intent && (!guide || intent.gesture === 'mark') && intent.target !== 'reset'
}

// A draft only holds a first-step proposal. It has no reference to a mouse,
// keyboard, approval handler or task executor. Session validates the result.
export class IncrementalPlan {
  activity = new Activity()
  spent = false
  sealed = false
  shown = false

  constructor({ route, settings, focus, read, plan, preview, stage, timing }) {
    Object.assign(this, { route, settings, focus, read, plan, preview, stage, timing })
  }

  foreground() {
    try {
      return this.focus()
    } catch {
      return null
    }
  }

  partial(text) {
    if (this.sealed) return
    const intent = voicePreview(text)
    if (!eligible(intent, this.settings.guide)) return this.discard()
    if (this.job?.intent.key === intent.key) return
    this.discard()
    const focus = this.foreground()
    if (!Number.isFinite(focus) && !(typeof focus === 'string' && focus.trim())) return
    const job = (this.job = {
      intent,
      focus,
      start: performance.now(),
      controller: new AbortController(),
    })
    this.stage('preparing')
    if (this.settings.desktop) {
      job.watch = setInterval(() => {
        if (this.job === job && !this.valid(job)) this.discard()
      }, 120)
    }
    const ready = this.route === 'vision' && this.settings.speed === 'fast' && voiceDraft(text)
    job.timer = setTimeout(
      () => {
        job.work = this.prepare(job, text).catch(() => null)
      },
      ready ? 25 : 100,
    )
    job.expiry = setTimeout(() => {
      if (this.job === job) this.discard()
    }, 2200)
  }

  valid(job) {
    return this.job === job && !job.controller.signal.aborted && job.focus === this.foreground()
  }

  async prepare(job, text) {
    if (this.sealed || !this.valid(job)) return null
    const signal = job.controller.signal
    const observation = await this.read(signal, job.intent)
    if (this.sealed || !this.valid(job) || !observation) return null
    // A partial AX match is never a proposal or a reusable control binding.
    if (this.settings.axTree) {
      if (observation.candidates.filter(c => c.name === job.intent.label).length === 1) this.stage('located')
      return null
    }
    job.scene = observation.id
    // A warm visual match is feedback only. Avoid painting into the next
    // screenshot or sending the same label to the model a second time.
    if (observation.indexed) {
      this.stage('located')
      this.timing('earlyTarget', job.start)
      return null
    }
    job.target = locate(job.intent, observation)
    if (job.target) {
      const { x, y } = job.target
      this.preview({
        name: 'mark',
        x,
        y,
        width: 76,
        height: 92,
        shape: 'circle',
        color: 'blue',
        preview: true,
      })
      this.shown = true
      this.stage('located')
      this.timing('earlyTarget', job.start)
    }
    // Local previews can follow corrections. Limit speculative network use
    // to one known, single-action request per utterance.
    if (this.spent || !voiceDraft(text) || quickPlan(text, this.settings)) return null
    if (this.route === 'text' && !job.target) return null
    this.spent = true
    this.stage('planning')
    this.timing('earlyRequest', job.start)
    const actions = await this.plan(text, observation, signal, this.activity)
    if (!this.valid(job)) return null
    this.timing('earlyResponse', job.start)
    return actions
  }

  hide() {
    if (this.shown) this.preview({ name: 'clearPreview' })
    this.shown = false
    this.stage('')
  }

  discard() {
    const job = this.job
    this.job = null
    if (!job) return
    clearTimeout(job.timer)
    clearTimeout(job.expiry)
    clearInterval(job.watch)
    job.controller.abort()
    this.hide()
  }

  cancel() {
    this.cancelled = true
    this.sealed = true
    this.discard()
  }

  seal(text) {
    this.sealed = true
    const job = this.job
    if (!job) return
    clearTimeout(job.timer)
    if (!job.scene || voiceIntent(text)?.key !== job.intent.key) return this.discard()
    this.hide()
  }

  canMatch(text) {
    if (this.cancelled || !this.sealed || !voiceDraft(text)) return false
    return eligible(voiceIntent(text), this.settings.guide)
  }

  // The practice canvas exposes actual control state. Compare the requested
  // transition after dispatch, never infer success from an emitted click.
  expectChange(intent, controls) {
    if (!controls || this.settings.desktop || this.settings.instructions || intent.gesture !== 'click') return
    if (intent.target === 'star' && typeof controls.favorite === 'boolean')
      this.expected = { key: intent.key, field: 'favorite', value: !controls.favorite }
    else if (['sea', 'dusk', 'forest'].includes(intent.target) && controls.selected !== intent.target)
      this.expected = { key: intent.key, field: 'selected', value: intent.target }
  }

  confirm(text, controls) {
    if (
      this.cancelled ||
      !this.expected ||
      voiceDraft(text) !== this.expected.key ||
      controls?.[this.expected.field] !== this.expected.value
    )
      return null
    this.expected = null
    return [{ name: 'done', text: '已完成' }]
  }

  async match(text, observation, signal) {
    signal.throwIfAborted()
    if (!this.canMatch(text)) return null
    const job = this.job
    const intent = voiceIntent(text)
    if (!job || !this.valid(job) || job.scene !== observation?.id || intent.key !== job.intent.key) {
      this.discard()
      return null
    }
    // Once bound to the final command, an in-flight request is the ordinary
    // first model call. Preserve its timeout and abort it with the task.
    clearTimeout(job.expiry)
    const abort = () => this.discard()
    signal.addEventListener('abort', abort, { once: true })
    const cancelled = new Promise((resolve) => {
      job.controller.signal.addEventListener('abort', () => resolve(null), { once: true })
    })
    try {
      const wait = performance.now()
      const proposed = await Promise.race([job.work, cancelled])
      signal.throwIfAborted()
      if (!this.valid(job) || !proposed?.length) return null
      if (performance.now() - wait > 150) {
        const current = await this.read(signal)
        signal.throwIfAborted()
        if (!this.valid(job) || current?.id !== job.scene) throw Error('界面已改变，请重新下令')
      }
      const [first, ...rest] = proposed
      if (first.name !== intent.gesture || rest.length > 1 || (rest.length && rest[0].name !== 'done'))
        return null
      if (job.target && (first.x !== job.target.x || first.y !== job.target.y)) {
        // Image coordinates may be slightly off-center. On the canvas alone,
        // use the exact control center if the proposal is safely inside its
        // middle half. Never adjust desktop coordinates or OCR bindings.
        const box = observation.controls?.[intent.target]
        if (
          this.settings.desktop ||
          !box ||
          first.name !== 'click' ||
          !(Math.abs(first.x - box.x) < box.width / 4 && Math.abs(first.y - box.y) < box.height / 4)
        )
          return null
        first.x = box.x
        first.y = box.y
      }
      this.expectChange(intent, observation.controls)
      this.timing('earlyMatch', job.start)
      // Preserve the exact local OCR binding, including its approval and
      // hover-time label check, independently of the model response.
      if (this.settings.desktop && first.name === 'click')
        return [job.target ?? { ...first, review: first.review || 'Voice · ' + intent.label }]
      return proposed
    } finally {
      signal.removeEventListener('abort', abort)
      this.discard()
    }
  }
}
