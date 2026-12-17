import { Worker } from 'node:worker_threads'
import { isAxClick } from '../src/actions.mjs'
import { compareEvidence } from './capture.mjs'
import { AX_VISION_SLOTS } from './native-route.mjs'

const DEFAULT_BUDGET_MS = 150
const COLD_START_GRACE_MS = 350
const CLOSE_GRACE_MS = 300

function sameRect(a, b) {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

export function isEligibleAxPlan(task, provider) {
  const cfg = task?.config
  return Boolean(
    cfg?.desktop &&
      cfg.axTree === true &&
      cfg.mode === 'vision' &&
      cfg.brain === 'single' &&
      !cfg.continuous &&
      !cfg.incremental &&
      !cfg.prelocate &&
      !cfg.localOcr &&
      !task.flow &&
      !task.reviewing &&
      !task.landmarks &&
      AX_VISION_SLOTS.has(cfg.modelSlot) &&
      !provider?.textOnly,
  )
}

// Acquire a fresh screenshot and matching AX snapshot in the same observation.
// Any change to focus, display, viewport or panel bounds drops the AX tree.
export async function captureDesktopSample({
  task,
  provider,
  signal,
  compact,
  recentImage,
  captureWithMeta,
  focusToken,
  getPanelBounds,
  getArea,
  getDisplay,
  assertDisplay,
  getAxCollector,
  excludePid = process.pid,
  budgetMs,
}) {
  if (!isEligibleAxPlan(task, provider)) {
    return recentImage(signal, compact)
  }
  const startPid = focusToken()
  const startArea = { ...getArea() }
  const startPanel = { ...getPanelBounds() }
  const cap = await captureWithMeta(signal, compact)
  signal.throwIfAborted()
  assertDisplay()
  const invalidScope = () =>
    cap.panelMoved ||
    focusToken() !== startPid ||
    !sameRect(getArea(), startArea) ||
    !sameRect(getPanelBounds(), startPanel)
  if (invalidScope() || !Number.isInteger(startPid) || startPid <= 0 || startPid === excludePid) {
    return { frame: cap.frame, observation: null }
  }
  const collector = getAxCollector()
  if (!collector) return { frame: cap.frame, observation: null }
  const axRes = await collector.snapshot(
    {
      pid: startPid,
      area: cap.area,
      panels: cap.rawPanels,
      maskRects: cap.maskRects,
      display: getDisplay(),
      excludePid,
      ...(budgetMs != null ? { budgetMs } : {}),
    },
    signal,
  )
  signal.throwIfAborted()
  assertDisplay()
  if (invalidScope() || !axRes?.ok || !axRes.observation) {
    return { frame: cap.frame, observation: null }
  }
  return { frame: cap.frame, observation: axRes.observation }
}

// Shared post-click evidence + frame-bound AX registration used by desktop/main.mjs
// and tested directly for clock-only, delayed local repaint, and cross-page navigation.
export async function observeDesktopFrame({
  task,
  signal,
  compact,
  hasControl,
  captureSample,
  digest,
  describeFrame,
  allowListUpdate = false,
  allowDistantChange = false,
  earlyCheckWait = false,
  fallbackCheck = null,
  canRecordAx = () => true,
  compare = compareEvidence,
  now = () => performance.now(),
}) {
  const previous = task.history.at(-1)
  const axPrevious = isAxClick(previous)
  const checking = Boolean(
    task.priorEvidence &&
      previous?.name === 'click' &&
      !task.config.localOcr &&
      (task.flow || task.config.brain === 'dual' || axPrevious),
  )
  let evidence
  let change
  const unwrap = (sample) => (typeof sample === 'string' ? sample : sample.frame)
  const sample = await task.observeAfterInput(
    async () => {
      evidence = undefined
      change = undefined
      task.targetUpdated = false
      return captureSample()
    },
    (s) => digest(unwrap(s)),
    (s) => {
      if (!checking) return true
      const frame = unwrap(s)
      evidence = describeFrame(frame)
      change = compare(task.priorEvidence, evidence, previous, { allowListUpdate })
      task.targetUpdated = change.target
      if (earlyCheckWait && now() - task.inputAt < 100) return false
      return change.relevant
    },
  )
  const frame = unwrap(sample)
  const observation = typeof sample === 'string' ? null : sample.observation ?? null
  task.distantChange = Boolean(change?.changed && !change.relevant && allowDistantChange)
  if (checking && !change?.relevant && !task.distantChange) {
    if (!fallbackCheck || !fallbackCheck(evidence, previous)) {
      throw Error('未能确认目标变化，请检查屏幕')
    }
  }
  if (hasControl && !task.config.guide) {
    const next = evidence || describeFrame(frame)
    if (!next) throw Error('屏幕帧已过期，请重新下令')
    task.recordEvidence(next)
    task.observedEvidence = next
  }
  if (observation && canRecordAx() && !signal.aborted) {
    task.recordObservation(observation)
  }
  return frame
}

function roundMs(n) {
  return Math.round(n * 100) / 100
}

// Isolated single-inflight AX collector. Never blocks the main thread, skips
// while busy or stalled, drops late results after timeout, and recovers once
// the worker finishes without spawning extra workers.
export function createAxCollector({
  platform = process.platform,
  WorkerType = Worker,
  workerUrl = new URL('./ax-worker.mjs', import.meta.url),
  workerData = { platform },
  defaultBudgetMs = DEFAULT_BUDGET_MS,
  coldStartGraceMs = COLD_START_GRACE_MS,
  now = () => performance.now(),
} = {}) {
  let worker = null
  let closed = false
  let closePromise = null
  let nextId = 0
  let inFlight = null
  let stalled = false
  let warmed = false

  function detachInFlight(entry) {
    if (!entry) return
    clearTimeout(entry.timer)
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener('abort', entry.onAbort)
    }
  }

  function settle(entry, result) {
    if (!entry || entry.settled) return
    entry.settled = true
    detachInFlight(entry)
    entry.resolve(result)
  }

  function handleWorkerFailure(failedWorker, reason) {
    if (worker !== failedWorker) return
    worker = null
    stalled = false
    warmed = false
    const active = inFlight
    inFlight = null
    if (active && !active.settled) {
      settle(active, { ok: false, reason, stats: { elapsedMs: roundMs(now() - active.startedAt) } })
    }
  }

  function ensureWorker() {
    if (worker) return worker
    const w = new WorkerType(workerUrl, { workerData })
    worker = w
    w.on('message', (msg) => {
      if (worker !== w || !msg || typeof msg !== 'object') return
      if (msg.type === 'ready') {
        if (msg.ok) warmed = true
        return
      }
      const active = inFlight
      if (!active || active.id !== msg.id) return
      inFlight = null
      stalled = false
      warmed = true
      if (active.settled) {
        // Late response after timeout/abort: discard without overwriting current state.
        return
      }
      const result = msg.result && typeof msg.result === 'object' ? msg.result : { ok: false, reason: 'invalid_result' }
      const totalMs = roundMs(now() - active.startedAt)
      result.stats = { ...(result.stats ?? {}), totalMs }
      settle(active, result)
    })
    w.on('error', () => handleWorkerFailure(w, 'worker_error'))
    w.on('exit', () => handleWorkerFailure(w, 'worker_exit'))
    return w
  }

  function dispatch(type, request = {}, signal) {
    if (closed) return Promise.resolve({ ok: false, reason: 'closed', stats: { elapsedMs: 0 } })
    if (platform !== 'darwin') {
      return Promise.resolve({ ok: false, reason: 'unsupported_platform', stats: { elapsedMs: 0 } })
    }
    if (signal?.aborted) {
      return Promise.resolve({ ok: false, reason: 'aborted', stats: { elapsedMs: 0 } })
    }
    if (inFlight) {
      return Promise.resolve({
        ok: false,
        reason: stalled ? 'collector_stalled' : 'busy',
        stats: { elapsedMs: 0 },
      })
    }

    const budgetMs = Math.max(
      15,
      request.budgetMs != null ? request.budgetMs : defaultBudgetMs + (warmed ? 0 : coldStartGraceMs),
    )
    const startedAt = now()
    const sentAt = Date.now()
    const id = (nextId = (nextId + 1) >>> 0 || 1)

    return new Promise((resolve) => {
      const entry = { id, startedAt, resolve, signal, onAbort: null, timer: null, settled: false }
      inFlight = entry

      entry.timer = setTimeout(() => {
        if (inFlight !== entry || entry.settled) return
        stalled = true
        settle(entry, {
          ok: false,
          reason: 'timeout',
          stats: { elapsedMs: roundMs(now() - startedAt), budgetExceeded: true },
        })
      }, budgetMs)

      if (signal) {
        entry.onAbort = () => {
          if (inFlight !== entry || entry.settled) return
          stalled = true
          settle(entry, {
            ok: false,
            reason: 'aborted',
            stats: { elapsedMs: roundMs(now() - startedAt) },
          })
        }
        signal.addEventListener('abort', entry.onAbort, { once: true })
      }

      try {
        const w = ensureWorker()
        w.postMessage({ id, type, request: { ...request, budgetMs, sentAt } })
      } catch {
        inFlight = null
        stalled = false
        settle(entry, {
          ok: false,
          reason: 'worker_error',
          stats: { elapsedMs: roundMs(now() - startedAt) },
        })
      }
    })
  }

  return {
    warmup() {
      if (closed || platform !== 'darwin' || worker) return false
      try {
        const w = ensureWorker()
        w.postMessage({ type: 'warmup' })
        return true
      } catch {
        return false
      }
    },
    snapshot: (request, signal) => dispatch('snapshot', request, signal),
    hitTest: (request, signal) => dispatch('hitTest', request, signal),
    status: () => ({ active: Boolean(worker), busy: Boolean(inFlight), stalled, warmed, closed }),
    close() {
      if (closePromise) return closePromise
      closed = true
      const active = inFlight
      const wasStalled = stalled || Boolean(active)
      inFlight = null
      stalled = false
      if (active && !active.settled) {
        settle(active, { ok: false, reason: 'closed', stats: { elapsedMs: roundMs(now() - active.startedAt) } })
      }
      const w = worker
      worker = null
      if (!w) {
        closePromise = Promise.resolve()
        return closePromise
      }
      if (wasStalled) {
        closePromise = Promise.resolve(w.terminate?.()).catch(() => {})
        return closePromise
      }
      closePromise = new Promise((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(() => {
          Promise.resolve(w.terminate?.())
            .catch(() => {})
            .finally(finish)
        }, CLOSE_GRACE_MS)
        timer.unref?.()
        w.once?.('exit', finish)
        try {
          w.postMessage({ type: 'close' })
        } catch {
          Promise.resolve(w.terminate?.())
            .catch(() => {})
            .finally(finish)
        }
      })
      return closePromise
    },
  }
}
