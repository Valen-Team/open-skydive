export function sameWindowUrl(actual, expected, platform = process.platform) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false
  if (actual === expected) return true
  if (platform !== 'win32') return false
  try {
    const a = new URL(actual)
    const b = new URL(expected)
    if (a.protocol !== 'file:' || b.protocol !== 'file:') return false
    if (a.host !== b.host || a.search !== b.search || a.hash !== b.hash) return false
    return a.pathname.toLowerCase() === b.pathname.toLowerCase()
  } catch {
    return false
  }
}

export function shortcutCandidates(platform = process.platform) {
  if (platform === 'win32') {
    // Avoid hijacking Windows CJK IME switching (Control+Space) and the window
    // system menu / launchers (Alt+Space).
    return {
      toggle: ['Control+Shift+Space', 'Control+Alt+Space'],
      voice: ['Alt+Shift+Space', 'Control+Alt+V'],
    }
  }
  return {
    toggle: ['Control+Space', 'Control+Shift+Space'],
    voice: ['Alt+Space', 'Alt+Shift+Space'],
  }
}

// Guide-only drivers never poll the keyboard. Own Escape only while guiding
// and never unregister an accelerator another feature already owns.
export function createGuideEscape(globalShortcut, escape) {
  let registered = false
  return (active) => {
    if (!active && registered) {
      registered = false
      globalShortcut.unregister('Escape')
    } else if (active && !registered) {
      try {
        registered = globalShortcut.register('Escape', () => {
          if (registered) escape()
        })
      } catch {
        // Some desktops do not allow a global unmodified key.
        return false
      }
    }
    return registered
  }
}

export function registerShortcuts(globalShortcut, platform = process.platform, handlers = {}) {
  const candidates = shortcutCandidates(platform)
  const result = {
    toggle: '',
    voice: '',
    conflicts: { toggle: false, voice: false },
    attempted: { toggle: [...candidates.toggle], voice: [...candidates.voice] },
  }
  const tryRegister = (key, handler) => {
    if (typeof globalShortcut?.register !== 'function' || typeof handler !== 'function') return false
    try {
      return globalShortcut.register(key, handler) === true
    } catch {
      return false
    }
  }
  if (handlers.toggle) {
    for (const key of candidates.toggle) {
      if (tryRegister(key, handlers.toggle)) {
        result.toggle = key
        break
      }
    }
    result.conflicts.toggle = !result.toggle
  }
  if (handlers.voice) {
    for (const key of candidates.voice) {
      if (tryRegister(key, handlers.voice)) {
        result.voice = key
        break
      }
    }
    result.conflicts.voice = !result.voice
  }
  return result
}

export function shouldMinimizeOnClose(platform, shortcut, voiceShortcut, trayEnabled = false) {
  if (trayEnabled) return false
  return platform !== 'darwin' && !shortcut && !voiceShortcut
}

// An app started while locked may only see "idle" and miss the lock event.
export function assertScreenUnlocked(powerMonitor, nativeLocked) {
  let locked
  try {
    locked = powerMonitor?.getSystemIdleState(1) === 'locked' || nativeLocked?.()
  } catch {
    throw Error('无法确认屏幕状态，已暂停桌面控制')
  }
  if (locked) throw Error('屏幕已锁定，请解锁后再开启桌面控制')
}
