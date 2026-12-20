import { en, t, connectionMessage, probeMessage } from './language.mjs'
import { createDesktopTrial } from './desktop-trial.mjs'
import { defaults } from '../src/session.mjs'
import { phraseMatch, testPhrase } from '../src/voice-test.mjs'
import { DEFAULT_OPENAI_MODEL } from '../src/openai-models.mjs'
import { inspectApiKey, providerHost, requiresProviderConfirmation } from '../src/key-detect.mjs'
import { migrateAskPolicy } from '../src/safety-floor.mjs'
import { paint } from './art.mjs'
import { openMic, endMic } from './media.mjs'

let activeTrialOpener = null

export function openKeylessTrial(options) {
  if (typeof activeTrialOpener === 'function') return activeTrialOpener(options)
  return false
}

const $ = (id) => document.getElementById(id)
const providerButtons = {
  launchOpenAI: 'openai',
  launchDeepSeek: 'deepseek',
  launchGemini: 'gemini',
  launchNvidia: 'nvidia',
  launchCodex: 'codex',
  launchLocal: 'local',
  launchCustom: 'proxy',
}
export const LAUNCH_MODELS = {
  openai: DEFAULT_OPENAI_MODEL,
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-sonnet-4-5',
  openrouter: 'anthropic/claude-sonnet-4.5',
  nvidia: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
}
const PROVIDER_LABELS = {
  openai: 'OpenAI',
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  nvidia: 'NVIDIA NIM',
}

function isLoopbackOrigin(url) {
  return /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/|$)/i.test(String(url || ''))
}

export function preferredBrain() {
  return localStorage.getItem('brain') === 'dual' ? 'dual' : 'single'
}

export function askPolicyPreference(storage = localStorage) {
  return migrateAskPolicy(storage)
}

export function preferredAskPolicy(storage = localStorage) {
  return migrateAskPolicy(storage).policy
}

export function saveAskPolicy(policy, storage = localStorage) {
  // Never persist Turbo across sessions.
  if (policy !== 'always' && policy !== 'smart') return
  try {
    storage.setItem('askPolicy', policy)
  } catch {}
}

export function askPolicyNote(policy, { dual = false, migrated = false } = {}) {
  const base =
    policy === 'turbo'
      ? 'Turbo 仅本次会话生效。单脑模式下，文字指令可自动执行点击、输入、拖动、Enter 和 Shift+Enter，也可自动发送普通单行消息。语音指令发送消息、多行消息、密码字段、终端、删除、支付、发布和授权仍需确认。切换共享范围、结束控制或重启即清除。'
      : policy === 'smart'
        ? dual
          ? '智能审批（双脑）：仅在独立定位同意、当前动作获低风险票且画面与焦点仍有效时自动执行；复核失败绝不降级，发送与高风险操作始终确认。'
          : '智能审批（推荐）：仅自动执行控件与后果可判定的低风险操作；无标签图标、发送、删除、支付、发布、授权、终端及密码字段始终确认。'
        : '每次询问：每次真实点击、拖动、键入和按键都需明确确认，禁用自动倒计时与合并批准。'
  if (!migrated) return t(base)
  const prefix = en
    ? 'Migrated from your previous approval setting. '
    : '已按原有确认习惯迁移当前档位，可随时切换。'
  return prefix + t(base)
}

export function preferredMoveTakeover() {
  return localStorage.getItem('moveTakeover') === 'on'
}

export function formatDisplayOption(display, index, isEn = en) {
  const base = display.primary
    ? isEn
      ? 'Primary display'
      : '主屏幕'
    : display.label || (isEn ? `Display ${index + 1}` : `显示器 ${index + 1}`)
  const pos = []
  if (!display.primary && display.bounds) {
    if (display.bounds.x < 0) pos.push(isEn ? 'Left' : '左侧')
    if (display.bounds.y < 0) pos.push(isEn ? 'Top' : '上方')
  }
  const size = display.bounds ? `${display.bounds.width}×${display.bounds.height}` : ''
  const scale = display.scaleFactor && display.scaleFactor !== 1 ? ` · ${display.scaleFactor}x` : ''
  const detail = [...pos, size].filter(Boolean).join(' · ') + scale
  return detail ? `${base} (${detail})` : base
}

// null selects the initial primary display. An empty selection after unplugging
// stays empty until the user explicitly chooses a screen, even on reconnect.
export function syncDisplayOptions(select, displays, id) {
  if (!Array.isArray(displays)) return id
  const selected = displays.find(d => id == null ? d.primary : String(d.id) === String(id))
  select.replaceChildren(...displays.map((d, i) => new Option(formatDisplayOption(d, i), String(d.id))))
  if (!selected) {
    const prompt = new Option(en ? 'Select a display' : '请重新选择屏幕', '')
    prompt.disabled = true
    select.prepend(prompt)
  }
  select.value = selected ? String(selected.id) : ''
  return selected?.id ?? ''
}

export function revokeScopeConsent(ax, policy, prelocate) {
  ax.checked = prelocate.checked = false
  if (policy.value === 'turbo') policy.value = preferredAskPolicy()
}

export function displayShortName(displays, displayId, isEn = en) {
  const list = Array.isArray(displays) ? displays : []
  const idx =
    displayId != null ? list.findIndex((d) => d && String(d.id) === String(displayId)) : list.findIndex((d) => d?.primary)
  const found = idx >= 0 ? list[idx] : null
  if (!found || found.primary) return isEn ? 'Primary screen' : '主屏幕'
  return found.label || (isEn ? `Display ${idx + 1}` : `副屏 ${idx}`)
}

