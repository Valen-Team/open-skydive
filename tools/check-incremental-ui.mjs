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
        export async function openMic(rate, options = {}) {
          window.micOpens ??= []
          const deviceId = typeof options?.deviceId === 'string' ? options.deviceId : ''
          window.micOpens.push({ rate, deviceId })
          if (window.mockMicFallback && deviceId) {
            options.onFallback?.(deviceId, Object.assign(new Error('gone'), { name: 'OverconstrainedError' }))
          }
          return true
        }
        export function endMic() {}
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
      listen(callback) {
        window.receive = callback
      },
      reply() {},
      async call(op, data) {
        window.calls.push(op)
        if (op === 'boot' && fresh) return empty
        if (op === 'exit') return window.receive('configured', empty.settings)
        if (op === 'installVoice') return { voice: true }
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
          return { ...empty, connection: { source: 'locked' } }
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
            platform: 'darwin',
            axTree: { supported: true, disabledByEnv: false, trusted: false },
          }
        if (op === 'saveConnection') {
          window.saved = { provider: data.provider, persist: data.persist }
          return {
            ...empty,
            [data.provider]: routes[data.provider],
            defaultVisionSlot: data.provider,
            connection: { source: data.persist ? 'saved' : 'session' },
          }
        }
        if (op === 'configure') {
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
        if (op === 'mic' && data) return 16000
        if (op === 'mic') window.receive('endMic')
        if (op === 'selectRegion') return { width: 640, height: 480 }
      },
    }
  }, doctorReport)
  const $ = (id) => page.locator('#' + id)
  const emit = (op, data) => page.evaluate(([op, data]) => window.receive(op, data), [op, data])
  const url = origin + '/ui/index.html?lang=' + lang
  const screenshot = async (name) => {
    if (process.env.SKYDIVE_SCREENSHOTS)
      await page.screenshot({ path: process.env.SKYDIVE_SCREENSHOTS + '/' + name + '-' + lang + '.png' })
  }
  await page.setViewportSize({ width: 1120, height: 820 })
  await page.goto(url + '&fresh')
  await page.waitForSelector('body[data-ready=yes]')
  assert(await $('launchKey').isVisible())
  assert(await $('launchStart').isDisabled())
  assert.equal(await $('brainSingle').getAttribute('aria-pressed'), 'true')
  await screenshot('launch')
  await page.setViewportSize({ width: 390, height: 844 })
  assert(await $('launch').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await screenshot('launch-narrow')
  await page.setViewportSize({ width: 1120, height: 820 })
  await $('launchKey').fill('dummy-local-fixture')
  await $('launchPersist').check()
  await $('launchVoice').click()
  await $('launchVoice').waitFor({ state: 'hidden' })
  await $('brainDual').click()
  assert.equal(await $('brainDual').getAttribute('aria-pressed'), 'true')
  assert.match(await $('brainHint').innerText(), /独立|independently/)
  assert(!(await $('launchPrelocate').isChecked()))
  await emit('voiceToggle')
  assert(
    await page.evaluate(() => window.calls.every((op) => ['boot', 'anchors', 'installVoice'].includes(op))),
  )
  await $('launchStart').click()
  await page.waitForSelector('body.desktop')
  assert.deepEqual(await page.evaluate(() => window.saved), { provider: 'deepseek', persist: true })
  assert.equal(await $('launchKey').inputValue(), '')
  assert(!(await page.evaluate(() => JSON.stringify(localStorage).includes('dummy-local-fixture'))))
  const applied = await page.evaluate(() => window.applied)
  assert(
    applied.incremental && applied.desktop && applied.continuous && !applied.fastClicks && !applied.countdown,
  )
  assert.equal(applied.guide, false)
  assert.equal(applied.prelocate, false)
  assert.equal(applied.brain, 'dual')
  assert.equal(applied.taskReview, false)
  assert.equal(applied.modelSlot, 'deepseek')
  assert.equal(applied.mode, 'vision')
  assert.equal(applied.speed, 'fast')
  assert.equal(await $('mic').getAttribute('aria-pressed'), 'false')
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
  assert.equal(await $('taskReview').isChecked(), false)
  await $('apply').click()
  assert.equal(await page.evaluate(() => window.applied.brain), 'single')
  await page.setViewportSize({ width: 1120, height: 820 })
  await page.goto(url + '&locked')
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
  assert(await $('fastClicks').isHidden())
  assert(await $('taskReview').isVisible())
  assert.equal(await $('taskReview').isChecked(), false)
  await $('taskReview').check()
  await $('brain').selectOption('single')
  assert(await $('taskReview').isChecked())
  assert(await $('fastClicks').isVisible())
  await $('fastClicks').check()
  assert(await $('fastClicks').isChecked())
  await $('continuous').check()
  assert(await $('fastClicks').isHidden())
  assert.equal(await $('fastClicks').isChecked(), false)
  await $('taskReview').check()
  await $('prelocate').check()
  await $('continuous').uncheck()
  assert(await $('prelocate').isHidden())
  await $('continuous').check()
  assert.equal(await $('prelocate').isChecked(), false)
  await $('prelocate').check()
  await $('apply').click()
  const consent = await page.evaluate(() => window.applied)
  assert(consent.continuous && consent.incremental && consent.desktop && consent.taskReview)
  assert(consent.prelocate && !consent.localOcr)
  assert.equal(consent.fastClicks, false)
  assert.equal(consent.countdown, false)
  assert.equal(consent.modelSlot, 'deepseek')
  assert.equal(consent.speed, 'fast')
  await $('config').click()
  await $('advanced').locator('summary').click()
  assert(await $('continuous').isChecked())
  assert(await $('taskReview').isChecked())
  assert.equal(await $('prelocate').isChecked(), false)
  await $('taskReview').uncheck()
  await $('continuous').uncheck()
  await $('apply').click()
  assert.equal(await page.evaluate(() => window.applied.taskReview), false)
  assert(
    await page.evaluate(
      () => !window.applied.prelocate && !window.applied.continuous && window.applied.incremental,
    ),
  )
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

  // 3B + 3A-3: AX opt-in consent, scope revocation, and stable approval dock height (ZH & EN, bottom edge, long copy, mouse + keyboard confirm).
  await page.goto(url)
  await page.waitForSelector('body[data-ready=yes]')
  assert(await $('launchAx').isVisible())
  assert.equal(await $('launchAx').isChecked(), false)
  await $('launchAx').check()
  assert(await $('launchPrelocate').isHidden())
  assert.match(await $('launchDisclosure').innerText(), /DeepSeek/)
  assert.match(await $('launchDisclosure').innerText(), lang === 'en' ? /control names/ : /名称、父级上下文/)
  assert.match(await $('launchDisclosure').innerText(), lang === 'en' ? /Accessibility permission/ : /辅助功能权限/)
  await $('launchStart').click()
  await page.waitForSelector('body.desktop.ax-stable')
  const launchAxApplied = await page.evaluate(() => window.applied)
  assert.equal(launchAxApplied.axTree, true)
  assert.equal(launchAxApplied.incremental, false)
  assert.equal(launchAxApplied.continuous, false)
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

  // Settings scope/model/region changes revoke AX opt-in so consent is never inherited.
  await $('config').click()
  assert(await $('axTree').isVisible())
  assert.equal(await $('axTree').isChecked(), true)
  await $('crop').click()
  assert.equal(await $('axTree').isChecked(), false)
  await $('axTree').check()
  assert.equal(await $('incremental').isChecked(), false)
  assert.equal(await $('continuous').isChecked(), false)
  await $('fullScreen').click()
  assert.equal(await $('axTree').isChecked(), false)
  await $('axTree').check()
  await $('brain').selectOption('dual')
  assert(await $('axTree').isHidden())
  assert.equal(await $('axTree').isChecked(), false)
  await $('brain').selectOption('single')
  await $('axTree').check()
  await $('mode').selectOption('chat')
  assert.equal(await $('axTree').isChecked(), false)
  await $('axTree').check()
  assert.match(await $('axNote').innerText(), /127\.0\.0\.1:8080/)
  await $('apply').click()
  const chatAxApplied = await page.evaluate(() => window.applied)
  assert.equal(chatAxApplied.axTree, true)
  assert.equal(chatAxApplied.modelSlot, 'chat')
  assert.equal(chatAxApplied.incremental, false)
  assert.equal(chatAxApplied.continuous, false)

  // F6: Launch screen Guide only toggle, row visibility, bilingual copy and configure payload.
  await page.setViewportSize({ width: 1120, height: 820 })
  await page.goto(url)
  await page.waitForSelector('body[data-ready=yes]')
  assert(await $('launchGuideRow').isVisible())
  assert.equal((await $('launchGuideRow').innerText()).trim(), lang === 'en' ? 'Guide only' : '只标注，不操作')
  assert.equal(await $('launchGuide').isChecked(), false)
  assert(await $('launchAutoOrdinaryRow').isVisible())
  assert(await $('launchPrelocateRow').isVisible())
  const normalDisclosure = await $('launchDisclosure').innerText()
  const normalStart = await $('launchStart').innerText()
  assert.equal(
    normalStart.trim(),
    lang === 'en' ? 'Allow screenshots and desktop control' : '允许截图并开启桌面控制',
  )
  assert.equal(await page.locator('#launchStart svg').count(), 1)
  await $('launchPrelocate').check()
  await $('launchAutoOrdinary').check()
  await $('launchGuide').check()
  assert(await $('launchAutoOrdinaryRow').isHidden())
  assert.equal(await $('launchAutoOrdinary').isChecked(), false)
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
  assert(await $('launchAutoOrdinaryRow').isVisible())
  assert.equal(await $('launchAutoOrdinary').isChecked(), false)
  assert(await $('launchPrelocateRow').isVisible())
  assert.equal(await $('launchPrelocate').isChecked(), false)
  assert.equal(await $('launchDisclosure').innerText(), normalDisclosure)
  assert.equal(await $('launchStart').innerText(), normalStart)
  await $('brainDual').click()
  assert(await $('launchAutoOrdinaryRow').isHidden())
  assert(await $('launchPrelocateRow').isVisible())
  await $('launchGuide').check()
  assert(await $('launchAutoOrdinaryRow').isHidden())
  assert(await $('launchPrelocateRow').isHidden())
  await $('launchGuide').uncheck()
  assert(await $('launchAutoOrdinaryRow').isHidden())
  assert(await $('launchPrelocateRow').isVisible())
  await $('brainSingle').click()
  await $('launchGuide').check()
  await $('launchStart').click()
  await page.waitForSelector('body.desktop')
  const guideApplied = await page.evaluate(() => window.applied)
  assert.equal(guideApplied.guide, true)
  assert.equal(guideApplied.prelocate, false)
  assert.equal(guideApplied.autoOrdinary, false)
  assert.equal(guideApplied.taskReview, false)
  assert.match(await $('scope').innerText(), lang === 'en' ? /Guide only/ : /仅标注/)
  await $('leave').click()
  await page.setViewportSize({ width: 1120, height: 820 })
  assert(await $('launch').isVisible())
  assert.equal(await $('launchGuide').isChecked(), false)
  assert(await $('launchAutoOrdinaryRow').isVisible())
  assert(await $('launchPrelocateRow').isVisible())
  assert.equal(await $('launchStart').innerText(), normalStart)
  await $('launchStart').click()
  await page.waitForSelector('body.desktop')
  assert.equal(await page.evaluate(() => window.applied.guide), false)

  // Fresh launch with Guide only checked must not clobber a saved autoOrdinary preference.
  await page.evaluate(() => localStorage.setItem('autoOrdinary', 'on'))
  await page.goto(url + '&fresh')
  await page.waitForSelector('body[data-ready=yes]')
  assert.equal(await $('launchAutoOrdinary').isChecked(), true)
  await $('launchGuide').check()
  assert(await $('launchAutoOrdinaryRow').isHidden())
  await $('launchKey').fill('dummy-local-fixture')
  await $('launchStart').click()
  await page.waitForSelector('body.desktop')
  assert.equal(await page.evaluate(() => window.applied.guide), true)
  assert.equal(await page.evaluate(() => window.applied.autoOrdinary), false)
  assert.equal(await page.evaluate(() => localStorage.getItem('autoOrdinary')), 'on')
  await page.evaluate(() => localStorage.removeItem('autoOrdinary'))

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

  assert.deepEqual(errors, [])
  await page.close()
  console.log(lang, 'incremental speech consent, hints and canvas isolation OK')
}
