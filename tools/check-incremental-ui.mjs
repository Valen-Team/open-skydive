import assert from 'node:assert/strict'
import { MAC_SETTINGS_URLS, runDoctor } from '../desktop/doctor.mjs'
import { openPractice } from './launch-practice.mjs'

// Exercise the renderer through the same IPC events as Electron. Stub media
// before navigation so this check never asks for a microphone or screen.
export async function checkIncrementalUI(browser, origin, lang) {
  const doctorReport = await runDoctor({
    platform: 'darwin',
    nodeVersion: '22.14.0',
    env: { PATH: '/usr/bin' },
    config: null,
    systemPreferences: {
      isTrustedAccessibilityClient: () => false,
      getMediaAccessStatus: (kind) => (kind === 'screen' ? 'granted' : 'denied'),
    },
    exec: async () => ({ stdout: 'List of available languages:\neng\n' }),
    checkVoice: () => false,
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/ui/media.mjs', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        export async function listMicrophones() {
          const devices = (await navigator.mediaDevices?.enumerateDevices?.()) || []
          const seen = new Set()
          const out = []
          for (const d of devices) {
            if (!d || d.kind !== 'audioinput') continue
            const id = typeof d.deviceId === 'string' ? d.deviceId.trim() : ''
            if (!id || id === 'default' || seen.has(id)) continue
            seen.add(id)
            out.push({ deviceId: id, label: typeof d.label === 'string' ? d.label.trim() : '' })
          }
          return out
        }
        let mockMicRun = 0
        export async function openMic(rate, options = {}) {
          const run = ++mockMicRun
          if (options.onSamples) {
            if (window.denyMic) throw new DOMException('Denied', 'NotAllowedError')
            options.onSamples(window.silentMic ? [0, 0] : [0, -0.25])
            return true
          }
          window.micOpens ??= []
          const deviceId = typeof options?.deviceId === 'string' ? options.deviceId : ''
          window.micOpens.push({ rate, deviceId })
          if (window.mockMicFallback && deviceId) {
            options.onFallback?.(deviceId, Object.assign(new Error('gone'), { name: 'OverconstrainedError' }))
          }
          if (window.mockOpenMicGate) {
            await window.mockOpenMicGate
            if (run !== mockMicRun) return
          }
          return true
        }
        export function endMic() { mockMicRun++; window.micStops = (window.micStops || 0) + 1 }
      `,
    }),
  )
  await page.addInitScript((doctorReport) => {
    const fresh = new URLSearchParams(location.search).has('fresh')
    const deviceChangeListeners = []
    window.mockMediaDevices = [
      { kind: 'audioinput', deviceId: 'default', label: 'Default - Built-in Mic' },
      { kind: 'audioinput', deviceId: 'usb-1', label: 'USB Studio Microphone (Very Long Hardware Descriptor 0x1234)' },
      { kind: 'audioinput', deviceId: 'mic-2', label: '' },
      { kind: 'audioinput', deviceId: 'xss-mic', label: '<img src=x onerror=alert(1)>' },
      { kind: 'audiooutput', deviceId: 'spk-1', label: 'Speakers' },
      { kind: 'videoinput', deviceId: 'cam-1', label: 'Camera' },
    ]
    window.dispatchDeviceChange = () => {
      for (const fn of deviceChangeListeners) fn()
    }
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: async () => window.mockMediaDevices,
        addEventListener(type, fn) {
          if (type === 'devicechange') deviceChangeListeners.push(fn)
        },
        removeEventListener(type, fn) {
          const idx = deviceChangeListeners.indexOf(fn)
          if (idx >= 0) deviceChangeListeners.splice(idx, 1)
        },
      },
    })
    const empty = {
      platform: 'darwin',
      settings: { mode: 'local', desktop: false, speed: 'normal' },
      connection: { source: 'default', canPersist: true },
      canInstallVoice: true,
      defaultVisionSlot: null,
    }
    const routes = {
      deepseek: { model: 'deepseek-flash', endpoint: 'https://vision.invalid' },
      chat: { model: 'local-vision', endpoint: 'http://127.0.0.1:8080', local: true },
    }
    window.calls = []
    window.openedSettings = []
    let doctorLoads = 0
    window.sky = {
      audio(samples, id) {
        window.testAudioId = id
      },
      listen(callback) {
        window.receive = callback
      },
      reply() {},
      async call(op, data) {
        window.calls.push(op)
        if (op === 'boot' && fresh) return empty
        if (op === 'exit') return window.receive('configured', empty.settings)
        if (op === 'installVoice') return { voice: true }
        if (op === 'testMic') return (window.testingMic = data)
        if (op === 'voiceTest') {
          if (!data.stop && window.micBusy) return false
          window.phraseId = data.stop ? null : data.id
          return true
        }
        if (op === 'permissions') return { accessibility: false, screen: true }
        if (op === 'doctor') {
          doctorLoads++
          if (doctorLoads > 1) {
            return {
              ok: false,
              platform: 'darwin',
              checks: [
                { id: 'blank', label: 'Unsupported', status: 'warn', detail: 'n/a', fix: '   ' },
                {
                  id: 'escaped',
                  label: 'Safety Check',
                  status: 'missing',
                  detail: 'missing',
                  fix: '<img src=x onerror=alert(1)>',
                },
              ],
            }
          }
          return doctorReport
        }
        if (op === 'openSettings') {
          window.openedSettings.push(data)
          return true
        }
        if (op === 'boot' && location.search.includes('locked'))
          return { ...empty, standby: true, connection: { source: 'locked' } }
        if (op === 'unlockConnection')
          return { ...empty, chat: routes.chat, defaultVisionSlot: 'chat', connection: { source: 'saved' } }
        if (op === 'boot')
          return {
            ...empty,
            voice: true,
            vision: true,
            defaultVisionSlot: 'deepseek',
            endpoint: 'https://planner.invalid',
            model: 'deepseek-v4.1-flash',
            textOnly: true,
            alternate: { model: 'deepseek-reasoner', textOnly: true },
            ...routes,
            goalVerifier: { name: 'Valen', endpoint: 'https://verifier.invalid' },
            standby: location.search.includes('standby'),
            axTree: { supported: true, disabledByEnv: false, trusted: false },
            platform: location.search.includes('wayland') ? 'linux' : 'darwin',
            linuxSession: location.search.includes('wayland')
              ? { wayland: true, emergencyStop: false, portalDisabled: false }
              : null,
            globalPtt: location.search.includes('wayland')
              ? {
                  supported: false,
                  degraded: true,
                  backend: 'wayland-degraded',
                  reason: 'wayland-no-key-state',
                  enabled: false,
                  accelerator: 'CommandOrControl+Shift+Space',
                  active: false,
                  state: 'idle',
                  fallbackModes: ['ptt', 'toggle'],
                }
              : {
                  supported: true,
                  degraded: false,
                  backend: 'macos-hid',
                  reason: 'ready',
                  enabled: false,
                  accelerator: 'CommandOrControl+Shift+Space',
                  active: false,
                  state: 'idle',
                  fallbackModes: ['ptt', 'toggle'],
                },
            shortcuts: {
              globalPttEnabled: false,
              values: {
                globalPtt: 'CommandOrControl+Shift+Space',
                voiceToggle: 'Alt+Space',
                emergencyStop: 'Alt+Shift+X',
                controlNumbers: 'CommandOrControl+Shift+G',
              },
              defaults: {
                globalPtt: 'CommandOrControl+Shift+Space',
                voiceToggle: 'Alt+Space',
                emergencyStop: 'Alt+Shift+X',
                controlNumbers: 'CommandOrControl+Shift+G',
              },
              registered: {
                globalPtt: '',
                voiceToggle: 'Alt+Space',
                emergencyStop: 'Alt+Shift+X',
                controlNumbers: '',
              },
              conflicts: { globalPtt: false, voiceToggle: false, emergencyStop: false, controlNumbers: false },
              visibleSlots: ['globalPtt', 'voiceToggle', 'emergencyStop'],
              controlNumbersSupported: false,
              globalPttSupported: !location.search.includes('wayland'),
              globalPttDegraded: location.search.includes('wayland'),
              globalPttReason: location.search.includes('wayland') ? 'wayland-no-key-state' : 'ready',
            },
            controlNumbers: false,
            shortcutConflicts: location.search.includes('shortcut-conflict')
              ? { toggle: true, voice: false, globalPtt: false, emergencyStop: false }
              : { toggle: false, voice: false, globalPtt: false, emergencyStop: false },
            tray: {
              trayEnabled: false,
              openAtLogin: false,
              listenOnReveal: false,
              openAtLoginSupported: !location.search.includes('no-login-item'),
              hidden: false,
              startedHidden: false,
              trayActive: false,
            },
            geminiLive: {
              configured: true,
              model: 'gemini-live-1',
              endpoint: 'https://generativelanguage.googleapis.com',
            },
          }
        if (op === 'setTrayPreferences') {
          window.trayPrefs ??= []
          window.trayPrefs.push(data)
          const supported = !location.search.includes('no-login-item')
          const current = (window.lastTrayState = {
            trayEnabled: false,
            openAtLogin: false,
            listenOnReveal: false,
            openAtLoginSupported: supported,
            hidden: false,
            startedHidden: false,
            trayActive: false,
            ...(window.lastTrayState || {}),
            ...data,
          })
          if (!supported) current.openAtLogin = false
          if (current.openAtLogin) current.trayEnabled = true
          if (!current.trayEnabled) current.openAtLogin = false
          current.trayActive = current.trayEnabled
          return current
        }
        if (op === 'setShortcuts' || op === 'resetShortcuts') {
          window.shortcutCalls ??= []
          window.shortcutCalls.push({ op, data })
          const wayland = location.search.includes('wayland')
          const defaults = {
            globalPtt: 'CommandOrControl+Shift+Space',
            voiceToggle: 'Alt+Space',
            emergencyStop: 'Alt+Shift+X',
            controlNumbers: 'CommandOrControl+Shift+G',
          }
          const prev = (window.lastShortcutsState ??= {
            globalPttEnabled: false,
            values: { ...defaults },
            defaults: { ...defaults },
            registered: {
              globalPtt: '',
              voiceToggle: defaults.voiceToggle,
              emergencyStop: defaults.emergencyStop,
              controlNumbers: '',
            },
            conflicts: { globalPtt: false, voiceToggle: false, emergencyStop: false, controlNumbers: false },
            visibleSlots: ['globalPtt', 'voiceToggle', 'emergencyStop'],
            controlNumbersSupported: false,
            globalPttSupported: !wayland,
            globalPttDegraded: wayland,
            globalPttReason: wayland ? 'wayland-no-key-state' : 'ready',
          })
          if (op === 'resetShortcuts') {
            prev.globalPttEnabled = false
            prev.values = { ...defaults }
          } else {
            if (typeof data?.globalPttEnabled === 'boolean') prev.globalPttEnabled = !wayland && data.globalPttEnabled
            if (data?.shortcuts && typeof data.shortcuts === 'object') {
              prev.values = { ...prev.values, ...data.shortcuts }
            }
          }
          prev.registered = {
            globalPtt: prev.globalPttEnabled ? prev.values.globalPtt : '',
            voiceToggle: prev.values.voiceToggle,
            emergencyStop: prev.values.emergencyStop,
            controlNumbers: '',
          }
          return {
            ok: true,
            status: { ...prev, values: { ...prev.values }, registered: { ...prev.registered } },
            globalPtt: {
              supported: !wayland,
              degraded: wayland,
              backend: wayland ? 'wayland-degraded' : 'macos-hid',
              reason: wayland ? 'wayland-no-key-state' : 'ready',
              enabled: prev.globalPttEnabled,
              accelerator: prev.values.globalPtt,
              active: false,
              state: 'idle',
              fallbackModes: ['ptt', 'toggle'],
            },
            hotkey: 'Control+Space',
            voiceHotkey: prev.registered.voiceToggle,
            shortcutConflicts: { toggle: false, voice: false, globalPtt: false, emergencyStop: false },
          }
        }
        if (op === 'setShortcutRecording') {
          window.shortcutRecordingCalls ??= []
          window.shortcutRecordingCalls.push(data)
          return Boolean(data)
        }
        if (op === 'globalPttEvent') {
          window.globalPttEvents ??= []
          window.globalPttEvents.push(data)
          return true
        }
        if (op === 'saveConnection') {
          window.saved = { provider: data.provider, persist: data.persist }
          return {
            ...empty,
            ...(data.provider === 'openai'
              ? { vision: true, model: data.model, endpoint: 'https://api.openai.com', defaultVisionSlot: 'primary' }
              : { [data.provider]: routes[data.provider], defaultVisionSlot: data.provider }),
            connection: { source: data.persist ? 'saved' : 'session' },
          }
        }
        if (op === 'configure') {
          if (location.search.includes('setup-error')) throw Error('Setup failed')
          window.applied = data
          window.receive('configured', data)
        }
        if (op === 'layout') {
          window.layouts ??= []
          window.layouts.push(data)
        }
        if (op === 'review') {
          window.reviewed ??= []
          window.reviewed.push(data)
        }
        if (op === 'mic' && data && typeof data === 'object') {
          window.pttCalls ??= []
          window.pttCalls.push(data)
          if (data.ptt === true) return 16000
          if (data.action === 'commit') {
            window.receive('endMic')
            if (window.mockPttDiscardHint) {
              window.receive('transcript', {
                text: '语音指令不完整，未执行，请按住重新说完整指令',
                final: true,
                hint: true,
                ptt: true,
              })
              return { committed: false, reason: 'incomplete' }
            }
            return { committed: true, text: 'use sunset' }
          }
          if (data.action === 'cancel') {
            window.receive('endMic')
            return { cancelled: true }
          }
        }
        if (op === 'mic' && data) return 16000
        if (op === 'mic') window.receive('endMic')
        if (op === 'liveStart') {
          window.liveStarts ??= []
          window.liveStarts.push(data)
          const st = {
            state: 'ready',
            ready: true,
            sessionId: 'live-ui-1',
            turnId: 't1',
            screenSharing: false,
            speaking: false,
            micActive: true,
          }
          window.receive('liveState', st)
          return { sampleRate: 16000, ...st }
        }
        if (op === 'liveScreenShare') {
          window.liveShares ??= []
          window.liveShares.push(data)
          const st = {
            state: 'ready',
            ready: true,
            sessionId: 'live-ui-1',
            turnId: 't1',
            screenSharing: Boolean(data?.enabled),
            speaking: false,
            micActive: true,
          }
          window.receive('liveState', st)
          return st
        }
        if (op === 'liveStop') {
          window.liveStops = (window.liveStops || 0) + 1
          const st = { state: 'disconnected', ready: false, screenSharing: false, speaking: false, micActive: false }
          window.receive('liveState', st)
          return st
        }
        if (op === 'liveInterrupt') {
          window.liveInterrupts = (window.liveInterrupts || 0) + 1
          return { state: 'ready', ready: true, sessionId: 'live-ui-1', turnId: 't2', screenSharing: false, speaking: false, micActive: true }
        }
        if (op === 'livePlaybackEnded') {
          window.livePlaybackEnded = (window.livePlaybackEnded || 0) + 1
          return true
        }
        if (op === 'stopTts') {
          window.ttsStops = (window.ttsStops || 0) + 1
          window.receive('ttsState', { speaking: false })
          return true
        }
        if (op === 'setSpeechPrefs') {
          window.speechPrefs = data
          return {
            speechWarmup: data.speechWarmup !== false,
            tts: {
              available: true,
              enabled: Boolean(data.ttsEnabled),
              headphones: Boolean(data.ttsHeadphones),
              speaking: false,
              engine: 'say',
              voices: 2,
            },
          }
        }
        if (op === 'selectRegion') return { width: 640, height: 480 }
      },
    }
  }, doctorReport)
  const $ = (id) => page.locator('#' + id)
  const emit = (op, data) => page.evaluate(([op, data]) => window.receive(op, data), [op, data])
  const url = origin + '/ui/index.html?lang=' + lang
  async function desktopOptions() {
    if (await $('welcomeDesktop').isVisible()) await $('welcomeDesktop').click()
    if (!(await $('launchOptions').evaluate((el) => el.open))) await $('launchOptions').locator('summary').click()
  }
  const screenshot = async (name) => {
    if (process.env.SKYDIVE_SCREENSHOTS)
      await page.screenshot({ path: process.env.SKYDIVE_SCREENSHOTS + '/' + name + '-' + lang + '.png' })
  }
  await page.setViewportSize({ width: 1120, height: 820 })
  await page.goto(url + '&fresh&setup-error')
  await page.waitForSelector('body[data-ready=yes]')
  for (const id of ['welcome', 'launchAudio']) {
    if (id === 'launchAudio') await $('welcomeVoice').click()
    assert(await $('launchError').isHidden())
    await $('launchSettings').click()
    await $('apply').click()
    await $('launchError').waitFor()
    assert.equal(await $('launchError').innerText(), 'Setup failed')
    assert(await $(id).isVisible())
  }
  await page.goto(url + '&fresh')
  await page.waitForSelector('body[data-ready=yes]')
  assert(await $('launchDemo').isVisible())
  assert(await $('launchKey').isHidden())
  assert(await $('launchStart').isDisabled())
  assert.equal(await $('brainSingle').getAttribute('aria-pressed'), 'true')
  await screenshot('launch')
  await page.setViewportSize({ width: 390, height: 844 })
  assert(await $('launch').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await screenshot('launch-narrow')
  await page.setViewportSize({ width: 1120, height: 820 })
  await $('welcomeVoice').click()
  await screenshot('voice')
  assert(await $('checkPhrase').isDisabled())
  assert.match(await $('phraseResult').innerText(), lang === 'en' ? /Install the offline/ : /安装离线语音包/)
  await page.evaluate(() => { window.denyMic = true })
  await $('checkMic').click()
  await $('micPermission').click()
  assert.deepEqual(await page.evaluate(() => window.openedSettings), ['microphone'])
  await page.evaluate(() => { window.denyMic = false })
  await $('checkMic').click()
  await page.waitForFunction(() => document.querySelector('#micLevel').value > 0)
  await $('launchVoice').click()
  await page.waitForSelector('#launchVoiceState[data-ready=true]')
  assert(await $('checkPhrase').isEnabled())
  const phrase = lang === 'en' ? 'open the browser' : '打开浏览器'
  assert((await $('phraseResult').innerText()).includes(phrase))
  const startPhrase = async () => {
    await $('checkPhrase').click()
    const id = await page.evaluate(() => window.phraseId)
    assert(Number.isInteger(id))
    await emit('voiceTest', { id, ready: true })
    assert.equal(await page.evaluate(() => window.testAudioId), id)
    return id
  }
  const first = await startPhrase()
  assert.equal(await page.evaluate(() => window.testingMic), false)
  await emit('voiceTest', { id: first, text: phrase, final: false })
  assert.equal(await $('phraseResult').innerText(), '… ' + phrase)
  await emit('voiceTest', { id: first, text: phrase, final: true })
  assert.match(await $('phraseResult').innerText(), lang === 'en' ? /Recognized correctly/ : /识别正确/)
  assert.equal(await page.evaluate(() => window.phraseId), null)
  const stops = await page.evaluate(() => {
    window.micBusy = true
    return window.micStops
  })
  await $('checkPhrase').click()
  assert.match(await $('phraseResult').innerText(), /Stop listening|请先停止/)
  assert.equal(await page.evaluate(() => window.micStops), stops)
  await page.evaluate(() => { window.micBusy = false })
  const second = await startPhrase()
  await emit('voiceTest', { id: first, text: phrase, final: true })
  assert.equal(await page.evaluate(() => window.phraseId), second)
  await emit('voiceTest', { id: second, text: 'wrong', final: true })
  assert.match(await $('phraseResult').innerText(), /wrong.*(Did not hear|没有听到)/)
  await page.evaluate(() => { window.silentMic = true })
  await emit('voiceTest', { id: await startPhrase(), timeout: true })
  assert.match(await $('phraseResult').innerText(), /No sound detected|未检测到声音/)
  await page.evaluate(() => { window.silentMic = false })
  await startPhrase()
  await $('checkMic').click()
  assert.equal(await page.evaluate(() => window.phraseId), null)
  assert.equal(await page.evaluate(() => window.testingMic), true)
  await startPhrase()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  assert.equal(await page.evaluate(() => window.phraseId), null)
  await startPhrase()
  await $('voiceDesktop').click()
  assert.equal(await page.evaluate(() => window.phraseId), null)
  assert.equal(await page.evaluate(() => window.testingMic), false)
  assert.equal(await $('micLevel').evaluate((meter) => meter.value), 0)
  assert.equal(await $('launchOpenAI').getAttribute('aria-pressed'), 'true')
  assert(await $('launchKey').isVisible())
  await $('launchPermissions').locator('button').click()
  assert.deepEqual(await page.evaluate(() => window.openedSettings), ['microphone', 'accessibility'])
  await screenshot('connect')
  await desktopOptions()
  await $('launchDeepSeek').click()
  await $('launchKey').fill('dummy-local-fixture')
  await $('launchPersist').check()
  await $('brainDual').click()
  assert.equal(await $('brainDual').getAttribute('aria-pressed'), 'true')
  assert.match(await $('brainHint').innerText(), /独立|independently/)
  assert(!(await $('launchPrelocate').isChecked()))
  await emit('voiceToggle')
  assert(
    await page.evaluate(() => window.calls.every((op) =>
      ['boot', 'anchors', 'installVoice', 'testMic', 'voiceTest', 'permissions', 'openSettings'].includes(op))),
  )
  await $('launchStart').click()
  await page.waitForSelector('body.desktop')
  assert.deepEqual(await page.evaluate(() => window.saved), { provider: 'deepseek', persist: true })
  assert.equal(await $('launchKey').inputValue(), '')
  assert(!(await page.evaluate(() => JSON.stringify(localStorage).includes('dummy-local-fixture'))))
  const applied = await page.evaluate(() => window.applied)
  assert(
    applied.incremental && applied.desktop && applied.continuous && !applied.countdown,
  )
  assert.equal(applied.guide, false)
  assert.equal(applied.prelocate, false)
  assert.equal(applied.brain, 'dual')
  assert.equal(applied.askPolicy, 'smart')
  assert.equal(applied.modelSlot, 'deepseek')
  assert.equal(applied.mode, 'vision')
  assert.equal(applied.speed, 'fast')
  assert.equal(await $('mic').getAttribute('aria-pressed'), 'false')
  assert(await $('panelPolicy').isVisible())
  assert.equal(await $('panelPolicy').inputValue(), 'smart')
  assert.equal(await $('panelPolicy').locator('[value=turbo]').isDisabled(), true)
  // One-click fallback from floating bar back to always!
  await $('panelPolicy').selectOption('always')
  assert.equal(await page.evaluate(() => window.applied.askPolicy), 'always')
  assert.equal(await page.evaluate(() => localStorage.getItem('askPolicy')), 'always')
  await $('panelPolicy').selectOption('smart')
  assert.equal(await page.evaluate(() => window.applied.askPolicy), 'smart')
  await page.setViewportSize({ width: 510, height: 720 })
  await emit('state', { phase: 'running', text: 'Tab', approvedApp: 'Firefox' })
  assert(await $('approvedApp').isVisible())
  assert.equal(await $('approvedApp').textContent(), (lang === 'en' ? 'Typing allowed' : '已允许连续输入') + ' · Firefox')
  await screenshot('typing')
  await emit('state', { phase: 'thinking', text: 'Test', approvedApp: '<b>Notes</b>'.repeat(30) })
  assert.equal(await $('approvedApp').locator('b').count(), 0)
  assert(await $('feedback').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await emit('state', { phase: 'running', text: 'Tab' })
  assert(await $('approvedApp').isHidden())
  assert.equal(await $('approvedApp').textContent(), '')
  await emit('state', { phase: 'idle' })
  await $('panelBrain').click()
  assert.equal(await $('brain').inputValue(), 'dual')
  await $('brain').selectOption('single')
  assert.equal(await $('askPolicy').inputValue(), 'smart')
  await $('apply').click()
  assert.equal(await page.evaluate(() => window.applied.brain), 'single')
  // Standby launch: askPolicy selector (smart default, turbo session-only and never persisted).
  await page.evaluate(() => localStorage.removeItem('askPolicy'))
  await page.goto(url + '&standby')
  await page.waitForSelector('body.standby #quickCommand')
  assert(await $('launchAskPolicyRow').isVisible())
  assert.equal(await $('launchAskPolicy').inputValue(), 'smart')
  await $('launchAskPolicy').selectOption('turbo')
  assert.match(
    await $('launchPolicyHint').innerText(),
    lang === 'en' ? /this session only.*typed requests.*send ordinary single-line messages.*password fields/i : /仅本次会话生效.*文字指令.*自动发送普通单行消息.*密码字段/,
  )
  await $('launchAskPolicy').selectOption('always')
  assert.equal(await $('launchAskPolicy').inputValue(), 'always')
  await $('quickCommand').fill('Tab')
  assert(await page.evaluate(() => window.calls.every((op) => ['boot', 'anchors', 'layout'].includes(op))))
  await $('launchStart').click()
  await page.waitForFunction(() => window.calls.includes('submit'))
  assert.equal(await page.evaluate(() => window.applied.modelSlot), 'deepseek')
  assert.equal(await page.evaluate(() => window.applied.askPolicy), 'always')
  assert.equal(await page.evaluate(() => localStorage.getItem('askPolicy')), 'always')
  // Selecting Turbo never persists to localStorage and clears on restart/reload.
  assert.match(await $('panelPolicy').locator('[value=turbo]').textContent(), lang === 'en' ? /auto-send/i : /自动发送/)
  await $('panelPolicy').selectOption('turbo')
  assert.equal(await page.evaluate(() => window.applied.askPolicy), 'turbo')
  assert.equal(await page.evaluate(() => localStorage.getItem('askPolicy')), 'always')
  await page.evaluate(() => localStorage.removeItem('askPolicy'))
  await page.setViewportSize({ width: 1120, height: 820 })
  await page.goto(url + '&locked')
  await page.waitForSelector('body.standby')
  assert(await $('launchGuideRow').isHidden())
  await $('launchUnlock').click()
  assert(await $('launchGuideRow').isVisible())
  assert(await $('launchKey').isHidden())
  assert(await $('launchPrelocate').isHidden())
  assert.match(await $('launchDisclosure').innerText(), /127\.0\.0\.1:8080/)
  assert(await page.evaluate(() => !window.applied && !window.calls.includes('mic')))
  await $('launchStart').click()
  assert.equal(await page.evaluate(() => window.applied.modelSlot), 'chat')
  await page.goto(url)
  await page.waitForSelector('body[data-ready=yes]')
  await desktopOptions()
  assert(await $('launchKey').isHidden())
  await $('brainDual').click()
  await screenshot('launch-ready')
  await $('launchPrelocate').check()
  await $('launchSettings').click()
  assert.equal(await $('mode').inputValue(), 'deepseek')
  assert.equal(await $('brain').inputValue(), 'dual')
  assert.equal(await $('advanced').evaluate((node) => node.open), false)
  await screenshot('launch-settings')
  assert(!(await $('prelocate').isChecked()))
  await $('closeSettings').click()
  assert(!(await $('launchPrelocate').isChecked()))
  await $('launchPrelocate').check()
  await $('launchStart').click()
  assert(await page.evaluate(() => window.applied.prelocate))
  await page.setViewportSize({ width: 510, height: 145 })
  await screenshot('desktop')
  await $('leave').click()
  await page.setViewportSize({ width: 1120, height: 820 })
  assert(await $('launchStart').isVisible())
  assert(!(await $('launchPrelocate').isChecked()))
  await openPractice(page)
  await $('computer').click()
  await $('apply').click()
  await $('leave').click()
  assert(await $('computer').isVisible())
  await $('home').click()
  assert(await $('launch').isVisible())
  await page.goto(url)
  await openPractice(page)
  await $('config').click()
  assert(await $('incremental').isHidden())
  assert(await $('continuous').isHidden())
  assert(await $('fastVoice').isHidden())
  await $('mode').selectOption('deepseek')
  assert(await $('incremental').isChecked())
  assert(await $('continuous').isChecked())
  assert.equal(await $('speed').inputValue(), 'fast')
  const continuousNote = await $('continuousNote').innerText()
  assert.match(
    continuousNote,
    lang === 'en' ? /Desktop clicks still need your approval/ : /桌面点击仍需你确认/,
  )
  assert.match(continuousNote, lang === 'en' ? /not undone automatically/ : /不会自动撤销/)
  assert.match(continuousNote, /then/)
  await $('continuous').check()
  await $('instructions').fill('Local test only')
  assert(await $('continuous').isHidden())
  await $('instructions').fill('')
  assert.equal(await $('continuous').isChecked(), false)
  await $('continuous').check()
  await $('incremental').uncheck()
  assert(await $('continuous').isHidden())
  await $('incremental').check()
  assert.equal(await $('continuous').isChecked(), false)
  await $('continuous').check()
  await $('speed').selectOption('normal')
  assert(await $('incremental').isChecked())
  assert(await $('continuous').isHidden())
  assert.equal(await $('continuous').isChecked(), false)
  assert(await $('fastVoice').isVisible())
  await $('fastVoice').click()
  assert(await $('incremental').isChecked())
  assert.equal(await $('continuous').isChecked(), false)
  await $('mode').selectOption('local')
  assert(await $('incremental').isHidden())
  assert(await $('fastVoice').isHidden())
  for (const mode of ['vision', 'alternate', 'deepseek', 'chat', 'vision']) {
    await $('mode').selectOption(mode)
    const native = ['deepseek', 'chat'].includes(mode)
    assert(await $('incremental').isVisible())
    assert(await $('fastVoice').isHidden())
    assert.equal(await $('incremental').isChecked(), native)
    assert.equal(await $('continuous').isChecked(), native)
    assert.equal(await $('brain').isVisible(), native)
    const note = await $('incrementalNote').innerText()
    if (!native) assert.match(note, lang === 'en' ? /approval/ : /审批/)
    assert.match(note, /charges|额外计费/)
    assert.match(note, native ? /screenshot|截图/ : /canvas|画布/)
    await $('incremental').check()
  }
  await $('speed').selectOption('fast')
  assert(await $('continuous').isHidden())
  await $('verifyGoal').check()
  assert(await $('incremental').isHidden())
  await $('verifyGoal').uncheck()
  assert.equal(await $('incremental').isChecked(), false)
  await $('incremental').check()
  await $('target').selectOption('desktop')
  assert.equal(await $('incremental').isChecked(), false)
  assert.match(await $('incrementalNote').innerText(), /OCR/)
  await $('incremental').check()
  await $('crop').click()
  assert.equal(await $('incremental').isChecked(), false)
  await $('target').selectOption('lab')
  await $('incremental').check()
  await $('apply').click()
  assert(await page.evaluate(() => window.applied.incremental && !window.applied.verifyGoal))

  const mark = { name: 'mark', x: 300, y: 400, width: 100, height: 40, shape: 'circle', color: 'blue' }
  const hint = { ...mark, preview: true }
  const previews = page.locator('#ink .preview')
  const annotations = page.locator('#ink .annotation:not(.preview)')
  await emit('request', { op: 'perform', id: 1, value: { action: mark } })
  await emit('voicePreview', hint)
  assert.equal(await previews.count(), 0)
  await $('mic').click()
  await page.waitForSelector('#mic[aria-pressed="true"]')
  // The mic opens before the recognizer finishes loading. Stay busy until it reports ready.
  assert.equal(await $('mic').getAttribute('aria-busy'), 'true')
  assert.equal(await $('prompt').getAttribute('placeholder'), lang === 'en' ? 'Preparing speech…' : '正在准备语音…')
  await emit('voiceReady')
  assert.equal(await $('mic').getAttribute('aria-busy'), 'false')
  assert.equal(await $('prompt').getAttribute('placeholder'), lang === 'en' ? 'Listening…' : '正在聆听…')
  await emit('transcript', { text: 'click Save', final: false })
  const stages = {
    following: lang === 'en' ? 'Listening for the next step' : '等待后半句',
    revising: lang === 'en' ? 'Instruction updated' : '已更新指令',
    checking: lang === 'en' ? 'Checking results' : '核对结果',
  }
  for (const step of ['preparing', 'planning', 'located', ...Object.keys(stages)]) {
    await emit('voiceStage', step)
    assert(await $('voiceStage').isVisible())
    if (stages[step]) assert.equal(await $('voiceStage').innerText(), stages[step])
    assert.equal(await $('prompt').getAttribute('placeholder'), 'click Save')
  }
  await emit('voiceStage', '')
  assert(await $('voiceStage').isHidden())
  const listening = lang === 'en' ? 'Listening…' : '正在聆听…'
  const retryHint = lang === 'en' ? 'Say that again, or type the full command.' : '请再说一遍，或输入完整指令'
  await emit('transcript', { text: '', final: true })
  assert.equal(await $('prompt').getAttribute('placeholder'), listening)
  await emit('transcript', { text: 'click Save', final: false })
  await emit('voiceStage', 'planning')
  await emit('voicePreview', hint)
  assert.equal(await $('prompt').getAttribute('placeholder'), 'click Save')
  await emit('transcript', { text: 'click Save', final: true })
  assert(await $('voiceStage').isHidden())
  assert.equal(await previews.count(), 0)
  assert.equal(await $('prompt').getAttribute('placeholder'), listening)
  await emit('voiceStage', 'planning')
  await emit('voicePreview', hint)
  await emit('transcript', { text: '请再说一遍，或输入完整指令', final: true, hint: true })
  assert(await $('voiceStage').isHidden())
  assert.equal(await previews.count(), 0)
  assert.equal(await $('prompt').getAttribute('placeholder'), retryHint)
  await emit('transcript', { text: '', final: true, hint: true })
  assert.equal(await $('prompt').getAttribute('placeholder'), listening)
  await emit('transcript', { text: '请再说一遍，或输入完整指令', final: true, hint: true })
  await emit('state', { phase: 'paused', text: 'Paused' })
  assert.equal(await $('prompt').getAttribute('placeholder'), retryHint)
  await emit('state', { phase: 'idle' })
  await emit('transcript', { text: 'click Sunset', final: false })
  assert.equal(await $('prompt').getAttribute('placeholder'), 'click Sunset')
  await emit('transcript', { text: '', final: true })
  assert.equal(await $('prompt').getAttribute('placeholder'), listening)
  await emit('voicePreview', { name: 'clear' })
  await emit('voicePreview', mark)
  await emit('voicePreview', hint)
  await emit('voicePreview', { ...hint, x: 360 })
  assert.equal(await previews.count(), 1)
  await emit('voicePreview', { name: 'clearPreview' })
  assert.equal(await previews.count(), 0)
  assert.equal(await annotations.count(), 1)
  await $('prompt').fill('draft')
  await emit('voiceStage', 'planning')
  assert(await $('voiceStage').isHidden())
  assert.equal(await $('prompt').inputValue(), 'draft')
  await $('prompt').fill('')
  await emit('voicePreview', hint)
  await emit('state', { phase: 'review', id: 5, text: 'Check action', review: 'Confirm?' })
  await emit('voiceStage', 'located')
  await emit('voicePreview', hint)
  assert(await $('voiceStage').isHidden())
  assert(await $('review').isVisible())
  assert.equal(await $('why').textContent(), 'Confirm?')
  assert.equal(await previews.count(), 0)
  await emit('state', { phase: 'idle' })
  await emit('voicePreview', hint)
  await emit('endMic')
  assert.equal(await previews.count(), 0)
  assert.equal(await annotations.count(), 1)
  const config = await page.evaluate(() => window.applied)
  await page.setViewportSize({ width: 510, height: 720 })
  for (const override of [{ desktop: true, modelSlot: 'deepseek' }, { incremental: false }]) {
    await emit('configured', { ...config, ...override })
    await $('mic').click()
    await page.waitForSelector('#mic[aria-pressed="true"]')
    await emit('voicePreview', hint)
    assert.equal(await previews.count(), 0)
    if (override.desktop) {
      const height = () => $('dock').evaluate((node) => node.offsetHeight)
      const idle = await height()
      const text = ['Hello', '', '<em>literal</em>', 'X'.repeat(350), ...Array(15).fill('line')].join('\n')
      const send = { phase: 'review', text: '确认发送消息', messageReview: { recipient: 'Alex', text } }
      await emit('state', { ...send, id: 60 })
      assert.equal(await $('why').textContent(), text)
      assert(await $('why').evaluate((el) => {
        el.scrollTop = el.scrollHeight
        return getComputedStyle(el).whiteSpace === 'pre-wrap' && el.scrollTop > 0 && el.scrollWidth <= el.clientWidth
      }))
      assert.equal(await $('messageRecipient').innerText(), (lang === 'en' ? 'Recipient' : '收件人') + ' · Alex')
      assert.equal(await $('allow').innerText(), lang === 'en' ? 'Send message' : '确认发送')
      await emit('state', { ...send, id: 61 })
      assert.equal(await $('why').evaluate((el) => el.scrollTop), 0)
      await emit('state', { phase: 'review', id: 62, text: 'Check action', review: 'Confirm?' })
      assert(await $('messageRecipient').isHidden())
      assert.equal(await $('why').innerText(), 'Confirm?')
      await emit('state', { phase: 'running', text: 'test' })
      await $('pause').click()
      assert(await page.evaluate(() => window.calls.includes('pause')))
      await emit('state', { phase: 'paused', text: 'test' })
      assert(await $('resume').isVisible())
      await emit('state', { phase: 'idle' })
      for (const stage of ['preparing', 'planning', 'located', ...Object.keys(stages), '']) {
        await emit('voiceStage', stage)
        assert.equal(await height(), idle)
      }
      const compact = { phase: 'thinking', text: 'Click Sunset. '.repeat(12), compactVoice: true }
      for (const phase of ['running', 'review', 'done']) {
        await emit('state', { phase: 'idle' })
        await emit('state', compact)
        await emit('voiceStage', 'checking')
        assert.equal(await $('voiceStage').innerText(), stages.checking)
        await emit('voiceStage', '')
        assert.equal(await height(), idle)
        assert.equal(await $('feedback').getAttribute('data-phase'), 'thinking')
        assert(await $('feedback').isHidden())
        assert(await $('stop').isVisible())
        assert(await $('voiceStage').isVisible())
        assert.match(await $('voiceStage').innerText(), /Planning|正在规划/)
        await emit('state', { phase, text: 'Next', compactVoice: true })
        assert(await $('voiceStage').isHidden())
        assert(await $('feedback').isVisible())
        assert.equal(await $('review').isVisible(), phase === 'review')
      }
      // An earlier result can still occupy part of the captured screen.
      const previous = await height()
      assert(previous > idle)
      await emit('state', compact)
      assert.equal(await height(), previous)
      await $('stop').click()
      assert(await page.evaluate(() => window.calls.includes('stop')))
      await emit('cancel')
      assert(await $('voiceStage').isHidden())
      assert.equal(await height(), idle)
      await emit('state', { phase: 'thinking', text: 'Regular request' })
      assert(await $('feedback').isVisible())
      assert(await $('voiceStage').isHidden())
    }
    await emit('endMic')
  }
  for (const text of [
    '视觉核验未完成，已取消点击',
    '两次定位不一致，已取消点击',
    '正在核对点击位置…',
    '未知的执行模式',
    '所选模型不支持原生视觉',
    '屏幕帧已过期，请重新下令',
    '指令已更改，请核对已执行的步骤',
    '未能确认目标变化，请检查屏幕',
    '目标已变化，请重新下令',
    '无法确认后续步骤，请重新下令',
  ]) {
    await emit('state', { phase: 'error', text })
    const shown = await $('status').innerText()
    if (lang === 'en') assert.match(shown, /^[A-Za-z][^\p{Script=Han}]+$/u)
    else assert.equal(shown, text)
  }

  // The fast visual preset enables spoken steps. Prelocating screen
  // controls before speech always requires its own explicit consent.
  await page.goto(url)
  await openPractice(page)
  await $('config').click()
  await $('mode').selectOption('chat')
  assert(await $('continuous').isChecked())
  await $('mode').selectOption('deepseek')
  assert(await $('continuous').isChecked())
  assert(await $('prelocate').isHidden())
  await $('target').selectOption('desktop')
  assert(await $('continuous').isChecked())
  assert(await $('prelocate').isVisible())
  const prelocateNote = await $('prelocateNote').innerText()
  assert.match(prelocateNote, lang === 'en' ? /microphone sends one screenshot/ : /打开麦克风.*一张截图/)
  assert.match(
    prelocateNote,
    lang === 'en' ? /same model.*charges.*30 seconds.*approval/ : /同一模型.*费用.*30 秒.*确认/,
  )
  assert.equal(await $('prelocate').isChecked(), false)
  await $('prelocate').check()
  await $('quick').uncheck()
  assert.equal(await $('prelocate').isChecked(), false)
  await $('prelocate').check()
  await $('crop').click()
  assert.equal(await $('prelocate').isChecked(), false)
  assert(await $('continuous').isChecked())
  await $('prelocate').check()
  await $('continuous').uncheck()
  await $('fullScreen').click()
  assert.equal(await $('prelocate').isChecked(), false)
  assert(!(await $('continuous').isChecked()))
  await $('continuous').check()
  await $('guide').check()
  await $('continuous').check()
  assert(await $('prelocate').isHidden())
  await $('guide').uncheck()
  assert.equal(await $('continuous').isChecked(), false)
  await $('continuous').check()
  await $('prelocate').check()
  await $('mode').selectOption('chat')
  assert(await $('prelocate').isHidden())
  assert.equal(await $('prelocate').isChecked(), false)
  await $('mode').selectOption('deepseek')
  await $('continuous').uncheck()
  await $('brain').selectOption('dual')
  assert(await $('askPolicyBox').isVisible())
  assert.equal(await $('askPolicy').locator('[value=turbo]').isDisabled(), true)
  await $('askPolicy').selectOption('always')
  await $('brain').selectOption('single')
  assert.equal(await $('askPolicy').inputValue(), 'always')
  assert.equal(await $('askPolicy').locator('[value=turbo]').isDisabled(), false)
  await $('askPolicy').selectOption('turbo')
  // Changing scope clears Turbo back to saved preference.
  await $('crop').click()
  assert.notEqual(await $('askPolicy').inputValue(), 'turbo')
  await $('fullScreen').click()
  await $('continuous').check()
  await $('prelocate').check()
  await $('continuous').uncheck()
  assert(await $('prelocate').isHidden())
  await $('continuous').check()
  assert.equal(await $('prelocate').isChecked(), false)
  await $('askPolicy').selectOption('smart')
  await $('prelocate').check()
  await $('apply').click()
  const consent = await page.evaluate(() => window.applied)
  assert(consent.continuous && consent.incremental && consent.desktop && consent.askPolicy === 'smart')
  assert(consent.prelocate && !consent.localOcr)
  assert.equal(consent.countdown, false)
  assert.equal(consent.modelSlot, 'deepseek')
  assert.equal(consent.speed, 'fast')
  await $('config').click()
  await $('advanced').locator('summary').click()
  assert(await $('continuous').isChecked())
  assert.equal(await $('askPolicy').inputValue(), 'smart')
  assert.equal(await $('prelocate').isChecked(), false)
  await $('askPolicy').selectOption('always')
  await $('continuous').uncheck()
  await $('apply').click()
  assert.equal(await page.evaluate(() => window.applied.askPolicy), 'always')
  assert(
    await page.evaluate(
      () => !window.applied.prelocate && !window.applied.continuous && window.applied.incremental,
    ),
  )
  await page.evaluate(() => localStorage.removeItem('askPolicy'))
  await $('config').click()
  await $('doctorBox').locator('summary').click()
  const doctorItem = (id) => page.locator('#doctorList .doctorItem[data-check="' + id + '"]')
  await doctorItem('speech').waitFor()
  assert.equal(await page.locator('#doctorList .doctorItem').count(), doctorReport.checks.length)
  const speechFix = doctorReport.checks.find((c) => c.id === 'speech').fix
  assert.equal(await doctorItem('speech').locator('.doctorFix').textContent(), speechFix)
  assert.equal(await doctorItem('speech').locator('button').count(), 0)
  const accessFix = doctorReport.checks.find((c) => c.id === 'accessibility').fix
  assert.equal(await doctorItem('accessibility').locator('.doctorFix').textContent(), accessFix)
  const accessBtn = doctorItem('accessibility').locator('button')
  assert.equal(await accessBtn.textContent(), lang === 'en' ? 'Open Settings' : '打开系统设置')
  await accessBtn.click()
  const micFix = doctorReport.checks.find((c) => c.id === 'microphone').fix
  assert.equal(await doctorItem('microphone').locator('.doctorFix').textContent(), micFix)
  await doctorItem('microphone').locator('button').click()
  assert.deepEqual(await page.evaluate(() => window.openedSettings), [
    MAC_SETTINGS_URLS.accessibility,
    MAC_SETTINGS_URLS.microphone,
  ])
  assert.equal(await doctorItem('screen').locator('.doctorFix').count(), 0)
  assert.equal(await doctorItem('screen').locator('button').count(), 0)
  assert.equal(await doctorItem('tesseract').locator('.doctorFix').count(), 0)
  assert.equal(await doctorItem('node').locator('.doctorFix').count(), 0)
  const modelsFix = doctorReport.checks.find((c) => c.id === 'models').fix
  assert.equal(await doctorItem('models').locator('.doctorFix').textContent(), modelsFix)
  assert.equal(await $('settings').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  await $('refreshDoctor').click()
  await doctorItem('escaped').waitFor()
  assert.equal(await page.locator('#doctorList .doctorItem').count(), 2)
  assert.equal(await doctorItem('blank').locator('.doctorFix').count(), 0)
  assert.equal(
    await doctorItem('escaped').locator('.doctorFix').textContent(),
    '<img src=x onerror=alert(1)>',
  )
  assert.equal(await doctorItem('escaped').locator('.doctorFix img').count(), 0)

  // Losing a selected display must never silently widen a crop to the primary screen.
  const displays = [
    { id: 1, primary: true, bounds: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2 },
    { id: 2, primary: false, label: 'Side', bounds: { x: -1440, y: 0, width: 1440, height: 900 }, scaleFactor: 1 },
  ]
  async function verifyDisplayScope(display, crop, clear, ax, policy, start) {
    await $(display).selectOption('2')
    const grant = async () => {
      await $(ax).check()
      await $(policy).selectOption('turbo')
    }
    const revoked = async () => {
      assert.equal(await $(ax).isChecked(), false)
      assert.notEqual(await $(policy).inputValue(), 'turbo')
    }
    await grant()
    await $(crop).click()
    await revoked()
    await grant()
    await $(clear).click()
    await revoked()
    await grant()
    await $(display).selectOption('1')
    await revoked()
    await $(display).selectOption('2')
    await $(crop).click()
    await grant()
    await emit('displays', [displays[0]])
    await revoked()
    assert.equal(await $(display).inputValue(), '')
    assert(await $(start).isDisabled())
    await emit('displays', displays)
    assert(await $(start).isDisabled())
    await $(display).selectOption('2')
    await revoked()
    assert(await $(clear).isHidden())
    assert(await $(start).isEnabled())
  }

  // 3B + 3A-3: AX opt-in consent, streaming AX coexistence (only prelocate disabled), dual+AX disabled with reason, scope revocation, and stable approval dock height.
  await page.goto(url)
  await page.waitForSelector('body[data-ready=yes]')
  await desktopOptions()
  assert(await $('launchAx').isVisible())
  assert.equal(await $('launchAx').isChecked(), false)
  // Switching to dual keeps AX visible but disabled with an explanation.
  await $('brainDual').click()
  assert(await $('launchAx').isDisabled())
  assert(await $('launchAxNote').isVisible())
  assert.match(await $('launchAxNote').innerText(), lang === 'en' ? /single-brain only/i : /仅支持单脑/)
  await $('brainSingle').click()
  assert(!(await $('launchAx').isDisabled()))
  assert(await $('launchAxNote').isHidden())
  await emit('displays', displays)
  await verifyDisplayScope('launchDisplay', 'launchCrop', 'launchFullScreen', 'launchAx', 'launchAskPolicy', 'launchStart')
  assert.match(await $('launchDisclosure').innerText(), /Side/)
  await $('launchAx').check()
  assert(await $('launchPrelocate').isHidden())
  assert.match(await $('launchDisclosure').innerText(), /DeepSeek/)
  assert.match(await $('launchDisclosure').innerText(), lang === 'en' ? /control names/ : /名称、父级上下文/)
  assert.match(await $('launchDisclosure').innerText(), lang === 'en' ? /Accessibility permission/ : /辅助功能权限/)
  await $('launchStart').click()
  await page.waitForSelector('body.desktop.ax-stable')
  const launchAxApplied = await page.evaluate(() => window.applied)
  assert.equal(launchAxApplied.displayId, 2)
  assert.equal(launchAxApplied.region, null)
  assert.notEqual(launchAxApplied.askPolicy, 'turbo')
  assert.equal(launchAxApplied.axTree, true)
  assert.equal(launchAxApplied.incremental, true)
  assert.equal(launchAxApplied.continuous, true)
  assert.equal(launchAxApplied.prelocate, false)
  assert.match(await $('scope').innerText(), /AX/)
  // Never persisted in localStorage.
  assert(!(await page.evaluate(() => JSON.stringify(localStorage).includes('axTree'))))

  // 3A-3: Simulate bottom-edge panel placement, long prompt & review text, mouse & keyboard confirmation.
  await page.setViewportSize({ width: 510, height: 720 })
  await emit('configured', { ...launchAxApplied, region: { width: 640, height: 480 } })
  const dockHeight = () => $('dock').evaluate((el) => Math.ceil(el.getBoundingClientRect().height))
  const reserved = await dockHeight()
  assert(reserved > 0)
  // Simulate workArea bottom-edge clamping using reported layout heights.
  const workAreaBottom = 900
  const startY = workAreaBottom - reserved
  const clampY = (h) => Math.min(startY, workAreaBottom - h)
  await page.evaluate(() => {
    window.layouts = []
    window.reviewed = []
  })
  const longText =
    lang === 'en'
      ? 'Click the Save button inside the Profile row of Window A even when this status banner wraps across multiple lines. '.repeat(4)
      : '点击窗口 A 个人资料行里的保存按钮，即使状态栏和确认文案非常长并且换行显示也不能改变面板高度。'.repeat(4)

  // Cycle 1: mouse confirmation.
  await emit('state', { phase: 'thinking', text: longText })
  assert.equal(await dockHeight(), reserved)
  assert.equal(clampY(await dockHeight()), startY)
  await emit('state', { phase: 'review', id: 41, text: longText, review: longText, countdownMs: 0 })
  assert.equal(await dockHeight(), reserved)
  assert.equal(clampY(await dockHeight()), startY)
  await $('allow').click()
  assert.deepEqual(await page.evaluate(() => window.reviewed.at(-1)), { id: 41, accept: true })
  await emit('state', { phase: 'thinking', text: '正在核对目标…', checkingTarget: true })
  assert.equal(await dockHeight(), reserved)
  await emit('state', { phase: 'running', text: '点击 (340, 225)' })
  assert.equal(await dockHeight(), reserved)
  await emit('state', { phase: 'done', text: '已完成' })
  assert.equal(await dockHeight(), reserved)

  // Cycle 2: keyboard Enter confirmation from prompt bar.
  await emit('state', { phase: 'review', id: 42, text: '点击 (340, 225)', review: longText, countdownMs: 0 })
  assert.equal(await dockHeight(), reserved)
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.reviewed.length), 1)
  await $('prompt').focus()
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.reviewed.at(-1)), { id: 42, accept: true })
  assert.equal(await dockHeight(), reserved)

  // Settings scope/model/region changes revoke AX opt-in so consent is never inherited; streaming AX keeps incremental/continuous while disabling prelocate.
  await $('config').click()
  assert(await $('axTree').isVisible())
  assert.equal(await $('axTree').isChecked(), true)
  await $('advanced').locator('summary').click()
  await verifyDisplayScope('display', 'crop', 'fullScreen', 'axTree', 'askPolicy', 'apply')
  await $('axTree').check()
  await $('crop').click()
  assert.equal(await $('axTree').isChecked(), false)
  await $('axTree').check()
  assert.equal(await $('incremental').isChecked(), true)
  assert.equal(await $('continuous').isChecked(), true)
  assert(await $('prelocateBox').isHidden())
  await $('fullScreen').click()
  assert.equal(await $('axTree').isChecked(), false)
  await $('axTree').check()
  await $('brain').selectOption('dual')
  assert(await $('axTree').isDisabled())
  assert.equal(await $('axTree').isChecked(), false)
  assert.match(await $('axNote').innerText(), lang === 'en' ? /single-brain only/i : /仅支持单脑/)
  await $('brain').selectOption('single')
  await $('axTree').check()
  await $('mode').selectOption('chat')
  assert.equal(await $('axTree').isChecked(), false)
  await $('axTree').check()
  assert.match(await $('axNote').innerText(), /127\.0\.0\.1:8080/)
  await $('apply').click()
  const chatAxApplied = await page.evaluate(() => window.applied)
  assert.equal(chatAxApplied.displayId, 2)
  assert.equal(chatAxApplied.region, null)
  assert.notEqual(chatAxApplied.askPolicy, 'turbo')
  assert.equal(chatAxApplied.axTree, true)
  assert.equal(chatAxApplied.modelSlot, 'chat')
  assert.equal(chatAxApplied.incremental, true)
  assert.equal(chatAxApplied.continuous, true)
  assert.equal(chatAxApplied.prelocate, false)

  // F6: Launch screen Guide only toggle, askPolicy row visibility, legacy migration, bilingual copy and configure payload.
  await page.evaluate(() => {
    localStorage.removeItem('askPolicy')
    localStorage.removeItem('autoOrdinary')
  })
  await page.setViewportSize({ width: 1120, height: 820 })
  await page.goto(url)
  await page.waitForSelector('body[data-ready=yes]')
  await desktopOptions()
  assert(await $('launchGuideRow').isVisible())
  assert.equal((await $('launchGuideRow').innerText()).trim(), lang === 'en' ? 'Guide only' : '只标注，不操作')
  assert.equal(await $('launchGuide').isChecked(), false)
  assert(await $('launchAskPolicyRow').isVisible())
  assert.equal(await $('launchAskPolicy').inputValue(), 'smart')
  assert(await $('launchPrelocateRow').isVisible())
  const normalDisclosure = await $('launchDisclosure').innerText()
  const normalStart = await $('launchStart').innerText()
  assert.equal(
    normalStart.trim(),
    lang === 'en' ? 'Allow screenshots and desktop control' : '允许截图并开启桌面控制',
  )
  assert.equal(await page.locator('#launchStart svg').count(), 1)
  await $('launchPrelocate').check()
  await $('launchGuide').check()
  assert(await $('launchAskPolicyRow').isHidden())
  assert(await $('launchPrelocateRow').isHidden())
  assert.equal(await $('launchPrelocate').isChecked(), false)
  const guideDisclosure = await $('launchDisclosure').innerText()
  assert.match(guideDisclosure, /DeepSeek/)
  assert.match(
    guideDisclosure,
    lang === 'en' ? /only draw annotations.*without clicking or typing/i : /只会.*绘制标注.*不会点击或输入/,
  )
  const guideStart = await $('launchStart').innerText()
  assert.match(
    guideStart,
    lang === 'en' ? /annotations only.*no clicking or typing/i : /仅绘制标注.*不点击或输入/,
  )
  assert.equal(await page.locator('#launchStart svg').count(), 1)
  await $('launchGuide').uncheck()
  assert(await $('launchAskPolicyRow').isVisible())
  assert.equal(await $('launchAskPolicy').inputValue(), 'smart')
  assert(await $('launchPrelocateRow').isVisible())
  assert.equal(await $('launchPrelocate').isChecked(), false)
  assert.equal(await $('launchDisclosure').innerText(), normalDisclosure)
  assert.equal(await $('launchStart').innerText(), normalStart)
  await $('brainDual').click()
  assert(await $('launchAskPolicyRow').isVisible())
  assert.equal(await $('launchAskPolicy').locator('[value=turbo]').isDisabled(), true)
  assert(await $('launchPrelocateRow').isVisible())
  await $('launchGuide').check()
  assert(await $('launchAskPolicyRow').isHidden())
  assert(await $('launchPrelocateRow').isHidden())
  await $('launchGuide').uncheck()
  assert(await $('launchAskPolicyRow').isVisible())
  assert(await $('launchPrelocateRow').isVisible())
  await $('brainSingle').click()
  await $('launchGuide').check()
  await $('launchStart').click()
  await page.waitForSelector('body.desktop')
  const guideApplied = await page.evaluate(() => window.applied)
  assert.equal(guideApplied.guide, true)
  assert.equal(guideApplied.prelocate, false)
  assert.equal(guideApplied.askPolicy, 'always')
  assert.match(await $('scope').innerText(), lang === 'en' ? /Guide only/ : /仅标注/)
  await $('leave').click()
  await page.setViewportSize({ width: 1120, height: 820 })
  assert(await $('launch').isVisible())
  await desktopOptions()
  assert.equal(await $('launchGuide').isChecked(), false)
  assert(await $('launchAskPolicyRow').isVisible())
  assert(await $('launchPrelocateRow').isVisible())
  assert.equal(await $('launchStart').innerText(), normalStart)
  await $('launchStart').click()
  await page.waitForSelector('body.desktop')
  assert.equal(await page.evaluate(() => window.applied.guide), false)

  // Legacy autoOrdinary='off' migrates to always (preserving user intent), and Guide-only must not clobber saved preference.
  await page.evaluate(() => {
    localStorage.removeItem('askPolicy')
    localStorage.setItem('autoOrdinary', 'off')
  })
  await page.goto(url + '&fresh')
  await page.waitForSelector('body[data-ready=yes]')
  await desktopOptions()
  assert.equal(await $('launchAskPolicy').inputValue(), 'always')
  assert.match(await $('launchPolicyHint').innerText(), lang === 'en' ? /Migrated/i : /已按原有确认习惯迁移/)
  await $('launchGuide').check()
  assert(await $('launchAskPolicyRow').isHidden())
  await $('launchKey').fill('dummy-local-fixture')
  await $('launchStart').click()
  await page.waitForSelector('body.desktop')
  assert.equal(await page.evaluate(() => window.applied.guide), true)
  assert.equal(await page.evaluate(() => window.applied.askPolicy), 'always')
  assert.equal(await page.evaluate(() => window.applied.modelSlot), 'primary')
  assert.equal(await page.evaluate(() => window.saved.provider), 'openai')
  assert.equal(await page.evaluate(() => localStorage.getItem('autoOrdinary')), 'off')
  assert.equal(await page.evaluate(() => localStorage.getItem('askPolicy')), null)
  await page.evaluate(() => {
    localStorage.removeItem('autoOrdinary')
    localStorage.removeItem('askPolicy')
  })

  // F7: Microphone device picker inside #advanced (enumeration, localization, persistence, devicechange, fallback).
  await page.goto(url)
  await openPractice(page)
  await $('config').click()
  assert(await $('micDeviceBox').isVisible())
  assert.equal(
    await page.locator('label[for="micDevice"]').textContent(),
    lang === 'en' ? 'Microphone' : '麦克风',
  )
  await page.waitForFunction(() => document.querySelectorAll('#micDevice option').length === 4)
  const micOptions = await $('micDevice').evaluate((el) =>
    [...el.options].map((opt) => ({ value: opt.value, text: opt.textContent })),
  )
  assert.deepEqual(micOptions, [
    { value: '', text: lang === 'en' ? 'System default' : '系统默认' },
    { value: 'usb-1', text: 'USB Studio Microphone (Very Long Hardware Descriptor 0x1234)' },
    { value: 'mic-2', text: lang === 'en' ? 'Microphone 2' : '麦克风 2' },
    { value: 'xss-mic', text: '<img src=x onerror=alert(1)>' },
  ])
  assert.equal(await page.locator('#micDevice img').count(), 0)
  assert.equal(await $('settings').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  await $('micDevice').selectOption('usb-1')
  assert.equal(await page.evaluate(() => localStorage.getItem('micDeviceId')), 'usb-1')
  await $('closeSettings').click()
  await $('mic').click()
  await page.waitForSelector('#mic[aria-pressed="true"]')
  assert.deepEqual(await page.evaluate(() => window.micOpens.at(-1)), { rate: 16000, deviceId: 'usb-1' })
  await emit('endMic')

  // Reloading preserves the chosen microphone and devicechange updates options live.
  await page.goto(url)
  await openPractice(page)
  await $('config').click()
  await page.waitForFunction(() => document.querySelector('#micDevice').value === 'usb-1')
  await page.evaluate(() => {
    window.mockMediaDevices = [
      { kind: 'audioinput', deviceId: 'usb-1', label: 'USB Studio Microphone (Very Long Hardware Descriptor 0x1234)' },
      { kind: 'audioinput', deviceId: 'bt-headset', label: 'Bluetooth Headset' },
    ]
    window.dispatchDeviceChange()
  })
  await page.waitForFunction(() =>
    [...document.querySelector('#micDevice').options].some((o) => o.value === 'bt-headset'),
  )
  assert.equal(await $('micDevice').inputValue(), 'usb-1')
  await $('closeSettings').click()

  // Unavailable saved device triggers fallback to default audio and clears saved micDeviceId.
  await page.evaluate(() => {
    window.mockMicFallback = true
  })
  await $('mic').click()
  await page.waitForSelector('#mic[aria-pressed="true"]')
  assert.deepEqual(await page.evaluate(() => window.micOpens.at(-1)), { rate: 16000, deviceId: 'usb-1' })
  assert.equal(await page.evaluate(() => localStorage.getItem('micDeviceId')), null)
  assert.equal(await $('micDevice').inputValue(), '')
  await emit('endMic')
  await page.evaluate(() => {
    window.mockMicFallback = false
  })
  await $('mic').click()
  await page.waitForSelector('#mic[aria-pressed="true"]')
  assert.deepEqual(await page.evaluate(() => window.micOpens.at(-1)), { rate: 16000, deviceId: '' })
  await emit('endMic')

  // F8: Offline speech warmup & opt-in local TTS toggles + instant barge-in stop button & Escape.
  await $('config').click()
  assert(await $('speechWarmupBox').isVisible())
  assert.equal(await $('speechWarmup').isChecked(), true)
  assert(await $('ttsSection').isVisible())
  assert.equal(await $('ttsEnabled').isChecked(), false)
  assert(await $('ttsHeadphonesBox').isHidden())
  await $('ttsEnabled').check()
  assert(await $('ttsHeadphonesBox').isVisible())
  assert.equal(await $('ttsHeadphones').isChecked(), false)
  assert.equal(await page.evaluate(() => window.speechPrefs?.ttsEnabled), true)
  await $('ttsHeadphones').check()
  assert.equal(await page.evaluate(() => window.speechPrefs?.ttsHeadphones), true)
  await $('speechWarmup').uncheck()
  assert.equal(await page.evaluate(() => window.speechPrefs?.speechWarmup), false)
  await $('closeSettings').click()

  assert(await $('stopTts').isHidden())
  await emit('ttsState', { available: true, enabled: true, headphones: true, speaking: true })
  assert(await $('stopTts').isVisible())
  await $('stopTts').click()
  assert(await $('stopTts').isHidden())
  assert.equal(await page.evaluate(() => window.ttsStops), 1)

  await emit('ttsState', { available: true, enabled: true, headphones: true, speaking: true })
  assert(await $('stopTts').isVisible())
  await page.keyboard.press('Escape')
  assert(await $('stopTts').isHidden())
  assert.equal(await page.evaluate(() => window.ttsStops), 2)

  // Entering Moon Beat Studio or clicking Home while TTS is speaking immediately stops playback.
  await emit('ttsState', { available: true, enabled: true, headphones: true, speaking: true })
  assert(await $('stopTts').isVisible())
  await $('openStudio').click()
  assert(await $('stopTts').isHidden())
  assert.equal(await page.evaluate(() => window.ttsStops), 3)
  await $('studioPrompt').press('Escape')
  await $('moonStudio').waitFor({ state: 'hidden', timeout: 2000 })

  await emit('ttsState', { available: true, enabled: true, headphones: true, speaking: true })
  assert(await $('stopTts').isVisible())
  await $('home').click()
  assert(await $('stopTts').isHidden())
  assert.equal(await page.evaluate(() => window.ttsStops), 4)
  await openPractice(page)

  // Reset speech preferences so localStorage stays clean.
  await page.evaluate(() => {
    localStorage.removeItem('speechWarmup')
    localStorage.removeItem('ttsEnabled')
    localStorage.removeItem('ttsHeadphones')
  })

  // Gemini Live UI: off by default, explicit disclosure, separate voice & screen share controls.
  await $('config').click()
  assert(await $('liveBox').isVisible())
  await $('liveBox').locator('summary').click()
  const disclosure = await $('liveDisclosure').textContent()
  assert.match(disclosure, /Google Gemini/i)
  assert.match(disclosure, /16\s*kHz/i)
  assert.match(disclosure, lang === 'en' ? /charges|fee/i : /费用/)
  assert.match(disclosure, lang === 'en' ? /screen sharing/i : /画面/)
  assert.equal(await $('liveScreenToggle').isDisabled(), true)
  assert.equal(await $('liveScreenToggle').isChecked(), false)
  // Start voice first (without desktop control -> screen share remains disabled).
  await $('liveVoiceToggle').click()
  await page.waitForFunction(() => (window.liveStarts?.length ?? 0) === 1)
  assert.equal(await page.evaluate(() => window.liveStarts[0].consent), true)
  assert.equal(await $('liveScreenToggle').isDisabled(), true)
  // Enter desktop control in local mode first -> cloud Live screen share MUST stay disabled!
  await $('target').selectOption('desktop')
  await $('apply').click()
  await page.waitForSelector('body.desktop')
  await $('config').click()
  await $('liveBox').locator('summary').click()
  assert.equal(await $('liveScreenToggle').isDisabled(), true)
  // Switch to vision mode -> cloud Live screen share is now allowed separately.
  await emit('displays', displays)
  await $('display').selectOption('2')
  await $('mode').selectOption('deepseek')
  await $('apply').click()
  await $('config').click()
  await $('liveBox').locator('summary').click()
  assert.match(await $('liveDisclosure').innerText(), /Side/)
  assert.doesNotMatch(await $('liveDisclosure').innerText(), /主屏|primary screen/i)
  await emit('displays', [displays[0]])
  assert.equal(await $('liveScreenToggle').isDisabled(), true)
  assert.match(await $('liveDisclosure').innerText(), /屏幕不可用|display unavailable/i)
  await emit('displays', displays)
  assert.equal(await $('liveScreenToggle').isDisabled(), false)
  await $('liveScreenToggle').check()
  await page.waitForFunction(() => (window.liveShares?.length ?? 0) === 1)
  assert.deepEqual(await page.evaluate(() => window.liveShares[0]), { enabled: true, consent: true })
  assert.equal(await $('liveScreenToggle').isChecked(), true)
  assert.equal(await $('panelLive').isVisible(), true)
  // Stale-turn audio chunk after liveAudioStop must not throw or re-trigger playback.
  await emit('liveAudioStop', { reason: 'barge_in' })
  await emit('liveAudioChunk', { sessionId: 'live-ui-1', turnId: 't1', sampleRate: 24000, data: 'AAAA' })
  await emit('liveAudioChunk', { sessionId: 'live-ui-old', turnId: 't0', sampleRate: 24000, data: 'AAAA' })
  // Stop live voice resets status & hides panel badge.
  await $('liveVoiceToggle').click()
  await page.waitForFunction(() => (window.liveStops ?? 0) >= 1)
  assert.equal(await $('liveScreenToggle').isChecked(), false)
  assert.equal(await $('liveScreenToggle').isDisabled(), true)
  assert.equal(await $('panelLive').isHidden(), true)
  assert.equal(await $('settings').evaluate((el) => el.scrollWidth <= el.clientWidth), true)

  // Launch local model entry, tray preferences, shortcut conflict notice,
  // live control-bar policy & audio indicators, and reliable in-panel PTT.
  await page.goto(url + '&shortcut-conflict&no-login-item')
  await page.waitForSelector('body[data-ready=yes]')
  await $('welcomeDesktop').click()
  assert(await $('launchLocal').isVisible())
  assert.equal((await $('launchLocal').innerText()).trim(), lang === 'en' ? 'Local models' : '本机模型')
  assert(await $('launchSummary').isVisible())
  assert.match(await $('launchSummary').innerText(), lang === 'en' ? /shortcut conflict/i : /快捷键.*冲突/)
  await $('launchLocal').click()
  if (await $('launchLocalPanel').isVisible()) await $('launchLocalManual').click()
  assert.equal(await $('provider').inputValue(), 'ollama')
  assert(await $('residentBox').isVisible())
  await $('residentBox').locator('summary').click()
  assert.equal(await $('trayEnabled').isChecked(), false)
  assert.equal(await $('listenOnReveal').isChecked(), false)
  assert(await $('openAtLoginRow').isHidden())
  assert(await $('hotkeyStatus').isVisible())
  await $('trayEnabled').check()
  await page.waitForFunction(() => (window.trayPrefs?.length || 0) >= 1)
  assert.equal(await $('trayEnabled').isChecked(), true)
  assert.equal(await $('traySummary').innerText(), lang === 'en' ? 'Tray on' : '托盘常驻')
  await $('trayEnabled').uncheck()
  await page.waitForFunction(() => (window.trayPrefs?.length || 0) >= 2)
  assert.equal(await $('trayEnabled').isChecked(), false)
  assert.equal(await $('traySummary').innerText(), lang === 'en' ? 'Quit on close' : '关窗即退出')
  await $('closeSettings').click()

  // Switch to in-panel PTT mode, verify control bar policy & audio pills + single commit + blur/Esc cancel.
  await page.goto(url)
  await openPractice(page)
  await $('config').click()
  await $('voiceTriggerMode').selectOption('ptt')
  assert(await $('pttNote').isVisible())
  await $('closeSettings').click()
  assert.equal(await $('mic').getAttribute('data-voice-mode'), 'ptt')

  // Moon Beat has its own toggle microphone inside the modal dialog.
  await $('openStudio').click()
  await $('studioMic').click()
  await page.waitForSelector('#studioMic[aria-pressed="true"]')
  await $('studioMic').click()
  await page.waitForSelector('#studioMic[aria-pressed="false"]')
  assert.deepEqual(await page.evaluate(() => window.pttCalls ?? []), [])
  await $('studioPrompt').press('Escape')
  await $('moonStudio').waitFor({ state: 'hidden' })

  await emit('configured', {
    ...config,
    desktop: true,
    mode: 'vision',
    modelSlot: 'primary',
    askPolicy: 'smart',
    guide: false,
    autoOrdinary: true,
    turbo: false,
    region: { width: 640, height: 480 },
  })
  assert(await $('panelPolicyBadge').isVisible())
  assert.equal(await $('panelPolicyBadge').getAttribute('data-policy'), 'smart')
  assert.equal(await $('panelPolicyBadge').innerText(), lang === 'en' ? 'Smart' : '智能审批')
  assert(await $('panelAudioState').isHidden())

  // TTS speaking indicator updates live.
  await emit('ttsState', { speaking: true })
  assert(await $('panelAudioState').isVisible())
  assert.equal(await $('panelAudioState').innerText(), lang === 'en' ? 'Speaking' : '播报中')
  await emit('ttsState', { speaking: false })
  assert(await $('panelAudioState').isHidden())

  // Paired pointerdown -> pointerup commits PTT exactly once.
  await page.evaluate(() => {
    window.pttCalls = []
  })
  await $('mic').dispatchEvent('pointerdown', { button: 0, buttons: 1, pointerId: 1 })
  await page.waitForSelector('#mic[data-ptt="holding"]')
  assert(await $('panelAudioState').isVisible())
  assert.equal(await $('panelAudioState').innerText(), lang === 'en' ? 'Holding PTT…' : '按住说话中…')
  await $('mic').dispatchEvent('pointerup', { button: 0, buttons: 0, pointerId: 1 })
  await page.waitForSelector('#mic[data-ptt="idle"]')
  assert.equal(await $('mic').getAttribute('aria-pressed'), 'false')
  assert.deepEqual(
    await page.evaluate(() => window.pttCalls.map((c) => (c.ptt ? 'start' : c.action))),
    ['start', 'commit'],
  )

  // Fix #4: PTT incomplete-utterance discard preserves retryHint in #prompt placeholder after commit finishes.
  await page.evaluate(() => {
    window.pttCalls = []
    window.mockPttDiscardHint = true
  })
  await $('mic').dispatchEvent('pointerdown', { button: 0, buttons: 1, pointerId: 11 })
  await page.waitForSelector('#mic[data-ptt="holding"]')
  await $('mic').dispatchEvent('pointerup', { button: 0, buttons: 0, pointerId: 11 })
  await page.waitForSelector('#mic[data-ptt="idle"]')
  assert.equal(
    await $('prompt').getAttribute('placeholder'),
    lang === 'en'
      ? 'Incomplete voice command discarded. Hold and say the full request.'
      : '语音指令不完整，未执行，请按住重新说完整指令',
  )
  await page.evaluate(() => {
    window.mockPttDiscardHint = false
  })

  // Fix #5: While in PTT mode, a Toggle recording started via voiceToggle can be stopped by clicking/pressing #mic.
  await page.evaluate(() => {
    window.pttCalls = []
  })
  await emit('voiceToggle')
  await page.waitForSelector('#mic[aria-pressed="true"]')
  assert.equal(await $('mic').getAttribute('title'), lang === 'en' ? 'Stop listening' : '断开语音')
  await $('mic').dispatchEvent('pointerdown', { button: 0, buttons: 1, pointerId: 12 })
  await page.waitForSelector('#mic[aria-pressed="false"]')
  assert.deepEqual(await page.evaluate(() => window.pttCalls), [])

  // Also test keyboard Space stopping toggle recording while in PTT mode.
  await emit('voiceToggle')
  await page.waitForSelector('#mic[aria-pressed="true"]')
  await $('mic').focus()
  await page.keyboard.press('Space')
  await page.waitForSelector('#mic[aria-pressed="false"]')
  assert.deepEqual(await page.evaluate(() => window.pttCalls), [])

  // Only show a badge when the active model has no interactive policy selector.
  const policyConfig = { ...config, mode: 'vision', desktop: true, guide: false, askPolicy: 'smart' }
  await emit('configured', { ...policyConfig, modelSlot: 'deepseek' })
  assert(await $('panelPolicy').isVisible())
  assert(await $('panelPolicyBadge').isHidden())
  await emit('configured', { ...policyConfig, modelSlot: 'primary' })
  assert(await $('panelPolicy').isHidden())
  assert(await $('panelPolicyBadge').isVisible())

  // Window blur while holding PTT immediately cancels without committing.
  await page.evaluate(() => {
    window.pttCalls = []
  })
  await $('mic').dispatchEvent('pointerdown', { button: 0, buttons: 1, pointerId: 2 })
  await page.waitForSelector('#mic[data-ptt="holding"]')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.waitForSelector('#mic[data-ptt="idle"]')
  assert.equal(await $('mic').getAttribute('aria-pressed'), 'false')
  assert.deepEqual(
    await page.evaluate(() => window.pttCalls.map((c) => (c.ptt ? 'start' : c.action))),
    ['start', 'cancel'],
  )

  // Keyboard hold Space on #mic + Escape cancels cleanly without committing.
  await page.evaluate(() => {
    window.pttCalls = []
  })
  await $('mic').focus()
  await page.keyboard.down('Space')
  await page.waitForSelector('#mic[data-ptt="holding"]')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#mic[data-ptt="idle"]')
  await page.keyboard.up('Space')
  assert.deepEqual(
    await page.evaluate(() => window.pttCalls.map((c) => (c.ptt ? 'start' : c.action))),
    ['start', 'cancel'],
  )
  await page.evaluate(() => localStorage.removeItem('voiceInputMode'))

  // Custom shortcuts recording, forbidden-key & conflict interception, reset, Global PTT bar pill,
  // missing voice pack non-blocking text input, and Wayland degradation notice (both en & zh).
  await $('config').click()
  if (!(await $('shortcutsSection').isVisible())) await $('advanced').locator('summary').click()
  assert(await $('shortcutsSection').isVisible())
  assert(await $('shortcutRowControlNumbers').isHidden())
  assert.equal(await $('globalPttEnabled').isChecked(), false)
  assert.equal(await $('settings').evaluate((el) => el.scrollWidth <= el.clientWidth), true)

  // Enable Global PTT toggle.
  await $('globalPttEnabled').check()
  await page.waitForFunction(() => (window.shortcutCalls?.length || 0) >= 1)
  assert.equal(await $('globalPttEnabled').isChecked(), true)

  // Forbidden single keys, modified Escape, and system clipboard shortcuts are intercepted without calling setShortcuts.
  const callsBeforeInvalid = await page.evaluate(() => window.shortcutCalls?.length || 0)
  for (const bad of ['KeyA', 'Digit5', 'Enter', 'Backspace', 'Tab', 'Space', 'Escape', 'Alt+Escape']) {
    await $('recordGlobalPtt').click()
    assert.equal(await $('recordGlobalPtt').getAttribute('data-recording'), 'yes')
    await page.keyboard.press(bad)
    assert(await $('shortcutError').isVisible(), 'Expected error for invalid key ' + bad)
    assert.equal(await $('recordGlobalPtt').getAttribute('data-recording'), 'no')
  }
  // Recording suspends OS shortcuts via setShortcutRecording(true), and window blur cancels recording & resumes.
  await page.evaluate(() => {
    window.shortcutRecordingCalls = []
  })
  await $('recordGlobalPtt').click()
  assert.equal(await $('recordGlobalPtt').getAttribute('data-recording'), 'yes')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  assert.equal(await $('recordGlobalPtt').getAttribute('data-recording'), 'no')
  assert.deepEqual(await page.evaluate(() => window.shortcutRecordingCalls), [true, false])
  await $('recordGlobalPtt').click()
  await page.keyboard.press('Control+KeyC')
  assert(await $('shortcutError').isVisible(), 'Expected error for Control+C')
  assert.match(await $('shortcutError').innerText(), lang === 'en' ? /reserved/i : /保留/)
  assert.equal(await page.evaluate(() => window.shortcutCalls?.length || 0), callsBeforeInvalid)

  // Internal conflict against voiceToggle (Alt+Space) is intercepted.
  await $('recordGlobalPtt').click()
  await page.keyboard.press('Alt+Space')
  assert(await $('shortcutError').isVisible(), 'Expected internal conflict error')
  assert.match(await $('shortcutError').innerText(), lang === 'en' ? /conflict/i : /冲突/)
  assert.equal(await page.evaluate(() => window.shortcutCalls?.length || 0), callsBeforeInvalid)

  // Valid custom shortcut saves cleanly and clears error.
  await $('recordGlobalPtt').click()
  await page.keyboard.press('Alt+Shift+KeyV')
  await page.waitForFunction((n) => (window.shortcutCalls?.length || 0) > n, callsBeforeInvalid)
  assert(await $('shortcutError').isHidden())
  assert.equal(await $('recordGlobalPtt').getAttribute('data-accelerator'), 'Alt+Shift+V')

  // Reset defaults restores recommended shortcuts and turns Global PTT off.
  await $('resetShortcuts').click()
  await page.waitForFunction(() => window.shortcutCalls?.at(-1)?.op === 'resetShortcuts')
  assert.equal(await $('globalPttEnabled').isChecked(), false)
  assert.equal(await $('recordGlobalPtt').getAttribute('data-accelerator'), 'CommandOrControl+Shift+Space')
  await $('closeSettings').click()

  // Floating bar live status for Global PTT + quick-tap release race + exclusivity + missing voice pack.
  await page.evaluate(() => {
    window.globalPttEvents = []
    window.pttCalls = []
  })
  // Quick-tap race: commit/endMic arrives while openMic() is still awaiting -> zero spurious mic-open-failed.
  await page.evaluate(() => {
    window.mockOpenMicGate = new Promise((resolve) => {
      window.__resolveMicGate = resolve
    })
  })
  await emit('globalPttStart', { pttId: 'global-ptt-race', sampleRate: 16000 })
  await emit('globalPttState', { state: 'committing', pttId: 'global-ptt-race' })
  await emit('endMic')
  await page.evaluate(async () => {
    window.__resolveMicGate()
    window.mockOpenMicGate = null
    await Promise.resolve()
    await Promise.resolve()
  })
  await emit('globalPttState', { state: 'idle', reason: 'committed' })
  assert.deepEqual(await page.evaluate(() => window.globalPttEvents), [])

  // While Global PTT is holding, clicking #mic or receiving voiceToggle cancels Global PTT cleanly instead of competing.
  await emit('globalPttState', { state: 'holding', pttId: 'global-ptt-1' })
  assert(await $('panelAudioState').isVisible())
  assert.equal(await $('panelAudioState').innerText(), lang === 'en' ? 'Global PTT…' : '全局按住说话中…')
  await $('mic').click()
  assert.equal(await page.evaluate(() => window.globalPttEvents.at(-1)?.reason), 'mic-button')
  await emit('voiceToggle')
  assert.equal(await page.evaluate(() => window.globalPttEvents.at(-1)?.reason), 'voice-hotkey')
  await emit('globalPttState', { state: 'idle', reason: 'committed' })
  assert(await $('panelAudioState').isHidden())

  // Active in-panel PTT hold is cancelled cleanly when globalPttStart arrives so pointerup does not kill Global PTT.
  await page.evaluate(() => {
    window.pttCalls = []
    window.globalPttEvents = []
  })
  await $('config').click()
  if (!(await $('voiceTriggerMode').isVisible())) await $('advanced').locator('summary').click()
  await $('voiceTriggerMode').selectOption('ptt')
  await $('closeSettings').click()
  await $('mic').dispatchEvent('pointerdown', { button: 0, buttons: 1, pointerId: 21 })
  await page.waitForSelector('#mic[data-ptt="holding"]')
  await emit('globalPttStart', { pttId: 'global-ptt-override', sampleRate: 16000 })
  await emit('globalPttState', { state: 'holding', pttId: 'global-ptt-override' })
  await $('mic').dispatchEvent('pointerup', { button: 0, buttons: 0, pointerId: 21 })
  assert.deepEqual(
    await page.evaluate(() => window.pttCalls.map((c) => (c.ptt ? 'start' : c.action))),
    ['start', 'cancel'],
  )
  assert.deepEqual(await page.evaluate(() => window.globalPttEvents), [])
  await emit('globalPttState', { state: 'idle', reason: 'committed' })
  await page.evaluate(() => localStorage.removeItem('voiceInputMode'))

  // Global PTT arriving while inside Moon Beat Studio cancels immediately with screen-unavailable.
  await page.evaluate(() => {
    window.globalPttEvents = []
  })
  await emit('configured', { ...config, desktop: false, mode: 'local' })
  await $('openStudio').click()
  await emit('globalPttStart', { pttId: 'global-ptt-studio', sampleRate: 16000 })
  assert.equal(await page.evaluate(() => window.globalPttEvents.at(-1)?.reason), 'screen-unavailable')
  await $('studioPrompt').press('Escape')
  await $('moonStudio').waitFor({ state: 'hidden' })

  // Global PTT arriving while on Launch screen cancels immediately with screen-unavailable.
  await page.evaluate(() => {
    window.globalPttEvents = []
  })
  await $('home').click()
  await emit('globalPttStart', { pttId: 'global-ptt-launch', sampleRate: 16000 })
  assert.equal(await page.evaluate(() => window.globalPttEvents.at(-1)?.reason), 'screen-unavailable')
  await openPractice(page)

  await emit('globalPttBlocked', { reason: 'voice-pack-missing' })
  assert(await $('feedback').isVisible())
  assert.match(await $('status').innerText(), lang === 'en' ? /speech pack/i : /语音包/)
  assert.equal(await $('prompt').isDisabled(), false)
  await $('prompt').fill('use sunset')
  assert.equal(await $('prompt').inputValue(), 'use sunset')
  await $('prompt').fill('')

  // Wayland session disables Global PTT honestly, displays degradation notice, and still shows toggle status.
  await page.goto(url + '&wayland')
  await openPractice(page)
  await $('config').click()
  assert(await $('shortcutsSection').isVisible())
  assert.equal(await $('globalPttEnabled').isDisabled(), true)
  assert.equal(await $('globalPttEnabled').isChecked(), false)
  assert.match(await $('globalPttNote').innerText(), lang === 'en' ? /Wayland.*in-panel/i : /Wayland.*面板内按住说话/)
  await $('closeSettings').click()
  await emit('configured', {
    ...config,
    desktop: true,
    mode: 'vision',
    modelSlot: 'primary',
    askPolicy: 'smart',
    guide: false,
    region: { width: 640, height: 480 },
  })
  await emit('voiceToggle')
  await page.waitForSelector('#mic[aria-pressed="true"]')
  assert(await $('panelAudioState').isVisible())
  await $('mic').click()
  await page.waitForSelector('#mic[aria-pressed="false"]')

  assert.deepEqual(errors, [])
  await page.close()
  console.log(lang, 'incremental speech consent, hints and canvas isolation OK')
}