export function dualDisclosure(fast, localPlanner = false) {
  if (!fast) {
    return localPlanner
      ? t('同一个本机服务独立核对点击位置，不回退云端。')
      : t('同一模型独立核对点击位置，共用密钥，可能额外计费。')
  }
  const name = [fast.name, fast.model].filter(Boolean).join(' · ')
  const remoteFast = !isLoopbackOrigin(fast.endpoint)
  const notice =
    localPlanner && remoteFast
      ? en
        ? `Note: Dual-brain review is enabled. Screenshots and speech transcripts are also sent to remote verifier ${name} (${fast.endpoint}). Switch to Single mode to disable remote review.`
        : `注意：已开启双脑复核，截图和语音转写也会发往远端核验服务 ${name}（${fast.endpoint}）。切换为单脑可关闭远端复核。`
      : en
        ? `${name} (${fast.endpoint}) also receives screenshots and speech transcripts to check actions.`
        : `快脑 ${name}（${fast.endpoint}）也会收到截图和语音转写，用于核对指令和动作。`
  return fast.endpoint?.startsWith('http:') ? notice + ' ' + t('当前连接使用明文 HTTP。') : notice
}

export function axSlotSupported(slot, model) {
  return (
    ['primary', 'alternate', 'deepseek', 'gemini', 'anthropic', 'chat'].includes(slot) &&
    !!model &&
    !model.textOnly
  )
}

export function axDisclosure(caps, { modelName, endpoint, area, dual = false } = {}) {
  if (dual) {
    return en
      ? 'Accessibility control sharing is currently single-brain only. Dual + AX remains unavailable until independent verification is isolated from AX bindings and protected regions.'
      : '共享可见控件信息目前仅支持单脑模式。双脑 + AX 需进一步确保核验侧不接触 AX 绑定与受保护内容，暂保持不可选。'
  }
  const target = [modelName, endpoint].filter(Boolean).join(' · ') || endpoint || 'model'
  const base = en
    ? `In addition to screenshots, sends visible control names, parent context, roles, states and geometry in ${area} to ${target}. Speech fragments are matched locally. Each continuous step uses a fresh screen and control snapshot instead of numbered landmarks. AX clicks require a target lock, screen recheck and live hit-test.`
    : `除截图外，还会向 ${target} 发送${area}内可见控件的名称、父级上下文、角色、状态与几何位置。语音片段先在本机匹配。连续语音的每一步都重新获取画面和控件信息，不复用提前定位的编号。AX 点击须通过控件锁定、画面复核与实时命中检查。`
  if (caps?.axTree?.trusted === false) {
    return (
      base +
      ' ' +
      (en
        ? 'Accessibility permission is currently unavailable; sessions fall back to vision-only without prompting.'
        : '当前未授予辅助功能权限，将自动降级为纯视觉模式，不会反复弹窗。')
    )
  }
  return base
}

