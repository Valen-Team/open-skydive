import { randomUUID } from 'node:crypto'

// Exact comparison deliberately favors a larger payload over overlooking
// changed text or controls. Comparison is not evidence for approving actions.
const MAX_PIXELS = 16 * 1024 * 1024
function validate(frame) {
  const { width, height, pixels } = frame ?? {}
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width * height > MAX_PIXELS || !Buffer.isBuffer(pixels) || pixels.length !== width * height * 4) {
    throw Error('Invalid RGBA frame')
  }
}
const full = (reason) => ({ kind: 'full', reason, rects: [] })

export function diffFrame(previous, frame, { tileSize = 64, maxAreaRatio = 0.4, maxRects = 24 } = {}) {
  validate(frame)
  if (!Number.isInteger(tileSize) || tileSize < 1 || !Number.isFinite(maxAreaRatio) ||
      maxAreaRatio <= 0 || maxAreaRatio > 1 || !Number.isInteger(maxRects) || maxRects < 1) {
    throw Error('Invalid delta limits')
  }
  if (!previous) return full('no-base')
  validate(previous)
  const { width, height, pixels } = frame
  if (width !== previous.width || height !== previous.height) return full('geometry-changed')
  if (pixels.equals(previous.pixels)) return { kind: 'unchanged', rects: [] }
  const rects = []
  let area = 0
  let active = new Map()
  for (let y = 0; y < height; y += tileSize) {
    const h = Math.min(tileSize, height - y)
    const next = new Map()
    let start = -1
    const flush = (end) => {
      if (start < 0) return
      const w = end - start
      const key = start + ':' + w
      const old = active.get(key)
      if (old) {
        old.height += h
        next.set(key, old)
      } else {
        const rect = { x: start, y, width: w, height: h }
        rects.push(rect)
        next.set(key, rect)
      }
      area += w * h
      start = -1
    }
    for (let x = 0; x < width; x += tileSize) {
      const w = Math.min(tileSize, width - x)
      let changed = false
      for (let dy = 0; dy < h; dy++) {
        const offset = ((y + dy) * width + x) * 4
        if (!pixels.subarray(offset, offset + w * 4).equals(previous.pixels.subarray(offset, offset + w * 4))) {
          changed = true
          break
        }
      }
      if (changed && start < 0) start = x
      if (!changed) flush(x)
    }
    flush(width)
    if (area > width * height * maxAreaRatio || rects.length > maxRects) return full('large-change')
    active = next
  }
  return { kind: 'delta', rects }
}

// Only explicitly acknowledged bases in this session and scope are
// candidates. Memory is bounded by both frame count and byte budget.
export class FrameDeltaSession {
  #history = []
  constructor({ now = Date.now, ttlMs = 120000, maxFrames = 10, maxBytes = 96 * 1024 * 1024, ...limits } = {}) {
    if (!Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > 100 ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw Error('Invalid frame history limits')
    }
    this.now = now
    this.ttlMs = ttlMs
    this.maxFrames = maxFrames
    this.maxBytes = maxBytes
    this.limits = limits
  }
  reset() {
    this.#history = []
  }
  observe(frame, { scope, baseFrameId, baseFrameIds = [], forceFull = false } = {}) {
    validate(frame)
    if (typeof scope !== 'string' || !scope.trim()) throw Error('Frame scope required')
    if (!Array.isArray(baseFrameIds) || baseFrameIds.length > 100 ||
        baseFrameIds.some(id => typeof id !== 'string')) throw Error('Invalid base frame IDs')
    const now = this.now()
    const ids = new Set([...baseFrameIds, baseFrameId])
    this.#history = this.#history.filter(base => now - base.time >= 0 && now - base.time <= this.ttlMs)
    let best = null
    let score = Infinity
    if (!forceFull) for (const base of [...this.#history].reverse()) {
      if (base.scope !== scope || !ids.has(base.id)) continue
      const result = diffFrame(base.frame, frame, this.limits)
      if (result.kind === 'full') continue
      const cost = result.rects.reduce((n, r) => n + r.width * r.height, 0)
      if (cost < score) {
        best = { result, baseId: base.id }
        score = cost
      }
      if (score === 0) break
    }
    const frameId = randomUUID()
    // Copy the bitmap so caller mutation cannot change a retained base.
    if (frame.pixels.length <= this.maxBytes) {
      let bytes = this.#history.reduce((n, base) => n + base.frame.pixels.length, 0)
      while (this.#history.length >= this.maxFrames || bytes + frame.pixels.length > this.maxBytes) {
        bytes -= this.#history.shift().frame.pixels.length
      }
      this.#history.push({ id: frameId, time: now, scope,
        frame: {width:frame.width, height:frame.height,pixels:Buffer.from(frame.pixels)} })
    }
    return { ...(best?.result ?? full('no-suitable-base')), frameId, ...(best ? { baseFrameId:best.baseId } : {}) }
  }
}
