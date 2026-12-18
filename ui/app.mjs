import { installStudio } from './studio.mjs'
import { DEFAULT_OPENAI_MODEL, OPENAI_MODELS } from '../src/openai-models.mjs'
import { downloadPoster } from './poster-file.mjs'
import { en, t, localize, connectionMessage, probeMessage } from './language.mjs'
import { defaults, Session } from '../src/session.mjs'
import { showReport } from './activity.mjs'
import { icons } from './icons.mjs'
import { ink } from './ink.mjs'
import { anchors, bounds, canvasControls, perform, setupLab, cancelLab } from './lab.mjs'
import { createLaunch, preferredAutoOrdinary, preferredBrain, preferredTaskReview, dualDisclosure, axDisclosure, axSlotSupported } from './launch.mjs'
import { openMic, endMic, listMicrophones } from './media.mjs'

const $ = (id) => document.getElementById(id)
const field = $('prompt')
const native = window.sky
const practiceHint = $('hint').textContent
let caps = {},
  cfg = { ...defaults },
  phase = 'idle',
  reviewId,
  region = null,
  settingsOpen = false
const MIC_DEVICE_KEY = 'micDeviceId'
function readSavedMicDeviceId() {
  try {
    const value = localStorage.getItem(MIC_DEVICE_KEY)
    return typeof value === 'string' && value.trim() && value.trim() !== 'default' ? value.trim() : ''
  } catch {
    return ''
  }
}
function saveMicDeviceId(id) {
  try {
    if (id) localStorage.setItem(MIC_DEVICE_KEY, id)
    else localStorage.removeItem(MIC_DEVICE_KEY)
  } catch {}
}
let acting,
  micOn = false,
  micDeviceId = native ? readSavedMicDeviceId() : '',
  micListRun = 0,
  voiceReady = false,
  retryHint = '',
  compactVoice = false,
  axReservedHeight = 0,
  launch,
  desktopFromLaunch = false,
  probeVersion = 0,
  voiceState = 'idle',
  updateState = null,
  hideTimer,
  countdownTimer
const local = native
  ? null
  : new Session(
      {
        anchors,
        perform,
        cancel: cancelLab,
        exit: () => {
          endListening()
          $('ink').replaceChildren()
          field.blur()
        },
      },
      render,
    )

async function call(op, data) {
  if (native) {
    const result = await native.call(op, data)
    if (result?.error) throw Error(result.error)
    return result
  }
  switch (op) {
    case 'submit':
      return local.submit(data)
    case 'pause':
      local.takeOver()
      break
    case 'resume':
      return local.resume()
    case 'reset':
      local.forget()
      break
    case 'stop':
      local.stop()
      $('ink').replaceChildren()
      break
    case 'escape':
      local.escape()
      break
    case 'configure':
      local.forget()
      local.config = { ...data, desktop: false, mode: 'local' }
      configure(local.config)
      break
  }
}

function refresh() {
  const active = ['running', 'thinking', 'paused', 'review'].includes(phase)
  const demo = cfg.mode === 'local' && !cfg.desktop && !cfg.guide
  studio.enable(demo && !active)
  studio.setMic(!!native, micOn)
  $('runDemo').hidden = !demo
  $('runDemo').disabled = active || micOn
  $('connectLabel').hidden = !native || cfg.mode !== 'local'
  $('guideDesktop').hidden = !native || cfg.desktop
  $('setupVoice').hidden = !native || cfg.desktop || !!caps.voice
  $('hint').textContent = t(
    demo
      ? practiceHint
      : cfg.guide
        ? '只标注已开启。试试“圈出收藏按钮”。'
        : cfg.incremental && caps.voice
          ? cfg.continuous
            ? '试说“点击日落，然后点击收藏”。说后半句时，第一步就可以执行。'
            : '试说“点击日落”。蓝圈表示预览，说完才执行。'
          : '在这里试用语音或文字指令，操作仅作用于这张海报。',
  )
  $('home').disabled = active || micOn || $('mic').disabled
  $('pause').hidden = !cfg.desktop || !['running', 'thinking'].includes(phase)
  $('stop').hidden = !active
  $('submit').hidden = active && !field.value.trim()
  $('submit').disabled = !field.value.trim()
  $('mic').setAttribute('aria-pressed', String(micOn))
  // The recognizer can take seconds to load. Audio queues meanwhile, so say so.
  $('mic').setAttribute('aria-busy', String(micOn && !voiceReady))
  $('mic').title = t(micOn ? '断开语音' : '开始说话')
  $('mic').querySelector('i').hidden = micOn
  $('mic').querySelector('.wave').hidden = !micOn
  if (compactVoice) {
    $('voiceStage').textContent = t('正在规划…')
    $('voiceStage').hidden = !!field.value
  } else if (field.value) $('voiceStage').hidden = true
  field.placeholder = retryHint || t(
    micOn
      ? voiceReady
        ? '正在聆听…'
        : '正在准备语音…'
      : active
        ? '输入新的指令以调整…'
        : cfg.desktop && cfg.mode === 'local' && cfg.guide
          ? '试试“圈出 500,500 中心”'
          : native
            ? '说出或输入你想做的事…'
            : en
              ? 'Type a command…'
              : '输入你想做的事…',
  )
}

function render(state) {
  clearTimeout(hideTimer)
  clearInterval(countdownTimer)
  countdownTimer = null
  phase = state.phase
  // The first fresh desktop frame must mask the same panel bounds as the
  // draft. Reserve any previous report's height before replacing its DOM.
  if (
    state.compactVoice === true &&
    phase === 'thinking' &&
    cfg.desktop &&
    cfg.incremental &&
    !settingsOpen
  ) {
    if (!compactVoice) $('dock').style.minHeight = $('dock').offsetHeight + 'px'
    compactVoice = true
  } else if (compactVoice) clearVoiceHints()
  showReport(state.report)
  const review = phase === 'review'
  if (review || phase === 'error') clearVoiceHints()
  $('feedback').dataset.phase = phase
  $('feedback').hidden = compactVoice || !state.text
  if (state.text) {
    const prefix =
      (en
        ? {
            done: state.report?.requests.length ? 'Model reply  ·  ' : '',
            thinking: 'Observing  ·  ',
            review: 'Review  ·  ',
            running: 'Acting  ·  ',
          }
        : {
            done: state.report?.requests.length ? '模型回复  ·  ' : '',
            thinking: '正在观察  ·  ',
            review: '请确认  ·  ',
            running: '执行中  ·  ',
          })[phase] || ''
    $('status').textContent = prefix + t(state.text)
    $('status').title = state.text
  }
  const badge = $('approvedApp')
  badge.hidden = !state.approvedApp
  badge.textContent = state.approvedApp ? t('已允许连续输入') + ' · ' + state.approvedApp : ''
  badge.title = badge.textContent
  reviewId = state.id
  $('review').hidden = !review
  $('resume').hidden = phase !== 'paused'
  $('dismiss').hidden = review || ['paused', 'running', 'thinking'].includes(phase)
  if (review) {
    const ms = state.countdownMs > 0 ? state.countdownMs : 0
    const groupedLabel = state.kind === 'click' ? '确认点击并允许输入' : '允许连续输入'
    $('allow').textContent = t(state.messageReview ? '确认发送' : state.taskReview ? groupedLabel : ms ? '立即执行' : '确认执行')
    if (state.messageReview) {
      const { recipient, text } = state.messageReview
      $('why').textContent = t('收件人') + ' · ' + recipient + '\n' + text
    } else if (state.taskReview) {
      $('why').textContent = t('允许本条指令在当前应用连续输入文字和使用导航键。需复核的点击和提交将另行确认。')
    } else if (ms) {
      const deadline = performance.now() + ms
      const tick = () => {
        const left = Math.max(0.1, (deadline - performance.now()) / 1000).toFixed(1)
        $('why').textContent = en
          ? `Auto-approving in ${left} s — move pointer or press Esc to cancel.`
          : `${left} 秒后自动执行 — 移动鼠标或按 Esc 取消。`
      }
      tick()
      countdownTimer = setInterval(tick, 100)
    } else {
      $('why').textContent = t(state.review || '请检查执行目标和内容。')
    }
  }
  if (!state.report?.requests.length && ['done', 'idle'].includes(phase) && state.text?.length < 28)
    hideTimer = setTimeout(() => {
      if (!$('activity').open) $('feedback').hidden = true
    }, 5000)
  refresh()
}

