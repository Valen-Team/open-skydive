// System tray residency, silent launch-at-login and zero-background-capture lifecycle.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const HIDDEN_LAUNCH_ARG = '--hidden'

export const DEFAULT_TRAY_PREFERENCES = Object.freeze({
  trayEnabled: false,
  openAtLogin: false,
  listenOnReveal: false,
})

const PREFS_FILE = 'tray-preferences.json'

export function supportsOpenAtLogin(platform = process.platform, app = null) {
  if (platform !== 'darwin' && platform !== 'win32') return false
  return typeof app?.setLoginItemSettings === 'function' && typeof app?.getLoginItemSettings === 'function'
}

export function isSilentLoginLaunch({ platform = process.platform, app = null, argv = process.argv } = {}) {
  if (Array.isArray(argv) && argv.includes(HIDDEN_LAUNCH_ARG)) return true
  if (platform === 'darwin' && typeof app?.getLoginItemSettings === 'function') {
    try {
      const info = app.getLoginItemSettings()
      if (info?.wasOpenedAtLogin) return true
    } catch {}
  }
  return false
}

function normalizePreferences(raw, openAtLoginSupported) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const trayEnabled = input.trayEnabled === true
  const openAtLogin = trayEnabled && openAtLoginSupported && input.openAtLogin === true
  const listenOnReveal = input.listenOnReveal === true
  return { trayEnabled, openAtLogin, listenOnReveal }
}

export function loadTrayPreferences(directory, { platform = process.platform, app = null } = {}) {
  const openAtLoginSupported = supportsOpenAtLogin(platform, app)
  if (!directory) return { ...DEFAULT_TRAY_PREFERENCES }
  try {
    const raw = JSON.parse(readFileSync(join(directory, PREFS_FILE), 'utf8'))
    return normalizePreferences(raw, openAtLoginSupported)
  } catch {
    return { ...DEFAULT_TRAY_PREFERENCES }
  }
}

export function saveTrayPreferences(directory, prefs) {
  if (!directory) return false
  const target = join(directory, PREFS_FILE)
  const temp = join(directory, '.tray-prefs-' + randomUUID() + '.tmp')
  const payload = JSON.stringify(
    {
      version: 1,
      trayEnabled: prefs.trayEnabled === true,
      openAtLogin: prefs.openAtLogin === true,
      listenOnReveal: prefs.listenOnReveal === true,
    },
    null,
    2,
  )
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    writeFileSync(temp, payload + '\n', { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temp, target)
    return true
  } catch {
    try {
      unlinkSync(temp)
    } catch {}
    return false
  }
}

export function syncLoginItem(app, platform = process.platform, openAtLogin = false) {
  if (!supportsOpenAtLogin(platform, app)) {
    return { supported: false, applied: false }
  }
  try {
    const enabled = openAtLogin === true
    const options = platform === 'win32' ? { args: [HIDDEN_LAUNCH_ARG] } : {}
    app.setLoginItemSettings({ openAtLogin: enabled, ...options })
    if (app.getLoginItemSettings(options).openAtLogin !== enabled)
      return { supported: true, applied: false, error: '开机启动设置未生效，请检查系统登录项' }
    return { supported: true, applied: true }
  } catch (error) {
    return { supported: true, applied: false, error: error?.message || String(error) }
  }
}

function normalizeLanguage(language) {
  if (language === true) return 'en'
  if (language === false || language == null) return 'zh'
  const raw = String(language).toLowerCase()
  if (raw.startsWith('es')) return 'es'
  if (raw.startsWith('pt')) return 'pt'
  if (raw.startsWith('en')) return 'en'
  return 'zh'
}

