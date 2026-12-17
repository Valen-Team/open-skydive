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

export function shouldMinimizeOnClose(platform, shortcut, voiceShortcut) {
  return platform !== 'darwin' && !shortcut && !voiceShortcut
}
