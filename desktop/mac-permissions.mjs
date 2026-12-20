import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { promisify } from 'node:util'

const bundleId = 'org.valenteam.open-skydive'
const services = { accessibility: 'Accessibility', screen: 'ScreenCapture', microphone: 'Microphone' }

// This requests consent without enumerating windows or acquiring a frame.
let requestScreenAccess
function requestScreen() {
  if (!requestScreenAccess) {
    const cg = createRequire(import.meta.url)('koffi').load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
    requestScreenAccess = cg.func('bool CGRequestScreenCaptureAccess(void)')
  }
  return requestScreenAccess()
}

function confirmation(kind, lang) {
  const pick = (en, zh, es) => lang === 'zh' ? zh : lang === 'es' ? es : en
  const name = {
    accessibility: pick('Accessibility', '辅助功能', 'Accesibilidad'),
    screen: pick('Screen Recording', '屏幕录制', 'Grabación de pantalla'),
    microphone: pick('Microphone', '麦克风', 'Micrófono'),
  }[kind]
  return {
    type: 'warning',
    message: pick(`Request ${name} again?`, `重新授权「${name}」？`, `¿Volver a solicitar ${name}?`),
    detail: pick(
      'If you just enabled it, restart Open Skydive first. This clears only this permission for Open Skydive and asks macOS again.',
      '如果刚刚打开了开关，请先退出并重新打开应用。继续将只清除 Open Skydive 的这项授权记录，并再次向 macOS 申请。',
      'Si acabas de activar el permiso, reinicia Open Skydive primero. Solo se borrará este permiso de Open Skydive y se solicitará de nuevo.',
    ),
    buttons: [pick('Cancel', '取消', 'Cancelar'), pick('Reset and request', '重置并重新申请', 'Restablecer y solicitar')],
    defaultId: 0,
    cancelId: 0,
  }
}

export function createMacPermissionRequest({
  systemPreferences, dialog, win, bundle, available,
  screen = requestScreen, run = promisify(execFile),
}) {
  let busy = false
  const granted = (kind) => kind === 'accessibility'
    ? systemPreferences.isTrustedAccessibilityClient(false)
    : systemPreferences.getMediaAccessStatus(kind) === 'granted'
  return async (kind, reset, lang) => {
    if (typeof kind !== 'string' || !Object.hasOwn(services, kind) || busy || !available() || granted(kind)) return false
    busy = true
    try {
      if (reset) {
        if (!bundle) return false
        const { response } = await dialog.showMessageBox(win, confirmation(kind, lang))
        if (response !== 1) return false
        const { stdout } = await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(bundle, 'Contents/Info.plist')])
        if (stdout.trim() !== bundleId || !available() || granted(kind)) return false
        await run('/usr/bin/tccutil', ['reset', services[kind], bundleId], { timeout: 10000 })
        if (!available()) return false
      }
      if (kind === 'accessibility') systemPreferences.isTrustedAccessibilityClient(true)
      else if (kind === 'screen') screen()
      else await systemPreferences.askForMediaAccess('microphone')
      return true
    } finally {
      busy = false
    }
  }
}
