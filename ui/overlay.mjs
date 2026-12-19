import { ink } from './ink.mjs'

let clickTimer = null

export function clearVirtualPointer(pointerEl) {
  if (clickTimer) {
    clearTimeout(clickTimer)
    clickTimer = null
  }
  if (!pointerEl) return
  pointerEl.hidden = true
  delete pointerEl.dataset.state
  delete pointerEl.dataset.button
  delete pointerEl.dataset.count
}

function positionPointer(pointerEl, x, y) {
  const clampedX = Math.max(0, Math.min(1000, Number(x) || 0))
  const clampedY = Math.max(0, Math.min(1000, Number(y) || 0))
  pointerEl.style.left = clampedX / 10 + '%'
  pointerEl.style.top = clampedY / 10 + '%'
}

export function applyOverlayAction(
  layer,
  pointerEl,
  action,
  { draw = ink, body = globalThis.document?.body, clickFadeMs = 480 } = {},
) {
  if (!action || typeof action !== 'object') return
  if (action.name === 'overlayVisibility') {
    if (body) body.style.visibility = action.hidden ? 'hidden' : ''
    return
  }
  if (action.name === 'pointer') {
    if (!pointerEl) return
    if (action.state === 'clear') {
      clearVirtualPointer(pointerEl)
      return
    }
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    if (action.x != null && action.y != null) positionPointer(pointerEl, action.x, action.y)
    pointerEl.hidden = false
    if (action.state === 'click') {
      // Restart click pulse animation cleanly on consecutive clicks.
      pointerEl.dataset.state = ''
      void pointerEl.offsetWidth
      pointerEl.dataset.state = 'click'
      pointerEl.dataset.button = action.button || 'left'
      pointerEl.dataset.count = String(action.count || 1)
      if (clickFadeMs > 0) {
        clickTimer = setTimeout(() => clearVirtualPointer(pointerEl), clickFadeMs)
        clickTimer.unref?.()
      }
    } else {
      pointerEl.dataset.state = 'aim'
      delete pointerEl.dataset.button
      delete pointerEl.dataset.count
    }
    return
  }
  if (action.name === 'clear' || action.name === 'clearPreview') {
    clearVirtualPointer(pointerEl)
  }
  if (layer) draw(layer, action)
}

if (typeof window !== 'undefined' && window.overlay?.listen) {
  window.overlay.listen((a) =>
    applyOverlayAction(document.getElementById('ink'), document.getElementById('vpointer'), a),
  )
}
