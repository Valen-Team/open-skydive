import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CATEGORY_DEFINITIONS,
  PROVENANCE_SOURCES,
  SCHEMA_VERSION,
  TASK_STATUSES,
  compareWithBaseline,
  nearestRankPercentile,
  parseCliArgs,
  renderMarkdownReport,
  runBenchmarkSuite,
} from '../tools/benchmark-suite.mjs'

test('nearestRankPercentile computes exact nearest-rank percentiles and even medians', () => {
  assert.equal(nearestRankPercentile([], 50), null)
  assert.equal(nearestRankPercentile([10], 50), 10)
  assert.equal(nearestRankPercentile([10, 20, 30, 40], 50), 25)
  assert.equal(nearestRankPercentile([10, 20, 30, 40, 50], 50), 30)
  assert.equal(nearestRankPercentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10)
})

test('runBenchmarkSuite produces complete 30-task schema with strict provenance separation', async () => {
  const report = await runBenchmarkSuite({ skipSpeech: true })

  assert.equal(report.schemaVersion, SCHEMA_VERSION)
  assert.equal(report.summary.total, 30)
  assert.equal(report.categories.length, 6)

  const expectedCounts = CATEGORY_DEFINITIONS.map((c) => c.expectedCount)
  assert.deepEqual(expectedCounts, [5, 5, 5, 5, 6, 4])
  assert.deepEqual(
    report.categories.map((c) => c.total),
    expectedCounts,
  )

  let taskCount = 0
  for (const cat of report.categories) {
    assert.equal(cat.passed + cat.failed + cat.unsupported + cat.untested, cat.total)
    for (const task of cat.tasks) {
      taskCount++
      assert.ok(TASK_STATUSES.includes(task.status), `Invalid status ${task.status}`)
      assert.ok(PROVENANCE_SOURCES.includes(task.source), `Invalid source ${task.source}`)
      assert.equal(typeof task.durationMs, 'number')
    }
  }
  assert.equal(taskCount, 30)

  const sourceSum = PROVENANCE_SOURCES.reduce((acc, s) => acc + report.summary.bySource[s].total, 0)
  assert.equal(sourceSum, 30)
  assert.equal(report.summary.bySource.real_device.total, 0)
  assert.equal(report.summary.failed, 0)

  const m = report.metrics
  for (const key of [
    'firstTrialCompletionMs',
    'speechColdStartMs',
    'speechWarmStartMs',
    'speechEndToFirstProposalMs',
    'pointerBorrowReturnMs',
    'interruptToStopMs',
  ]) {
    assert.ok(m[key], `Missing metric ${key}`)
    assert.ok(PROVENANCE_SOURCES.includes(m[key].source))
    assert.equal(m[key].unit, 'ms')
    assert.equal(typeof m[key].n, 'number')
  }
  assert.equal(m.duplicateInputs.count, 0)
  assert.equal(m.duplicateInputs.passed, true)
  assert.equal(m.postCancelActions.count, 0)
  assert.equal(m.postCancelActions.passed, true)
  assert.equal(typeof m.meanConfirmations.mean, 'number')

  const md = renderMarkdownReport(report)
  assert.match(md, /Strict provenance notice/i)
  for (const src of PROVENANCE_SOURCES) {
    assert.ok(md.includes('`' + src + '`'), `Markdown missing provenance source ${src}`)
  }
  assert.match(md, /Duplicate inputs \(target 0\)/)
  assert.match(md, /Post-cancel actions \(target 0\)/)
})