function report(e) {
  render({ phase: 'error', text: e.message || String(e) })
}

function modeChoice(settings) {
  if (
    settings.mode === 'vision' &&
    ['alternate', 'deepseek', 'valen', 'anthropic', 'chat'].includes(settings.modelSlot)
  )
    return settings.modelSlot
  return settings.mode
}

function visionProfile(choice) {
  if (choice === 'vision') return caps
  if (['alternate', 'deepseek', 'valen', 'anthropic', 'chat'].includes(choice)) return caps[choice]
}

function refreshPreset() {
  $('fastVoice').hidden =
    $('incrementalBox').hidden ||
    $('brainBox').hidden ||
    ($('speed').value === 'fast' && $('incremental').checked)
}

function canRunSteps() {
  const model = visionProfile($('mode').value)
  return (
    !$('incrementalBox').hidden &&
    $('incremental').checked &&
    $('speed').value === 'fast' &&
    !!model &&
    !model.textOnly &&
    !$('instructions').value
  )
}

function canPrelocate() {
  return (
    $('mode').value === 'deepseek' &&
    $('continuous').checked &&
    $('target').value === 'desktop' &&
    !$('guide').checked &&
    ($('ocrBox').hidden || !$('localOcr').checked)
  )
}

function incrementalOptions(model, desktop) {
  const supported = !!model
  $('brainBox').hidden = !native || !supported || model.textOnly
  const verifying = !$('verifyGoalBox').hidden && $('verifyGoal').checked
  $('incrementalBox').hidden = !native || !supported || verifying
  $('continuousBox').hidden = !canRunSteps()
  if ($('continuousBox').hidden) $('continuous').checked = false
  // Sending an image before any speech needs fresh consent for this exact
  // configuration. Never inherit it from a preset or a prior settings draft.
  $('prelocateBox').hidden = !canPrelocate()
  $('prelocate').checked = false
  refreshPreset()
  $('speedLabel').textContent = t(supported ? '速度' : '鼠标速度')
  if ($('incrementalBox').hidden) {
    $('incremental').checked = false
    return
  }
  const data = t(!model?.textOnly ? '当前截图' : desktop ? '当前 OCR 文字和位置' : '当前画布控件和文字')
  const info = en
    ? `If enabled, the same model may receive stable transcript fragments and ${data} before you finish speaking. Extra API charges may apply.`
    : `开启后，可能在您说完前将稳定的转写片段和${data}发给同一模型，可能额外计费。`
  $('incrementalNote').textContent =
    info +
    ($('continuous').checked ? '' : t('提前拟定的操作须与最终指令一致，并按原有规则通过审批后才能执行。'))
}

function clearAxDockReservation() {
  axReservedHeight = 0
  document.body.classList.remove('ax-stable')
  $('dock').style.minHeight = ''
  $('feedback').style.maxHeight = ''
}

// Reserve enough height in the floating dock for review controls before the
// first AX capture so review/checking/running never resize or shift the panel.
function reserveAxDock() {
  if (!cfg.desktop || !cfg.axTree || settingsOpen) {
    clearAxDockReservation()
    return
  }
  const dock = $('dock')
  const feedback = $('feedback')
  const review = $('review')
  const status = $('status')
  const why = $('why')
  const dismiss = $('dismiss')
  const resume = $('resume')
  const activity = $('activity')
  const prev = {
    dockMin: dock.style.minHeight,
    fbMax: feedback.style.maxHeight,
    fbHidden: feedback.hidden,
    revHidden: review.hidden,
    dismissHidden: dismiss.hidden,
    resumeHidden: resume.hidden,
    activityHidden: activity.hidden,
    statusText: status.textContent,
    whyText: why.textContent,
  }
  dock.style.minHeight = ''
  feedback.style.maxHeight = ''
  feedback.hidden = false
  review.hidden = false
  dismiss.hidden = true
  resume.hidden = true
  activity.hidden = true
  status.textContent = en ? 'Review  ·  Click (500, 500)' : '请确认  ·  点击 (500, 500)'
  why.textContent = t('请检查执行目标和内容。')
  const fbHeight = Math.ceil(feedback.getBoundingClientRect().height)
  const dockHeight = Math.ceil(dock.getBoundingClientRect().height)
  feedback.hidden = prev.fbHidden
  review.hidden = prev.revHidden
  dismiss.hidden = prev.dismissHidden
  resume.hidden = prev.resumeHidden
  activity.hidden = prev.activityHidden
  status.textContent = prev.statusText
  why.textContent = prev.whyText
  axReservedHeight = dockHeight
  document.body.classList.add('ax-stable')
  dock.style.minHeight = dockHeight + 'px'
  feedback.style.maxHeight = fbHeight + 'px'
  if (native) call('layout', dockHeight)
}

function configure(settings) {
  if (!cfg.desktop && settings.desktop) desktopFromLaunch = !$('launch').hidden
  const leaving = cfg.desktop && !settings.desktop
  cfg = settings
  clearVoiceHints()
  clearAxDockReservation()
  document.body.classList.toggle('desktop', cfg.desktop)
  const choice = modeChoice(cfg)
  const model = visionProfile(choice)
  $('model').textContent = model?.model || t('本地模式')
  $('panelBrain').hidden = !model || model.textOnly
  $('panelBrain').textContent = t(cfg.brain === 'dual' ? '双脑' : '单脑')
  const canPanelTurbo = cfg.desktop && !!model && !model.textOnly && cfg.brain !== 'dual' && !cfg.guide
  $('panelTurbo').hidden = !canPanelTurbo
  $('panelTurbo').setAttribute('aria-pressed', String(canPanelTurbo && cfg.turbo === true))
  if (native && model && !model.textOnly) localStorage.setItem('brain', cfg.brain || 'single')
  $('model').title = $('model').textContent
  $('scope').textContent =
    (cfg.region ? t('工作区') + ' ' + cfg.region.width + '×' + cfg.region.height : t('主屏幕')) +
    '  ·  ' +
    $('model').textContent +
    (cfg.axTree ? '  ·  AX' : '') +
    (cfg.guide ? (en ? '  ·  Guide only' : '  ·  仅标注') : '')
  $('prompt').value = ''
  $('ink').replaceChildren()
  closeSettings()
  render({ phase: 'idle' })
  if (cfg.desktop && cfg.axTree) reserveAxDock()
  if (cfg.desktop || leaving) launch?.show(leaving && desktopFromLaunch && cfg.mode === 'local', 'desktop')
  if ($('launch').hidden) field.focus({ preventScroll: true })
}

