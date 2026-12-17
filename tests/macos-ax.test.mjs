import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import {
  assertAxAgreement,
  collectAxControls,
  readMacAxControls,
  resolveAxTarget,
  verifyAxAgreement,
} from '../desktop/macos-ax.mjs'
import { requestText } from '../desktop/vision.mjs'
import { defaults } from '../src/session.mjs'

const area = { x: 100, y: 50, width: 1000, height: 800 }

function sampleTree() {
  return {
    role: 'AXApplication',
    title: 'Editor',
    children: [
      {
        role: 'AXWindow',
        title: 'Settings',
        bounds: { x: 100, y: 50, width: 1000, height: 800 },
        children: [
          {
            role: 'AXGroup',
            title: 'Account',
            bounds: { x: 120, y: 100, width: 440, height: 300 },
            children: [
              {
                role: 'AXTextField',
                title: 'Email',
                value: 'ada@example.com',
                enabled: true,
                focused: true,
                bounds: { x: 140, y: 140, width: 260, height: 32 },
              },
              {
                role: 'AXButton',
                title: 'Save',
                enabled: false,
                bounds: { x: 150, y: 210, width: 100, height: 40 },
              },
            ],
          },
          {
            role: 'AXGroup',
            title: 'Notifications',
            bounds: { x: 600, y: 100, width: 440, height: 300 },
            children: [
              {
                role: 'AXCheckBox',
                title: 'Email alerts',
                enabled: true,
                checked: true,
                bounds: { x: 620, y: 140, width: 180, height: 28 },
              },
              {
                role: 'AXButton',
                title: 'Save',
                enabled: true,
                bounds: { x: 650, y: 210, width: 100, height: 40 },
              },
            ],
          },
          // Control outside the shared area must be excluded.
          {
            role: 'AXButton',
            title: 'Help',
            enabled: true,
            bounds: { x: 1200, y: 210, width: 80, height: 40 },
          },
          // Control covered by Open Skydive's own panel mask must be excluded.
          {
            role: 'AXButton',
            title: 'Approve',
            enabled: true,
            bounds: { x: 880, y: 740, width: 140, height: 40 },
          },
        ],
      },
    ],
  }
}

test('importing macos-ax.mjs does not eagerly load koffi and degrades cleanly when AX is unavailable', () => {
  const require = createRequire(import.meta.url)
  const koffiLoaded = Object.keys(require.cache).some((id) => id.includes('koffi'))
  assert.equal(koffiLoaded, false)

  assert.deepEqual(
    readMacAxControls({ platform: 'linux', systemPreferences: { isTrustedAccessibilityClient: () => true }, pid: 999999, area }),
    [],
  )
  assert.deepEqual(
    readMacAxControls({ platform: 'darwin', systemPreferences: { isTrustedAccessibilityClient: () => false }, pid: 999999, area }),
    [],
  )
  assert.deepEqual(
    readMacAxControls({
      platform: 'darwin',
      systemPreferences: { isTrustedAccessibilityClient: () => true },
      pid: process.pid,
      area,
    }),
    [],
  )
})

test('macOS AX disambiguates duplicate Save buttons by panel, excludes outside/panel controls, and rejects disabled buttons', () => {
  const panelMask = { x: 860, y: 720, width: 220, height: 110 }
  const controls = readMacAxControls({
    pid: process.pid + 1,
    area,
    panel: panelMask,
    api: { readTree: () => sampleTree() },
  })

  assert.deepEqual(
    controls.map((c) => [c.panel, c.name, c.role, c.enabled]),
    [
      ['Account', 'Email', 'AXTextField', true],
      ['Account', 'Save', 'AXButton', false],
      ['Notifications', 'Email alerts', 'AXCheckBox', true],
      ['Notifications', 'Save', 'AXButton', true],
    ],
  )

  const enabledSave = resolveAxTarget(controls, { label: 'Save', panel: 'Notifications' })
  assert.equal(enabledSave.ok, true)
  assert.equal(enabledSave.control.panel, 'Notifications')
  // Center (650 + 50 - 100) / 1000 = 600; (210 + 20 - 50) / 800 = 225
  assert.equal(enabledSave.control.x, 600)
  assert.equal(enabledSave.control.y, 225)

  // Requesting the disabled Save button in Account must reject instead of clicking Notifications Save.
  const disabledSave = resolveAxTarget(controls, { label: 'Save', panel: 'Account' })
  assert.equal(disabledSave.ok, false)
  assert.equal(disabledSave.reason, 'disabled')

  assert.throws(
    () =>
      assertAxAgreement({
        action: { name: 'click', x: 100, y: 225 },
        axControls: controls,
      }),
    /已禁用/,
  )
})

