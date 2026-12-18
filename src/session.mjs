import {
  action,
  axTarget,
  canAutoRunOrdinary,
  canShareTaskApproval,
  createAxContext,
  delay,
  describe,
  isAxClick,
  isModelOutputError,
  lowRiskClick,
  needsReview,
  ocrTarget,
  resolveAxBinding,
  toPoint,
  visibleOnly,
} from './actions.mjs'
import { PlanningTurn, StalePlan, untilAbort } from './planning-turn.mjs'
import { Activity } from './activity.mjs'
import { browserAddress, quickPlan, withdrawnAddress } from './fast.mjs'
import { planLocal, withdrawn } from './local.mjs'

export const COUNTDOWN_MS = 2500
export const ROUNDS_PER_CHECKPOINT = 20
export const MAX_ROUNDS = 60
export const STEPS_PER_CHECKPOINT = 60
export const MAX_STEPS = 180

export function canCountdown(a, config) {
  return (
    config.desktop === true &&
    config.countdown !== false &&
    !config.continuous &&
    config.brain !== 'dual' &&
    a.name === 'click' &&
    !a[ocrTarget] &&
    !isAxClick(a) &&
    !a.messageReview &&
    !a.review
  )
}

export const defaults = Object.freeze({
  desktop: false,
  mode: 'local',
  brain: 'single',
  continuous: false,
  prelocate: false,
  speed: 'normal',
  instructions: '',
  guide: false,
  fastClicks: false,
  taskReview: false,
  autoOrdinary: false,
  countdown: true,
  verifyGoal: false,
  reviseGoal: false,
  fastDecision: false,
  incremental: false,
  quick: true,
  localOcr: false,
  axTree: false,
  region: null,
})

const clicks = new Set(['click', 'doubleClick', 'rightClick'])
const repeatableNavKeys = new Set(['up', 'down', 'left', 'right', 'pageup', 'pagedown', 'tab', 'shift+tab'])
const isInput = (a) => !visibleOnly.has(a.name) && a.name !== 'move'

function canRecoverValidation(task, config) {
  return Boolean(
    config.desktop &&
      !config.guide &&
      !config.localOcr &&
      !task.voice &&
      !task.flow &&
      (task.evidence != null || task.frame != null),
  )
}

function canRepeatNavigation(task, a, config) {
  if (!config.desktop || config.guide || task.voice || task.flow) return false
  if (a.name !== 'scroll' && !(a.name === 'key' && repeatableNavKeys.has(a.key))) return false
  if (task.before == null || task.frame == null || task.frame === task.before) return false
  const recent = task.history.slice(-6)
  return recent.length < 6 || !recent.every((old) => describe(old) === describe(a))
}

function canRepeatReviewedClick(task, a, config) {
  if (
    !config.desktop ||
    config.guide ||
    task.voice ||
    task.flow ||
    a.name !== 'click' ||
    !a.review ||
    a[ocrTarget] ||
    isAxClick(a)
  )
    return false
  // Allow an explicitly reviewed repeat click (manual confirmation, no countdown)
  // only on a visibly changed screen when repeating the immediately preceding click
  // (blocking A-B-A toggle loops) and strictly capped at 3 clicks at one spot.
  if (task.before == null || task.frame == null || task.frame === task.before) return false
  const recentClicks = task.history.filter((b) => clicks.has(b.name))
  const lastClick = recentClicks.at(-1)
  if (!lastClick || Math.abs(a.x - lastClick.x) > 8 || Math.abs(a.y - lastClick.y) > 8) return false
  const sameRecent = recentClicks.slice(-4).filter((b) => Math.abs(a.x - b.x) <= 8 && Math.abs(a.y - b.y) <= 8)
  return sameRecent.length < 3
}

function goalCorrection(text) {
  const marked =
    /^(?:改口\s*[:：,，。]?\s*|revise\s*[:：]\s*|revise the current task\b\s*[:：,]?\s*)([\s\S]*)$/i.exec(text)
  if (marked) return marked[1].trim()
  if (
    /^(?:只改|只把|改[到成为])/.test(text) &&
    /[,，。；;]\s*[^,，。；;“”「」"\n]*(?:照旧|不变)(?=[,，。；;.!！\s]|$)/.test(
      text.replace(/"[^"]*"|“[^”]*”|「[^」]*」/g, '""'),
    )
  )
    return text
}

function modelGoal(goal, revisions) {
  return revisions ? { originalRequest: goal, revisions } : goal
}

// Coordinates are in thousandths of the viewport. Ignore small aiming errors
// and intermediate moves/waits, including A-B-A and other short toggle loops.
// Distinct verified OCR labels can legitimately occupy the same location.
function repeatedInput(history, a) {
  if (a.name === 'type') {
    const last = history.findLast((b) => isInput(b) && b.key !== 'primary+a')
    return last?.name === 'type' && last.text === a.text
  }
  if (!clicks.has(a.name)) return false
  return history
    .filter((b) => clicks.has(b.name))
    .slice(-4)
    .some((b) => {
      if (a[ocrTarget] && b[ocrTarget] && a[ocrTarget].toLowerCase() !== b[ocrTarget].toLowerCase())
        return false
      return Math.abs(a.x - b.x) <= 8 && Math.abs(a.y - b.y) <= 8
    })
}