// Keep setup separate from the active desktop. Editing the draft, unlocking
// a key and installing speech must never open a mic or start screen sharing.
export function createLaunch({ call, connected, settings, practice, micDevice, getCfg, closeSettings }) {
  let caps,
    brain,
    provider,
    compact = false,
    micCheck,
    busy = false,
    confirmedKeyProvider = null,
    localScan = null,
    localScanning = false,
    localScanVersion = 0,
    selectedDisplayId = null,
    launchRegion = null

  const trial = createDesktopTrial({
    call,
    getCaps: () => caps,
    getCfg: () => getCfg?.() ?? {},
    syncDisplays: syncDisplayOptions,
    displayName: displayShortName,
    onConnectModel: () => show(true, 'desktop'),
    onOpenPractice: () => {
      show(false)
      practice(false)
    },
    onEndTrial: () => show(true, 'welcome'),
  })

  let checkId = 0
  const phrase = en ? testPhrase.en : testPhrase.zh
  const phraseHint = en
    ? `Say “${phrase}”. This local test sends no audio and runs no commands. It stops after 12 seconds.`
    : `请说「${phrase}」。仅在本机识别，不上传音频，不执行指令，12 秒后自动停止。`
  const missingPack = t('请先安装离线语音包，再测试短语。')
  const noSound = t('未检测到声音，请检查静音开关或更换输入设备。')
  const missed = t('没有听到测试短语，请靠近麦克风再说一次。')

  function stopCheck(message = '') {
    if (!micCheck) return
    const { id, timer, test, capturing } = micCheck
    micCheck = null
    clearTimeout(timer)
    if (capturing) endMic()
    $('micLevel').value = 0
    if (test) {
      call('voiceTest', { id, stop: true })
      $('checkPhraseLabel').textContent = t('开始测试')
      $('phraseResult').textContent = message || phraseHint
    } else {
      call('testMic', false)
      $('checkMicLabel').textContent = t('开始检测')
      $('micResult').textContent = message || t('点击检测后，请允许麦克风访问并说几句话。只检测音量，6 秒后自动停止。')
    }
  }

  function micFailure(denied) {
    stopCheck(t(denied ? '请在系统隐私设置中允许麦克风访问，然后重试。' : '无法使用麦克风，请检查设备连接后重试。'))
    $('micPermission').hidden = !denied || !['darwin', 'win32'].includes(caps.platform)
  }

  async function capture(check) {
    try {
      check.capturing = true
      const opened = await openMic(16000, {
        deviceId: micDevice(),
        onSamples(samples) {
          if (check !== micCheck) return
          let peak = 0
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
          if (peak > 0.015) check.heard = true
          $('micLevel').value = Math.max($('micLevel').value * 0.93, Math.sqrt(peak))
          if (check.test) window.sky.audio(samples, check.id)
        },
        onEnded() {
          if (check === micCheck) stopCheck(t('麦克风已断开，请重新检测。'))
        },
      })
      if (check !== micCheck) return
      if (!opened) return stopCheck()
      if (check.test) {
        $('phraseResult').textContent = en ? `Say “${phrase}” now.` : `请说「${phrase}」。`
      } else {
        $('micResult').textContent = t('请说几句话，看看音量条是否移动。')
        check.timer = setTimeout(() => stopCheck(check.heard ? t('已检测到声音，麦克风可用。') : noSound), 6000)
      }
    } catch (error) {
      if (check === micCheck) micFailure(error.name === 'NotAllowedError')
    }
  }

  function phraseTranscript(data) {
    const check = micCheck
    if (!check?.test || data.id !== check.id) return
    if (data.cancelled) return stopCheck()
    if (data.denied) return micFailure(true)
    if (data.error) return stopCheck(t('本地语音识别失败，请检查语音包后重试。'))
    if (data.ready) return capture(check)
    if (data.timeout) return stopCheck(check.heard ? missed : noSound)
    check.heard = true
    if (!data.final) {
      $('phraseResult').textContent = '… ' + data.text
      return
    }
    const result = phraseMatch(data.text, phrase) ? t('识别正确，本地语音可用。') : missed
    stopCheck(en ? `“${data.text}” ${result}` : `「${data.text}」${result}`)
  }

  async function startCheck(test) {
    const toggleOff = micCheck?.test === test
    stopCheck()
    if (toggleOff) return
    const check = (micCheck = { id: ++checkId, test })
    $('micPermission').hidden = true
    $(test ? 'checkPhraseLabel' : 'checkMicLabel').textContent = t(test ? '停止测试' : '停止检测')
    $(test ? 'phraseResult' : 'micResult').textContent = t(test ? '正在准备本地语音识别…' : '请允许使用麦克风…')
    try {
      const allowed = test ? await call('voiceTest', { id: check.id }) : await call('testMic', true)
      if (check !== micCheck) return
      if (allowed === 'missing') return stopCheck(missingPack)
      if (!allowed) return stopCheck(t('请先停止当前的语音或桌面控制'))
      if (!test) return capture(check)
    } catch (error) {
      if (check === micCheck) micFailure(error.name === 'NotAllowedError')
    }
  }
  $('checkMic').onclick = () => startCheck(false)
  $('checkPhrase').onclick = () => startCheck(true)
  $('micPermission').onclick = () => call('openSettings', 'microphone')
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCheck() })
  window.addEventListener('pagehide', () => stopCheck())
  window.addEventListener('blur', () => { if (micCheck?.test || micCheck?.timer) stopCheck() })

  async function permissions() {
    if (!caps?.platform || $('launchDesktop').hidden || compact) return
    const box = $('launchPermissions')
    if (caps.platform !== 'darwin') {
      box.textContent =
        caps.platform === 'linux'
          ? caps.linuxSession?.wayland
            ? caps.linuxSession.portalDisabled
              ? t('Wayland Portal 已通过 SKYDIVE_WAYLAND_PORTAL=0 关闭。请取消该环境变量或切换至 X11 会话；练习画布仍可用。')
              : caps.linuxSession.emergencyStop
                ? t('Wayland 指针操作会移动系统光标，无法自动归位，键盘输入已禁用。')
                : t('Wayland 未确认全局停止快捷键，仅申请屏幕共享用于标注，不申请鼠标或键盘权限。')
            : t('桌面控制需要 X11 会话。Wayland 下仍可使用练习画布。')
          : t('请让 Open Skydive 与目标应用使用相同的权限级别。')
      return
    }
    const access = await call('permissions')
    box.replaceChildren()
    for (const [name, label] of [['accessibility', '辅助功能'], ['screen', '屏幕录制']]) {
      const item = document.createElement(access?.[name] ? 'span' : 'button')
      item.textContent = access?.[name] ? '✓ ' + t(label) : t(label) + ' ↗'
      if (!access?.[name]) item.onclick = () => call('openSettings', name)
      box.append(item)
    }
    if (!access?.screen || !access?.accessibility) box.prepend(t('请在系统设置中授权，按提示重启应用。'))
  }
  window.addEventListener('focus', permissions)

  function step(name, trialOptions) {
    stopCheck()
    if (trial.isActive() && name !== 'trial') trial.leaveView()
    $('phraseResult').textContent = caps.voice ? phraseHint : missingPack
    if (compact && name !== 'compact') call('expand')
    compact = name === 'compact'
    document.body.classList.toggle('standby', compact)
    $('welcome').hidden = name !== 'welcome'
    $('launchTrial').hidden = name !== 'trial'
    $('launchAudio').hidden = name !== 'voice'
    $('launchDesktop').hidden = !compact && name !== 'desktop'
    $('launchBack').hidden = name === 'welcome'
    $('launchBack').title = t('返回首页')
    $('launchPractice').hidden = name === 'voice' || name === 'trial'
    $('launchKey').value = $('quickCommand').value = ''
    confirmedKeyProvider = null
    $('launchError').hidden = true
    $('launchOptions').open = !compact && brain === 'dual'
    resetTest()
    if (!compact && name && !$('launchLandscape').dataset.drawn) {
      paint($('launchLandscape'), 'sea')
      $('launchLandscape').dataset.drawn = 'yes'
    }
    $('launch').scrollTop = document.querySelector('.launchPane').scrollTop = 0
    if (name === 'trial') trial.enter(trialOptions)
    if (name) {
      update()
      permissions()
    }
  }
  $('launchBack').onclick = () => {
    if (trial.isActive()) {
      void trial.end({ exitDesktop: true, notify: true })
      return
    }
    show(true)
  }
  $('welcomeTrial').onclick = () => step('trial')
  $('welcomeVoice').onclick = () => step('voice')
  $('welcomeDesktop').onclick = $('voiceDesktop').onclick = () => step('desktop')

  const draft = () => ({
    provider,
    token: $('launchKey').value.trim(),
    ...(LAUNCH_MODELS[provider] && { model: LAUNCH_MODELS[provider] }),
  })

  function keyNeedsConfirmation() {
    const det = inspectApiKey($('launchKey').value)
    return requiresProviderConfirmation(det, provider, confirmedKeyProvider)
  }

  function renderKeyDetect(active) {
    const box = $('launchKeyDetect')
    if (!active) {
      box.hidden = true
      box.replaceChildren()
      return false
    }
    const det = inspectApiKey($('launchKey').value)
    const needsConfirm = requiresProviderConfirmation(det, provider, confirmedKeyProvider)
    box.replaceChildren()
    if (det.kind === 'ambiguous' && needsConfirm) {
      box.hidden = false
      box.dataset.state = 'warn'
      const text = document.createElement('p')
      text.textContent = en
        ? 'This sk- prefix is shared by multiple providers. Choose a destination before testing or connecting (nothing is sent until you confirm):'
        : '此 sk- 前缀可能属于多个服务商。请先确认目标服务商（确认前不会发送密钥）：'
      const actions = document.createElement('div')
      actions.className = 'keyDetectActions'
      for (const candidate of det.candidates) {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.disabled = busy
        if (candidate === 'proxy') {
          btn.textContent = t('自定义服务')
          btn.onclick = () => {
            $('launchKey').value = ''
            confirmedKeyProvider = null
            openSettings(null, 'proxy')
          }
        } else {
          const host = providerHost(candidate).replace(/^https?:\/\//, '')
          btn.textContent = `${PROVIDER_LABELS[candidate]} (${host})`
          btn.onclick = () => {
            provider = candidate
            confirmedKeyProvider = candidate
            resetTest()
            update()
          }
        }
        actions.append(btn)
      }
      box.append(text, actions)
      return true
    }
    if (det.kind === 'suggested' && needsConfirm) {
      box.hidden = false
      box.dataset.state = 'warn'
      const suggestedLabel = PROVIDER_LABELS[det.provider] || det.provider
      const suggestedHost = det.endpoint.replace(/^https?:\/\//, '')
      const curLabel = PROVIDER_LABELS[provider] || provider
      const curHost = providerHost(provider).replace(/^https?:\/\//, '')
      const text = document.createElement('p')
      text.textContent = en
        ? `Locally recognized as a ${suggestedLabel} key (${suggestedHost}). Confirm destination before sending:`
        : `本地识别为 ${suggestedLabel} 密钥（将发往 ${suggestedHost}）。请先确认目标服务商：`
      const actions = document.createElement('div')
      actions.className = 'keyDetectActions'
      const useSuggested = document.createElement('button')
      useSuggested.type = 'button'
      useSuggested.disabled = busy
      useSuggested.textContent = en
        ? `Use ${suggestedLabel} (${suggestedHost})`
        : `使用 ${suggestedLabel}（${suggestedHost}）`
      useSuggested.onclick = () => {
        provider = det.provider
        confirmedKeyProvider = det.provider
        resetTest()
        update()
      }
      const keepCurrent = document.createElement('button')
      keepCurrent.type = 'button'
      keepCurrent.disabled = busy
      keepCurrent.textContent = en
        ? `Keep ${curLabel} (${curHost})`
        : `仍发往 ${curLabel}（${curHost}）`
      keepCurrent.onclick = () => {
        confirmedKeyProvider = provider
        resetTest()
        update()
      }
      actions.append(useSuggested, keepCurrent)
      box.append(text, actions)
      return true
    }
    if (det.kind === 'suggested' && det.provider === provider) {
      box.hidden = false
      box.dataset.state = 'ok'
      const label = PROVIDER_LABELS[det.provider] || det.provider
      const host = det.endpoint.replace(/^https?:\/\//, '')
      box.textContent = en
        ? `Locally recognized as ${label} key · Destination: ${host}`
        : `本地识别为 ${label} 密钥 · 将发往 ${host}`
      return false
    }
    if (det.kind === 'ambiguous' && confirmedKeyProvider === provider) {
      box.hidden = false
      box.dataset.state = 'ok'
      const label = PROVIDER_LABELS[provider] || provider
      const host = providerHost(provider).replace(/^https?:\/\//, '')
      box.textContent = en
        ? `Destination confirmed: ${label} (${host})`
        : `已确认目标服务商：${label}（${host}）`
      return false
    }
    box.hidden = true
    return false
  }

  function renderLocalModels(active) {
    $('launchLocalPanel').hidden = !active
    if (!active) return
    $('launchLocalRememberRow').hidden = !caps?.connection?.canPersist
    $('launchLocalScan').disabled = busy || localScanning
    $('launchLocalPersist').disabled = busy
    $('launchLocalManual').disabled = busy
    const list = $('launchLocalList')
    const status = $('launchLocalStatus')
    list.replaceChildren()
    if (localScanning) {
      status.hidden = false
      status.dataset.error = 'no'
      status.textContent = t('正在检测本机 Ollama 与 LM Studio…')
      return
    }
    const items = []
    for (const svc of localScan?.services ?? []) {
      for (const model of svc.models ?? []) items.push({ svc, model })
    }
    if (!items.length) {
      status.hidden = false
      if (status.dataset.error !== 'yes') {
        status.dataset.error = 'no'
        status.textContent = t('未检测到运行中的本机服务，或尚未拉取模型。可手动填写地址，或先进入练习画布。')
      }
      return
    }
    if (status.dataset.error !== 'yes' && !status.textContent) status.hidden = true
    for (const { svc, model } of items) {
      const row = document.createElement('div')
      row.className = 'localModelRow'
      const meta = document.createElement('div')
      meta.className = 'localModelMeta'
      const title = document.createElement('strong')
      title.textContent = model.id
      title.title = model.id
      const sub = document.createElement('small')
      const origin = document.createElement('span')
      origin.textContent = (svc.provider === 'ollama' ? 'Ollama' : 'LM Studio') + ' · ' + svc.endpoint
      sub.append(origin)
      if (model.visionLikely) {
        const badge = document.createElement('span')
        badge.className = 'localBadge'
        badge.textContent = t('视觉推荐')
        sub.append(badge)
      }
      meta.append(title, sub)
      const use = document.createElement('button')
      use.type = 'button'
      use.className = 'outline'
      use.disabled = busy
      use.textContent = t('验证并选用')
      use.onclick = () => selectLocalModel(svc, model.id)
      row.append(meta, use)
      list.append(row)
    }
  }

  async function scanLocal() {
    if (localScanning) return
    const version = ++localScanVersion
    localScanning = true
    const status = $('launchLocalStatus')
    status.dataset.error = 'no'
    status.textContent = t('正在检测本机 Ollama 与 LM Studio…')
    status.hidden = false
    update()
    try {
      const found = await call('discoverLocalModels')
      if (version !== localScanVersion) return
      localScan = found
      status.dataset.error = 'no'
      status.textContent = ''
      status.hidden = true
    } catch (e) {
      if (version !== localScanVersion) return
      localScan = { services: [] }
      status.dataset.error = 'yes'
      status.textContent = connectionMessage(e.message)
      status.hidden = false
    } finally {
      if (version === localScanVersion) {
        localScanning = false
        update()
      }
    }
  }

  async function selectLocalModel(svc, modelId) {
    if (busy) return
    busy = true
    $('launchError').hidden = true
    const status = $('launchLocalStatus')
    status.dataset.error = 'no'
    status.textContent = t('正在用内置蓝方块图片验证视觉能力…')
    status.hidden = false
    update()
    try {
      const payload = { provider: svc.provider, model: modelId, baseUrl: svc.baseUrl, token: '' }
      const code = await call('testConnection', payload)
      if (code !== 'vision') {
        status.dataset.error = 'yes'
        status.textContent = probeMessage(code, svc.provider)
        status.hidden = false
        return
      }
      const next = await call('saveConnection', {
        ...payload,
        persist: !$('launchLocalRememberRow').hidden && $('launchLocalPersist').checked,
      })
      status.dataset.error = 'no'
      status.textContent = ''
      status.hidden = true
      connected(next)
    } catch (e) {
      status.dataset.error = 'yes'
      status.textContent = connectionMessage(e.message)
      status.hidden = false
    } finally {
      busy = false
      update()
    }
  }

  function setBrain(value) {
    brain = value
    const dual = value === 'dual'
    $('brainSingle').setAttribute('aria-pressed', String(!dual))
    $('brainDual').setAttribute('aria-pressed', String(dual))
    const slot = caps?.defaultVisionSlot
    const currentModel = slot === 'primary' ? caps : caps?.[slot]
    const localPlanner = Boolean(slot === 'chat' && currentModel?.local)
    $('brainHint').textContent = dual
      ? dualDisclosure(caps?.fastDecider, localPlanner)
      : t('一个视觉模型直接定位目标，响应更快。')
    update()
  }
  $('brainSingle').onclick = () => setBrain('single')
  $('brainDual').onclick = () => setBrain('dual')

  function update(voiceState) {
    const slot = caps.defaultVisionSlot
    const { source, unreadable, canPersist } = caps.connection
    const locked = source === 'locked'
    const needsKey = !slot && source === 'default' && !unreadable
    const ready = !!slot && !locked && !unreadable
    const localMode = needsKey && provider === 'local'
    const keyMode = needsKey && !localMode
    $('modelIntro').hidden = !needsKey
    $('launchStart').hidden = !ready && !keyMode
    $('launchOptions').hidden = !ready && !keyMode
    $('quickCommand').hidden = !compact || !ready
    const keyLabels = {
      openai: 'OpenAI API 密钥',
      deepseek: 'DeepSeek API 密钥',
      gemini: 'Gemini API 密钥',
      anthropic: 'Anthropic API 密钥',
      openrouter: 'OpenRouter API 密钥',
      nvidia: 'NVIDIA NIM API 密钥',
    }
    const createKeyLabels = {
      openai: '创建 OpenAI API 密钥',
      deepseek: '创建 DeepSeek API 密钥',
      gemini: '创建 Gemini API 密钥',
      anthropic: '创建 Anthropic API 密钥',
      openrouter: '创建 OpenRouter API 密钥',
      nvidia: '创建 NVIDIA NIM API 密钥',
    }
    const keyHints = {
      openai: 'OpenAI · ' + DEFAULT_OPENAI_MODEL + ' · api.openai.com',
      deepseek: t('默认使用 DeepSeek V4.1 Flash。粘贴 DeepSeek 开放平台创建的 API 密钥。'),
      gemini: 'Gemini · ' + LAUNCH_MODELS.gemini + ' · generativelanguage.googleapis.com',
      anthropic: 'Anthropic · ' + LAUNCH_MODELS.anthropic + ' · api.anthropic.com',
      openrouter: 'OpenRouter · ' + LAUNCH_MODELS.openrouter + ' · openrouter.ai',
      nvidia: 'NVIDIA NIM · ' + LAUNCH_MODELS.nvidia + ' · integrate.api.nvidia.com',
    }
    $('launchKeyLabel').textContent = t(keyLabels[provider] || 'OpenAI API 密钥')
    $('launchCreateKey').textContent = t(createKeyLabels[provider] || '创建 OpenAI API 密钥')
    $('launchKeyHint').textContent = keyHints[provider] || keyHints.openai
    $('launchTestNote').textContent =
      provider === 'anthropic' || provider === 'openrouter'
        ? t('测试会给主模型发送固定短文本，不含画面或声音。可能产生费用。')
        : t('测试只发送内置图片和固定短文本，可能产生 API 费用。')
    for (const [id, name] of Object.entries(providerButtons))
      $(id).setAttribute('aria-pressed', String(needsKey && provider === name))
    $('launchCredentials').hidden = !keyMode
    const needsKeyConfirm = renderKeyDetect(keyMode)
    renderLocalModels(localMode)
    $('rememberRow').hidden = !canPersist
    if (caps.platform === 'darwin')
      $('rememberRow').title =
        $('launchLocalRememberRow').title =
        $('launchUnlock').title =
          t('保存或解锁可能需要允许访问钥匙串。')
    $('launchConnected').hidden = needsKey
    $('launchReady').hidden = !ready
    $('launchUnlock').hidden = !locked
    const model = slot === 'primary' ? caps : caps[slot]
    const summary = $('launchSummary')
    if (summary) {
      const chips = []
      if (!compact) {
        chips.push({
          text: caps.voice ? t('离线语音已就绪') : t('未安装离线语音'),
          tone: caps.voice ? 'ok' : 'muted',
        })
        const pttMode = (() => {
          try {
            return localStorage.getItem('voiceInputMode') === 'ptt'
          } catch {
            return false
          }
        })()
        chips.push({
          text: t(pttMode ? '按住说话模式' : '切换收音模式'),
          tone: 'muted',
        })
        if (caps.tray?.trayEnabled) {
          chips.push({ text: t('托盘常驻已开启'), tone: 'ok' })
        }
        if (caps.shortcutConflicts?.toggle || caps.shortcutConflicts?.voice) {
          chips.push({ text: t('全局快捷键存在冲突，请使用面板或托盘操作。'), tone: 'warn' })
        }
      }
      summary.replaceChildren(
        ...chips.map(({ text, tone }) => {
          const span = document.createElement('span')
          span.className = 'summaryChip'
          span.dataset.tone = tone
          span.textContent = text
          return span
        }),
      )
      summary.hidden = chips.length === 0
    }
    const localPlanner = ready && slot === 'chat' && !!model?.local
    $('brainHint').textContent =
      brain === 'dual'
        ? dualDisclosure(caps?.fastDecider, localPlanner)
        : t('一个视觉模型直接定位目标，响应更快。')
    $('launchModel').textContent = locked
      ? t('连接已锁定')
      : ready
        ? slot === 'deepseek'
          ? t('DeepSeek 视觉')
          : slot === 'gemini'
            ? 'Gemini · ' + model.model
            : slot === 'codex'
              ? model.model && model.model !== 'codex' ? 'Codex · ' + model.model : 'Codex'
              : localPlanner
                ? (en ? 'Local · ' : '本地 · ') + model.model
                : model.model
        : t('请选择视觉模型')
    const endpoint = ['primary', 'alternate'].includes(slot) ? caps.endpoint : model?.endpoint
    const recipient = needsKey
      ? PROVIDER_LABELS[provider] || 'OpenAI'
      : slot === 'deepseek'
        ? 'DeepSeek (' + endpoint + ')'
        : slot === 'gemini'
          ? 'Gemini (' + endpoint + ')'
          : slot === 'codex'
            ? en ? 'OpenAI (Codex CLI)' : 'OpenAI（Codex CLI）'
            : model?.ollamaCloud ? 'Ollama Cloud (' + endpoint + ')' : endpoint
    const canGuide = keyMode || ready
    const displays = Array.isArray(caps.displays) ? caps.displays : []
    selectedDisplayId = syncDisplayOptions($('launchDisplay'), caps.displays, selectedDisplayId)
    const missingDisplay = selectedDisplayId === ''
    if (missingDisplay) {
      launchRegion = null
      revokeScopeConsent($('launchAx'), $('launchAskPolicy'), $('launchPrelocate'))
    }
    $('launchDisplayRow').hidden = !canGuide || (compact && !missingDisplay) || !Array.isArray(caps.displays)
    $('launchRegionRow').hidden = !canGuide || compact || missingDisplay
    const screenName = displayShortName(displays, selectedDisplayId)
    const launchArea = launchRegion
      ? en
        ? `the selected area on ${screenName}`
        : `${screenName}所选区域`
      : en
        ? `the ${selectedDisplayId != null && displays.find((d) => String(d.id) === String(selectedDisplayId))?.primary === false ? screenName : 'main screen'}`
        : `整个${screenName}`
    $('launchFullScreen').hidden = !launchRegion
    $('launchRegionLabel').textContent = launchRegion
      ? `${launchRegion.width} × ${launchRegion.height}`
      : en
        ? `Full ${screenName}`
        : `整个${screenName}`
    $('launchGuideRow').hidden = !canGuide
    const wayland = caps.linuxSession?.wayland
    const guideRequired = wayland && !caps.linuxSession.emergencyStop
    if (!canGuide) $('launchGuide').checked = false
    else if (guideRequired) $('launchGuide').checked = true
    const guideEnabled = canGuide && $('launchGuide').checked
    const axPlatformReady =
      !!caps?.axTree?.supported && (keyMode || (ready && axSlotSupported(slot, model)))
    const canAx = axPlatformReady && brain === 'single' && !missingDisplay
    $('launchAxRow').hidden = !axPlatformReady
    if (!canAx) $('launchAx').checked = false
    $('launchAxNote').hidden = !axPlatformReady || brain !== 'dual'
    $('launchAxNote').textContent = axPlatformReady && brain === 'dual' ? axDisclosure(caps, { dual: true }) : ''
    const axEnabled = canAx && $('launchAx').checked
    const canPolicy = !guideEnabled && (keyMode || ready)
    $('launchAskPolicyRow').hidden = !canPolicy
    const turboOpt = $('launchAskPolicy').querySelector('[value=turbo]')
    if (turboOpt) turboOpt.disabled = brain === 'dual'
    if (brain === 'dual' && $('launchAskPolicy').value === 'turbo') $('launchAskPolicy').value = 'smart'
    const askPolicy = canPolicy ? $('launchAskPolicy').value : 'always'
    const pref = askPolicyPreference()
    $('launchPolicyHint').textContent = canPolicy
      ? askPolicyNote(askPolicy, { dual: brain === 'dual', migrated: pref.migrated && askPolicy === pref.policy })
      : ''
    $('launchDisclosure').hidden = !ready && !keyMode
    const modelLabel = ready ? model?.model || recipient : recipient
    const clickFocusNote = wayland
      ? t('Wayland 指针操作会移动系统光标，无法自动归位，键盘输入已禁用。')
      : en
      ? 'Actual clicks briefly borrow the cursor and may switch the foreground window.'
      : '实际点击会短暂借用光标并可能切换目标前台窗口。'
    const endpointNote = localPlanner
      ? t('请确认该服务在本机推理，服务本身可能转发数据。')
      : slot === 'codex'
        ? en ? 'Uses your Codex plan.' : '使用你的 Codex 账号额度。'
        : en ? 'API fees may apply.' : '可能计费。'
    const shared = en
      ? `Audio stays local. ${recipient} receives ${axEnabled ? '' : 'partial transcripts, '}commands, recent actions and images of ${launchArea}. ${endpointNote}`
      : `语音在本机识别。${recipient} 接收${axEnabled ? '' : '转写片段、'}指令、近期操作和${launchArea}截图。${endpointNote}`
    const controlNote = guideEnabled
      ? en
        ? 'Open Skydive will only draw annotations on screen without clicking or typing.'
        : 'Open Skydive 只会在屏幕上绘制标注，不会点击或输入。'
      : (en ? 'Steps can run as you speak. ' : '边说边执行。') + clickFocusNote
    $('launchDisclosure').textContent = [
      shared,
      localPlanner && !guideEnabled && brain === 'dual' && dualDisclosure(caps.fastDecider, true),
      controlNote,
      wayland ? t('可在系统共享指示器中停止共享。') : en ? 'Press Esc twice to exit.' : '双按 Esc 退出。',
      !guideEnabled && askPolicyNote(askPolicy, { dual: brain === 'dual' }),
      axEnabled && axDisclosure(caps, { modelName: modelLabel, endpoint: recipient, area: launchArea }),
    ].filter(Boolean).join(' ')
    if (endpoint?.startsWith('http:')) $('launchDisclosure').textContent += ' ' + t('当前连接使用明文 HTTP。')
    $('launchStartLabel').textContent = t(
      guideEnabled ? '允许截图并仅绘制标注（不点击或输入）' : '允许截图并开启桌面控制',
    )
    if (!localPlanner && brain === 'dual' && !$('launchOptions').open)
      $('launchDisclosure').textContent += ' ' + dualDisclosure(caps.fastDecider, false)
    $('launchPrelocateRow').hidden = guideEnabled || axEnabled || (needsKey ? provider !== 'deepseek' : slot !== 'deepseek')
    if ($('launchPrelocateRow').hidden) $('launchPrelocate').checked = false
    const hasKey = !!$('launchKey').value.trim()
    if (missingDisplay) $('launchDisclosure').textContent = en
      ? 'Select a display to continue. Screen sharing is paused.'
      : '请重新选择要共享的屏幕。'
    $('launchStart').disabled = busy || missingDisplay || (!ready && !(keyMode && hasKey && !needsKeyConfirm))
    $('launchTest').disabled = busy || !hasKey || needsKeyConfirm
    for (const id of [
      'launchKey',
      ...Object.keys(providerButtons),
      'launchCreateKey',
      'launchPersist',
      'launchLocalPersist',
      'launchLocalManual',
      'launchUnlock',
      'brainSingle',
      'brainDual',
      'launchGuide',
      'launchDisplay',
      'launchCrop',
      'launchFullScreen',
      'launchPrelocate',
      'launchAskPolicy',
      'launchSettings',
      'launchPractice',
      'launchBack',
      'quickCommand',
      'language',
    ])
      $(id).disabled = busy
    $('launchGuide').disabled = busy || Boolean(guideRequired)
    $('launchLocalScan').disabled = busy || localScanning
    $('launchAx').disabled = busy || !canAx
    $('launchAskPolicy').disabled = busy || missingDisplay
    if ($('checkPhrase').disabled !== !caps.voice) {
      $('phraseResult').textContent = caps.voice ? phraseHint : missingPack
      $('checkPhrase').disabled = !caps.voice
    }
    if (!voiceState) return
    const loading = voiceState === 'loading'
    const failed = voiceState === 'failed'
    $('launchVoice').hidden = caps.voice || loading || !caps.canInstallVoice
    $('launchVoice').textContent = failed ? t('重新下载') : (en ? 'Download' : t('下载语音包')) + ' · 134 MB'
    $('launchVoice').title = t('从 GitHub 下载，仅用文字可跳过')
    $('launchVoiceState').hidden = !$('launchVoice').hidden && !failed
    $('launchVoiceState').textContent = t(
      caps.voice ? '已就绪' : loading ? '正在下载并校验语音包…' : failed ? '下载失败' : '请检查语音包路径',
    )
    $('launchVoiceState').dataset.ready = String(!!caps.voice)
  }

  function resetTest() {
    $('launchTestResult').hidden = true
    $('launchTestResult').textContent = ''
  }

  function show(visible, page = 'welcome', trialOptions) {
    document.body.classList.toggle('starting', visible)
    $('launchSettings').hidden = $('launch').hidden = !visible
    $('home').hidden = visible
    provider = 'openai'
    confirmedKeyProvider = null
    $('launchPersist').checked =
      $('launchLocalPersist').checked =
      $('launchGuide').checked =
      $('launchPrelocate').checked =
      $('launchAx').checked =
        false
    $('launchAskPolicy').value = preferredAskPolicy()
    $('launchError').hidden = true
    resetTest()
    if (visible) setBrain(preferredBrain())
    step(visible && page, trialOptions)
  }

  async function begin(unlock) {
    if (busy) return
    if (!unlock && !$('launchCredentials').hidden && keyNeedsConfirmation()) return
    busy = true
    const guide = !$('launchGuideRow').hidden && $('launchGuide').checked
    const prelocate = !guide && !$('launchPrelocateRow').hidden && $('launchPrelocate').checked
    const axTree = !$('launchAxRow').hidden && !$('launchAx').disabled && $('launchAx').checked
    const selectedPolicy =
      !guide && !$('launchAskPolicyRow').hidden ? $('launchAskPolicy').value : 'always'
    const askPolicy = brain === 'dual' && selectedPolicy === 'turbo' ? 'smart' : selectedPolicy
    const savePolicy = !guide && !$('launchAskPolicyRow').hidden && (askPolicy === 'always' || askPolicy === 'smart')
    const command = compact && !unlock && $('quickCommand').value.trim()
    $('launchError').hidden = true
    update()
    try {
      if (unlock || !$('launchCredentials').hidden) {
        const next = unlock
          ? await call('unlockConnection')
          : await call('saveConnection', {
              ...draft(),
              persist: $('launchPersist').checked,
            })
        $('launchKey').value = ''
        confirmedKeyProvider = null
        $('launchGuide').checked = false
        $('launchAx').checked = false
        $('launchAskPolicy').value = preferredAskPolicy()
        connected(next)
        // Unlocking can reveal a different endpoint. Get fresh consent.
        const expectedSlot =
          provider === 'deepseek'
            ? 'deepseek'
            : provider === 'gemini'
              ? 'gemini'
              : provider === 'anthropic'
                ? 'anthropic'
                : provider === 'openrouter' || provider === 'nvidia'
                  ? 'chat'
                  : 'primary'
        if (unlock || next.defaultVisionSlot !== expectedSlot) return
      }
      const modelSlot = caps.defaultVisionSlot
      if (!modelSlot || selectedDisplayId === '') return
      await call('configure', {
        desktop: true,
        mode: 'vision',
        modelSlot,
        brain,
        displayId: selectedDisplayId,
        region: launchRegion,
        moveTakeover: preferredMoveTakeover(),
        speed: 'fast',
        guide,
        axTree,
        incremental: true,
        continuous: true,
        prelocate: !guide && !axTree && modelSlot === 'deepseek' && prelocate,
        quick: true,
        askPolicy,
        countdown: false,
      })
      if (savePolicy) saveAskPolicy(askPolicy)
      if (command) await call('submit', command)
    } catch (e) {
      if (compact) step('desktop')
      $('launchError').textContent = connectionMessage(e.message)
      $('launchError').hidden = false
    } finally {
      busy = false
      update()
    }
  }
  $('launchGuide').onchange = () => update()
  function changeLaunchScope(id, region = null) {
    selectedDisplayId = id
    launchRegion = region
    revokeScopeConsent($('launchAx'), $('launchAskPolicy'), $('launchPrelocate'))
    update()
  }
  $('launchDisplay').onchange = () => changeLaunchScope($('launchDisplay').value)
  $('launchCrop').onclick = async () => {
    if (busy) return
    $('launchCrop').disabled = true
    try {
      const label = displayShortName(caps?.displays, selectedDisplayId)
      const selected = await call('selectRegion', {
        language: en ? 'en' : 'zh',
        displayId: selectedDisplayId,
        label,
      })
      if (selected) changeLaunchScope(selected.displayId ?? selectedDisplayId, selected)
    } catch (e) {
      $('launchError').textContent = connectionMessage(e.message)
      $('launchError').hidden = false
    } finally {
      $('launchCrop').disabled = false
    }
  }
  $('launchFullScreen').onclick = () => changeLaunchScope(selectedDisplayId)
  $('launchOptions').ontoggle = () => update()
  $('launchAx').onchange = () => update()
  $('launchAskPolicy').onchange = () => update()
  $('launchKey').oninput = () => {
    confirmedKeyProvider = null
    $('launchError').hidden = true
    resetTest()
    update()
  }
  $('launchCreateKey').onclick = async () => {
    try {
      await call('openApiKeys', provider)
    } catch (e) {
      $('launchError').textContent = connectionMessage(e.message)
      $('launchError').hidden = false
    }
  }
  $('launchTest').onclick = async () => {
    const token = $('launchKey').value.trim()
    if (busy || !token || keyNeedsConfirmation()) return
    busy = true
    $('launchError').hidden = true
    const result = $('launchTestResult')
    result.dataset.error = 'no'
    result.textContent = t('正在测试连接…')
    result.hidden = false
    update()
    try {
      const code = await call('testConnection', draft())
      const ok = code === 'vision' || (code === 'text' && (provider === 'anthropic' || provider === 'openrouter'))
      result.dataset.error = ok ? 'no' : 'yes'
      result.textContent =
        code === 'vision'
          ? t('图片测试通过。可以开启桌面控制。')
          : ok
            ? t('主模型已回复。点“应用连接”继续。')
            : probeMessage(code, provider)
    } catch (e) {
      result.dataset.error = 'yes'
      result.textContent = connectionMessage(e.message)
    } finally {
      busy = false
      update()
    }
  }
  $('launchLocalScan').onclick = () => scanLocal()
  $('launchLocalManual').onclick = () => openSettings(null, 'ollama')
  $('launchUnlock').onclick = () => begin(true)
  $('launchStart').onclick = () => begin(false)
  $('launchDemo').onclick = $('voiceTry').onclick = $('launchPractice').onclick = (event) => {
    show(false)
    practice(event.currentTarget === $('launchDemo'))
  }
  function openSettings(slot, provider) {
    stopCheck()
    if (compact) step('desktop')
    $('launchKey').value = ''
    confirmedKeyProvider = null
    $('launchGuide').checked =
      $('launchPrelocate').checked =
      $('launchAx').checked =
        false
    if ($('launchAskPolicy').value === 'turbo') $('launchAskPolicy').value = preferredAskPolicy()
    resetTest()
    update()
    settings(slot, brain, provider)
  }
  for (const [id, name] of Object.entries(providerButtons)) {
    $(id).onclick = () => {
      const configured = $('launchCredentials').hidden && $('launchLocalPanel').hidden
      if (name === 'proxy' || name === 'codex' || configured) return openSettings(null, name === 'local' ? 'ollama' : name)
      if (provider !== name) {
        provider = name
        $('launchKey').value = ''
        confirmedKeyProvider = null
        $('launchError').hidden = true
        resetTest()
        update()
      }
      if (name === 'local') {
        scanLocal()
      } else {
        $('launchKey').focus()
      }
    }
  }
  $('launchSettings').onclick = () =>
    openSettings(
      $('launchReady').hidden ? null : caps.defaultVisionSlot,
      $('launchCredentials').hidden ? ($('launchLocalPanel').hidden ? null : 'ollama') : provider,
    )
  function openTrial() {
    closeSettings?.()
    const needsTeardown = Boolean(getCfg?.()?.desktop && !trial.isActive())
    const teardown = needsTeardown ? call('configure', { ...defaults }).catch(() => {}) : null
    show(true, 'trial', needsTeardown ? { forceSetup: true, waitFor: teardown } : undefined)
    return true
  }
  activeTrialOpener = openTrial
  globalThis.openKeylessTrial = openKeylessTrial

  return {
    show,
    openKeylessTrial: openTrial,
    isTrialActive: () => trial.isActive(),
    stopTrial: trial.stop,
    onTrialState: (state) => trial.onState(state),
    onTrialConfigured: (nextCfg) => trial.onConfigured(nextCfg),
    endTrial: (opts) => trial.end(opts),
    stopCheck,
    phraseTranscript,
    refresh(next, voiceState) {
      if (caps !== next) {
        $('launchGuide').checked =
          $('launchPrelocate').checked =
          $('launchAx').checked =
            false
        $('launchAskPolicy').value = preferredAskPolicy()
      }
      caps = next
      update(voiceState)
      if (trial.isActive()) trial.update()
    },
  }
}
