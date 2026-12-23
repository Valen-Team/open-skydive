import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadConfig } from '../desktop/config.mjs'
import { buildDeciders, configureExecution, decisionProvider, developmentDecisions } from '../desktop/decision-provider.mjs'
import { checkRisk, createActionAssessor, createDecider, decisionReviewer } from '../desktop/dual-brain.mjs'
import { StalePlan } from '../src/planning-turn.mjs'
import { nativeGoalVerifier, planWithGoalCheck, requiresSave } from '../desktop/goal-check.mjs'
import { createSetup } from '../desktop/setup.mjs'

const signal = new AbortController().signal
const env = {
  BASE_URL: 'https://proxy.invalid/api/v1/responses',
  AUTH_TOKEN: 'private-proxy',
  VALEN_API_URL: 'https://original.invalid',
  VALEN_API_KEY: 'private-original',
  DECISION_BASE_URL: 'https://custom.invalid/prefix/v1',
  DECISION_MODEL: 'custom-fast',
  DECISION_API_KEY: 'private-custom',
  JEV_API_KEY: 'private-jev',
  JEV_MODEL: 'jev-1.14',
}
const select = (opts) => decisionProvider(loadConfig('/missing', opts))
async function source(opts) {
  const config = loadConfig('/missing', opts)
  return decisionProvider(config, await developmentDecisions(config, false))
}
const negative = { type: 'choice', choice: 'incomplete', probabilities: { complete: 0.01, incomplete: 0.99, unknown: 0 } }
const normalized = {
  ...negative,
  name: 'goal_status',
  probabilities: Object.entries(negative.probabilities).map(([value, probability]) => ({ value, probability })),
}

test('native providers use only the selected credential, model and URL for goal decisions', async () => {
  for (const [id, url, model, key] of [
    ['valen', 'https://original.invalid/v1/decisions', 'valen-4b', 'private-original'],
    ['proxy', 'https://proxy.invalid/api/v1/decisions', 'custom-fast', 'private-proxy'],
    ['decisions', 'https://custom.invalid/prefix/v1/decisions', 'custom-fast', 'private-custom'],
    ['jev', 'https://api.typesafe.ai/v1/systemone', 'jev-1.14', 'private-jev'],
  ]) {
    const provider = await source({ ...env, SKYDIVE_DUAL_DECIDER: id })
    assert.doesNotMatch(JSON.stringify(provider), /private-/)
    const result = await nativeGoalVerifier(provider).decide(
      { goal: 'Select red', visibleState: { selection: 'Blue' } },
      signal,
      async (endpoint, init) => {
        assert.equal(endpoint, url)
        assert.equal(init.headers.Authorization, 'Bearer ' + key)
        assert.equal(init.redirect, 'error')
        assert.equal(JSON.parse(init.body).model, model)
        assert.doesNotMatch(init.body, /private-/)
        return Response.json({ answers: id === 'jev' ? { goal_status: negative } : [normalized] })
      },
    )
    assert.equal(result.choice, 'incomplete')
    assert.equal(result.probability, 0.99)
  }
})

test('explicit profiles never silently use another service, and no unrelated URL can break startup', async () => {
  for (const id of ['proxy', 'decisions', 'jev', 'planner', 'constructor'])
    assert.equal(select({ SKYDIVE_DUAL_DECIDER: id, OPENAI_API_KEY: 'not-a-decision-key' }), null)
  assert.equal(select({ ...env, DECISION_BASE_URL: 'invalid' }).name, 'Valen')
  assert.equal(select({ VALEN_DISABLED: '1' }), null)
  assert.equal((await source({ ...env, VALEN_DISABLED: '1', SKYDIVE_DUAL_DECIDER: 'proxy' })).name, 'llm-proxy')
  assert.equal((await source({ ...env, SKYDIVE_DUAL_DECIDER: 'proxy', DECISION_MODEL: '' })).model, 'valen-4b')
  assert.equal(requiresSave('先别保存'), false)
  assert.equal(requiresSave('分别保存'), true)
})

test('custom deciders can decline risk and conflicting votes do not authorize low risk', async () => {
  const provider = { async query() {
    return { answers: [{ name: 'risk', type: 'choice', choice: 'low',
      probabilities: [{ value: 'low', probability: 1 }, { value: 'needs_review', probability: 1 }] }] }
  } }
  const result = await checkRisk(createDecider(provider), {
    action: { name: 'click', x: 30, y: 50 }, scene: { state: {}, frame: 'frame' }, signal,
  })
  assert.equal(result, 'unknown')
})

