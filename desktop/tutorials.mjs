const step = (target, expect, instruction) => ({ target, expect, instruction })
const library = new Map([
  [
    'browser',
    {
      title: 'Chrome · Camera permissions',
      steps: [
        step('Privacy and security', 'Site settings', 'Chrome Settings → Privacy and security'),
        step('Site settings', 'Camera', 'Open Site settings.'),
        step('Camera', 'Sites can ask to use your camera', 'Open Camera to check the default permission.'),
      ],
    },
  ],
  [
    'python',
    {
      title: 'VS Code · Choose a Python interpreter',
      steps: [
        step(
          'Python: Select Interpreter',
          'Enter interpreter path...',
          'Choose Python: Select Interpreter from the Command Palette.',
        ),
        step('Enter interpreter path...', 'Find...', 'Choose Enter interpreter path… to select the Python binary.'),
        step('Find...', 'Open', 'Click Find… then choose your Python executable in the file picker.'),
      ],
    },
  ],
  [
    'obs',
    {
      title: 'OBS · Recording quality',
      steps: [
        step('Settings', 'Output', 'Open OBS Settings.'),
        step('Output', 'Recording Quality', 'Select Output to inspect the recording quality in Simple mode.'),
      ],
    },
  ],
])

export const tutorialHelp =
  '输入 /tutorial browser（Chrome Settings）、/tutorial python（VS Code 命令面板中搜索 Python: Select Interpreter）或 /tutorial obs（OBS 主窗口）。请使用英文界面和本地 OCR。'

function fields(value, names) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((k) => Object.hasOwn(value, k))
  )
}
const plain = (text) => typeof text === 'string' && text.length <= 100 && text.trim() && !/[\p{Cc}\p{Cf}<>]/u.test(text)

export function parseTutorial(input) {
  if (library.has(input)) return library.get(input)
  if (input.length <= 2500 && input.startsWith('{')) {
    let data
    try {
      data = JSON.parse(input)
    } catch {
      throw Error('教程 JSON 无效')
    }
    if (
      fields(data, ['title', 'steps']) &&
      plain(data.title) &&
      Array.isArray(data.steps) &&
      data.steps.length > 0 &&
      data.steps.length <= 12 &&
      data.steps.every((s) => fields(s, ['target', 'expect', 'instruction']) && Object.values(s).every(plain))
    )
      return data
    throw Error('教程仅接受标题和 1–12 个纯文本目标、提示与完成条件')
  }
  throw Error(tutorialHelp)
}

const normalize = (t) => t.trim().toLowerCase().replaceAll('…', '...').replace(/\s+/g, ' ')

// Keep the last shown target across a pause. An existing label alone never
// satisfies a step until we have first seen that target without the label.
export function tutorialReader({ steps }) {
  let shown = -1
  return ({ currentStep, completedSteps }, labels, history) => {
    const match = (text) => labels.filter((l) => normalize(l.text) === normalize(text))
    let i = currentStep ? currentStep.stepNumber - 1 : Math.max(shown, completedSteps.length)
    let verified
    const pause = (text) => ({
      status: 'paused',
      reason: 'ambiguous',
      message: '请检查版本、语言和当前页面，确保目标文字唯一且可见：' + text,
    })
    const expected = steps[i].expect
    const evidence = match(expected)
    if (evidence.length) {
      if (shown !== i || evidence.length !== 1) return pause(steps[i].target + ' → ' + expected)
      // Verification during the initial resume assessment has no active
      // walkthrough step. Record it here once, before exposing the next one.
      if (!currentStep && history?.length === i) {
        history.push({
          stepKey: 'tutorial-' + (i + 1),
          instruction: steps[i].instruction,
          expectedVisibleState: expected,
          evidence: expected,
          verifiedAt: performance.now(),
        })
      }
      if (++i === steps.length)
        return {
          status: 'complete',
          evidence: expected,
          message: '已看到 ' + expected + '，教程已完成。',
        }
      verified = { verifiedStep: currentStep?.stepKey, stepEvidence: expected }
    }
    const { target, expect, instruction } = steps[i]
    const matches = match(target)
    if (matches.length !== 1 || match(expect).length) return pause(target + ' → ' + expect)
    const [{ x, y, width, height }] = matches
    shown = i
    return {
      status: 'step',
      stepNumber: i + 1,
      totalSteps: steps.length,
      stepKey: 'tutorial-' + (i + 1),
      ...verified,
      instruction,
      expectedVisibleState: expect,
      highlight: { name: 'mark', shape: 'box', color: 'blue', x, y, width, height, label: String(i + 1) },
    }
  }
}