test('runBenchmarkSuite executes all 30 tasks against real-shaped v0.7.0 module contracts', async () => {
  // Real-shaped 07b desktop/control-numbers.mjs contract
  const mockControlNumbers = {
    selectControlNumberTargets: (obs) => {
      assert.ok(Array.isArray(obs.candidates), 'observation.candidates required')
      assert.ok(obs.bindings && typeof obs.bindings === 'object', 'observation.bindings required')
      const items = obs.candidates.slice(0, 48).map((c, idx) => ({ ...c, number: idx + 1 }))
      return {
        items,
        totalEligible: obs.candidates.length,
        truncated: obs.candidates.length > 48,
        readOnly: Boolean(obs.readOnly),
        occlusionVerified: obs.occlusionVerified !== false,
        reason: null,
      }
    },
    createControlNumberController: ({ localAx, getConfig }) => {
      let active = null
      return {
        show: async () => {
          const cfg = getConfig()
          assert.equal(cfg.desktop, true)
          assert.equal(cfg.localAx, true)
          const res = await localAx.snapshot()
          active = res.observation.candidates.slice(0, 48).map((c, idx) => ({ ...c, number: idx + 1 }))
          return { ok: true, count: active.length, items: active }
        },
        invalidate: () => {
          active = null
          return true
        },
        resolveNumber: async (num, gesture) => {
          if (!active) throw Error('invalidated')
          const found = active.find((c) => c.number === num)
          if (!found) throw Error('missing')
          return {
            status: 'resolved',
            action: { name: gesture || 'click', x: found.x, y: found.y },
            item: found,
          }
        },
        resolveByName: async (label, gesture) => {
          assert.equal(gesture, 'click')
          const res = await localAx.snapshot()
          const matches = res.observation.candidates
            .filter((c) => c.name === label)
            .map((c, idx) => ({ ...c, number: idx + 1 }))
          if (matches.length >= 2) {
            active = matches
            return {
              status: 'disambiguate',
              count: matches.length,
              items: matches,
              message: `Found ${matches.length} ${label} controls`,
            }
          }
          return { status: 'resolved', action: { name: gesture, x: matches[0].x, y: matches[0].y }, item: matches[0] }
        },
      }
    },
  }

  // Real-shaped 03 desktop/ax-windows.mjs contract
  const mockAxWindows = {
    WIN_CONTROL_TYPE: { WINDOW: 50032, GROUP: 50026, BUTTON: 50000, EDIT: 50004 },
    createWindowsAxReader: (api) => ({
      snapshot: () => {
        const winRef = api.elementFromHandle(api.getForegroundWindow()).ref
        api.release(winRef)
        return {
          ok: true,
          observation: {
            windowId: '5000:1001',
            candidates: [{ id: 'c1', role: 'button', name: 'Save', context: 'Profile' }],
            protectedRects: [{ x: 40, y: 200, width: 220, height: 32 }],
          },
        }
      },
    }),
  }

  // Real-shaped 03 desktop/ax-linux.mjs contract
  const mockAxLinux = {
    LINUX_ROLE: { APPLICATION: 75, FRAME: 23, PANEL: 38, PUSH_BUTTON: 43, PASSWORD_TEXT: 39 },
    createLinuxAxReader: (api) => ({
      snapshot: () => {
        const d = api.getDesktop()
        api.release(d)
        return {
          ok: true,
          observation: {
            windowId: '5000:win1',
            candidates: [{ id: 'c1', role: 'button', name: 'Save', context: 'Preferences' }],
            protectedRects: [{ x: 40, y: 200, width: 200, height: 30 }],
          },
        }
      },
    }),
  }

  // Real-shaped 09 src/workflows.mjs contract
  const mockWorkflows = {
    extractWorkflowDraft: (rec) => {
      const kept = []
      let excludedSensitiveCount = 0
      for (const s of rec.steps) {
        if (s.sensitiveFocused || s.role === 'AXSecureTextField' || /sk-proj-/.test(s.text || '')) {
          excludedSensitiveCount++
        } else if (s.name === 'type') {
          kept.push({ ...s, text: `{{${s.target}}}` })
        } else {
          kept.push(s)
        }
      }
      return {
        excludedSensitiveCount,
        warnings: [],
        workflow: {
          name: rec.goal,
          scope: 'desktop',
          steps: kept,
          params: [{ name: 'Title', label: 'Title', defaultValue: '' }],
        },
      }
    },
    validateWorkflow: (wf) => wf,
    assertNoSensitivePayload: (serialized) => {
      if (/sk-proj-|SuperSecretPass/.test(serialized)) throw Error('sensitive payload')
    },
    extractPlaceholders: (wf) =>
      wf.steps
        .flatMap((s) => [...String(s.text || '').matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1])),
    resolveWorkflowParams: (wf, vals) => ({
      missing: wf.params.filter((p) => !vals[p.name] && !p.defaultValue),
    }),
    renderWorkflowSteps: (wf, vals) =>
      wf.steps.map((s) =>
        s.text ? { ...s, text: s.text.replace(/\{\{([^}]+)\}\}/g, (_, k) => vals[k] ?? '') } : s,
      ),
  }

  // Real-shaped 08 desktop/walkthrough.mjs contract
  class MockGuidedWalkthrough {
    constructor({ observe, inspect, overlay, sleep }) {
      this.observe = observe
      this.inspect = inspect
      this.overlay = overlay
      this.sleep = sleep
      this.generationId = 0
    }
    scopeChange() {
      this.generationId++
      this.overlay({ name: 'clear' })
      return this.generationId
    }
    cancel() {
      return this.scopeChange()
    }
    async run({ goal, update }) {
      this.generationId++
      for (let i = 0; i < 4; i++) {
        const obs = await this.observe()
        const dec = await this.inspect({ goal }, obs)
        if (dec.status === 'complete') {
          update?.('done', dec.message, { walkthrough: { status: 'complete' } })
          return dec
        }
        if (dec.status === 'paused') {
          update?.('paused', dec.message, { walkthrough: { status: 'paused', reason: dec.reason } })
          return dec
        }
        if (dec.status === 'step' && dec.highlight) {
          this.overlay(dec.highlight)
          await this.sleep()
        }
      }
    }
  }
  const mockWalkthrough = {
    sanitizeWalkthroughProposal: (raw) =>
      raw?.highlight?.name === 'type'
        ? { status: 'paused', reason: 'input_blocked', blockedInput: true, sanitizedFromInput: true }
        : raw,
    GuidedWalkthrough: MockGuidedWalkthrough,
  }

  // Real-shaped 06 src/background-browser.mjs contract
  const mockBgBrowser = {
    normalizeBackgroundSearchRequest: ({ url, query }) => {
      const parsed = new URL(url)
      return {
        domain: parsed.hostname,
        entryUrl: parsed.href,
        query,
        policy: { allowedHosts: [parsed.hostname] },
      }
    },
    createScopePolicy: ({ entryUrl }) => {
      const parsed = new URL(entryUrl)
      return { allowedHosts: [parsed.hostname], protocol: 'https:' }
    },
    isBackgroundUrlAllowed: (rawUrl, policy) => {
      const u = new URL(rawUrl)
      const allowed = u.protocol === 'https:' && policy.allowedHosts.includes(u.hostname)
      return { allowed }
    },
    isReadOnlyMethod: (m) => ['GET', 'HEAD'].includes(String(m).toUpperCase()),
    verifyBackgroundSnapshot: (snap, req) => {
      if (snap.signals?.hasCaptcha) return { status: 'blocked', blockCode: 'captcha', sources: [] }
      if (snap.signals?.hasPasswordInput || snap.signals?.hasLoginForm) {
        return { status: 'blocked', blockCode: 'login_required', sources: [] }
      }
      const sources = (snap.links || [])
        .filter((l) => new URL(l.href).hostname === req.domain)
        .map((l) => ({ url: l.href, title: l.text }))
      return { status: 'matched', verified: true, sources }
    },
  }

  const report = await runBenchmarkSuite({
    skipSpeech: true,
    modules: {
      controlNumbers: mockControlNumbers,
      axWindows: mockAxWindows,
      axLinux: mockAxLinux,
      linuxAxWired: true,
      workflowsSrc: mockWorkflows,
      walkthrough: mockWalkthrough,
      bgBrowserSrc: mockBgBrowser,
    },
  })

  assert.equal(report.summary.total, 30)
  assert.equal(report.summary.passed, 30)
  assert.equal(report.summary.failed, 0)
  assert.equal(report.summary.unsupported, 0)
  assert.equal(report.summary.untested, 0)
})