function notice() {
  const desktop = $('target').value === 'desktop'
  const mode = $('mode').value
  const model = visionProfile(mode)
  const area = desktop ? (region ? (en ? 'the selection' : '所选区域') : t('整个主屏')) : t('练习画布')
  $('quickBox').hidden = !desktop
  $('voiceBox').hidden = !native
  $('micDeviceBox').hidden = !native
  $('voiceNote').hidden = $('voiceBox').hidden || (caps.voice && voiceState !== 'ready')
  $('ocrBox').hidden = !desktop || mode !== 'local'
  $('regionBox').hidden = !desktop
  $('fullScreen').hidden = !region
  $('regionLabel').textContent = region ? region.width + ' × ' + region.height : t('整个主屏')
  $('preferences').hidden = mode === 'local'
  $('verifyGoalBox').hidden = !native || !model?.textOnly || !caps.goalVerifier || $('guide').checked
  incrementalOptions(model, desktop)
  $('advancedMode').textContent = $('continuous').checked ? t('语音分步执行') : ''
  const dual = !$('brainBox').hidden && $('brain').value === 'dual'
  const slot = mode === 'vision' ? 'primary' : mode
  const canAx = !!caps.axTree?.supported && desktop && !dual && axSlotSupported(slot, model)
  $('axBox').hidden = !canAx
  if (!canAx) $('axTree').checked = false
  const axEnabled = canAx && $('axTree').checked
  if (axEnabled) {
    $('incremental').checked = false
    $('continuous').checked = false
    $('prelocate').checked = false
    incrementalOptions(model, desktop)
  }
  const axEndpoint = model
    ? ['deepseek', 'valen', 'anthropic', 'chat'].includes(mode)
      ? model.endpoint
      : caps.endpoint
    : ''
  $('axNote').textContent = canAx
    ? axDisclosure(caps, { modelName: model?.model, endpoint: axEndpoint, area })
    : ''
  $('autoOrdinaryBox').hidden = !desktop || !model || dual || $('guide').checked
  const autoOrdinary = !$('autoOrdinaryBox').hidden && $('autoOrdinary').checked
  $('turboBox').hidden = $('autoOrdinaryBox').hidden
  if ($('turboBox').hidden) $('turbo').checked = false
  const turbo = !$('turboBox').hidden && $('turbo').checked
  $('taskReviewBox').hidden = !desktop || !model || $('guide').checked
  const groupReview = !$('taskReviewBox').hidden && $('taskReview').checked
  const fastDual = dual && mode !== 'valen' && !!caps.fastDecider
  $('fastClicks').disabled = (dual && !fastDual) || $('continuous').checked
  if ($('fastClicks').disabled) $('fastClicks').checked = false
  $('fastBox').hidden = !desktop || $('guide').checked || $('fastClicks').disabled
  const parts = []
  if (dual && !$('guide').checked) parts.push(dualDisclosure(mode !== 'valen' && caps.fastDecider))
  if (desktop && $('continuous').checked && !$('guide').checked) parts.push(t('边说边执行，点击需确认。'))
  if (turbo) {
    parts.push(
      t('Turbo 全自动已开启（仅本次生效）：文字指令的点击、输入、拖拽、Enter 与发送消息将直接执行；仅高风险与受保护控件仍需确认。'),
    )
  } else if (autoOrdinary) {
    parts.push(t('文字指令的点击、输入和常规快捷键将自动执行；发送、Enter、拖拽、无障碍控件和高风险操作仍需确认。'))
  } else if (groupReview && !($('fastClicks').checked && fastDual))
    parts.push(
      $('fastClicks').checked && !dual
        ? en
          ? 'Typed tasks share typing approval in the same app and run ordinary clicks without prompting. Send, Enter and flagged actions still require review.'
          : '文字指令可在当前应用合并确认连续输入，普通单击免确认。发送、Enter 和高风险操作仍需确认。'
        : t('文字指令可合并确认连续输入。每次点击都需确认。'),
    )
  if (desktop && $('guide').checked) parts.push(t('只在屏幕上标注，不点击或输入。1 秒内双按 Esc 退出。'))
  else if (desktop)
    parts.push(
      en
        ? 'Move the mouse to take over. Press Esc twice in one second to exit desktop control.'
        : '将获得鼠标及键盘控制权。移动鼠标可接管，1 秒内双按 Esc 退出。',
    )
  if (model) {
    const endpoint = ['deepseek', 'valen', 'anthropic', 'chat'].includes(mode)
      ? model.endpoint
      : caps.endpoint
    const recipient =
      mode === 'deepseek'
        ? 'DeepSeek (' + endpoint + ')'
        : mode === 'anthropic'
          ? 'Anthropic (' + endpoint + ')'
          : mode === 'valen'
            ? 'Valen-Decision (' + endpoint + ')'
            : endpoint
    if (model.textOnly) {
      const data = desktop
        ? en
          ? 'text and positions from local OCR of ' + area + ' (requires Tesseract)'
          : '本机 Tesseract 从' + area + '提取的文字和位置'
        : en
          ? 'canvas controls and text'
          : '练习画布的控件与文字'
      parts.push(
        en
          ? 'Sends ' + data + ', instructions and recent actions to ' + endpoint + '. No images.'
          : '将' + data + '、指令和近期操作发给 ' + endpoint + '。不发送图片。',
      )
    } else {
      parts.push(
        en
          ? 'Each step sends a screenshot of ' +
              area +
              ', instructions and recent actions to ' +
              recipient +
              '. Speech is transcribed locally.'
          : '每轮会向 ' + recipient + ' 发送' + area + '的截图、指令和近期操作。语音在本机转写。',
      )
      if (axEnabled) parts.push(axDisclosure(caps, { modelName: model.model, endpoint: recipient, area }))
    }
    const verifier = !$('verifyGoalBox').hidden && $('verifyGoal').checked ? caps.goalVerifier : null
    if (verifier)
      parts.push(
        en
          ? 'When model verification is needed, ' + verifier.name + ' (' + verifier.endpoint + ') receives your goal and current ' +
            (desktop ? 'OCR text' : 'canvas state') + ' to check completion.'
          : '需要模型核验时，会将任务目标和当前' + (desktop ? 'OCR 文字' : '画布状态') +
            '发给 ' + verifier.name + '（' + verifier.endpoint + '）核对是否完成。',
      )
    if (endpoint?.startsWith('http:') || verifier?.endpoint.startsWith('http:'))
      parts.push(
        en
          ? 'Unencrypted HTTP. Only test non-sensitive data on a trusted network.'
          : '当前使用明文 HTTP，仅在可信网络测试非敏感内容。',
      )
  } else if (desktop) {
    parts.push(
      en
        ? 'Local mode works offline. Coordinates run from 0 to 1000. Try “mark 500,500 Center”.'
        : '本地模式不连接模型。坐标范围为 0 到 1000，例如“圈出 500,500 中心”。',
    )
  } else {
    parts.push(
      en
        ? 'Try “Use forest then change title to The Summit”. Local mode works offline.'
        : '可试试“换成松林，然后把标题改成 远山”。本地模式不连接模型。',
    )
  }
  if (mode === 'valen')
    parts.push(
      en
        ? 'No API key required on the default endpoint. High-risk clicks (send, delete, pay, credentials) always require approval.'
        : '默认免费接口无需 API 密钥。发送、删除、付款或凭据等高风险点击始终需要确认。',
    )
  if (mode === 'deepseek' || mode === 'anthropic' || (mode === 'chat' && !model?.local))
    parts.push(t('可能产生 API 费用。连接失败时不会切换到其他服务。'))
  if (mode === 'chat' && model?.local)
    parts.push(
      en
        ? 'Runs against your local server with no API key required.'
        : '连接本机本地模型服务，无需 API 密钥。',
    )
  if (!$('fastBox').hidden && $('fastClicks').checked && fastDual)
    parts.push(t('双脑判定低风险并核对位置后可直接单击。'))
  if (!$('fastBox').hidden && $('fastClicks').checked && !fastDual)
    parts.push(
      en
        ? 'Unreviewed clicks may submit or delete data. OCR clicks still require approval.'
        : '免确认点击可能意外提交或删除数据。按 OCR 文字点击仍需确认。',
    )
  if (!$('ocrBox').hidden && $('localOcr').checked)
    parts.push(
      en
        ? 'Tesseract reads a local screen capture to find one exact text match. Try “circle Save note”.'
        : '用 Tesseract 在本机截屏，按文字精确匹配唯一控件。例如“圈出 Save note”。',
    )
  if (model && desktop && $('quick').checked)
    parts.push(
      en
        ? 'Exact shortcuts such as “scroll down” run locally without a model call.'
        : '“向下滚动”等明确快捷指令由本机执行，不调用模型。',
    )
  if (desktop && region)
    parts.push(
      en
        ? 'Pointer targets stay in the selection. Keyboard input still goes to the focused window.'
        : '仅在选区内定位指针。键盘输入仍由焦点窗口接收。',
    )
  $('notice').textContent = parts.join(' ')
  $('apply').textContent =
    model && !model.textOnly
      ? desktop
        ? en
          ? 'Allow screenshots & control'
          : '允许截图并控制'
        : en
          ? 'Allow canvas screenshots'
          : '允许画布截图'
      : t(desktop ? '开启主屏控制' : mode === 'local' ? '应用' : '同意并启用')
  if (desktop && mode === 'local' && $('guide').checked) $('apply').textContent = t('启用桌面标注')
}