const box = { type: 'bbox', name: 'target_bbox', bbox: [0.03, 0.397, 0.181, 0.441], point: [0.105, 0.419], confidence: 0.97 }
const text = { x: 70, y: 412 }
const task = { goal: 'Click on Appearance', landmarks: [text, { x: 70, y: 450 }] }
const noFallback = () => assert.fail('No fallback expected')

test('an explicit click starts one independent read before proposal and cannot transfer a cancelled read', async () => {
  let calls = 0
  const decide = async ({ input, image }) => {
    calls++
    assert.equal(input.point, null)
    assert.equal(image, 'unmarked')
    return [box]
  }
  const review = decisionReviewer(decide, task, 'unmarked', null, noFallback, null, signal)
  assert.equal(calls, 1)
  await review(text, signal)
  assert.equal(calls, 1)
  const draft = new AbortController()
  const cancelled = decisionReviewer(decide, task, 'unmarked', null, noFallback, null, draft.signal)
  draft.abort()
  await assert.rejects(cancelled(text, signal), { name: 'AbortError' })
})

test('row boxes can select a single local landmark but never excuse a second candidate or a shifted proposal', async () => {
  const review = (view, b) => decisionReviewer(async () => [b], view, 'raw', null, noFallback)
  await review(task, box)(text, signal)
  await assert.rejects(review(task, box)({ ...text, x: 74 }, signal), /不一致/)
  await assert.rejects(review({ ...task, landmarks: [text, { x: 152, y: 417 }] }, box)(text, signal), /不一致/)
  await assert.rejects(review(task, { ...box, confidence: 0.79 })(text, signal), /不一致/)
  await assert.rejects(review(task, { ...box, bbox: [0, 0, 1, 1] })(text, signal), /不一致/)
})

const vote = (name, choice) => ({ name, type: 'choice', choice, probabilities: [{ value: choice, probability: 0.99 }] })

test('early risk only covers the identical click, focus and frame of an active spoken step', async () => {
  const controller = new AbortController()
  const calls = []
  const review = decisionReviewer(async ({ questions, input }) => {
    calls.push(questions[0].name)
    if (questions[0].name === 'target_bbox') return [box]
    assert.deepEqual(input.proposed_action.point, [0.07, 0.412])
    return [vote('risk', 'low')]
  }, { ...task, unit: true }, 'raw', null, noFallback, null, controller.signal)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, ['target_bbox', 'risk'])
  const click = { name: 'click', ...text }
  const scene = { frame: 'raw', state: {} }
  await review(click, signal)
  assert.equal(await review.preparedRisk(click, scene), 'low')
  assert.equal(review.preparedRisk(click, { ...scene, frame: 'changed' }), undefined)
  assert.equal(review.preparedRisk(click, { ...scene, state: { focusedTarget: 'Send' } }), undefined)
  assert.equal(review.preparedRisk({ ...click, x: 71 }, scene), undefined)
  assert.equal(review.preparedRisk({ ...click, name: 'double_click' }, scene), undefined)
  controller.abort()
  assert.equal(review.preparedRisk(click, scene), undefined)
})

test('one native request checks the step and goal, and a failed step overrides a positive goal', async () => {
  const requests = [], plans = []
  const verifier = nativeGoalVerifier({ async query(request) {
    requests.push(request)
    return { answers: [vote('goal_status', 'complete'), vote('step_done', 'not_applied')] }
  } })
  const effect = 'Appearance is selected'
  await assert.rejects(planWithGoalCheck({
    verifier, task: { ...task, canVerifyGoal: () => true }, visibleState: {}, image: 'after', signal,
    outcome: { observation: { expected_effect: effect }, effect },
    async plan(_, feedback) { plans.push(feedback); return [{ name: 'done' }] },
  }), /无法确认/)
  assert.deepEqual(plans, [undefined, { result: 'not_applied', expectedEffect: effect }])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].image, 'after')
  assert.deepEqual(requests[0].questions.map((q) => q.name), ['goal_status', 'step_done'])
})

