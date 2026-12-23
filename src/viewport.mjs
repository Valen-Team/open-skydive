import { toPoint } from './actions.mjs'

export function validRect(rect) {
  return Boolean(rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
    rect.width > 0 && rect.height > 0)
}

export function rectsOverlap(a, b) {
  return validRect(a) && validRect(b) &&
    a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height
}

// Project the whole window into the selected display's coordinate system.
// Its corners may be on different monitors. Keep the off-screen portion so
// that moves and resizes remain observable even when the crop stays covered.
export function projectWindowBounds(rect, display, origin) {
  const { bounds, scaleFactor } = display
  return {
    x: bounds.x + (rect.x - origin.x) / scaleFactor,
    y: bounds.y + (rect.y - origin.y) / scaleFactor,
    width: rect.width / scaleFactor,
    height: rect.height / scaleFactor,
  }
}

// Display coordinates use Electron DIPs. Screenshots may have a different pixel density.
export function viewport(bounds, selection) {
  if (selection == null) return { ...bounds }
  if (typeof selection !== 'object' || Array.isArray(selection)) throw Error('请重新框选屏幕区域')
  const { x, y, width, height } = selection
  if (
    ![x, y, width, height].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    width < 120 ||
    height < 80 ||
    x + width > bounds.width ||
    y + height > bounds.height
  )
    throw Error('请重新框选屏幕区域')
  return { x: bounds.x + x, y: bounds.y + y, width, height }
}

export function frameLayout({ display, region, panel }, videoWidth, videoHeight) {
  const rect = viewport(display, region)
  if (!(
    display?.width > 0 &&
    display?.height > 0 &&
    Number.isFinite(videoWidth) &&
    Number.isFinite(videoHeight)
  ))
    throw Error('屏幕比例已改变，请重新选取区域')
  const sx = videoWidth / display.width
  const sy = videoHeight / display.height
  if (!(sx > 0 && sy > 0 && Math.abs(sx / sy - 1) < 0.01)) throw Error('屏幕比例已改变，请重新选取区域')
  // Round the capture inward. Never sample an extra row outside the selection.
  const x = Math.ceil((rect.x - display.x) * sx)
  const y = Math.ceil((rect.y - display.y) * sy)
  const w = Math.floor((rect.x + rect.width - display.x) * sx) - x
  const h = Math.floor((rect.y + rect.height - display.y) * sy) - y
  // 1920x1080 keeps permille coordinates aligned with full-screen pixels.
  const scale = Math.min(1920 / w, 1080 / h, 1)
  const width = Math.round(w * scale)
  const height = Math.round(h * scale)
  if (!width || !height) throw Error('无效的屏幕尺寸')
  const mask = [
    Math.floor(((panel.x - display.x) * sx - x) * scale) - 4,
    Math.floor(((panel.y - display.y) * sy - y) * scale) - 4,
    Math.ceil(panel.width * sx * scale) + 8,
    Math.ceil(panel.height * sy * scale) + 8,
  ]
  return { source: [x, y, w, h], width, height, mask }
}

// Conservatively map a painted output pixel mask back to screen logical DIPs so
// AX filtering never reads or exports controls whose pixels were painted over.
export function maskScreenRect({ display, region, panel }, videoWidth, videoHeight, layout) {
  const {
    source: [x, y, w, h],
    width,
    height,
    mask,
  } = layout ?? frameLayout({ display, region, panel }, videoWidth, videoHeight)
  const left = Math.max(0, mask[0])
  const top = Math.max(0, mask[1])
  const right = Math.min(width, mask[0] + mask[2])
  const bottom = Math.min(height, mask[1] + mask[3])
  if (right <= left || bottom <= top) return null
  const sx = videoWidth / display.width
  const sy = videoHeight / display.height
  const scale = Math.min(1920 / w, 1080 / h, 1)
  const srcLeft = Math.min(left / scale, (left * w) / width)
  const srcTop = Math.min(top / scale, (top * h) / height)
  const srcRight = Math.max(right / scale, (right * w) / width)
  const srcBottom = Math.max(bottom / scale, (bottom * h) / height)
  const dipLeft = Math.floor(display.x + (x + srcLeft) / sx)
  const dipTop = Math.floor(display.y + (y + srcTop) / sy)
  const dipRight = Math.ceil(display.x + (x + srcRight) / sx)
  const dipBottom = Math.ceil(display.y + (y + srcBottom) / sy)
  return {
    x: dipLeft,
    y: dipTop,
    width: Math.max(0, dipRight - dipLeft),
    height: Math.max(0, dipBottom - dipTop),
  }
}

// Corners are in screen DIPs, including negative secondary-display origins.
function panelPositions({ width, height }, workArea, margin) {
  const dx = workArea.width - width
  const dy = workArea.height - height
  if (dx < 0 || dy < 0) return {}
  const left = workArea.x + (dx >= 2 * margin ? margin : 0)
  const right = workArea.x + dx - (dx >= 2 * margin ? margin : 0)
  const top = workArea.y + (dy >= 14 + margin ? 14 : 0)
  const bottom = workArea.y + dy - (dy >= 14 + margin ? margin : 0)
  return {
    'top-right': { x: right, y: top },
    'bottom-left': { x: left, y: bottom },
    'top-left': { x: left, y: top },
    'bottom-right': { x: right, y: bottom },
  }
}

export function panelCornerPosition(panel, workArea, corner, margin = 16) {
  if (!corner) {
    const left = panel.x + panel.width / 2 < workArea.x + workArea.width / 2
    const top = panel.y + panel.height / 2 < workArea.y + workArea.height / 2
    corner = (top ? 'bottom-' : 'top-') + (left ? 'right' : 'left')
  }
  const next = panelPositions(panel, workArea, margin)[corner]
  if (!next || (Math.abs(next.x - panel.x) <= 2 && Math.abs(next.y - panel.y) <= 2)) return null
  return next
}

export function panelPointsFor(action, area, sample) {
  if (action.x == null) {
    return action.name === 'scroll' && Number.isFinite(sample?.x) && Number.isFinite(sample?.y)
      ? [{ x: sample.x, y: sample.y }]
      : []
  }
  const points = [toPoint(action, area)]
  if (action.x2 != null) points.push(toPoint({ x: action.x2, y: action.y2 }, area))
  return points
}

// Clip the segment to the padded panel on both axes. Sampling can miss a
// corner crossing between two points on a long drag.
function intersectsPanel(start, end, pos, panel, padding) {
  let from = 0, to = 1
  for (const axis of ['x', 'y']) {
    const min = pos[axis] - padding
    const max = pos[axis] + (axis === 'x' ? panel.width : panel.height) + padding
    const delta = end[axis] - start[axis]
    if (!delta) {
      if (start[axis] < min || start[axis] >= max) return false
      continue
    }
    const t1 = (min - start[axis]) / delta
    const t2 = (max - start[axis]) / delta
    from = Math.max(from, Math.min(t1, t2))
    to = Math.min(to, Math.max(t1, t2))
    if (from > to) return false
  }
  return true
}

export function clearPanelPosition(panel, points, workArea, padding = 10, margin = 16) {
  const [start, end = start] = points
  const hits = (pos) => intersectsPanel(start, end, pos, panel, padding)
  if (!start || !hits(panel)) return null
  return Object.values(panelPositions(panel, workArea, margin)).find((pos) => !hits(pos)) ?? null
}