function showSettings(desktop = cfg.desktop) {
  launch?.stopCheck()
  if (settingsOpen) return closeSettings()
  call('pause')
  if (micOn || $('mic').disabled) call('mic', false)
  clearVoiceHints()
  clearAxDockReservation()
  settingsOpen = true
  $('launch').inert = true
  $('advanced').open = $('launch').hidden && !cfg.desktop
  $('settings').hidden = false
  $('target').value = desktop ? 'desktop' : 'lab'
  region = cfg.region ?? null
  $('mode').value = modeChoice(cfg)
  const profile = visionProfile($('mode').value)
  const vision = !!profile && !profile.textOnly
  $('brain').value = vision ? cfg.brain || 'single' : preferredBrain()
  $('speed').value = cfg.speed
  $('instructions').value = cfg.instructions ?? ''
  $('guide').checked = cfg.guide
  $('localOcr').checked = !!cfg.localOcr
  $('quick').checked = cfg.quick !== false
  $('modelHelp').hidden = !native || cfg.desktop
  $('settings').scrollTop = 0
  $('fastClicks').checked = cfg.fastClicks
  $('taskReview').checked = preferredTaskReview()
  const turbo = cfg.turbo === true && desktop === cfg.desktop
  $('turbo').checked = turbo
  $('autoOrdinary').checked = !turbo && (desktop === cfg.desktop ? cfg.autoOrdinary === true : preferredAutoOrdinary())
  $('verifyGoal').checked = cfg.verifyGoal === true
  $('incremental').checked = cfg.incremental === true && (vision || desktop === cfg.desktop)
  $('continuous').checked = cfg.continuous === true && vision
  $('axTree').checked = cfg.axTree === true && desktop === cfg.desktop
  notice()
  refreshMicDevices()
}
function closeSettings() {
  settingsOpen = false
  $('launch').inert = false
  resetProbe()
  $('modelHelp').open = false
  $('apiKey').value = ''
  $('connectionError').hidden = true
  $('settings').hidden = true
  if (cfg.desktop && cfg.axTree) reserveAxDock()
}
function submit(value) {
  if (!value.trim()) return
  retryHint = ''
  field.value = ''
  closeSettings()
  refresh()
  call('submit', value).catch(report)
}

function clearVoiceHints() {
  if (compactVoice) {
    compactVoice = false
    $('dock').style.minHeight = ''
  }
  $('voiceStage').hidden = true
  $('voiceStage').textContent = ''
  ink($('ink'), { name: 'clearPreview' })
}

function acceptsVoiceHints() {
  return micOn && cfg.incremental === true && !settingsOpen && phase !== 'review' && !studio.active
}

function endListening() {
  endMic()
  micOn = false
  voiceReady = false
  retryHint = ''
  clearVoiceHints()
  $('mic').disabled = false
  refresh()
}

async function refreshMicDevices() {
  if (!native) return
  const run = ++micListRun
  const devices = await listMicrophones()
  if (run !== micListRun) return
  const select = $('micDevice')
  const options = [new Option(t('系统默认'), '')]
  devices.forEach((device, index) => {
    options.push(new Option(device.label || `${t('麦克风')} ${index + 1}`, device.deviceId))
  })
  select.replaceChildren(...options)
  select.value = micDeviceId && devices.some((d) => d.deviceId === micDeviceId) ? micDeviceId : ''
}

function openSpeechSetup() {
  if (!settingsOpen) showSettings()
  $('voiceBox').scrollIntoView({ block: 'center' })
  if (!$('downloadVoice').hidden) $('downloadVoice').focus()
}

async function listen() {
  if (settingsOpen || !$('launch').hidden || $('mic').disabled) return
  if (!native) return report('浏览器练习页只接收文字。桌面版支持本地中英语音输入。')
  if (micOn) return call('mic', false)
  if (!caps.voice) {
    if (studio.active) studio.close()
    return openSpeechSetup()
  }
  $('mic').disabled = true
  $('home').disabled = true
  try {
    const inStudio = studio.active
    voiceReady = false
    const rate = await call('mic', inStudio ? 'studio' : true)
    if (settingsOpen || studio.active !== inStudio) return call('mic', false)
    if (
      rate &&
      (await openMic(rate, {
        deviceId: micDeviceId,
        onFallback() {
          micDeviceId = ''
          saveMicDeviceId('')
          $('micDevice').value = ''
        },
      }))
    ) {
      if (settingsOpen || studio.active !== inStudio) {
        endMic()
        return call('mic', false)
      }
      micOn = true
      refreshMicDevices()
      if (inStudio) studio.status(t(voiceReady ? '正在聆听…' : '正在准备语音…'))
      refresh()
    }
  } catch (e) {
    await call('mic', false)
    const message = e.name === 'NotAllowedError' ? '请允许使用麦克风并重试' : e.message
    if (studio.active) studio.status(t(message))
    else report(message)
  } finally {
    $('mic').disabled = false
    refresh()
  }
}

async function reply({ id, op, value }) {
  try {
    let result
    if (op === 'bounds') result = bounds()
    else if (op === 'controls') result = canvasControls()
    else if (op === 'perform') {
      acting = new AbortController()
      await perform(value.action, value, acting.signal)
    }
    native.reply(id, result)
  } catch (e) {
    native.reply(id, { error: e.message })
  }
}