test('a pending save asks only about the last step and ignores unsolicited goal votes', async () => {
  const requests = []
  const verifier = nativeGoalVerifier({ async query(request) {
    requests.push(request.questions.map((q) => q.name))
    return { answers: [vote('goal_status', 'complete'), vote('step_done', 'applied')] }
  } })
  await assert.rejects(planWithGoalCheck({
    verifier, task: { goal: 'Save the draft', canVerifyGoal: () => true }, signal,
    visibleState: { ocrRows: [['Save']] }, outcome: { observation: { expected_effect: 'Title filled' } },
    async plan() { return [{ name: 'done' }] },
  }), /无法确认/)
  assert.deepEqual(requests, [['step_done']])
})

function setupFixture(t, base) {
  const directory = mkdtempSync(join(tmpdir(), 'skydive-deciders-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  }
  return (options = {}) => createSetup({ base, safeStorage, directory, platform: 'linux', ...options })
}

function assertNoDeciders(deciders) {
  for (const key of ['goalVerifier', 'fastProvider', 'fastDecider', 'fastGoalVerifier'])
    assert.equal(deciders[key], null)
}

const dual = { mode: 'vision', desktop: true, brain: 'dual' }

test('development transports are bound to the original planner and recover only on clear', async (t) => {
  const base = loadConfig(devNull, {
    ...env,
    SKYDIVE_DUAL_DECIDER: 'proxy',
    SKYDIVE_GOAL_DECIDER: 'jev-proxy',
  })
  const development = await developmentDecisions(base, false)
  const build = (config) => buildDeciders(config, { base, development })
  const start = setupFixture(t, base)
  const initial = start()
  const original = build(initial.config)
  assert.ok(original.fastProvider)
  assert.ok(original.goalVerifier)
  initial.save({ provider: 'proxy', baseUrl: 'https://new.invalid', token: 'new-key', model: 'vision', persist: true })
  assertNoDeciders(build(initial.config))

  const restarted = start()
  assert.equal(restarted.status().source, 'saved')
  assert.equal(restarted.config.valenUrl, null)
  assertNoDeciders(build(restarted.config))
  assert.throws(() => configureExecution(dual, restarted.config, build(restarted.config)), /安装版不支持/)
  restarted.clear()
  assert.equal(build(restarted.config).fastProvider?.name, original.fastProvider.name)
  assert.equal(build(restarted.config).goalVerifier?.name, original.goalVerifier.name)

  const plannerOnly = loadConfig(devNull, { ...env, SKYDIVE_DUAL_DECIDER: 'planner' })
  assert.equal(decisionProvider(plannerOnly, development), null)
})

test('saving, restoring and unlocking a planner preserve independent Dual and OCR settings', (t) => {
  const base = loadConfig(devNull, { DEEPSEEK_API_KEY: 'old-deepseek' })
  const start = setupFixture(t, base)
  const setup = start()
  function check(config, slot) {
    const deciders = buildDeciders(config, { base })
    assert.equal(deciders.fastProvider?.name, 'Valen')
    assert.equal(deciders.fastProvider.model, 'valen-4b')
    assert.equal(deciders.goalVerifier?.name, 'Valen')
    assert.equal(deciders.fastGoalVerifier?.name, 'Valen')
    const settings = configureExecution(dual, config, deciders)
    assert.equal(settings.modelSlot, slot)
    assert.equal(settings.fastDecision, true)
    assert.equal(configureExecution({ ...dual, brain: 'single' }, config, deciders).fastDecision, false)
  }
  check(setup.config, 'deepseek')
  setup.save({ provider: 'deepseek', token: 'new-deepseek' })
  assert.equal(setup.config.valenUrl, null)
  check(setup.config, 'deepseek')
  setup.save({ provider: 'openai', token: 'new-openai', model: 'vision', persist: true })
  assert.equal(setup.config.deepseekKey, undefined)
  check(setup.config, 'primary')
  check(start().config, 'primary')
  const mac = start({ platform: 'darwin' })
  assert.equal(mac.status().source, 'locked')
  check(mac.config, 'deepseek')
  mac.unlock()
  assert.equal(mac.status().source, 'saved')
  check(mac.config, 'primary')
  mac.clear()
  assert.equal(mac.status().source, 'default')
  check(mac.config, 'deepseek')
})

test('saved planners use only the selected independent credentials and honor explicit opt-outs', async (t) => {
  for (const [id, url, key] of [
    ['valen', 'https://original.invalid/v1/decisions', 'private-original'],
    ['jev', 'https://api.typesafe.ai/v1/systemone', 'private-jev'],
    ['decisions', 'https://custom.invalid/prefix/v1/decisions', 'private-custom'],
  ]) {
    const base = loadConfig(devNull, { ...env, SKYDIVE_DUAL_DECIDER: id, SKYDIVE_GOAL_DECIDER: 'jev' })
    const setup = setupFixture(t, base)()
    setup.save({ provider: 'deepseek', token: 'new-planner-key' })
    const deciders = buildDeciders(setup.config, { base })
    assert.equal(configureExecution(dual, setup.config, deciders).fastDecision, true)
    assert.doesNotMatch(JSON.stringify(deciders), /private-|new-planner-key/)
    await deciders.fastGoalVerifier.decide(
      { goal: 'Select red', visibleState: { selection: 'Blue' } },
      signal,
      async (endpoint, init) => {
        assert.equal(endpoint, url)
        assert.equal(init.headers.Authorization, 'Bearer ' + key)
        assert.doesNotMatch(init.body, /private-|new-planner-key/)
        return Response.json({ answers: id === 'jev' ? { goal_status: negative } : [normalized] })
      },
    )
    setup.save({ provider: 'proxy', token: 'new-key', model: 'deepseek-v4.1-flash', baseUrl: 'https://new.invalid' })
    const text = buildDeciders(setup.config, { base })
    assert.equal(text.goalVerifier?.name, 'Jev')
    assert.equal(configureExecution({ mode: 'vision', modelSlot: 'primary', verifyGoal: true }, setup.config, text).verifyGoal, true)
  }

  const base = loadConfig(devNull, { VALEN_DISABLED: '1' })
  const setup = setupFixture(t, base)()
  assertNoDeciders(buildDeciders(base))
  setup.save({ provider: 'openai', token: 'new-key', model: 'vision' })
  const disabled = buildDeciders(setup.config, { base })
  assertNoDeciders(disabled)
  assert.equal(configureExecution(dual, setup.config, disabled).fastDecision, false)
  const missing = loadConfig(devNull, { SKYDIVE_DUAL_DECIDER: 'jev' })
  assert.throws(
    () => configureExecution(dual, setup.config, buildDeciders(setup.config, { base: missing })),
    /TYPESAFE_API_KEY/,
  )
})

test('configureExecution validates decider guards against active config rather than base', () => {
  // Explicitly disabling Valen allows planner-backed dual mode.
  const activeSaved = loadConfig(devNull, {
    VALEN_DISABLED: '1',
    CHAT_BASE_URL: 'http://127.0.0.1:11434/v1',
    CHAT_MODEL: 'qwen2.5vl',
  })
  const emptyDeciders = buildDeciders(activeSaved)
  const fallback = configureExecution(
    { mode: 'vision', modelSlot: 'chat', brain: 'dual', verifyGoal: true },
    activeSaved,
    emptyDeciders,
    true,
  )
  assert.equal(fallback.brain, 'dual')
  assert.equal(fallback.fastDecision, false)
  assert.equal(fallback.verifyGoal, false)

  // Packaged builds reject internal proxy profiles on the active config.
  const proxyConfig = loadConfig(devNull, {
    BASE_URL: 'https://proxy.invalid',
    AUTH_TOKEN: 'proxy-secret',
    DEEPSEEK_API_KEY: 'deep-secret',
    SKYDIVE_DUAL_DECIDER: 'proxy',
    SKYDIVE_GOAL_DECIDER: 'jev-proxy',
  })
  assert.throws(
    () => configureExecution({ mode: 'vision', modelSlot: 'deepseek', brain: 'dual' }, proxyConfig, buildDeciders(proxyConfig), true),
    /安装版不支持内部决策代理/,
  )
  assert.throws(
    () => configureExecution({ mode: 'vision', modelSlot: 'primary', verifyGoal: true }, proxyConfig, buildDeciders(proxyConfig), true),
    /安装版不支持内部决策代理/,
  )

  // Missing Jev key on active config rejects dual mode.
  const jevMissing = loadConfig(devNull, {
    DEEPSEEK_API_KEY: 'deep-secret',
    SKYDIVE_DUAL_DECIDER: 'jev',
  })
  assert.throws(
    () => configureExecution({ mode: 'vision', modelSlot: 'deepseek', brain: 'dual' }, jevMissing, buildDeciders(jevMissing), true),
    /TYPESAFE_API_KEY/,
  )

  // Incomplete custom decisions profile rejects non-guide dual mode, but allows guide mode.
  const incompleteDecisions = loadConfig(devNull, {
    DEEPSEEK_API_KEY: 'deep-secret',
    SKYDIVE_DUAL_DECIDER: 'decisions',
  })
  assert.throws(
    () => configureExecution({ mode: 'vision', modelSlot: 'deepseek', brain: 'dual' }, incompleteDecisions, buildDeciders(incompleteDecisions), true),
    /双脑决策服务配置不完整/,
  )
  const guideSettings = configureExecution(
    { mode: 'vision', modelSlot: 'deepseek', brain: 'dual', guide: true },
    incompleteDecisions,
    buildDeciders(incompleteDecisions),
    true,
  )
  assert.equal(guideSettings.guide, true)
  assert.equal(guideSettings.fastDecision, false)

  // Explicit planner profile allows dual mode without a fastProvider.
  const plannerConfig = loadConfig(devNull, {
    DEEPSEEK_API_KEY: 'deep-secret',
    SKYDIVE_DUAL_DECIDER: 'planner',
  })
  const plannerSettings = configureExecution(
    { mode: 'vision', modelSlot: 'deepseek', brain: 'dual' },
    plannerConfig,
    buildDeciders(plannerConfig),
    true,
  )
  assert.equal(plannerSettings.brain, 'dual')
  assert.equal(plannerSettings.fastDecision, false)

  // configureExecution forwards runtime gates so SKYDIVE_AX_TREE=0 and non-macOS always disable axTree.
  const axEnabled = configureExecution(
    { desktop: true, mode: 'vision', modelSlot: 'deepseek', brain: 'single', axTree: true, incremental: true, continuous: true, prelocate: true },
    plannerConfig,
    buildDeciders(plannerConfig),
    true,
    { platform: 'darwin', env: {} },
  )
  assert.equal(axEnabled.axTree, true)
  assert.equal(axEnabled.incremental, true)
  assert.equal(axEnabled.continuous, true)
  assert.equal(axEnabled.prelocate, false)

  const axBlocked = configureExecution(
    { desktop: true, mode: 'vision', modelSlot: 'deepseek', brain: 'single', axTree: true },
    plannerConfig,
    buildDeciders(plannerConfig),
    true,
    { platform: 'darwin', env: { SKYDIVE_AX_TREE: '0' } },
  )
  assert.equal(axBlocked.axTree, false)
})

test('decisionReviewer aborts immediately when per-call signal aborts during an in-flight early read or tagLabels wait', async () => {
  const early = new AbortController()
  const step = new AbortController()
  const gate = Promise.withResolvers()
  let fallbackCalled = false
  const review = decisionReviewer(
    () => gate.promise,
    task,
    'unmarked',
    null,
    () => {
      fallbackCalled = true
    },
    null,
    early.signal,
  )

  const stale = new StalePlan('focus')
  const pendingReview = review(text, step.signal)
  step.abort(stale)

  // Must reject immediately without waiting for the stalled early read or earlySignal.
  const outcome = await Promise.race([
    pendingReview.then(
      () => ({ status: 'resolved' }),
      (err) => ({ status: 'rejected', err }),
    ),
    new Promise((resolve) => setTimeout(() => resolve({ status: 'hung' }), 80)),
  ])
  assert.equal(outcome.status, 'rejected')
  assert.equal(outcome.err, stale)
  assert.equal(early.signal.aborted, false)
  assert.equal(fallbackCalled, false)
  gate.resolve([box])

  // Also abort immediately while waiting on streamTag OCR labels.
  const tagStep = new AbortController()
  const tagGate = Promise.withResolvers()
  const tagReview = decisionReviewer(
    async () => [box],
    { ...task, streamTag: true, label: 'Appearance', tagLabels: tagGate.promise },
    'unmarked',
    null,
    noFallback,
  )
  const tagPending = tagReview(text, tagStep.signal)
  await new Promise((resolve) => setImmediate(resolve))
  const tagReason = new StalePlan('body')
  tagStep.abort(tagReason)

  const tagOutcome = await Promise.race([
    tagPending.then(
      () => ({ status: 'resolved' }),
      (err) => ({ status: 'rejected', err }),
    ),
    new Promise((resolve) => setTimeout(() => resolve({ status: 'hung' }), 80)),
  ])
  assert.equal(tagOutcome.status, 'rejected')
  assert.equal(tagOutcome.err, tagReason)
  tagGate.resolve([])

  // Also abort immediately if fallback ignores reviewSignal after fast-brain abstains.
  const fbStep = new AbortController()
  const fbGate = Promise.withResolvers()
  let fbSignal
  const fbReview = decisionReviewer(
    async () => [],
    task,
    'unmarked',
    null,
    (_click, s) => {
      fbSignal = s
      return fbGate.promise
    },
  )
  const fbPending = fbReview(text, fbStep.signal)
  await new Promise((resolve) => setImmediate(resolve))
  const fbReason = new StalePlan('display')
  fbStep.abort(fbReason)

  const fbOutcome = await Promise.race([
    fbPending.then(
      () => ({ status: 'resolved' }),
      (err) => ({ status: 'rejected', err }),
    ),
    new Promise((resolve) => setTimeout(() => resolve({ status: 'hung' }), 80)),
  ])
  assert.equal(fbOutcome.status, 'rejected')
  assert.equal(fbOutcome.err, fbReason)
  assert.equal(fbSignal?.aborted, true)
  fbGate.resolve()
})

test('checkRisk aborts immediately when signal aborts while awaiting in-flight preparedRisk', async () => {
  const early = new AbortController()
  const step = new AbortController()
  const riskGate = Promise.withResolvers()
  const review = decisionReviewer(
    ({ questions }) => (questions[0].name === 'target_bbox' ? Promise.resolve([box]) : riskGate.promise),
    { ...task, unit: true },
    'raw',
    null,
    noFallback,
    null,
    early.signal,
  )
  await new Promise((resolve) => setImmediate(resolve))

  const click = { name: 'click', ...text }
  const scene = { frame: 'raw', state: {} }
  const pendingRisk = checkRisk(
    () => assert.fail('should reuse preparedRisk while still valid'),
    { action: click, scene, signal: step.signal, reviewer: review },
  )
  const reason = new StalePlan('target')
  step.abort(reason)

  const outcome = await Promise.race([
    pendingRisk.then(
      (value) => ({ status: 'resolved', value }),
      (err) => ({ status: 'rejected', err }),
    ),
    new Promise((resolve) => setTimeout(() => resolve({ status: 'hung' }), 80)),
  ])
  assert.equal(outcome.status, 'rejected')
  assert.equal(outcome.err, reason)
  assert.equal(early.signal.aborted, false)

  // Pre-aborted signal rejects immediately even when preparedRisk is already resolved.
  riskGate.resolve([vote('risk', 'low')])
  await new Promise((resolve) => setImmediate(resolve))
  const preAborted = new AbortController()
  const preReason = new StalePlan('focus')
  preAborted.abort(preReason)
  await assert.rejects(
    checkRisk(() => assert.fail('should not invoke decide when aborted'), {
      action: click,
      scene,
      signal: preAborted.signal,
      reviewer: review,
    }),
    (err) => err === preReason,
  )
})

test('preparedRisk is invalidated when an explicit control label or verifiedTarget is present', async () => {
  const early = new AbortController()
  let riskCalls = 0
  const seenControls = []
  const decide = async ({ questions, input }) => {
    if (questions[0].name === 'target_bbox') return [box]
    riskCalls++
    seenControls.push(input.control)
    return [vote('risk', input.control ? 'needs_review' : 'low')]
  }
  const review = decisionReviewer(decide, { ...task, unit: true }, 'raw', null, noFallback, null, early.signal)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(riskCalls, 1)

  const click = { name: 'click', ...text }
  const scene = { frame: 'raw', state: {} }
  await review(click, signal)

  // Unlabeled check still reuses preparedRisk without a second remote call.
  assert.equal(await checkRisk(decide, { action: click, scene, signal, reviewer: review }), 'low')
  assert.equal(riskCalls, 1)

  // Direct control label invalidates unlabeled preparedRisk and queries with the control label.
  assert.equal(review.preparedRisk(click, scene, 'Archive'), undefined)
  assert.equal(
    await checkRisk(decide, { action: click, scene, control: 'Archive', signal, reviewer: review }),
    'needs_review',
  )
  assert.equal(riskCalls, 2)
  assert.equal(seenControls.at(-1), 'Archive')

  // createActionAssessor resolves control from verifiedTarget and must not bypass it with preparedRisk.
  const assess = createActionAssessor(async () => ({ scene, focusName: null, decide, provider: 'Valen' }))
  const assessed = await assess(
    { name: 'click', ...text },
    { focus: 42, verifiedTarget: { focus: 42, label: 'Rename draft' }, reviewer: review },
    signal,
    false,
    {},
  )
  assert.equal(riskCalls, 3)
  assert.equal(seenControls.at(-1), 'Rename draft')
  assert.match(assessed.review, /需确认/)
})