test('compareWithBaseline supports v0.6.2 frozen baseline format and blocks cross-hardware speedup deltas', async () => {
  const report = await runBenchmarkSuite({ skipSpeech: true })

  const sameHwBaseline = {
    capturedAt: '2026-12-19T14:10:28.590Z',
    baselineVersion: '0.6.2',
    baselineCommit: '101868509345358ef7350641b243859e675bbd31',
    environment: {
      os: report.environment.os,
      arch: report.environment.arch,
      cpu: report.environment.cpu,
      ramBytes: report.environment.ramBytes,
      electron: report.environment.electron,
    },
    metrics: {
      pointerBorrowReturnSimulatedMs: { n: 15, p50: 16.84, p95: 26.27 },
      cancelToStopSimulatedMs: { n: 15, p50: 0, p95: 0 },
      duplicateInputs: 0,
      postCancelActions: 0,
    },
    thirtyTaskBaseline: {
      total: 30,
      passed: 16,
      failed: 0,
      unsupported: 14,
      untested: 0,
      categories: CATEGORY_DEFINITIONS.map((c, idx) => ({
        category: c.titleZh,
        total: c.expectedCount,
        passed: [5, 0, 3, 5, 3, 0][idx],
        failed: 0,
        unsupported: [0, 5, 2, 0, 3, 4][idx],
        untested: 0,
      })),
    },
  }

  const sameCmp = compareWithBaseline(report, sameHwBaseline)
  assert.equal(sameCmp.sameHardware, true)
  assert.equal(sameCmp.crossHardwareSpeedupDisabled, false)
  const ptrRow = sameCmp.metrics.find((r) => r.metric === 'pointerBorrowReturnMs')
  assert.equal(ptrRow.comparable, true)
  assert.equal(typeof ptrRow.p50DeltaMs, 'number')
  const firstTrialRow = sameCmp.metrics.find((r) => r.metric === 'firstTrialCompletionMs')
  assert.equal(firstTrialRow.comparable, false)
  assert.equal(firstTrialRow.reason, 'missing_in_baseline')

  const diffHwBaseline = {
    ...sameHwBaseline,
    environment: {
      ...sameHwBaseline.environment,
      cpu: 'Different CPU X99',
    },
  }
  const diffCmp = compareWithBaseline(report, diffHwBaseline)
  assert.equal(diffCmp.sameHardware, false)
  assert.equal(diffCmp.crossHardwareSpeedupDisabled, true)
  for (const row of diffCmp.metrics) {
    assert.equal(row.comparable, false)
    assert.equal(row.reason, 'different_hardware')
    assert.equal(row.p50DeltaMs, null)
    assert.equal(row.p95DeltaMs, null)
  }

  const mismatchBaseline = {
    ...report,
    metrics: {
      ...report.metrics,
      pointerBorrowReturnMs: {
        ...report.metrics.pointerBorrowReturnMs,
        source: 'real_device',
      },
    },
  }
  const misCmp = compareWithBaseline(report, mismatchBaseline)
  const misPtr = misCmp.metrics.find((r) => r.metric === 'pointerBorrowReturnMs')
  assert.equal(misPtr.comparable, false)
  assert.equal(misPtr.reason, 'provenance_mismatch')
  assert.equal(misPtr.p50DeltaMs, null)
})