function event(op, data) {
  switch (op) {
    case 'state':
      render(data)
      break
    case 'configured':
      configure(data)
      break
    case 'error':
      if (studio.active) studio.status(t(data))
      else report(data)
      break
    case 'request':
      reply(data)
      break
    case 'cancel':
      clearVoiceHints()
      acting?.abort()
      cancelLab()
      break
    case 'endMic':
      launch?.stopCheck()
      launch?.stopPhrase()
      endListening()
      break
    case 'voiceProgress':
      if (voiceState === 'loading') $('launchVoiceState').textContent = $('voiceNote').textContent = t('已下载') + ' ' + data
      break
    case 'voiceReady':
      voiceReady = true
      if (studio.active && micOn) studio.status(t('正在聆听…'))
      refresh()
      break
    case 'voiceTest':
      launch?.phraseTranscript(data)
      break
    case 'studioTranscript':
      if (studio.active && micOn) {
        if (data.final) studio.submit(data.text)
        else studio.status(data.text)
      }
      break
    case 'transcript':
      if (data.final) clearVoiceHints()
      if (micOn) {
        retryHint = data.final && data.hint && data.text ? t(data.text) : ''
        if (data.final) refresh()
        else field.placeholder = data.text
      }
      break
    case 'voiceStage': {
      if (compactVoice && !['following', 'revising', 'checking'].includes(data)) {
        $('voiceStage').textContent = t('正在规划…')
        break
      }
      const stage = {
        preparing: '正在定位…',
        located: '已找到目标',
        planning: '正在规划…',
        following: '等待后半句',
        revising: '已更新指令',
        checking: '核对结果',
      }[data]
      $('voiceStage').hidden = !acceptsVoiceHints() || !!field.value || !stage
      $('voiceStage').textContent = t(stage) || ''
      break
    }
    case 'voicePreview': {
      const layer = $('ink')
      if (data?.name === 'clearPreview') ink(layer, data)
      else if (!cfg.desktop && acceptsVoiceHints() && data?.name === 'mark' && data.preview === true) {
        ink(layer, { name: 'clearPreview' })
        // ink evicts the oldest annotation at capacity. A preview must never do that.
        if (layer.childElementCount < 32) ink(layer, data)
      }
      break
    }
    case 'voiceToggle':
      if (native && $('launch').hidden && !$('mic').disabled) {
        if (settingsOpen) closeSettings()
        listen()
      }
      break
    case 'updateStatus':
      refreshUpdate(data)
      break
  }
}

localize()
icons()
const studio = installStudio({
  onChange() {
    if (micOn || $('mic').disabled) {
      endListening()
      if (native) call('mic', false).catch(report)
    }
  },
})
$('studioMic').onclick = listen
$('studioExport').onclick = () => {
  if (studio.active) downloadPoster(studio.poster)
}
if (native) {
  document.body.classList.add('native', 'starting')
  document.querySelector('.traffic').hidden = false
  native.listen(event)
  caps = await call('boot')
  updateState = caps.updater || null
  const formatKey = (key) =>
    caps.platform === 'darwin'
      ? key.replaceAll('Alt+', '⌥ + ').replaceAll('Control+', '⌃ + ')
      : key.replaceAll('+', ' + ')
  const hints = []
  if (caps.hotkey) hints.push(formatKey(caps.hotkey) + (en ? ' to toggle' : ' 唤出/收起'))
  if (caps.voiceHotkey) {
    hints.push(formatKey(caps.voiceHotkey) + (en ? ' to speak' : ' 一键语音'))
    $('mic').title = t('开始说话') + ' (' + formatKey(caps.voiceHotkey) + ')'
  }
  hints.push(en ? 'Double Esc to exit' : '双按 Esc 退出')
  $('help').textContent = hints.join('   ·   ')
  new ResizeObserver(() => {
    if (cfg.desktop) {
      const h = axReservedHeight && !settingsOpen ? Math.max(axReservedHeight, $('dock').offsetHeight) : $('dock').offsetHeight
      call('layout', h)
    }
  }).observe($('dock'))
  new ResizeObserver(() => {
    if (document.body.classList.contains('standby'))
      call('layout', document.querySelector('.launchPane').offsetHeight + document.querySelector('header').offsetHeight + 2)
  }).observe(document.querySelector('.launchContent'))
} else {
  $('computer').hidden = true
  $('mic').hidden = true
  $('target').disabled = true
}
document.addEventListener('keydown', (e) => {
  // Let the Moon Beat dialog handle its own Escape, Return and mic controls.
  if (
    (!$('launch').hidden && !settingsOpen) ||
    e.defaultPrevented ||
    e.repeat ||
    e.isComposing ||
    studio.active
  )
    return
  const inPrompt = document.activeElement === field || document.activeElement === document.body
  const primary = caps.platform === 'darwin' ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (native && primary && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'd') {
    if (settingsOpen || (!inPrompt && document.activeElement !== $('mic')) || $('mic').disabled) return
    e.preventDefault()
    const wasMic = micOn
    listen()
    if (wasMic) field.focus({ preventScroll: true })
    return
  }
  if (e.key === 'Escape') {
    if (settingsOpen) {
      e.preventDefault()
      closeSettings()
      return
    }
    // The desktop driver owns the emergency stop, even while the panel has focus.
    if (cfg.desktop) return
    e.preventDefault()
    if (document.activeElement === field && field.value.length) {
      field.value = ''
      refresh()
    } else call('escape').catch(report)
    return
  }
  if (
    e.key === 'Enter' &&
    !e.shiftKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !settingsOpen &&
    !field.value.trim() &&
    inPrompt
  ) {
    if (phase === 'paused') {
      e.preventDefault()
      call('resume').catch(report)
    } else if (phase === 'review' && reviewId != null && document.activeElement === field) {
      e.preventDefault()
      call('review', { id: reviewId, accept: true }).catch(report)
    }
  }
})

function resetProbe() {
  probeVersion++
  $('testResult').hidden = true
  $('testResult').textContent = ''
}

function refreshVoice() {
  launch?.refresh(caps, voiceState)
  const busy = voiceState === 'loading'
  $('voiceLabel').textContent = caps.voice
    ? en
      ? 'Offline speech · Ready'
      : '离线语音 · 已就绪'
    : t('离线语音')
  $('downloadVoice').hidden = caps.voice || !caps.canInstallVoice
  $('downloadVoice').disabled = busy
  $('downloadVoice').textContent = t(voiceState === 'failed' ? '重新下载' : '下载语音包')
  const note = $('voiceNote')
  note.dataset.error = voiceState === 'failed' ? 'yes' : 'no'
  note.hidden = $('voiceBox').hidden || (caps.voice && voiceState !== 'ready')
  if (caps.voice) note.textContent = t('关闭设置，点击麦克风开始说话。再次点击波形可停止收音。')
  else if (busy) note.textContent = t('正在下载并校验语音包…')
  else if (voiceState === 'failed') note.textContent = t('下载失败，请检查网络或镜像后重试')
  else if (!caps.canInstallVoice) note.textContent = t('请检查语音包路径')
  else
    note.textContent = en
      ? 'Download 134 MB from GitHub to recognize Mandarin and English locally. Typing works without it.'
      : '从 GitHub 下载 134 MB，在本机识别中文和英语。只打字可跳过。'
}

function refreshModels() {
  const primary = $('mode').querySelector('[value=vision]')
  $('mode').querySelector('[value=alternate]')?.remove()
  primary.disabled = !caps.vision
  if (!native) return
  const label = (profile) => (profile.textOnly ? 'OCR · ' : en ? 'Vision · ' : '视觉 · ') + profile.model
  primary.textContent = caps.vision ? label(caps) : t('视觉模型')
  if (caps.vision && caps.alternate) primary.after(new Option(label(caps.alternate), 'alternate'))
  for (const provider of ['valen', 'anthropic', 'chat', 'deepseek']) {
    const option = $('mode').querySelector('[value=' + provider + ']')
    option.hidden = option.disabled = !caps[provider]
    if (caps[provider])
      option.textContent =
        provider === 'valen'
          ? 'Valen · ' +
            caps.valen.model +
            (caps.valen.endpoint === 'https://api.valen-team.workers.dev'
              ? en
                ? ' (Free)'
                : '（免费）'
              : '')
          : provider === 'anthropic'
            ? 'Claude · ' + caps.anthropic.model
            : provider === 'chat'
              ? (caps.chat.local ? (en ? 'Local · ' : '本地 · ') : 'Chat · ') + caps.chat.model
              : t('DeepSeek 视觉') + ' · ' + caps.deepseek.model
  }
  const { source, canPersist, unreadable } = caps.connection
  $('unlockConnection').hidden = source !== 'locked'
  $('modelStatus').textContent =
    source === 'locked'
      ? en
        ? 'Locked'
        : '已锁定'
      : unreadable
        ? en
          ? 'Key unavailable'
          : '密钥不可用'
        : source === 'saved'
          ? en
            ? 'Encrypted'
            : '已加密'
          : source === 'session'
            ? en
              ? 'This session'
              : '仅本次'
            : caps.vision || caps.deepseek || caps.anthropic || caps.chat
              ? en
                ? 'From environment'
                : '来自环境配置'
              : en
                ? 'Optional'
                : '可选'
  $('persist').checked = false
  $('persist').disabled = !canPersist
  $('clearConnection').hidden = source === 'default' && !unreadable
  $('modelSetup').textContent = canPersist
    ? en
      ? 'Unless remembered, the key lasts until you quit. Applying replaces any saved connection.'
      : '默认仅本次运行有效。应用新连接会替换原有保存记录。'
    : en
      ? 'No secure storage available. Keys last until you quit. Applying replaces any saved connection.'
      : '系统加密存储不可用，密钥仅本次有效。应用新连接会替换原有保存记录。'
  if (caps.platform === 'darwin')
    $('modelSetup').textContent += en
      ? ' Saving or unlocking may ask for Keychain access.'
      : '保存或解锁时，系统可能会请求访问钥匙串。'
  refreshVoice()
  refreshUpdate()
}