function menuLabels(language) {
  const lang = normalizeLanguage(language)
  if (lang === 'es') {
    return {
      show: 'Mostrar panel de control',
      hide: 'Ocultar en la bandeja',
      startVoice: 'Empezar a escuchar',
      stopVoice: 'Dejar de escuchar',
      emergencyStop: 'Parada de emergencia',
      startupOptions: 'Opciones de inicio y bandeja',
      keepInTray: 'Mantener en la bandeja al cerrar',
      openAtLogin: 'Iniciar en silencio al encender',
      listenOnReveal: 'Escuchar automáticamente al mostrar',
      quit: 'Salir de Open Skydive',
      tooltip: 'Open Skydive',
    }
  }
  if (lang === 'pt') {
    return {
      show: 'Mostrar painel de controle',
      hide: 'Ocultar na bandeja',
      startVoice: 'Começar a ouvir',
      stopVoice: 'Parar de ouvir',
      emergencyStop: 'Parada de emergência',
      startupOptions: 'Opções de inicialização e bandeja',
      keepInTray: 'Manter na bandeja ao fechar',
      openAtLogin: 'Iniciar em silêncio com o sistema',
      listenOnReveal: 'Começar a ouvir ao mostrar',
      quit: 'Sair do Open Skydive',
      tooltip: 'Open Skydive',
    }
  }
  return lang === 'en'
    ? {
        show: 'Show control panel',
        hide: 'Hide to tray',
        startVoice: 'Start listening',
        stopVoice: 'Stop listening',
        emergencyStop: 'Emergency stop',
        startupOptions: 'Startup & tray options',
        keepInTray: 'Keep in system tray when closed',
        openAtLogin: 'Start silently at login',
        listenOnReveal: 'Start listening when revealed',
        quit: 'Quit Open Skydive',
        tooltip: 'Open Skydive',
      }
    : {
        show: '显示控制面板',
        hide: '隐藏到托盘',
        startVoice: '开始语音',
        stopVoice: '停止语音',
        emergencyStop: '紧急停止',
        startupOptions: '启动与常驻选项',
        keepInTray: '关闭窗口时常驻托盘',
        openAtLogin: '开机静默自启',
        listenOnReveal: '唤出时自动开始听',
        quit: '完全退出 Open Skydive',
        tooltip: 'Open Skydive',
      }
}

export function buildTrayMenuTemplate({
  en = false,
  visible = true,
  micOn = false,
  openAtLoginSupported = false,
  prefs = DEFAULT_TRAY_PREFERENCES,
  actions = {},
}) {
  const L = menuLabels(en)
  const startupSubmenu = [
    {
      id: 'trayEnabled',
      label: L.keepInTray,
      type: 'checkbox',
      checked: prefs.trayEnabled === true,
      click: () => actions.toggleTrayEnabled?.(),
    },
    ...(openAtLoginSupported
      ? [
          {
            id: 'openAtLogin',
            label: L.openAtLogin,
            type: 'checkbox',
            checked: prefs.openAtLogin === true,
            click: () => actions.toggleOpenAtLogin?.(),
          },
        ]
      : []),
    {
      id: 'listenOnReveal',
      label: L.listenOnReveal,
      type: 'checkbox',
      checked: prefs.listenOnReveal === true,
      click: () => actions.toggleListenOnReveal?.(),
    },
  ]

  return [
    {
      id: 'toggleVisible',
      label: visible ? L.hide : L.show,
      click: () => (visible ? actions.hide?.() : actions.show?.()),
    },
    {
      id: 'toggleVoice',
      label: micOn ? L.stopVoice : L.startVoice,
      click: () => actions.toggleVoice?.(),
    },
    {
      id: 'emergencyStop',
      label: L.emergencyStop,
      click: () => actions.emergencyStop?.(),
    },
    { type: 'separator' },
    {
      id: 'startupOptions',
      label: L.startupOptions,
      submenu: startupSubmenu,
    },
    { type: 'separator' },
    {
      id: 'quit',
      label: L.quit,
      click: () => actions.quit?.(),
    },
  ]
}

function createTrayIcon(electron, iconPath, platform) {
  const nativeImage = electron?.nativeImage
  if (!nativeImage || typeof nativeImage.createFromPath !== 'function') return iconPath
  try {
    let img = nativeImage.createFromPath(iconPath)
    if (img && typeof img.isEmpty === 'function' && !img.isEmpty()) {
      const size = platform === 'darwin' ? 18 : 24
      if (typeof img.resize === 'function') img = img.resize({ width: size, height: size })
      return img
    }
  } catch {}
  return iconPath
}