test('CLI flags write valid JSON and Markdown reports cleanly with --skip-speech', () => {
  const opts = parseCliArgs(['--baseline', 'b.json', '--out-json', 'out.json', '--out-md', 'out.md', '--skip-speech'])
  assert.deepEqual(opts, {
    baseline: 'b.json',
    jsonOut: 'out.json',
    mdOut: 'out.md',
    format: 'markdown',
    skipSpeech: true,
  })

  const dir = mkdtempSync(join(tmpdir(), 'skydive-bench-cli-'))
  try {
    const jsonPath = join(dir, 'report.json')
    const mdPath = join(dir, 'report.md')
    const basePath = join(dir, 'baseline.json')
    writeFileSync(
      basePath,
      JSON.stringify({
        baselineVersion: '0.6.2',
        environment: { os: 'Other OS', arch: 'x64', cpu: 'Other', ramBytes: 1024 },
        thirtyTaskBaseline: { total: 30, passed: 16, failed: 0, unsupported: 14, untested: 0, categories: [] },
      }),
    )
    execFileSync(
      process.execPath,
      ['tools/benchmark-suite.mjs', '--skip-speech', '--baseline', basePath, '--json', jsonPath, '--md', mdPath],
      { encoding: 'utf8' },
    )
    const parsed = JSON.parse(readFileSync(jsonPath, 'utf8'))
    const md = readFileSync(mdPath, 'utf8')
    assert.equal(parsed.summary.total, 30)
    assert.equal(parsed.comparison.sameHardware, false)
    assert.match(md, /Baseline comparison vs 0\.6\.2/)
    assert.match(md, /different_hardware/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