// An answer, a limitation or a guide annotation can be useful with zero
// inputs. Only reject affirmative claims about explicit manipulation requests.
function claimedAction(goal, answer) {
  if (/[?？]/.test(goal)) return false
  const request = goal.replace(/^(?:please |请帮我|请|帮我|麻烦你)\s*/i, '')
  const imperative =
    /^(click|press|type|drag|select|open|save|enter|change|choose|toggle|turn on|turn off)\b/i.test(
      request,
    ) ||
    /^(点击|点一下|双击|选择|选中|选(?=[一二两三四五六七八九十0-9])|输入|按下|打开|关闭|拖动|改成|换成|保存)/.test(
      request,
    )
  if (!imperative) return false
  const result = answer.trim().replace(/^(?:i(?:'ve| have)? |我)/i, '')
  return (
    /^(done|completed|success(?:ful(?:ly)?)?|clicked|pressed|typed|entered|dragged|selected|opened|saved|changed|turned|toggled)\b/i.test(
      result,
    ) ||
    /^(已(?:经)?(?:完成|点击|按下|输入|选|打开|关闭|保存|修改|更改|切换|拖动)|完成了|选好了)/.test(result)
  )
}

function checkModelStep(task, a, config) {
  if (a.name === 'done') {
    const acted = task.history.some(isInput)
    if (acted && (task.before == null || task.frame == null || task.before === task.frame))
      throw Error('未观察到界面变化，无法确认操作结果，请检查屏幕')
    if (
      config.desktop &&
      !config.guide &&
      !acted &&
      (claimedAction(task.goal, a.text) || task.revisions?.some((goal) => claimedAction(goal, a.text)))
    )
      throw Error('尚未执行操作，无法确认结果，请检查屏幕')
    return
  }
  const last = task.history.slice(-2)
  const repeatedNonClick =
    !clicks.has(a.name) &&
    last.length === 2 &&
    last.every((old) => describe(old) === describe(a)) &&
    !canRepeatNavigation(task, a, config)
  const repeatedClickOrType = repeatedInput(task.history, a) && !canRepeatReviewedClick(task, a, config)
  if (repeatedNonClick || repeatedClickOrType) {
    const fallbackError = Error('检测到连续重复的动作，请接管或换个说法')
    if (canRecoverValidation(task, config) && !a[ocrTarget] && !isAxClick(a)) {
      const screenChanged = task.before != null && task.frame != null && task.frame !== task.before
      const reason = clicks.has(a.name)
        ? screenChanged
          ? 'This click repeats a recent click at the same spot. If you already clicked a text field and it is focused, emit primary+a (if replacing) and type directly without clicking again. If you intentionally need to click the same pagination/stepper button again on this updated screen, include a short "review" reason explaining why; otherwise choose a different control or use keyboard keys.'
          : 'This click repeats a recent click at the same spot. If you already clicked a text field and it is focused, emit primary+a (if replacing) and type directly without clicking again; otherwise choose a different control, adjusted coordinates, or keyboard navigation.'
        : a.name === 'type'
          ? 'This text was already typed in the previous step. Check the current screen and move to the next unsatisfied step, or return done if finished.'
          : 'This action repeats previous steps. Re-read the current screen and choose a different action or control.'
      throw new StalePlan('validation', {
        data: { rejectedAction: describe(a), reason },
        fallbackError,
      })
    }
    throw fallbackError
  }
}

// Undefined means no desktop guard. A null token is a real observation
// (e.g. the panel is active and no other application has been selected).
function focusChanged(host, expected) {
  return expected !== undefined && host.focusToken?.() !== expected
}

function focusName(host, focus) {
  try {
    const name = host.focusName?.(focus)
    if (typeof name !== 'string') return
    const label = name.trim()
    if (label && label !== String(focus).trim()) return label
  } catch {
    // An unavailable app name must not interrupt an approved action.
  }
}

// A single screenshot can ground one interaction. Keep the field-edit shortcut
// and any explicit settling time, but replan other inputs on the new screen.
function oneInteraction(batch) {
  if (!batch.some(isInput)) return batch
  const first = batch.findIndex((a) => isInput(a) || a.name === 'wait')
  let end = first
  if (batch[end].messageReview) return batch.slice(0, end + 1)
  if (batch[end].name === 'click') end++
  if (batch[end]?.key === 'primary+a' && batch[end + 1]?.name === 'type') end++
  if (batch[end]?.name === 'type') end++
  if (end === first) end++
  while (batch[end]?.name === 'wait') end++
  return batch.slice(0, end)
}

// Share the same validation for ordinary JSON and a completed stream suffix.
function modelBatch(batch, adaptive, before, frame, allowUnchanged = false) {
  if (batch.slice(0, -1).some((a) => a.name === 'done')) throw Error('结束动作必须排在最后')
  // An input must be observed before a completion claim can be trusted.
  if (batch.at(-1)?.name === 'done' && batch.some(isInput)) batch.pop()
  const firstAx = batch.findIndex(isAxClick)
  let next
  if (firstAx >= 0) {
    const earlierBoundary = batch.slice(0, firstAx).findIndex((a) => isInput(a) || a.name === 'wait')
    if (earlierBoundary >= 0) {
      // An earlier input or wait invalidates later AX targets from the old frame.
      const beforeAx = batch.slice(0, firstAx)
      next = adaptive ? oneInteraction(beforeAx) : beforeAx
    } else {
      // An AX click ends this frame's batch regardless of adaptive mode.
      next = batch.slice(0, firstAx + 1)
    }
  } else {
    next = adaptive ? oneInteraction(batch) : batch
  }
  if (adaptive && before != null && (frame == null || (frame === before && !allowUnchanged)) && next.some(isInput))
    throw Error('未观察到界面变化，无法确认操作结果，请检查屏幕')
  return next
}

function batchSignature(task, config) {
  const signature = JSON.stringify(task.pending.map((a) => [describe(a), a[ocrTarget]]))
  const allowSingle =
    task.pending.length === 1 &&
    (canRepeatReviewedClick(task, task.pending[0], config) || canRepeatNavigation(task, task.pending[0], config))
  if (
    !allowSingle &&
    task.previousBatch === signature &&
    (task.repeatedBatch || task.pending.some((a) => a.name === 'type'))
  ) {
    const fallbackError = Error('检测到连续重复的动作，请接管或换个说法')
    if (canRecoverValidation(task, config) && !task.pending.some((a) => a[ocrTarget] || isAxClick(a))) {
      throw new StalePlan('validation', {
        data: {
          rejectedAction: task.pending.map(describe).join(' → '),
          reason:
            'This batch repeats the previous step. Inspect the current screen and propose a different next action, or return done if the task is already satisfied.',
        },
        fallbackError,
      })
    }
    throw fallbackError
  }
  return signature
}

function scrubAxText(text, task) {
  if (typeof text !== 'string' || !text || !task?.axLabels?.size) return text
  const goalText = typeof task.goal === 'string' ? task.goal : JSON.stringify(task.goal ?? '')
  let out = text
  for (const label of [...task.axLabels].sort((a, b) => b.length - a.length)) {
    if (label.length >= 2 && !goalText.includes(label) && out.includes(label)) {
      out = out.replaceAll(label, '[control]')
    }
  }
  return out
}

function scrubAxAction(a, task) {
  if (!task?.axLabels?.size) return a
  if (isAxClick(a) && a.review) delete a.review
  else if (a.review) a.review = scrubAxText(a.review, task)
  if (a.expectedEffect) a.expectedEffect = scrubAxText(a.expectedEffect, task)
  if (a.label) a.label = scrubAxText(a.label, task)
  return a
}

// Keep the exact text for approval, dispatch and duplicate-input checks.
function sharedHistory(task) {
  if (!task.axLabels?.size) return task.history
  return task.history.map((a) => a.name === 'type' ? { ...a, text: scrubAxText(a.text, task) } : a)
}

// One local digest per observation. Neither the digest nor a previous frame
// is serialized into the provider request, activity report or chat history.
async function modelPlan(host, task, config, memory, signal, { focus, inputHeld, clearApproval }) {
  const { goal, revisions, history, rounds, activity, voice, before } = task
  let frame
  task.reviewer = null
  let adaptive = false
  let unchangedTurn = false
  if (focus === undefined && config.desktop && !config.guide) focus = host.focusToken?.()
  if (rounds === 1) {
    if (revisions && (focus === null || focus !== task.revisionTarget))
      throw Error('请在原窗口修改进行中的任务，或输入完整要求')
    if (config.reviseGoal) task.revisionTarget = focus
  }
  const turn = task.turn
  task.evidence = undefined
  function discardObservation() {
    task.axContext?.invalidate()
    task.axContext = null
  }
  discardObservation()
  const planTask = {
    watchFrame(frame, compact) {
      signal.throwIfAborted()
      if (config.desktop && host.watchPlanning) {
        turn.watch((options) =>
          host.watchPlanning({ ...options, frame, compact, initialFocus: focus, baseline: task.evidence }),
        )
      }
    },
    isStreamPrefix: (actions) => turn.isPrefix(actions),
    streamActions(run, requestSignal, guarded) {
      const owner = config.desktop && host.previewAnnotation ? host.focusToken?.() : null
      const preview = owner == null ? null : {
        draw(a) {
          if (!inputHeld() && !task.flow?.hold && !focusChanged(host, owner))
            host.previewAnnotation(a)
        },
        clear: () => host.clearPreview?.(),
      }
      return turn.stream(run, requestSignal, guarded, preview)
    },
    goal: modelGoal(goal, revisions),
    history: sharedHistory(task),
    rounds,
    activity,
    voice,
    flow: task.flow,
    inputAt: task.inputAt,
    priorEvidence: task.priorEvidence,
    ...(task.validationFeedback && { validationFeedback: task.validationFeedback }),
    recordEvidence(value) {
      signal.throwIfAborted()
      if (task.evidence != null && task.evidence !== value) discardObservation()
      task.evidence = value
    },
    recordObservation(observation) {
      signal.throwIfAborted()
      discardObservation()
      const ctx = createAxContext(observation)
      task.axContext = ctx
      if (!task.axLabels) task.axLabels = new Set()
      for (const label of ctx.exposedLabels()) task.axLabels.add(label)
      if (turn) turn.axContext = ctx
      return ctx
    },
    get axContext() {
      return task.axContext
    },
    useGoal(text) {
      signal.throwIfAborted()
      if (task.flow && text) task.goal = text
    },
    setReviewer(check) {
      signal.throwIfAborted()
      task.reviewer = check
    },
    config,
    memory: memory.slice(),
    unchanged: (hash) => before != null && hash === before,
    canVerifyGoal: () => before != null && frame != null && frame !== before,
    assertNextStep: (next) =>
      checkModelStep({ goal, revisions, history, before, frame, voice, flow: task.flow }, next, config),
    observe: ({ hash }) => {
      signal.throwIfAborted()
      if (frame != null && frame !== hash) discardObservation()
      frame = hash
    },
    // Inspect immediately, retry locally only when a mutation has not yet
    // appeared. Only the final sample goes through OCR or model inference.
    async observeAfterInput(capture, digest, sufficient) {
      adaptive = true
      const pauses = before != null && isInput(history.at(-1)) ? [0, 50, 150] : [0]
      let sample
      for (const pause of pauses) {
        if (pause) await delay(pause, signal)
        signal.throwIfAborted()
        // A click can open a new window. If the switch happened during
        // capture, discard the ambiguous sample and try the new target.
        if (focus !== undefined && pause) {
          const current = host.focusToken?.()
          if (current !== focus) clearApproval()
          focus = current
        }
        discardObservation()
        sample = await capture()
        signal.throwIfAborted()
        if (focusChanged(host, focus)) {
          clearApproval()
          if (pause !== pauses.at(-1)) continue
          throw Error('无法确认目标窗口，已取消输入')
        }
        frame = digest(sample)
        if (frame !== before && (!sufficient || sufficient(sample))) break
      }
      if (
        before != null &&
        frame != null &&
        frame === before &&
        (task.unchangedConsecutive ?? 0) === 0 &&
        canRecoverValidation({ ...task, frame }, config)
      ) {
        unchangedTurn = true
        if (!planTask.validationFeedback) {
          const prev = history.at(-1)
          planTask.validationFeedback = {
            ...(prev ? { rejectedAction: describe(prev) } : {}),
            reason:
              prev?.name === 'click'
                ? 'The previous click (' +
                  describe(prev) +
                  ') produced no visible change on the screen. If you clicked a text input to focus it, emit primary+a (if replacing) and type directly without clicking it again; otherwise adjust your coordinates or try another control.'
                : 'The previous action (' +
                  (prev ? describe(prev) : 'input') +
                  ') produced no visible change on the screen. Try a different control, adjusted coordinates, or another key, or explain why you are blocked.',
          }
        }
      }
      if (task.inputAt != null) host.timing?.('screenFeedback', task.inputAt)
      return sample
    },
  }
  let plan
  try {
    plan = await untilAbort(host.plan(planTask, signal), signal)
  } catch (error) {
    signal.throwIfAborted()
    if (isModelOutputError(error) && !turn.streaming && canRecoverValidation({ ...task, frame }, config)) {
      throw new StalePlan('validation', {
        data: {
          reason:
            error.message +
            ' Return ONLY valid minified JSON {"actions":[...]} with integer coordinates 0..1000 and allowed actions/keys.',
        },
        fallbackError: error,
      })
    }
    throw error
  }
  signal.throwIfAborted()
  turn.select(plan)
  const next = modelBatch(plan.map(action), adaptive && !config.guide, before, frame, unchangedTurn)
  task.adaptive = adaptive
  task.unchangedTurn = unchangedTurn
  task.focus = focus
  task.frame = frame
  task.inputAt = null
  return next
}

// One owner of the actuator at a time. Every await that can outlive its request
// is followed by an abort check, even for providers that ignore cancellation.
export class Session {
  constructor(
    host,
    publish,
    {
      countdownMs = COUNTDOWN_MS,
      roundsPerCheckpoint = ROUNDS_PER_CHECKPOINT,
      maxRounds = MAX_ROUNDS,
      stepsPerCheckpoint = STEPS_PER_CHECKPOINT,
      maxSteps = MAX_STEPS,
    } = {},
  ) {
    this.host = host
    this.publish = publish
    this.countdownMs = countdownMs
    this.roundsPerCheckpoint = roundsPerCheckpoint
    this.maxRounds = maxRounds
    this.stepsPerCheckpoint = stepsPerCheckpoint
    this.maxSteps = maxSteps
    this.config = { ...defaults }
    this.state = { phase: 'idle', text: '', step: 0 }
    this.memory = []
    this.seq = 0
    this.escAt = -Infinity
  }

  observeFocus(focus) {
    if (this.task?.approvedFocus != null && this.task.approvedFocus !== focus) this.#setApprovedFocus()
  }

  // Approval can change between phase updates. Publish just the display name,
  // without replaying the phase or using the name to authorize an input.
  #setApprovedFocus(focus) {
    this.task.approvedFocus = focus
    const name = focus == null ? undefined : focusName(this.host, focus)
    if (this.state.approvedApp === name) return
    const { approvedApp, ...state } = this.state
    if (name) state.approvedApp = name
    this.state = state
    this.publish(state)
  }

  update(phase, text, extra = {}) {
    this.task?.activity.change(phase, extra.kind)
    if (this.task && ['done', 'error', 'idle'].includes(phase)) extra.report = this.task.activity.report()
    if (this.task?.approvedFocus != null && this.state.approvedApp) extra.approvedApp = this.state.approvedApp
    this.state = { phase, text, step: this.task?.history.length ?? 0, ...extra }
    this.publish(this.state)
  }

  interrupt() {
    if (this.task) {
      this.task.axContext?.invalidate()
      this.task.axContext = null
      this.task.turn?.abort()
      this.task.turn = null
      this.task.reviewer = null
      this.#setApprovedFocus()
    }
    this.approval?.clear?.()
    this.approval = null
    this.controller?.abort()
    this.controller = null
    this.host.cancel?.()
  }

  stop(message = '已停止') {
    this.scroll = null
    this.interrupt()
    this.update('idle', message)
    this.task = null
  }

  forget() {
    this.stop('已重置记忆')
    this.memory.length = 0
    this.host.forget?.()
  }

  escape(now = performance.now()) {
    if (now - this.escAt <= 1000 && now >= this.escAt) {
      this.escAt = -Infinity
      this.stop()
      this.host.exit?.()
      return
    }
    this.escAt = now
    this.stop('再按一次 Esc 退出')
  }

  takeOver(reason = '已由你接管') {
    if (!this.controller || !this.task) return
    this.interrupt()
    this.update('paused', reason)
  }

  holdVoiceInput(owner) {
    if (!this.controller || !this.task) return
    this.task.voiceEpoch = (this.task.voiceEpoch ?? 0) + 1
    const release = new AbortController()
    const previous = this.voiceHold
    const hold = (this.voiceHold = { task: this.task, owner, signal: release.signal, wake: () => release.abort() })
    // Rebind existing waiters to the new owner before retiring the old hold.
    previous?.wake()
    return () => {
      if (this.voiceHold === hold) this.voiceHold = null
      release.abort()
    }
  }

  async waitForVoiceInput(task, signal) {
    while (this.voiceHold?.task === task && !this.voiceHold.signal.aborted) {
      signal.throwIfAborted()
      const pending = AbortSignal.any([signal, this.voiceHold.signal])
      await new Promise((resolve) => pending.addEventListener('abort', resolve, { once: true }))
    }
    signal.throwIfAborted()
  }

  resume() {
    if (this.state.phase !== 'paused' || !this.task) return
    if (this.task.external) return this.stop('外部操作已中断，请重新下令')
    if (this.task.flow?.closed && !this.task.flow.finalText)
      return this.stop('语音步骤已中断，请重新下令')
    if (this.task.flow?.closed) {
      this.task.goal = this.task.flow.finalText
      this.task.flow = null
    }
    // The user may have changed the world. Re-observe instead of continuing a
    // model's stale coordinates. Offline commands retain their pending steps.
    // We cannot know whether an interrupted input landed or changed focus.
    // Never replay it or continue typing into an uncertain target.
    if (this.task.inputInFlight) {
      if (clicks.has(this.task.inputInFlight)) return this.stop('点击已中断，请重新下令')
      return this.stop('操作已中断，请重新下令')
    }
    if (this.task.checkpoint) {
      if (this.task.rounds >= this.task.roundLimit) {
        this.task.roundLimit = Math.min(this.maxRounds, this.task.roundLimit + this.roundsPerCheckpoint)
      }
      if (this.task.history.length >= this.task.stepLimit) {
        this.task.stepLimit = Math.min(this.maxSteps, this.task.stepLimit + this.stepsPerCheckpoint)
      }
      this.task.checkpoint = null
    }
    if (!this.task.local) this.task.pending = []
    return this.advance()
  }

  review(id, accept) {
    if (!this.approval || this.approval.id !== id) return
    if (!accept) return this.stop('已取消操作')
    const { resolve } = this.approval
    this.approval = null
    resolve()
  }

  ask(a, signal, { grouped, required, messageReview } = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq
      const countdownMs = !required && canCountdown(a, this.config) ? this.countdownMs : 0
      let timer = null
      const clear = () => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
      }
      const cancel = () => {
        clear()
        if (this.approval?.id === id) this.approval = null
        reject(signal.reason)
      }
      signal.addEventListener('abort', cancel, { once: true })
      this.approval = {
        id,
        clear,
        resolve() {
          clear()
          signal.removeEventListener('abort', cancel)
          resolve()
        },
      }
      if (countdownMs > 0) {
        timer = setTimeout(() => this.review(id, true), countdownMs)
      }
      this.update('review', messageReview ? '确认发送消息' : describe(a), {
        id, review: a.review || '', countdownMs, ...(grouped && { taskReview: true, kind: a.name }),
        ...(messageReview && { messageReview }),
      })
    })
  }

  submit(text, { voice = false, voiceActivity, flow, route } = {}) {
    text = text.trim()
    if (!text || text.length > 2500) return this.stop('请输入 1 到 2500 个字符')
    if (
      /^(停止|停下|取消|stop|cancel)[。.!！]?$/i.test(text) ||
      (this.config.desktop && withdrawnAddress(text)) ||
      ((this.config.mode === 'local' || (voice && this.config.incremental)) && withdrawn(text))
    )
      return this.stop()
    if (/^(继续|resume)[。.!！]?$/i.test(text) && this.state.phase === 'paused') return this.resume()
    const prev = this.task
    const correction = this.config.reviseGoal ? (goalCorrection(text) ?? (route === 'revise' ? text : undefined)) : undefined
    let goal = text
    let revisions
    if (correction !== undefined) {
      if (!correction || !prev || prev.local) return this.stop('请在原窗口修改进行中的任务，或输入完整要求')
      goal = prev.goal
      revisions = [...(prev.revisions ?? []), correction]
      if (JSON.stringify(modelGoal(goal, revisions)).length > 2500)
        return this.stop('改口后的任务太长，请重新输入完整要求')
    }
    this.interrupt()
    if (prev && !revisions) this.remember(prev, '已被新指令打断')
    const previous = this.scroll
    this.scroll = null
    // Direct URL commands are accepted only here, from a complete user request.
    // Model actions and MCP actions cannot dispatch browser launches.
    const navigation = this.host.openAddress && this.config.desktop && !this.config.guide &&
      this.config.quick !== false && !revisions && !flow?.started ? browserAddress(goal) : null
    this.task = {
      activity: (voice && !revisions && !navigation && voiceActivity) || new Activity(),
      goal,
      revisions,
      revisionTarget: revisions ? prev.revisionTarget : undefined,
      voice,
      flow: revisions || navigation ? undefined : flow,
      history: [],
      pending: [],
      rounds: 0,
      roundLimit: this.roundsPerCheckpoint,
      stepLimit: this.stepsPerCheckpoint,
      checkpoint: null,
      local: this.config.mode === 'local' || !!navigation,
      ...(navigation && { navigation, external: true }),
    }
    // A local follow-up can only use the immediately preceding scroll. Never
    // include its direction or timestamp in the task given to a model planner.
    return this.advance(previous)
  }

  // Only our local parser can create deferred OCR steps. Never send an external
  // command to the desktop's selected cloud planner or resume it after takeover.
  submitLocalCommand(text, { onAccepted } = {}) {
    if (typeof text !== 'string' || !text.trim() || text.length > 2500) {
      throw Error('请输入 1 到 2500 个字符')
    }
    const plan = planLocal(text.trim())
    // The last step is the local parser's completion marker.
    if (plan.length - 1 > 8) throw Error('每次必须提供 1 到 8 个动作')
    return this.#startExternal(plan, text, onAccepted)
  }

  submitActions(list, goal = 'MCP action', { onAccepted } = {}) {
    if (!Array.isArray(list) || !list.length || list.length > 8) {
      throw Error('每次必须提供 1 到 8 个动作')
    }
    if (
      list.some(
        (item) =>
          item &&
          typeof item === 'object' &&
          (item[axTarget] !== undefined || item.target !== undefined || item.observationId !== undefined),
      )
    ) {
      throw Error('外部动作暂不支持无障碍目标标识')
    }
    const validated = list.map(action)
    if (validated.slice(0, -1).some((a) => a.name === 'done')) {
      throw Error('结束动作必须排在最后')
    }
    if (validated.at(-1).name !== 'done') validated.push({ name: 'done', text: '已完成' })
    return this.#startExternal(validated, goal, onAccepted)
  }

  #startExternal(pending, goal, onAccepted) {
    if (
      this.config.guide &&
      pending.some((a) => !visibleOnly.has(a.name === 'locate' ? a.gesture : a.name))
    ) {
      throw Error('仅标注模式下不能操作界面，请改用“圈出”或“指出”')
    }
    if (!this.config.localOcr && pending.some((a) => a.name === 'locate')) {
      throw Error('请在设置中启用本地文字定位')
    }
    onAccepted?.()
    const prev = this.task
    this.interrupt()
    if (prev) this.remember(prev, '已被新指令打断')
    this.scroll = null
    this.task = {
      activity: new Activity(),
      goal: String(goal || 'MCP action').slice(0, 200),
      voice: false,
      history: [],
      pending,
      rounds: 1,
      roundLimit: this.roundsPerCheckpoint,
      stepLimit: this.stepsPerCheckpoint,
      checkpoint: null,
      local: true,
      external: true,
    }
    return this.advance()
  }

  remember(task, result) {
    if (task.external || (task.local && this.config.mode !== 'local')) return
    this.memory.push({
      goal: modelGoal(task.goal, task.revisions),
      actions: sharedHistory(task).slice(-5).map(describe),
      result: scrubAxText(result, task),
    })
    if (this.memory.length > 4) this.memory.shift()
  }

  async advance(previous) {
    const cfg = { ...this.config }
    const task = this.task
    const controller = (this.controller = new AbortController())
    let stale = 0, progress = task.history.length
    for (;;) {
      try {
        await this.runTask(task, cfg, previous, controller.signal)
        return
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof StalePlan && !task.inputInFlight) {
          if (task.turn) {
            this.host.timing?.('planInterrupted', task.turn.started)
            this.host.timing?.('invalidated' + error.reason, task.turn.started)
          }
          task.axContext?.invalidate()
          task.axContext = null
          task.turn?.abort(error)
          task.turn = null
          task.reviewer = null
          this.#setApprovedFocus()
          task.pending = []
          this.host.discardPlan?.(task)
          if (error.reason === 'focus') return this.takeOver('目标窗口已切换，请确认后继续')
          if (progress !== task.history.length) {
            stale = 0
            progress = task.history.length
          }
          if (error.feedback) {
            if (task.validationFeedback) {
              error = error.feedback.fallbackError ?? Error('检测到连续重复的动作，请接管或换个说法')
            } else {
              task.validationFeedback = error.feedback.data
              continue
            }
          } else if (++stale <= 2) continue
          else error = Error('界面持续变化，请等画面稳定后重试')
        }
        this.interrupt()
        this.update('error', scrubAxText(error.message || '操作中断', task))
        this.task = null
        return
      }
    }
  }

  async runTask(task, cfg, previous, parent) {
    if (task.navigation) {
      task.activity.route = 'local'
      this.update('running', '正在打开网址', { kind: 'navigate' })
      parent.throwIfAborted()
      await untilAbort(this.host.openAddress(task.navigation, parent), parent)
      parent.throwIfAborted()
      this.update('done', '已将网址交给浏览器')
      this.controller = this.task = null
      return
    }
    while (true) {
      parent.throwIfAborted()
      let signature
      if (!task.pending.length && task.turn) {
        const candidate = await task.turn.next()
        parent.throwIfAborted()
        if (candidate) task.pending.push(candidate)
        else {
          task.turn.abort()
          task.turn = null
        }
      }
      if (!task.pending.length) {
        const signal = parent
        if (task.rounds >= this.maxRounds) throw Error('已达到 ' + this.maxRounds + ' 轮上限，请重新下令')
        if (task.rounds >= task.roundLimit) {
          task.checkpoint = 'rounds'
          task.pending = []
          this.interrupt()
          this.update('paused', '已完成 ' + task.rounds + ' 轮操作，请确认进度后点「继续执行」', {
            checkpoint: true,
          })
          return
        }
        task.rounds++
        // Sample an existing grant before publishing thinking, then use that
        // same observation as the next plan's initial focus.
        const focus = task.approvedFocus != null ? this.host.focusToken?.() : undefined
        if (task.approvedFocus !== focus) task.approvedFocus = undefined
        this.update('thinking', task.revisions?.at(-1) ?? task.goal)
        signal.throwIfAborted()
        task.activity.route = 'local'
        const quick = task.rounds === 1 && !task.flow && !task.revisions ? quickPlan(task.goal, cfg, previous) : null
        task.local = cfg.mode === 'local' || !!quick
        if (!task.local) task.activity.route = cfg.mode
        if (!task.local) task.turn = new PlanningTurn(parent, this.host.timing)
        const next =
          quick ??
          (task.local
            ? planLocal(task.goal, this.host.anchors?.(), { voice: task.voice })
            : await modelPlan(this.host, task, cfg, this.memory, task.turn.signal, {
                focus,
                inputHeld: () => this.voiceHold?.task === task,
                clearApproval: () => this.#setApprovedFocus(),
              }))
        signal.throwIfAborted()
        task.pending = next
        if (!task.pending.length) throw Error('没有可执行的动作')
        if (!task.local) signature = batchSignature(task, cfg)
        if (
          cfg.guide &&
          task.pending.some((a) => !visibleOnly.has(a.name === 'locate' ? a.gesture : a.name))
        ) {
          throw Error('仅标注模式下不能操作界面，请改用“圈出”或“指出”')
        }
      }
      const signal = task.turn?.signal ?? parent
      signal.throwIfAborted()
      let a = scrubAxAction(task.pending[0], task)
      if (a.name === 'locate') {
        if (!cfg.desktop || !cfg.localOcr) throw Error('请在设置中启用本地文字定位')
        this.update('thinking', a.label)
        signal.throwIfAborted()
        a = action(await this.host.locate(a, signal))
        signal.throwIfAborted()
        if (a.name !== task.pending[0].gesture) throw Error('文字定位结果无效')
      }
      if (cfg.guide && !visibleOnly.has(a.name)) throw Error('仅标注模式下不能操作界面，请改用“圈出”或“指出”')
      if (!task.local) checkModelStep(task, a, cfg)
      if (a.name === 'done') {
        await task.turn?.check(a)
        signal.throwIfAborted()
        task.axContext?.invalidate()
        task.axContext = null
        task.turn?.abort()
        if (task.local && !task.external && task.history.length === 1 && task.history[0].name === 'scroll') {
          const first = task.history[0]
          const horizontal = Boolean(first.dx && !first.dy)
          this.scroll = {
            axis: horizontal ? 'x' : 'y',
            direction: Math.sign(horizontal ? first.dx : first.dy),
            time: performance.now(),
          }
        }
        const cleanDone = scrubAxText(a.text, task)
        this.remember(task, cleanDone)
        task.approvedFocus = undefined
        this.update('done', cleanDone)
        parent.throwIfAborted()
        this.controller = this.task = null
        return
      }
      if (task.history.length >= this.maxSteps) throw Error('已达到 ' + this.maxSteps + ' 步上限，请重新下令')
      if (task.history.length >= task.stepLimit) {
        task.checkpoint = 'steps'
        task.pending = []
        this.interrupt()
        this.update('paused', '已完成 ' + task.history.length + ' 步操作，请确认进度后点「继续执行」', {
          checkpoint: true,
        })
        return
      }
      const focus =
        cfg.desktop && !visibleOnly.has(a.name)
          ? task.local
            ? this.host.focusToken?.()
            : task.focus
          : undefined
      let reuseApproval = false
      const assertFocus = () => {
        if (task.flow?.hold) throw Error('指令未确认，已暂停操作')
        // A focus change during revalidation revokes approval even if the app returns.
        if (focusChanged(this.host, focus) || (reuseApproval && task.approvedFocus !== focus))
          throw Error('无法确认目标窗口，已取消输入')
      }
      // A second model call runs alongside the human decision. It only
      // has veto power. Never release a stale approval after a takeover.
      const crossCheck = cfg.brain === 'dual' && !task.local && clicks.has(a.name)
      if (crossCheck && !task.reviewer) throw Error('视觉核验未完成，已取消点击')
      const checked = (cfg.fastDecision || task.turn?.streaming) && crossCheck
        ? Promise.resolve(task.reviewer(a, signal)).then(() => null, (error) => error)
        : null
      const verifyTarget = async () => {
        if (!checked) return task.reviewer(a, signal)
        const error = await checked
        if (error) throw error
      }
      const groupReview = cfg.taskReview && cfg.desktop && !task.local && !task.voice && !task.flow
      const groupKeyboard = groupReview && focus != null
      const hitsProtected = (act) => {
        const axArea = task.axContext?.scope?.area
        return (
          !isAxClick(act) &&
          cfg.desktop &&
          clicks.has(act.name) &&
          act.x != null &&
          axArea != null &&
          task.axContext.hitsProtected(toPoint(act, axArea))
        )
      }
      if (cfg.fastDecision && !task.local && isInput(a)) {
        if (task.flow?.hold) await task.flow.wait(signal, true)
        assertFocus()
        // A fresh sample and the risk vote are independent read-only work.
        // The approved input still needs its own post-review check.
        const prevAx = a[axTarget]
        const allowGroupedRisk = groupKeyboard && !isAxClick(a) && !hitsProtected(a)
        const [assessed] = await untilAbort(Promise.all([
          this.host.assessAction(a, task, signal, allowGroupedRisk),
          task.turn?.check(a),
        ]), signal)
        if (prevAx && assessed && !assessed[axTarget]) a = action({ ...assessed, [axTarget]: prevAx })
        else a = assessed
        signal.throwIfAborted()
      }
      const axClick = isAxClick(a)
      if (axClick) {
        const resolved = resolveAxBinding(a, task.axContext)
        if (!resolved || !task.axContext.lock(resolved.id)) throw new StalePlan('ax')
      }
      const protectedHit = hitsProtected(a)
      const forceManual = axClick || protectedHit
      // A closed stream object can already be reviewed. The actuator is
      // still gated by final validation and the pre-dispatch scene check.
      const shareApproval = !forceManual && groupKeyboard && canShareTaskApproval(a)
      // A confirmed click can also cover the typing that follows it in the same
      // app unless manual review is forced.
      const startApproval = !forceManual && groupKeyboard &&
        (shareApproval || (a.name === 'click' && !a.review && !a.messageReview))
      const sameApprovedFocus = task.approvedFocus === focus && focus != null
      const isOrdinaryClick = (act) => !forceManual && !isAxClick(act) && !hitsProtected(act) &&
        cfg.desktop && cfg.fastClicks && act.name === 'click' &&
        !act.review && !act.messageReview && !act[ocrTarget] && !task.voice && !task.flow
      if (task.turn?.streaming && groupKeyboard && !sameApprovedFocus && !cfg.autoOrdinary && cfg.brain === 'single' && !crossCheck && isOrdinaryClick(a)) {
        const suffix = await task.turn.finish()
        signal.throwIfAborted()
        if (suffix) {
          task.pending = modelBatch(suffix, task.adaptive && !cfg.guide, task.before, task.frame, task.unchangedTurn)
          signature = batchSignature(task, cfg)
          a = task.pending[0]
        }
      }
      const autoRun = !forceManual && !task.local && !task.voice && !task.flow &&
        cfg.desktop && cfg.autoOrdinary && cfg.brain === 'single' && !crossCheck &&
        canAutoRunOrdinary(a)
      const ordinaryClick = isOrdinaryClick(a)
      // In Single mode with fastClicks + taskReview, ordinary clicks run without
      // a prompt once typing isn't waiting on initial approval, keeping in-app
      // search popovers and hover menus open. Always prompt on a batch's leading
      // click before unapproved typing so consent happens before a modal opens.
      const needsBatchKeyboardConsent =
        groupKeyboard && !sameApprovedFocus && task.pending.some((p) => p !== a && canShareTaskApproval(p))
      const autoClick = ordinaryClick && (
        (cfg.fastDecision && crossCheck && a[lowRiskClick]) ||
        (cfg.brain === 'single' && !crossCheck && !needsBatchKeyboardConsent)
      )
      if (forceManual || (!shareApproval && !autoClick && !autoRun) || !sameApprovedFocus) this.#setApprovedFocus()
      const review = forceManual
        ? true
        : !autoRun && !autoClick && (shareApproval ? !sameApprovedFocus :
          startApproval || needsReview(a, cfg) || (crossCheck && cfg.desktop))
      reuseApproval = shareApproval && !review && !autoRun
      const recheckTarget = axClick || (review && task.evidence && clicks.has(a.name) && this.host.recheck)
      if (task.turn && a.name !== 'wait') {
        if (!cfg.fastDecision || !isInput(a)) await task.turn.check(a)
        signal.throwIfAborted()
        task.turn.preview = !!(review && a.x != null && this.host.preview)
        // Do not mistake our own annotation for an obscured click target.
        if (visibleOnly.has(a.name)) task.turn.target = undefined
      }
      if (review) {
        if (task.flow?.hold) await task.flow.wait(signal, true)
        assertFocus()
        this.host.preview?.(a)
        signal.throwIfAborted()
        const start = performance.now()
        const approval = this.ask(a, signal, {
          grouped: startApproval,
          required: groupReview || cfg.autoOrdinary || forceManual || !!a.messageReview,
          messageReview: a.messageReview,
        }).then(() => {
          signal.throwIfAborted()
          this.host.timing?.('approval', start)
          if (crossCheck) this.update('thinking', '正在核对点击位置…', { checkingTarget: true })
        })
        if (crossCheck) await untilAbort(Promise.all([approval, verifyTarget()]), signal)
        else await approval
      } else if (crossCheck) await untilAbort(verifyTarget(), signal)
      signal.throwIfAborted()
      if (review || crossCheck) task.reviewer = null
      // A wait is also a boundary. Do not take a subsequent click from
      // the old frame just because the two actions arrived separately.
      if (task.turn && (!visibleOnly.has(a.name) || (a.name === 'wait' && task.turn.streaming))) {
        const suffix = await task.turn.finish()
        signal.throwIfAborted()
        if (suffix) {
          // A streamed click may be followed by one field edit. Keep
          // exactly the same one-interaction boundary as a JSON plan.
          task.pending = modelBatch(suffix, task.adaptive && !cfg.guide, task.before, task.frame, task.unchangedTurn)
          signature = batchSignature(task, cfg)
        }
        if (axClick && !resolveAxBinding(a, task.axContext)) throw new StalePlan('ax')
        if (a.name !== 'wait') {
          // The approval badge masks the point. Remove it before looking
          // there again. The native click checks below already do this and
          // wait for the compositor, so avoid a duplicate acquisition.
          const nativeCheck = (cfg.fastDecision && isInput(a)) || recheckTarget
          if (!nativeCheck && task.turn.watcher && (review || suffix || crossCheck)) {
            if (task.turn.preview) {
              this.host.clearPreview?.()
              await delay(40, signal)
              task.turn.preview = false
            }
            await task.turn.check(a)
            signal.throwIfAborted()
          }
          task.turn.stopWatching()
        }
      }
      const guardVoice = cfg.fastDecision && isInput(a)
      let announced = false
      for (;;) {
        if (guardVoice) await this.waitForVoiceInput(task, signal)
        if (task.flow?.hold) await task.flow.wait(signal, true)
        signal.throwIfAborted()
        const epoch = task.voiceEpoch
        if (guardVoice && !task.local) {
          if (axClick && (task.evidence == null || typeof this.host.revalidatePlan !== 'function')) {
            throw Error('缺少目标复检证据，已取消点击')
          }
          assertFocus()
          if (axClick) this.host.clearPreview?.()
          const current = await untilAbort(this.host.revalidatePlan(a, task, signal), signal)
          signal.throwIfAborted()
          if (!current) throw new StalePlan('revalidation')
        } else if (recheckTarget) {
          if (axClick && (task.evidence == null || typeof this.host.recheck !== 'function')) {
            throw Error('缺少目标复检证据，已取消点击')
          }
          assertFocus()
          if (axClick) this.host.clearPreview?.()
          await untilAbort(this.host.recheck(task.evidence, a, signal, cfg.speed === 'fast' && !cfg.localOcr), signal)
          signal.throwIfAborted()
        }
        if (!announced) this.update('running', describe(a), { kind: a.name })
        announced = true
        signal.throwIfAborted()
        // A voice hold can begin and end during the final capture. Refresh
        // the evidence once it clears, even if no new command was submitted.
        if (task.flow?.hold) continue
        if (!guardVoice || (epoch === task.voiceEpoch && this.voiceHold?.task !== task)) break
      }
      assertFocus()
      if (axClick && !resolveAxBinding(a, task.axContext)) throw new StalePlan('ax')
      if (startApproval && review) {
        this.#setApprovedFocus(focus)
        signal.throwIfAborted()
      }
      // A takeover can discard an unapproved plan. Count the batch only at its first dispatch.
      if (signature !== undefined) {
        task.repeatedBatch = task.previousBatch === signature
        task.previousBatch = signature
      }
      // Dequeue before dispatch so a partially delivered key or drag isn't replayed.
      task.inputInFlight = isInput(a) ? a.name : null
      task.pending.shift()
      let dispatchEpoch = task.voiceEpoch
      // The endpoint of the SAME utterance can land during pointer travel.
      // Only resume a still-identical issued clause after final ASR and a
      // new screen check. New speech, a revision or a second hold still vetoes.
      const issued = guardVoice && a.name === 'click' && task.flow?.issued
      const beforePress = issued ? async () => {
        const hold = this.voiceHold
        if (hold?.task !== task || hold.owner !== task.flow || task.flow.ended ||
            task.voiceEpoch !== (dispatchEpoch ?? 0) + 1) return
        const epoch = task.voiceEpoch
        await this.waitForVoiceInput(task, signal)
        const flow = task.flow
        if (flow.closed || !flow.ended || flow.issued !== issued || flow.units[flow.index]?.key !== issued.key ||
            epoch !== task.voiceEpoch) throw Error('指令已更改，已暂停操作')
        assertFocus()
        if (!await untilAbort(this.host.revalidatePlan(a, task, signal), signal))
          throw Error('目标已变化，请重新下令')
        signal.throwIfAborted()
        dispatchEpoch = epoch
      } : undefined
      let verifyAx
      if (axClick) {
        const resolved = resolveAxBinding(a, task.axContext)
        if (!resolved) throw Error('无障碍目标绑定已失效')
        const { ctx, id, binding } = resolved
        const assertBinding = () => {
          if (this.task !== task || task.axContext !== ctx || !resolveAxBinding(a, ctx)) {
            throw Error('无障碍目标绑定已失效')
          }
        }
        const runHitTest = typeof this.host.hitTest === 'function' ? this.host.hitTest.bind(this.host) : null
        verifyAx = {
          binding,
          scope: ctx.scope,
          assertBinding,
          ...(runHitTest
            ? {
                hitTest(req, sig) {
                  assertBinding()
                  return runHitTest({ binding, ...req }, sig)
                },
              }
            : {}),
        }
      } else if (
        cfg.desktop &&
        clicks.has(a.name) &&
        !protectedHit &&
        task.axContext?.protectedRects?.length > 0
      ) {
        const ctx = task.axContext
        verifyAx = { checkProtected: (pt) => ctx.hitsProtected(pt) }
      }
      if (a.name === 'wait') await delay(a.ms, signal)
      else {
        try {
          await this.host.perform(
            a,
            cfg,
            signal,
            () => {
              // A new utterance can start during pointer travel or focus restore.
              // Never send a key or mouse-down on the preceding approval then.
              if (guardVoice && (dispatchEpoch !== task.voiceEpoch || this.voiceHold?.task === task))
                throw Error('指令未确认，已暂停操作')
              if (axClick) verifyAx.assertBinding()
              assertFocus()
            },
            beforePress,
            verifyAx,
          )
        } finally {
          if (axClick) {
            task.axContext?.consume(a[axTarget].id)
            task.axContext = null
          }
        }
      }
      signal.throwIfAborted()
      if (!task.local && task.inputInFlight) {
        // Only a dispatched input advances the comparison baseline.
        task.priorEvidence = task.evidence
        task.before = task.frame
        task.unchangedConsecutive = task.unchangedTurn ? (task.unchangedConsecutive ?? 0) + 1 : 0
        task.inputAt = performance.now()
        if (cfg.fastDecision) this.host.recordAction(a, task)
        // Clicking into an inactive window can legitimately change focus.
        // Confirm its contents before proposing any follow-up keystrokes.
        if (focusChanged(this.host, focus)) {
          this.#setApprovedFocus()
          if (a.name === 'click' && task.pending.some(isInput)) task.pending = []
        }
      }
      task.inputInFlight = null
      task.validationFeedback = null
      task.history.push(a)
      // An explicit wait already settled the screen for the next observation.
      if (
        a.name !== 'wait' &&
        ((!task.local && !task.pending.length && !(task.adaptive && isInput(a))) ||
          task.pending[0]?.name === 'locate')
      ) {
        const simple = ['move', 'type', 'mark', 'clear'].includes(a.name)
        const fastClick = !task.local && a.name === 'click' && task.frame != null
        const settleMs = simple ? 72 : fastClick ? 80 : 160
        await delay(cfg.speed === 'fast' ? settleMs : 160, signal)
      }
    }
  }
}