function refreshUpdate(next = updateState) {
  updateState = next
  const box = $('updateBox')
  const autoBox = $('autoUpdateBox')
  const note = $('updateNote')
  const badge = $('updateBadge')
  if (!native || !next) {
    box.hidden = autoBox.hidden = note.hidden = badge.hidden = true
    return
  }
  box.hidden = autoBox.hidden = false
  $('autoUpdate').checked = next.autoCheck !== false
  $('updateLabel').textContent = (en ? 'Updates · v' : '软件更新 · v') + next.currentVersion
  const busy = next.phase === 'checking' || next.phase === 'downloading'
  $('checkUpdate').disabled = busy
  $('checkUpdate').textContent = t(next.phase === 'checking' ? '正在检查…' : '检查更新')
  const actionable = next.phase === 'ready' || next.phase === 'available'
  $('applyUpdate').hidden = !actionable
  $('applyUpdate').textContent = t(next.phase === 'ready' ? '重启并更新' : '查看新版本')
  badge.hidden = !actionable || cfg.desktop
  badge.textContent =
    next.phase === 'ready'
      ? (en ? 'Update v' : '更新 v') + next.latestVersion
      : (en ? 'New v' : '新版本 v') + next.latestVersion
  note.dataset.error = next.phase === 'error' ? 'yes' : 'no'
  if (next.phase === 'downloading') {
    const pct = Number.isFinite(next.progress) ? ` (${next.progress}%)` : ''
    note.textContent = (en ? `Downloading v${next.latestVersion} and verifying SHA-256…` : `正在下载并校验 v${next.latestVersion}…`) + pct
    note.hidden = false
  } else if (next.phase === 'ready') {
    note.textContent = en
      ? `v${next.latestVersion} verified and ready. Restart to finish updating.`
      : `v${next.latestVersion} 已校验就绪，点击「重启并更新」完成安装。`
    note.hidden = false
  } else if (next.phase === 'available') {
    note.textContent = en
      ? `v${next.latestVersion} is available on GitHub Releases.`
      : `发现新版本 v${next.latestVersion}，可前往发布页下载更新。`
    note.hidden = false
  } else if (next.phase === 'up-to-date') {
    note.textContent = t('当前已是最新版本')
    note.hidden = false
  } else if (next.phase === 'error') {
    note.textContent = t(next.error || '检查或下载更新失败，请稍后重试')
    note.hidden = false
  } else {
    note.hidden = true
  }
}
if (native) {
  launch = createLaunch({
    call,
    micDevice: () => micDeviceId,
    connected(next) {
      caps = next
      refreshModels()
    },
    settings(slot, brain, provider) {
      if (settingsOpen) return closeSettings()
      showSettings(true)
      $('brain').value = brain
      if (slot) {
        $('mode').value = slot === 'primary' ? 'vision' : slot
        changeRoute()
        $('brain').focus()
      } else {
        $('modelHelp').open = true
        if (provider) {
          $('provider').value = provider
          $('provider').onchange()
          $({ deepseek: 'apiKey', openai: 'openaiModel', proxy: 'baseUrl' }[provider]).focus()
        } else {
          $('provider').focus()
        }
      }
    },
    practice(demo) {
      // The first local command can arrive before ResizeObserver delivers the new layout.
      const points = anchors()
      if (points) call('anchors', points).catch(report)
      field.focus({ preventScroll: true })
      if (demo) $('runDemo').click()
    },
  })
  $('home').onclick = async () => {
    if (settingsOpen) closeSettings()
    if (cfg.mode !== 'local' || cfg.guide) await call('configure', { ...defaults })
    launch.show(true)
  }
}
refreshModels()
if (native) {
  launch.show(!caps.settings.desktop, caps.standby ? 'compact' : 'welcome')
  if (caps.settings.mode !== 'local' || caps.settings.desktop) configure(caps.settings)
  $('openaiModel').prepend(
    ...OPENAI_MODELS.map((id) => new Option(id === DEFAULT_OPENAI_MODEL ? id + ' · ' + t('推荐') : id, id)),
  )
  function showModelInput() {
    const openai = $('provider').value === 'openai'
    const preset = openai && !!$('openaiModel').value
    $('modelIdLabel').hidden = $('modelId').hidden = $('modelId').disabled = preset
  }
  $('openaiModel').onchange = showModelInput
  function updateProtocol() {
    const provider = $('provider').value
    const custom = provider === 'proxy'
    const customChat = custom && $('apiProtocol').value === 'chat'
    const localChat = provider === 'ollama' || provider === 'lmstudio'
    $('secondLabel').hidden =
      $('secondModel').hidden =
      $('secondModel').disabled =
        !(provider === 'openai' || (custom && !customChat))
    const imageTest = provider === 'openai' || provider === 'deepseek' || customChat
    $('testNote').textContent = imageTest
      ? t('测试只发送内置图片和固定短文本，可能产生 API 费用。')
      : localChat
        ? t('请使用本机地址或内网 IP。测试会发送固定短文本和已填写的密钥。HTTP 为明文传输。')
        : t('测试会给主模型发送固定短文本，不含画面或声音。可能产生费用。')
    if (custom) $('testNote').textContent += ' ' + t('请先核对服务地址，测试会将密钥发给该服务。HTTP 为明文传输。')
    if (provider === 'deepseek') $('testNote').textContent += ' ' + t('应用连接后，请先确认画面共享范围。')
  }
  $('apiProtocol').onchange = updateProtocol
  $('createProviderKey').onclick = () => call('openApiKeys', $('provider').value).catch(report)
  $('provider').onchange = () => {
    const provider = $('provider').value
    const openai = provider === 'openai'
    resetProbe()
    $('connectionError').hidden = true
    const localChat = provider === 'ollama' || provider === 'lmstudio'
    const custom = provider === 'proxy'
    const needsBase = custom || localChat
    const fixedModel = provider === 'deepseek' ? 'deepseek-flash' : null
    const defaultModels = {
      anthropic: 'claude-sonnet-4-5',
      openrouter: 'anthropic/claude-sonnet-4.5',
      ollama: 'qwen2.5vl',
      lmstudio: 'qwen2.5-vl-7b-instruct',
    }
    const defaultUrls = {
      ollama: 'http://127.0.0.1:11434/v1',
      lmstudio: 'http://127.0.0.1:1234/v1',
    }
    $('baseLabel').hidden = $('baseUrl').hidden = $('baseUrl').disabled = !needsBase
    $('baseUrl').required = needsBase
    $('baseUrl').value = defaultUrls[provider] || ''
    $('protocolLabel').hidden = $('apiProtocol').hidden = $('apiProtocol').disabled = !custom
    $('apiProtocol').value = 'responses'
    $('openaiModelLabel').hidden = $('openaiModel').hidden = $('openaiModel').disabled = !openai
    $('openaiModel').value = DEFAULT_OPENAI_MODEL
    $('modelId').value = fixedModel || defaultModels[provider] || ''
    $('modelId').readOnly = !!fixedModel
    showModelInput()
    $('secondModel').value = $('apiKey').value = ''
    $('apiKey').required = !localChat
    $('apiKey').placeholder = openai ? 'sk-…' : localChat ? t('可选（本机或内网无需密钥）') : t('输入新密钥')
    const officialVision = openai || provider === 'deepseek'
    $('providerKeyHelp').hidden = !officialVision
    if (officialVision) {
      $('apiKey').setAttribute('aria-describedby', 'providerKeyHint')
      $('providerKeyHint').textContent = t(
        openai
          ? '粘贴 OpenAI Platform 上创建的密钥本身（通常以 sk- 开头）。'
          : '粘贴 DeepSeek 开放平台创建的 API 密钥。',
      )
      $('createProviderKey').textContent = t(openai ? '创建 OpenAI API 密钥' : '创建 DeepSeek API 密钥')
    } else {
      $('apiKey').removeAttribute('aria-describedby')
    }
    updateProtocol()
  }
  $('provider').onchange()
  $('providerForm').oninput = () => {
    $('prelocate').checked = $('axTree').checked = false
    resetProbe()
    $('connectionError').hidden = true
  }
  $('baseUrl').oninput = () => {
    $('apiKey').value = ''
  }
  $('modelHelp').ontoggle = () => {
    if (!$('modelHelp').open) {
      $('apiKey').value = ''
      resetProbe()
    }
  }
  function draft() {
    return {
      provider: $('provider').value,
      baseUrl: $('baseUrl').value,
      protocol: $('apiProtocol').value,
      token: $('apiKey').value,
      model: $('modelId').disabled ? $('openaiModel').value : $('modelId').value,
      alternate: $('secondModel').value,
    }
  }
  function lockConnection(disabled) {
    for (const id of ['unlockConnection', 'saveConnection', 'clearConnection', 'testConnection'])
      $(id).disabled = disabled
  }
  async function updateConnection(op) {
    lockConnection(true)
    const version = ++probeVersion
    $('connectionError').hidden = true
    const desktop = $('target').value === 'desktop'
    const selection = region
    const brain = $('brain').value
    try {
      if (op === 'testConnection') {
        const result = $('testResult')
        result.dataset.error = 'no'
        result.hidden = false
        result.textContent = t('正在测试连接…')
        result.scrollIntoView({ block: 'nearest' })
        const input = draft()
        const code = await call(op, input)
        if (version !== probeVersion) return
        result.dataset.error = code === 'text' || code === 'vision' ? 'no' : 'yes'
        result.textContent = probeMessage(code, input.provider)
        result.scrollIntoView({ block: 'nearest' })
        return
      }
      caps =
        op !== 'saveConnection'
          ? await call(op)
          : await call('saveConnection', { ...draft(), persist: $('persist').checked })
      $('providerForm').reset()
      $('provider').onchange()
      refreshModels()
      // Connection swaps return their new state in the same reply. A separate
      // configured event may race the reply and close this model picker.
      configure(caps.settings)
      showSettings(desktop)
      region = selection
      $('brain').value = brain
      // A saved connection exposes one provider only. Keep the session local until explicit consent.
      $('mode').value =
        op === 'clearConnection' ? 'local' : modeChoice({ mode: 'vision', modelSlot: caps.defaultVisionSlot })
      changeRoute()
      $('mode').focus()
    } catch (e) {
      if (version !== probeVersion) return
      resetProbe()
      $('connectionError').hidden = false
      $('connectionError').textContent = connectionMessage(e.message)
      $('connectionError').scrollIntoView({ block: 'nearest' })
    } finally {
      if (op !== 'testConnection') $('apiKey').value = ''
      lockConnection(false)
    }
  }
  $('providerForm').onsubmit = (e) => {
    e.preventDefault()
    if (!$('saveConnection').disabled) updateConnection('saveConnection')
  }
  $('testConnection').onclick = () => {
    if ($('providerForm').reportValidity()) updateConnection('testConnection')
  }
  $('clearConnection').onclick = () => updateConnection('clearConnection')
  $('unlockConnection').onclick = () => updateConnection('unlockConnection')
  $('doctorBox').hidden = false
  async function loadDoctor() {
    const list = $('doctorList')
    list.textContent = t('正在检查环境…')
    try {
      const data = await call('doctor')
      list.replaceChildren()
      for (const item of data.checks) {
        const entry = document.createElement('div')
        entry.className = 'doctorItem'
        if (item.id) entry.dataset.check = item.id
        const row = document.createElement('div')
        row.className = 'doctorRow'
        const left = document.createElement('span')
        const dot = item.status === 'ok' ? '● ' : item.status === 'warn' ? '◐ ' : '○ '
        left.textContent = dot + item.label + ': ' + item.detail
        row.append(left)
        if (item.status !== 'ok' && item.settingsUrl) {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = 'outline'
          btn.textContent = t('打开系统设置')
          btn.onclick = () => call('openSettings', item.settingsUrl).catch(report)
          row.append(btn)
        }
        entry.append(row)
        const fix = typeof item.fix === 'string' ? item.fix.trim() : ''
        if (item.status !== 'ok' && fix) {
          const hint = document.createElement('div')
          hint.className = 'doctorFix'
          hint.textContent = fix
          entry.append(hint)
        }
        list.append(entry)
      }
    } catch (e) {
      list.textContent = e.message || String(e)
    }
  }
  $('doctorBox').ontoggle = () => {
    if ($('doctorBox').open) loadDoctor()
  }
  $('refreshDoctor').onclick = loadDoctor
  $('checkUpdate').onclick = () => {
    call('checkUpdate').then(refreshUpdate).catch(report)
  }
  $('applyUpdate').onclick = () => {
    call('applyUpdate').then(refreshUpdate).catch(report)
  }
  $('autoUpdate').onchange = () => {
    call('setAutoUpdate', $('autoUpdate').checked).then(refreshUpdate).catch(report)
  }
  $('updateBadge').onclick = () => {
    if (!settingsOpen) showSettings()
    $('updateBox').scrollIntoView({ block: 'center' })
    if (!$('applyUpdate').hidden) $('applyUpdate').focus()
  }
  $('setupVoice').onclick = openSpeechSetup
  $('micDevice').onchange = () => {
    micDeviceId = $('micDevice').value
    saveMicDeviceId(micDeviceId)
  }
  $('advanced').ontoggle = () => {
    if ($('advanced').open) refreshMicDevices()
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', refreshMicDevices)
  refreshMicDevices()
  $('launchVoice').onclick = $('downloadVoice').onclick = async () => {
    voiceState = 'loading'
    refreshVoice()
    $('voiceNote').scrollIntoView({ block: 'nearest' })
    try {
      const info = await call('installVoice')
      caps.voice = info.voice
      voiceState = info.voice ? 'ready' : 'failed'
    } catch {
      voiceState = 'failed'
    } finally {
      refreshVoice()
      refresh()
      if (settingsOpen && !$('voiceNote').hidden) $('voiceNote').scrollIntoView({ block: 'nearest' })
    }
  }
}
setupLab(
  () => {
    if (['running', 'thinking'].includes(phase)) call('pause')
  },
  (a) => {
    if (native && a) call('anchors', a)
  },
)
$('compose').onsubmit = (e) => {
  e.preventDefault()
  submit(field.value)
}
field.oninput = refresh
$('apply').onclick = async () => {
  $('apply').disabled = true
  try {
    const choice = $('mode').value
    const verifyGoal = !$('verifyGoalBox').hidden && $('verifyGoal').checked
    const axTree = !$('axBox').hidden && $('axTree').checked
    const continuous = !axTree && !verifyGoal && canRunSteps() && $('continuous').checked
    await call('configure', {
      region,
      localOcr: !$('ocrBox').hidden && $('localOcr').checked,
      quick: $('quick').checked,
      desktop: $('target').value === 'desktop',
      mode: visionProfile(choice) ? 'vision' : choice,
      modelSlot: ['alternate', 'deepseek', 'valen', 'anthropic', 'chat'].includes(choice)
        ? choice
        : 'primary',
      brain: $('brainBox').hidden ? 'single' : $('brain').value,
      speed: $('speed').value,
      instructions: $('instructions').value,
      guide: $('guide').checked,
      fastClicks: !$('fastBox').hidden && $('fastClicks').checked,
      taskReview: !$('taskReviewBox').hidden && $('taskReview').checked,
      autoOrdinary: !$('autoOrdinaryBox').hidden && !$('turbo').checked && $('autoOrdinary').checked,
      turbo: !$('turboBox').hidden && $('turbo').checked,
      axTree,
      continuous,
      prelocate: !axTree && continuous && canPrelocate() && $('prelocate').checked,
      ...(continuous && { countdown: false }),
      verifyGoal,
      incremental: !axTree && !verifyGoal && !$('incrementalBox').hidden && $('incremental').checked,
    })
    if (!$('taskReviewBox').hidden)
      localStorage.setItem('groupKeyboardApproval', $('taskReview').checked ? 'on' : 'off')
    if (!$('autoOrdinaryBox').hidden && !$('turbo').checked)
      localStorage.setItem('autoOrdinary', $('autoOrdinary').checked ? 'on' : 'off')
    if (!$('launch').hidden && !cfg.desktop) launch.show(false)
  } catch (e) {
    closeSettings()
    if ($('launch').hidden) report(e)
    else {
      $('launchError').textContent = t(e.message)
      $('launchError').hidden = false
      $('launchError').scrollIntoView({ block: 'nearest' })
    }
  } finally {
    $('apply').disabled = false
  }
}

function changeRoute() {
  const model = visionProfile($('mode').value)
  const vision = !!model && !model.textOnly
  if (vision) $('speed').value = 'fast'
  $('incremental').checked = $('continuous').checked = vision
  $('axTree').checked = false
  notice()
}

$('fastVoice').onclick = () => {
  if ($('fastVoice').hidden) return
  $('speed').value = 'fast'
  $('incremental').checked = true
  $('axTree').checked = false
  notice()
  $('incremental').focus({ preventScroll: true })
  $('incrementalBox').scrollIntoView({ block: 'nearest' })
}
$('axTree').onchange = () => {
  if ($('axTree').checked) {
    $('incremental').checked = false
    $('continuous').checked = false
    $('prelocate').checked = false
  }
  notice()
}
for (const id of ['incremental', 'continuous']) {
  $(id).onchange = () => {
    if ($(id).checked) $('axTree').checked = false
    notice()
  }
}
$('speed').onchange = notice
function changeScope() {
  if (visionProfile($('mode').value)?.textOnly) $('incremental').checked = false
  $('axTree').checked = false
  notice()
}
$('mode').onchange = changeRoute
for (const id of ['target', 'localOcr']) $(id).onchange = changeScope
$('brain').onchange = () => {
  $('axTree').checked = false
  notice()
}
for (const id of ['fastClicks', 'taskReview', 'verifyGoal', 'quick']) $(id).onchange = notice
$('autoOrdinary').onchange = () => {
  if ($('autoOrdinary').checked) $('turbo').checked = false
  notice()
}
$('turbo').onchange = () => {
  if ($('turbo').checked) $('autoOrdinary').checked = false
  notice()
}
$('instructions').oninput = notice
$('guide').onchange = () => {
  $('continuous').checked = false
  $('axTree').checked = false
  notice()
}
for (const id of ['config', 'more']) $(id).onclick = () => showSettings()
$('connection').onclick = () => {
  if (!native || cfg.desktop) return showSettings()
  if (!settingsOpen) showSettings()
  $('modelHelp').open = true
  const control = $('unlockConnection').hidden ? $('provider') : $('unlockConnection')
  control.focus()
  $('modelHelp').scrollIntoView({ block: 'nearest' })
}
$('guideDesktop').onclick = () => {
  if (!native || cfg.desktop) return
  if (!settingsOpen) showSettings(true)
  $('target').value = 'desktop'
  $('mode').value = 'local'
  $('guide').checked = true
  $('localOcr').checked = $('fastClicks').checked = false
  $('modelHelp').open = false
  $('advanced').open = true
  notice()
  $('guide').focus()
  $('apply').scrollIntoView({ block: 'nearest' })
}
$('runDemo').onclick = () => {
  if ($('runDemo').hidden || $('runDemo').disabled || cfg.desktop || cfg.mode !== 'local') return
  closeSettings()
  const sunset = document.querySelector('.poster').dataset.theme !== 'dusk'
  const theme = t(sunset ? '把配色换成日落' : '把配色换成森林')
  const title = t(sunset ? '把标题改成 Golden Hour' : '把标题改成 Pine Trails')
  const prompt = [theme, title, t('圈出收藏按钮')].join(en ? ' then ' : '，然后')
  // Use the ordinary local planner and practice cursor. Leave any draft in the input intact.
  call('submit', prompt).catch(report)
}
$('computer').onclick = () => showSettings(true)
$('crop').onclick = async () => {
  $('crop').disabled = true
  try {
    const selected = await call('selectRegion', en ? 'en' : 'zh')
    if (selected) {
      region = selected
      changeScope()
    }
  } catch (e) {
    report(e)
  } finally {
    $('crop').disabled = false
  }
}
$('fullScreen').onclick = () => {
  region = null
  changeScope()
}
$('closeSettings').onclick = closeSettings
$('forget').onclick = () => {
  closeSettings()
  call('reset')
}
$('dismiss').onclick = () => {
  $('feedback').hidden = true
}
$('allow').onclick = () => call('review', { id: reviewId, accept: true })
$('deny').onclick = () => call('review', { id: reviewId, accept: false })
$('pause').onclick = () => call('pause')
$('panelBrain').onclick = () => {
  if (!settingsOpen) showSettings()
  $('brain').focus()
}
$('panelTurbo').onclick = () => {
  if (!cfg.desktop || cfg.brain === 'dual' || cfg.guide) return
  const nextTurbo = !cfg.turbo
  call('configure', {
    ...cfg,
    turbo: nextTurbo,
    autoOrdinary: nextTurbo ? false : preferredAutoOrdinary(),
  }).catch(report)
}
$('stop').onclick = () => call('stop')
$('erase').onclick = () => call('erase')
$('resume').onclick = () => call('resume')
$('mic').onclick = listen
$('leave').onclick = () => call('exit')
for (const id of ['quit', 'minimize', 'maximize']) $(id).onclick = () => call(id)
for (const b of $('ideas').children) b.onclick = () => submit(b.dataset.prompt)
document.addEventListener('pointerdown', (e) => {
  if (
    settingsOpen &&
    !e.target.closest('#settings,#config,#connection,#computer,#more,#launchSettings,#panelBrain,#updateBadge')
  )
    closeSettings()
})
refresh()
document.body.dataset.ready = 'yes'