test('disambiguates two enabled Save buttons by requested panel and rejects ambiguous matches without a panel', () => {
  const tree = sampleTree()
  tree.children[0].children[0].children[1].enabled = true
  const controls = collectAxControls(tree, { area })

  assert.equal(resolveAxTarget(controls, { label: 'Save' }).reason, 'ambiguous')
  const account = resolveAxTarget(controls, { label: 'Save', panel: 'Account' })
  assert.equal(account.ok, true)
  assert.equal(account.control.x, 100)

  const notifications = resolveAxTarget(controls, { label: 'Save', panel: 'Notifications' })
  assert.equal(notifications.ok, true)
  assert.equal(notifications.control.x, 600)
})

test('falls back to vision when a canvas has no accessible controls', () => {
  const canvasTree = {
    role: 'AXApplication',
    children: [
      {
        role: 'AXWindow',
        title: 'Practice Canvas',
        bounds: area,
        children: [
          {
            role: 'AXWebArea',
            title: 'Poster Canvas',
            bounds: area,
            children: [
              { role: 'AXGroup', title: 'Canvas Surface', bounds: { x: 140, y: 90, width: 700, height: 500 }, children: [] },
            ],
          },
        ],
      },
    ],
  }
  const controls = collectAxControls(canvasTree, { area })
  assert.deepEqual(controls, [])
  assert.deepEqual(
    verifyAxAgreement({
      action: { name: 'click', x: 420, y: 310 },
      axControls: controls,
    }),
    { ok: true, mode: 'vision-fallback' },
  )

  const wireWithoutAx = JSON.parse(requestText({ goal: 'Click Sunset', config: defaults, history: [], memory: [], rounds: 1 }))
  assert.equal('accessibleControls' in wireWithoutAx, false)

  const sampleControls = collectAxControls(sampleTree(), { area })
  const wireWithAx = JSON.parse(
    requestText({
      goal: 'Save Notifications',
      config: defaults,
      history: [],
      memory: [],
      rounds: 1,
      accessibleControls: sampleControls,
    }),
  )
  assert.equal(wireWithAx.accessibleControls.length, sampleControls.length)
})

test('pauses when the accessibility tree and visible screen disagree', () => {
  const controls = collectAxControls(sampleTree(), { area })

  // 1. AX label ("Save") disagrees with OCR text ("Delete") at the target point.
  const mismatch = verifyAxAgreement({
    action: { name: 'click', x: 600, y: 225 },
    axControls: controls,
    ocrLabels: [{ text: 'Delete', x: 600, y: 225, width: 70, height: 24 }],
  })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.reason, 'disagreement')
  assert.throws(
    () =>
      assertAxAgreement({
        action: { name: 'click', x: 600, y: 225 },
        axControls: controls,
        ocrLabels: [{ text: 'Delete', x: 600, y: 225, width: 70, height: 24 }],
      }),
    /不一致/,
  )

  // 2. AX claims an enabled button at (600, 225), but screen pixels are blank/obscured.
  const blankScreen = verifyAxAgreement({
    action: { name: 'click', x: 600, y: 225 },
    axControls: controls,
    evidence: { width: 768, height: 512 },
    inspect: () => false,
  })
  assert.equal(blankScreen.ok, false)
  assert.equal(blankScreen.reason, 'disagreement')

  // 3. Matching OCR label and textured screen pixels succeed cleanly.
  const aligned = verifyAxAgreement({
    action: { name: 'click', x: 600, y: 225 },
    axControls: controls,
    ocrLabels: [{ text: 'Save', x: 600, y: 225, width: 70, height: 24 }],
    evidence: { width: 768, height: 512 },
    inspect: () => true,
  })
  assert.equal(aligned.ok, true)
  assert.equal(aligned.control.name, 'Save')
})
