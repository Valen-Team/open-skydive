function validRect(rect) {
  return (
    !!rect &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  )
}

export function pointInRect(point, rect) {
  if (!point || !validRect(rect)) return false
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  )
}

export function displayById(screen, id) {
  if (!screen || id == null) return null
  const all = screen.getAllDisplays?.()
  if (Array.isArray(all)) {
    const match = all.find((d) => d?.id === id)
    if (match) return match
  }
  const primary = screen.getPrimaryDisplay?.()
  return primary?.id === id ? primary : null
}

export function displayAtCursor(screen, fallback = null) {
  const primary = fallback ?? screen?.getPrimaryDisplay?.() ?? null
  if (!screen) return primary
  try {
    const point = screen.getCursorScreenPoint?.()
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return primary
    const all = screen.getAllDisplays?.()
    if (Array.isArray(all)) {
      const exact = all.find((d) => pointInRect(point, d?.bounds))
      if (exact) return exact
    }
    return screen.getDisplayNearestPoint?.(point) ?? primary
  } catch {
    return primary
  }
}

export function displayForPanel(screen, bounds, fallback = null) {
  const primary = fallback ?? screen?.getPrimaryDisplay?.() ?? null
  if (!screen || !validRect(bounds)) return primary
  try {
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    const all = screen.getAllDisplays?.()
    if (Array.isArray(all)) {
      const exact = all.find((d) => pointInRect(center, d?.bounds))
      if (exact) return exact
    }
    return screen.getDisplayMatching?.(bounds) ?? screen.getDisplayNearestPoint?.(center) ?? primary
  } catch {
    return primary
  }
}

export function panelBoundsForDisplay(workArea, currentBounds = null) {
  const width = Math.min(510, workArea.width)
  const height = Math.min(workArea.height, Math.max(82, Math.ceil(currentBounds?.height ?? 144)))
  const x = workArea.x + Math.round((workArea.width - width) / 2)
  const y = Math.min(workArea.y + 14, workArea.y + Math.max(0, workArea.height - height))
  return { x, y, width, height }
}

export function clampPanelLayout(workArea, bounds, desiredHeight) {
  const height = Math.min(workArea.height, Math.max(82, Math.ceil(desiredHeight)))
  return {
    ...bounds,
    height,
    y: Math.min(bounds.y, workArea.y + workArea.height - height),
  }
}

export function displayScopeInfo(screen, display) {
  if (!display) return { isPrimary: true, index: 1, total: 1 }
  const primary = screen?.getPrimaryDisplay?.()
  const all = screen?.getAllDisplays?.()
  const list = Array.isArray(all) && all.length ? all : [display]
  const index = Math.max(0, list.findIndex((d) => d?.id === display.id)) + 1
  const isPrimary = !primary || display.id === primary.id || list.length <= 1
  return {
    id: display.id,
    isPrimary,
    index,
    total: list.length,
  }
}

export function createCursorDisplayTracker({
  screen,
  initialDisplay,
  getPhase,
  isSelecting = () => false,
  getPanelBounds,
  hasRegion = () => false,
  onSwitch,
}) {
  let panelDisplay = initialDisplay ?? displayForPanel(screen, getPanelBounds?.())

  return {
    get currentDisplay() {
      return panelDisplay
    },
    syncPanel(display) {
      if (display) panelDisplay = display
    },
    tick() {
      if (getPhase?.() !== 'idle' || isSelecting?.()) return false
      const next = displayAtCursor(screen, panelDisplay)
      if (!next || next.id === panelDisplay?.id) return false
      const cursor = screen.getCursorScreenPoint?.()
      const panel = getPanelBounds?.()
      if (cursor && panel && pointInRect(cursor, panel)) return false
      panelDisplay = next
      onSwitch?.(next, { movePanel: true, syncControl: !hasRegion?.() })
      return true
    },
    onPanelMoved() {
      const next = displayForPanel(screen, getPanelBounds?.(), panelDisplay)
      if (!next || next.id === panelDisplay?.id) return false
      panelDisplay = next
      if (getPhase?.() === 'idle' && !isSelecting?.() && !hasRegion?.()) {
        onSwitch?.(next, { movePanel: false, syncControl: true })
      }
      return true
    },
  }
}