export function createTrayController({
  electron,
  app,
  directory,
  iconPath,
  platform = process.platform,
  argv = process.argv,
  en = false,
  hooks = {},
}) {
  const openAtLoginSupported = supportsOpenAtLogin(platform, app)
  let prefs = loadTrayPreferences(directory, { platform, app })
  let tray = null
  let hidden = false
  let startedHidden = false
  let quitting = false
  const suspended = new Set()
  let isEnglish = en === true
  let lastLoginSyncError = ''

  const status = () => ({
    trayEnabled: prefs.trayEnabled,
    openAtLogin: prefs.openAtLogin,
    listenOnReveal: prefs.listenOnReveal,
    openAtLoginSupported,
    hidden,
    startedHidden,
    trayActive: Boolean(tray && !tray.isDestroyed?.()),
    ...(lastLoginSyncError ? { loginSyncError: lastLoginSyncError } : {}),
  })

  function notifyStatus() {
    hooks.onStatusChange?.(status())
  }

  function isWindowVisible() {
    const win = hooks.getWindow?.()
    return Boolean(!hidden && win && !win.isDestroyed?.() && win.isVisible?.())
  }

  function ensureTray() {
    if (quitting || !prefs.trayEnabled) {
      destroyTrayIcon()
      return false
    }
    if (tray && !tray.isDestroyed?.()) {
      refreshMenu()
      return true
    }
    const TrayCtor = electron?.Tray
    if (typeof TrayCtor !== 'function') return false
    try {
      const icon = createTrayIcon(electron, iconPath, platform)
      tray = new TrayCtor(icon)
      tray.setToolTip?.(menuLabels(isEnglish).tooltip)
      tray.on?.('click', () => toggleVisibility())
      tray.on?.('double-click', () => reveal())
      refreshMenu()
      return true
    } catch {
      destroyTrayIcon()
      return false
    }
  }

  function destroyTrayIcon() {
    if (!tray) return
    const current = tray
    tray = null
    try {
      if (!current.isDestroyed?.()) current.destroy?.()
    } catch {}
  }

  function refreshMenu() {
    if (!tray || tray.isDestroyed?.()) return
    const Menu = electron?.Menu
    if (!Menu || typeof Menu.buildFromTemplate !== 'function') return
    const template = buildTrayMenuTemplate({
      en: isEnglish,
      visible: isWindowVisible(),
      micOn: Boolean(hooks.isMicOn?.()),
      openAtLoginSupported,
      prefs,
      actions: {
        show: () => reveal(),
        hide: () => hideToTray('tray-menu-hide'),
        toggleVoice: () => {
          if (hooks.isMicOn?.()) {
            hooks.onToggleVoice?.(false)
            refreshMenu()
          } else {
            reveal({ triggerVoice: true })
          }
        },
        emergencyStop: () => emergencyStop(),
        toggleTrayEnabled: () => setPreferences({ trayEnabled: !prefs.trayEnabled }),
        toggleOpenAtLogin: () => setPreferences({ openAtLogin: !prefs.openAtLogin }),
        toggleListenOnReveal: () => setPreferences({ listenOnReveal: !prefs.listenOnReveal }),
        quit: () => quit(),
      },
    })
    tray.setContextMenu?.(Menu.buildFromTemplate(template))
  }

  // Zero-background-capture iron rule: before hiding, stop mic, screen capture,
  // Live/TTS hooks, active tasks and suspend MCP bridge desktop access.
  function hideToTray(reason = 'tray-hide') {
    if (hooks.isSelecting?.()) return false
    if (prefs.trayEnabled && !ensureTray()) return false
    hidden = true
    hooks.onStopAll?.(reason)
    const win = hooks.getWindow?.()
    if (win && !win.isDestroyed?.()) {
      if (prefs.trayEnabled || platform === 'darwin' || hooks.hasGlobalShortcut?.()) {
        win.hide?.()
      } else {
        win.minimize?.()
      }
    }
    refreshMenu()
    notifyStatus()
    return true
  }

  function reveal({ triggerVoice = false, fromSecondInstance = false, allowListen = true } = {}) {
    if (quitting || suspended.size) return false
    const wasHidden = hidden || !isWindowVisible()
    hidden = false
    hooks.onResumeDesktopGate?.()
    hooks.onRevealWindow?.()
    refreshMenu()
    notifyStatus()
    const shouldStartVoice =
      triggerVoice === true ||
      (allowListen && wasHidden && prefs.listenOnReveal === true && Boolean(hooks.canRevealListen?.()))
    if (shouldStartVoice && isWindowVisible()) {
      hooks.onToggleVoice?.(true, { fromSecondInstance })
      refreshMenu()
    }
    return true
  }

  function toggleVisibility() {
    if (hooks.isSelecting?.()) return false
    if (isWindowVisible()) return hideToTray('tray-toggle')
    return reveal()
  }

  function setPreferences(patch = {}) {
    if (!patch || typeof patch !== 'object') return status()
    const next = { ...prefs }
    if (typeof patch.trayEnabled === 'boolean') next.trayEnabled = patch.trayEnabled
    if (typeof patch.openAtLogin === 'boolean') {
      next.openAtLogin = openAtLoginSupported ? patch.openAtLogin : false
      // Silent login startup requires tray residency so the user has an entry point.
      if (next.openAtLogin) next.trayEnabled = true
    }
    if (typeof patch.listenOnReveal === 'boolean') next.listenOnReveal = patch.listenOnReveal
    // Turning off tray residency also turns off silent login launch so the app
    // cannot boot hidden without a tray icon.
    if (!next.trayEnabled) next.openAtLogin = false

    const previous = prefs
    prefs = next
    lastLoginSyncError = ''
    if (prefs.trayEnabled && !ensureTray()) {
      prefs = { ...previous, trayEnabled: false, openAtLogin: false }
      lastLoginSyncError = '无法创建系统托盘，关闭窗口将退出应用'
      notifyStatus()
      return status()
    }
    if (next.openAtLogin !== previous.openAtLogin && openAtLoginSupported) {
      const sync = syncLoginItem(app, platform, prefs.openAtLogin)
      if (!sync.applied) {
        prefs = previous
        lastLoginSyncError = sync.error
      }
    }
    if (directory && !saveTrayPreferences(directory, prefs)) {
      lastLoginSyncError = '托盘偏好未保存，重启后将沿用原设置，请检查唤出时自动收音选项'
    }
    if (prefs.trayEnabled) {
      ensureTray()
    } else {
      destroyTrayIcon()
      // Never strand the user with a hidden window and no tray icon.
      if (hidden) reveal({ allowListen: false })
    }
    notifyStatus()
    return status()
  }

  function handleStartupShow() {
    const silent = isSilentLoginLaunch({ platform, app, argv })
    if (prefs.trayEnabled && !ensureTray()) {
      prefs = { ...prefs, trayEnabled: false, openAtLogin: false }
      lastLoginSyncError = '无法创建系统托盘，关闭窗口将退出应用'
    }
    if (silent && prefs.trayEnabled && prefs.openAtLogin) {
      startedHidden = true
      hidden = true
      hooks.onStopAll?.('silent-login-start')
      refreshMenu()
      notifyStatus()
      return { shown: false, startedHidden: true }
    }
    startedHidden = false
    hidden = false
    const win = hooks.getWindow?.()
    win?.show?.()
    refreshMenu()
    notifyStatus()
    return { shown: true, startedHidden: false }
  }

  function handleWindowClose(event) {
    if (quitting || !prefs.trayEnabled) {
      return false
    }
    if (!hideToTray('window-close')) return false
    event?.preventDefault?.()
    return true
  }

  function handleSecondInstance() {
    return reveal({ triggerVoice: false, fromSecondInstance: true })
  }

  function handlePowerSuspend(reason = 'sleep') {
    suspended.add(reason)
    hooks.onStopAll?.('power-suspend')
    refreshMenu()
    notifyStatus()
  }

  function handlePowerResume(reason = 'sleep') {
    suspended.delete(reason)
    if (suspended.size) return
    // Never auto-start mic, never resume unfinished tasks or desktop sharing.
    if (!hidden) hooks.onResumeDesktopGate?.()
    refreshMenu()
    notifyStatus()
  }

  function emergencyStop() {
    hooks.onEmergencyStop?.()
    refreshMenu()
    notifyStatus()
  }

  function quit() {
    if (quitting) return
    quitting = true
    hooks.onStopAll?.('quit')
    destroyTrayIcon()
    hooks.onQuit?.()
  }

  function destroy() {
    quitting = true
    destroyTrayIcon()
  }

  function setLanguage(language) {
    isEnglish = normalizeLanguage(language)
    if (tray && !tray.isDestroyed?.()) {
      tray.setToolTip?.(menuLabels(isEnglish).tooltip)
      refreshMenu()
    }
  }

  return {
    status,
    setPreferences,
    setLanguage,
    refreshMenu,
    ensureTray,
    hideToTray,
    reveal,
    toggleVisibility,
    handleStartupShow,
    handleWindowClose,
    handleSecondInstance,
    handlePowerSuspend,
    handlePowerResume,
    emergencyStop,
    quit,
    destroy,
    isQuitting: () => quitting,
    markQuitting: () => {
      quitting = true
    },
    isHidden: () => hidden,
    captureBlocked: () => hidden || quitting || suspended.size > 0,
  }
}
