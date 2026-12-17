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
  const scale = Math.min(1440 / w, 960 / h, 1)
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
  const scale = Math.min(1440 / w, 960 / h, 1)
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

// Find an unobstructed corner inside workArea when a target point lies beneath
// the floating panel. Returns null if the panel is already clear or no corner fits.
export function clearPanelPosition(panel, points, workArea, padding = 10, margin = 16) {
  const hits = (rect) =>
    points.some(
      (p) =>
        p.x >= rect.x - padding &&
        p.x < rect.x + rect.width + padding &&
        p.y >= rect.y - padding &&
        p.y < rect.y + rect.height + padding,
    )
  if (!points.length || !hits(panel)) return null
  const { width, height } = panel
  const left = workArea.x + margin
  const right = workArea.x + Math.max(0, workArea.width - width - margin)
  const top = workArea.y + 14
  const bottom = workArea.y + Math.max(0, workArea.height - height - margin)
  return (
    [
      { x: right, y: top },
      { x: left, y: bottom },
      { x: left, y: top },
      { x: right, y: bottom },
    ].find(
      (pos) =>
        pos.x >= workArea.x &&
        pos.y >= workArea.y &&
        pos.x + width <= workArea.x + workArea.width &&
        pos.y + height <= workArea.y + workArea.height &&
        !hits({ ...pos, width, height }),
    ) ?? null
  )
}
