import test from 'node:test'
import assert from 'node:assert/strict'
import { loadConfig, modelMenu, selectModel } from '../desktop/config.mjs'
import { askValen, locateWithValen, planValen, queryValen } from '../desktop/valen-decision.mjs'
import { createGoalVerifier, planWithGoalCheck } from '../desktop/goal-check.mjs'
import { Activity, TaskBudget } from '../src/activity.mjs'
import { needsReview } from '../src/actions.mjs'
import { Session } from '../src/session.mjs'

const IMAGE = 'data:image/jpeg;base64,AAAA'

const complete = {
  name: 'goal_status',
  type: 'choice',
  choice: 'complete',
  probabilities: [{ value: 'complete', probability: 0.98 }],
}

test('Valen can finish a text-planned task using only fresh visible state', async () => {
  const verifier = createGoalVerifier(loadConfig('/missing', {}))
  const task = { goal: 'Choose Sunset and set the title to Summit', canVerifyGoal: () => true }
  const visibleState = { theme: 'dusk', title: 'Summit' }
  let pendingPlan
  const actions = await planWithGoalCheck({
    verifier,
    task,
    visibleState,
    signal: new AbortController().signal,
    plan: (signal) => {
      pendingPlan = signal
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    },
    send: async (url, init) => {
      assert.equal(url, 'https://api.valen-team.workers.dev/v1/decisions')
      assert.equal(init.headers.Authorization, undefined)
      assert.equal(init.redirect, 'error')
      const body = JSON.parse(init.body)
      assert.deepEqual(JSON.parse(body.input), { goal: task.goal, visibleState })
      assert.deepEqual(body.questions.map((q) => [q.name, q.type]), [['goal_status', 'choice']])
      return Response.json({ answers: [complete] })
    },
  })
  assert.deepEqual(actions.map((a) => a.name), ['done'])
  assert.match(actions[0].text, /Valen/)
  assert(pendingPlan.aborted)
})

test('stale or oversized observations go straight to the planner', async () => {
  const verifier = createGoalVerifier(loadConfig('/missing', {}))
  const plan = async () => [{ name: 'wait', ms: 100 }]
  for (const [fresh, visibleState] of [
    [false, { title: 'Summit' }],
    [true, { ocrRows: [['a'.repeat(4000)]] }],
    [true, null],
  ]) {
    let checks = 0
    const actions = await planWithGoalCheck({
      verifier,
      task: { goal: 'Set title', canVerifyGoal: () => fresh },
      visibleState,
      signal: new AbortController().signal,
      plan,
      send: async () => {
        checks++
        return Response.json({ answers: [complete] })
      },
    })
    assert.deepEqual(actions, await plan())
    assert.equal(checks, 0)
  }
})

test('negative, uncertain, malformed and failed decisions leave the planner in charge', async () => {
  const verifier = createGoalVerifier(loadConfig('/missing', {}))
  const planned = [{ name: 'click', target: 'title' }]
  for (const reply of [
    Response.json({ answers: [{ ...complete, choice: 'incomplete' }] }),
    Response.json({ answers: [{ ...complete, choice: 'unknown' }] }),
    Response.json({ answers: [{ ...complete, probabilities: [{ value: 'complete', probability: 0.94 }] }] }),
    Response.json({ answers: [{ ...complete, probabilities: { complete: 0.98 } }] }),
    Response.json({ answers: [{ ...complete, probabilities: [{ value: 'complete', probability: 2 }] }] }),
    Response.json({ answers: [{ ...complete, name: 'another_question' }] }),
    new Response('', { status: 429 }),
  ]) {
    let checks = 0
    const actions = await planWithGoalCheck({
      verifier,
      task: { goal: 'Use Sunset and set title', canVerifyGoal: () => true },
      visibleState: { theme: 'dusk', title: 'Above it all' },
      signal: new AbortController().signal,
      plan: () => new Promise((resolve) => setImmediate(resolve, planned)),
      send: async () => {
        checks++
        return reply
      },
    })
    assert.equal(checks, 1)
    assert.deepEqual(actions, planned)
  }
})

test('superseding a task discards a late Valen verdict and a late planner result', async () => {
  const verifier = createGoalVerifier(loadConfig('/missing', {}))
  const controller = new AbortController()
  let checkSignal, finishCheck, planSignal, finishPlan
  const pending = planWithGoalCheck({
    verifier,
    task: { goal: 'Set title', canVerifyGoal: () => true },
    visibleState: { title: 'Summit' },
    signal: controller.signal,
    plan: (signal) => {
      planSignal = signal
      return new Promise((resolve) => { finishPlan = resolve })
    },
    send: (_url, { signal }) => {
      checkSignal = signal
      return new Promise((resolve) => { finishCheck = resolve })
    },
  })
  controller.abort()
  assert(checkSignal.aborted && planSignal.aborted)
  finishCheck(Response.json({ answers: [complete] }))
  finishPlan([{ name: 'click', target: 'title' }])
  await assert.rejects(pending, { name: 'AbortError' })
})

test('Valen-Decision config is keyless by default, trims /v1/decisions URLs, and isolates secrets', () => {
  const cfg = loadConfig('/missing', {})
  assert.equal(selectModel(cfg, 'valen').model, 'valen-2b')
  assert.equal(selectModel(cfg, 'valen').valenKey, '')
  assert.equal(selectModel(cfg, 'valen').valenUrl.href, 'https://api.valen-team.workers.dev/v1/decisions')
  assert.equal(modelMenu(cfg).valen.endpoint, 'https://api.valen-team.workers.dev')

  const custom = loadConfig('/missing', {
    VALEN_API_URL: '  http://127.0.0.1:8080/v1/decisions/  ',
    VALEN_MODEL: 'valen-0.8b',
    VALEN_API_KEY: 'valen-secret',
  })
  assert.equal(selectModel(custom, 'valen').model, 'valen-0.8b')
  assert.equal(selectModel(custom, 'valen').valenKey, 'valen-secret')
  assert.equal(selectModel(custom, 'valen').valenUrl.href, 'http://127.0.0.1:8080/v1/decisions')
  assert.doesNotMatch(JSON.stringify(modelMenu(custom)), /valen-secret/)
})

test('planValen runs full 2-round Session flow (click + post-action verification) without repeating clicks', async () => {
  const provider = selectModel(loadConfig('/missing', {}), 'valen')
  const performed = []
  const states = []
  let round = 0
  let frameHash = 'before-click'

  const session = new Session(
    {
      async plan(task, signal) {
        round++
        task.observe({ hash: frameHash })
        return planValen(provider, task, IMAGE, signal, async (_url, init) => {
          const body = JSON.parse(init.body)
          if (round === 1) {
            assert.equal(body.questions.length, 3)
            return {
              ok: true,
              json: async () => ({
                model: 'valen-2b',
                answers: [
                  { name: 'target', type: 'bbox', bbox: [0.88, 0.04, 0.94, 0.1], point: [0.91, 0.07], confidence: 0.94 },
                  { name: 'intent', type: 'choice', choice: 'click', probabilities: { click: 0.95 } },
                  { name: 'risky', type: 'predicate', probability: 0.08 },
                ],
                usage: { input_tokens: 420, output_tokens: 0 },
              }),
            }
          }
          assert.equal(body.questions.length, 1)
          assert.equal(body.questions[0].name, 'completed')
          return {
            ok: true,
            json: async () => ({
              model: 'valen-2b',
              answers: [{ name: 'completed', type: 'predicate', probability: 0.96 }],
            }),
          }
        })
      },
      async perform(a) {
        performed.push(a)
        frameHash = 'after-click'
      },
    },
    (s) => states.push(s),
  )
  session.config = { ...session.config, desktop: true, mode: 'vision', modelSlot: 'valen', fastClicks: true }

  await session.submit('Click the settings gear')
  assert.equal(round, 2)
  assert.equal(performed.length, 1)
  assert.equal(performed[0].name, 'click')
  assert.equal(performed[0].x, 910)
  assert.equal(performed[0].y, 70)
  assert.equal(states.at(-1).phase, 'done')
})

test('planValen fails closed on high/missing risk, malformed boxes, and unknown intent', async () => {
  const provider = selectModel(loadConfig('/missing', {}), 'valen')
  const signal = new AbortController().signal

  const highRisk = await planValen(provider, { goal: 'Click Delete', config: { desktop: true } }, IMAGE, signal, async () => ({
    ok: true,
    json: async () => ({
      answers: [
        { name: 'target', type: 'bbox', bbox: [0.4, 0.5, 0.6, 0.56], point: [0.5, 0.53], confidence: 0.91 },
        { name: 'intent', type: 'choice', choice: 'click' },
        { name: 'risky', type: 'predicate', probability: 0.96 },
      ],
    }),
  }))
  assert.equal(highRisk[0].review, 'Valen · Risk 96%')
  assert.equal(needsReview(highRisk[0], { desktop: true, fastClicks: true }), true)

  // Missing risk probability must fail closed (require review) even when fastClicks is on.
  const missingRisk = await planValen(provider, { goal: 'Click Save', config: { desktop: true } }, IMAGE, signal, async () => ({
    ok: true,
    json: async () => ({
      answers: [
        { name: 'target', type: 'bbox', bbox: [0.4, 0.5, 0.6, 0.56], point: [0.5, 0.53], confidence: 0.91 },
        { name: 'intent', type: 'choice', choice: 'click' },
      ],
    }),
  }))
  assert.equal(missingRisk[0].review, 'Valen · Risk unknown')
  assert.equal(needsReview(missingRisk[0], { desktop: true, fastClicks: true }), true)

  // Out-of-range pixel bbox (> 1) and inverted bbox must fail closed instead of clamping to an edge.
  for (const badBox of [
    { bbox: [400, 500, 600, 560], point: [500, 530] },
    { bbox: [0.6, 0.5, 0.4, 0.56], point: [0.5, 0.53] },
    { bbox: [0, 0, NaN, 1], point: [0.5, 0.5] },
  ]) {
    const out = await planValen(provider, { goal: 'Click button', config: { desktop: true } }, IMAGE, signal, async () => ({
      ok: true,
      json: async () => ({
        answers: [
          { name: 'target', type: 'bbox', ...badBox, confidence: 0.95 },
          { name: 'intent', type: 'choice', choice: 'click' },
          { name: 'risky', type: 'predicate', probability: 0.1 },
        ],
      }),
    }))
    assert.deepEqual(out.map((a) => a.name), ['done'])
  }

  // Missing/unknown intent must fail closed rather than defaulting to click.
  const badIntent = await planValen(provider, { goal: 'Do something', config: { desktop: true } }, IMAGE, signal, async () => ({
    ok: true,
    json: async () => ({
      answers: [
        { name: 'target', type: 'bbox', bbox: [0.2, 0.2, 0.4, 0.4], point: [0.3, 0.3], confidence: 0.9 },
        { name: 'intent', type: 'choice', choice: 'unknown' },
        { name: 'risky', type: 'predicate', probability: 0.1 },
      ],
    }),
  }))
  assert.deepEqual(badIntent.map((a) => a.name), ['done'])
})

test('planValen handles Chinese mark safeguards and safe quoted type extraction', async () => {
  const provider = selectModel(loadConfig('/missing', {}), 'valen')
  const signal = new AbortController().signal
  const clickPayload = async () => ({
    ok: true,
    json: async () => ({
      answers: [
        { name: 'target', type: 'bbox', bbox: [0.2, 0.2, 0.4, 0.3], point: [0.3, 0.25], confidence: 0.92 },
        { name: 'intent', type: 'choice', choice: 'click' },
        { name: 'risky', type: 'predicate', probability: 0.05 },
      ],
    }),
  })

  // Chinese mark request must emit mark even if model returns intent=click.
  const zhMark = await planValen(provider, { goal: '圈出收藏按钮', config: { desktop: true, guide: false } }, IMAGE, signal, clickPayload)
  assert.equal(zhMark[0].name, 'mark')

  // Must NOT match "enter" inside "center".
  const centerClick = await planValen(provider, { goal: 'click center "Settings"', config: { desktop: true } }, IMAGE, signal, clickPayload)
  assert.deepEqual(centerClick.map((a) => a.name), ['click'])

  // Paired quotes extract apostrophe cleanly.
  const clickType = await planValen(provider, { goal: 'click search then type "don\'t stop"', config: { desktop: true } }, IMAGE, signal, clickPayload)
  assert.deepEqual(clickType.map((a) => a.name), ['click', 'type'])
  assert.equal(clickType[1].text, "don't stop")

  // Chinese quoted type works cleanly.
  const zhType = await planValen(provider, { goal: '点搜索框并输入“日落山脊”', config: { desktop: true } }, IMAGE, signal, clickPayload)
  assert.deepEqual(zhType.map((a) => a.name), ['click', 'type'])
  assert.equal(zhType[1].text, '日落山脊')
})

test('askValen blocks redirects, cancels error bodies, and locateWithValen rejects invalid bboxes', async () => {
  let seenRedirect
  let cancelled = false
  const errBody = new ReadableStream({
    pull(c) {
      c.enqueue(new Uint8Array(10))
    },
    cancel() {
      cancelled = true
    },
  })
  await assert.rejects(
    askValen({
      text: 'Status check',
      questions: [{ name: 'ok', type: 'predicate', instructions: 'Is it ready?' }],
      fetcher: async (_url, init) => {
        seenRedirect = init.redirect
        return new Response(errBody, { status: 502 })
      },
    }),
    /HTTP 502/,
  )
  assert.equal(seenRedirect, 'error')
  assert.equal(cancelled, true)

  await assert.rejects(
    askValen({
      text: 'Status check',
      questions: [{ name: 'ok', type: 'predicate', instructions: 'Is it ready?' }],
      fetcher: async () => new Response('<html>bad gateway</html>', { status: 200 }),
    }),
    /invalid response/,
  )

  for (const bad of [
    { bbox: [0.6, 0.2, 0.4, 0.5], point: [0.5, 0.3] },
    { bbox: [0.2, 0.5, 0.4, 0.5], point: [0.3, 0.5] },
    { bbox: [400, 200, 600, 400], point: [500, 300] },
  ]) {
    await assert.rejects(
      locateWithValen({
        image: IMAGE,
        target: 'Save',
        fetcher: async () => Response.json({ answers: [{ name: 'target', type: 'bbox', ...bad }] }),
      }),
      /bounding box/,
    )
  }
})

test('queryValen works without signal, defaults to fetch, cancels error bodies, and preserves aborts', async () => {
  const provider = selectModel(loadConfig('/missing', {}), 'valen')
  const payload = {
    text: 'Check status',
    questions: [{ name: 'ok', type: 'predicate', instructions: 'Ready?' }],
  }

  let seenInit
  const ok = await queryValen(provider, payload, undefined, async (_url, init) => {
    seenInit = init
    return Response.json({ answers: [{ name: 'ok', type: 'predicate', probability: 0.9 }] })
  })
  assert.equal(seenInit.redirect, 'error')
  assert.ok(seenInit.signal instanceof AbortSignal)
  assert.equal(ok.answers[0].probability, 0.9)

  // Default send falls back to global fetch cleanly when omitted.
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({ answers: [{ name: 'ok', type: 'predicate', probability: 0.8 }] })
  try {
    const viaDefault = await queryValen(provider, payload)
    assert.equal(viaDefault.answers[0].probability, 0.8)
  } finally {
    globalThis.fetch = originalFetch
  }

  // Error response body is cancelled on !res.ok.
  let cancelled = false
  const errBody = new ReadableStream({
    pull(c) {
      c.enqueue(new Uint8Array(8))
    },
    cancel() {
      cancelled = true
    },
  })
  await assert.rejects(
    queryValen(provider, payload, undefined, async () => new Response(errBody, { status: 503 })),
    /HTTP 503/,
  )
  assert.equal(cancelled, true)

  // A failing body.cancel() does not mask the HTTP status error.
  await assert.rejects(
    queryValen(provider, payload, undefined, async () => ({
      ok: false,
      status: 502,
      body: { cancel: async () => { throw Error('stream already closed') } },
    })),
    /HTTP 502/,
  )

  // Aborting during !res.ok cancellation or res.json() is never swallowed.
  const abortOnError = new AbortController()
  await assert.rejects(
    queryValen(provider, payload, abortOnError.signal, async () => ({
      ok: false,
      status: 500,
      body: {
        cancel: async () => {
          abortOnError.abort(new DOMException('cancelled', 'AbortError'))
        },
      },
    })),
    { name: 'AbortError' },
  )

  const abortOnJson = new AbortController()
  await assert.rejects(
    queryValen(provider, payload, abortOnJson.signal, async () => ({
      ok: true,
      json: async () => {
        abortOnJson.abort()
        throw new DOMException('aborted', 'AbortError')
      },
    })),
    { name: 'AbortError' },
  )

  // Pre-aborted signal fails before invoking send.
  const preAborted = new AbortController()
  preAborted.abort()
  let sent = 0
  await assert.rejects(
    queryValen(provider, payload, preAborted.signal, async () => {
      sent++
      return Response.json({ answers: [] })
    }),
    { name: 'AbortError' },
  )
  assert.equal(sent, 0)
})

test('askValen validates temperature, plain-object questions, abort propagation, and error body cancel', async () => {
  const validQuestion = { name: 'ok', type: 'predicate', instructions: 'Ready?' }
  const okResponse = () => Response.json({ answers: [{ name: 'ok', type: 'predicate', probability: 0.95 }] })

  // Undefined temperature is omitted; finite values in [0, 2] including 0 are preserved.
  const seenTemps = []
  for (const temp of [undefined, 0, -0, 0.7, 2]) {
    await askValen({
      text: 'Status check',
      questions: [validQuestion],
      temperature: temp,
      fetcher: async (_url, init) => {
        const parsed = JSON.parse(init.body)
        seenTemps.push(Object.hasOwn(parsed, 'temperature') ? parsed.temperature : 'omitted')
        return okResponse()
      },
    })
  }
  assert.deepEqual(seenTemps, ['omitted', 0, 0, 0.7, 2])

  // Invalid temperature values are rejected before calling fetcher.
  let fetchCalls = 0
  const spyFetcher = async () => {
    fetchCalls++
    return okResponse()
  }
  for (const badTemp of [-0.01, -1, 2.01, NaN, Infinity, -Infinity, null, '0', 'hot', true, {}, []]) {
    await assert.rejects(
      askValen({ text: 'Status check', questions: [validQuestion], temperature: badTemp, fetcher: spyFetcher }),
      /temperature/,
    )
  }

  // Non-plain-object question entries (including sparse holes) are rejected before calling fetcher.
  for (const badQuestions of [
    [null],
    [undefined],
    ['predicate'],
    [42],
    [true],
    [[]],
    [new Date()],
    [validQuestion, null],
    new Array(1),
  ]) {
    await assert.rejects(
      askValen({ text: 'Status check', questions: badQuestions, fetcher: spyFetcher }),
      /plain object/,
    )
  }
  assert.equal(fetchCalls, 0)

  // Null-prototype plain objects are accepted.
  const nullProtoQ = Object.assign(Object.create(null), validQuestion)
  const nullProtoRes = await askValen({ text: 'Status check', questions: [nullProtoQ], fetcher: async () => okResponse() })
  assert.equal(nullProtoRes.answers[0].probability, 0.95)

  // Failing body.cancel() on !res.ok does not mask the HTTP status error.
  await assert.rejects(
    askValen({
      text: 'Status check',
      questions: [validQuestion],
      fetcher: async () => ({
        ok: false,
        status: 502,
        body: { cancel: async () => { throw Error('cancel failed') } },
      }),
    }),
    /HTTP 502/,
  )

  // Aborting during res.json() rethrows AbortError instead of invalid-response error.
  const controller = new AbortController()
  await assert.rejects(
    askValen({
      text: 'Status check',
      questions: [validQuestion],
      signal: controller.signal,
      fetcher: async () => ({
        ok: true,
        json: async () => {
          controller.abort()
          throw new SyntaxError('truncated body')
        },
      }),
    }),
    { name: 'AbortError' },
  )

  // Direct AbortError from res.json() is also preserved without a caller signal.
  await assert.rejects(
    askValen({
      text: 'Status check',
      questions: [validQuestion],
      fetcher: async () => ({
        ok: true,
        json: async () => {
          throw new DOMException('aborted', 'AbortError')
        },
      }),
    }),
    { name: 'AbortError' },
  )

  // Late res.json() resolution after abort still throws AbortError.
  const lateAbort = new AbortController()
  await assert.rejects(
    askValen({
      text: 'Status check',
      questions: [validQuestion],
      signal: lateAbort.signal,
      fetcher: async () => ({
        ok: true,
        json: async () => {
          lateAbort.abort()
          return { answers: [{ name: 'ok', type: 'predicate', probability: 0.9 }] }
        },
      }),
    }),
    { name: 'AbortError' },
  )
})

test('locateWithValen requires target to be a non-empty string without object coercion', async () => {
  let fetchCalls = 0
  const spyFetcher = async () => {
    fetchCalls++
    return Response.json({
      answers: [{ name: 'target', type: 'bbox', bbox: [0.1, 0.2, 0.3, 0.4], point: [0.2, 0.3], confidence: 0.9 }],
    })
  }
  for (const badTarget of [undefined, null, '', '   ', {}, 123, ['Save'], true]) {
    await assert.rejects(
      locateWithValen({ image: IMAGE, target: badTarget, fetcher: spyFetcher }),
      /non-empty string/,
    )
  }
  assert.equal(fetchCalls, 0)

  let sentInstructions
  const located = await locateWithValen({
    image: IMAGE,
    target: '  Save button  ',
    fetcher: async (_url, init) => {
      sentInstructions = JSON.parse(init.body).questions[0].instructions
      return spyFetcher()
    },
  })
  assert.equal(sentInstructions, 'Save button')
  assert.equal(located.x, 200)
  assert.equal(located.y, 300)
})

test('planValen formats revised object goals, enforces mark/type revision rules, and rejects non-goal objects', async () => {
  const provider = selectModel(loadConfig('/missing', {}), 'valen')
  const signal = new AbortController().signal
  const clickPayload = async () => ({
    ok: true,
    json: async () => ({
      answers: [
        { name: 'target', type: 'bbox', bbox: [0.2, 0.2, 0.4, 0.3], point: [0.3, 0.25], confidence: 0.92 },
        { name: 'intent', type: 'choice', choice: 'click' },
        { name: 'risky', type: 'predicate', probability: 0.05 },
      ],
    }),
  })

  // Round 1 + post-action verification with a revised object goal must never serialize "[object Object]".
  const seenBodies = []
  const revisedGoal = { originalRequest: 'Click Save', revisions: ['Click Cancel instead'] }
  await planValen(provider, { goal: revisedGoal, config: { desktop: true } }, IMAGE, signal, async (_url, init) => {
    seenBodies.push(JSON.parse(init.body))
    return clickPayload()
  })
  await planValen(
    provider,
    { goal: revisedGoal, history: [{ name: 'click', x: 300, y: 250 }], config: { desktop: true } },
    IMAGE,
    signal,
    async (_url, init) => {
      seenBodies.push(JSON.parse(init.body))
      return {
        ok: true,
        json: async () => ({
          answers: [{ name: 'completed', type: 'predicate', probability: 0.95 }],
        }),
      }
    },
  )
  assert.equal(seenBodies.length, 2)
  for (const body of seenBodies) {
    const raw = JSON.stringify(body)
    assert.doesNotMatch(raw, /\[object Object\]/)
    assert.match(raw, /Click Save/)
    assert.match(raw, /Click Cancel instead/)
  }

  // Revising a click goal to a Chinese mark goal must enforce mark and label with the latest revision.
  const revisedToMark = await planValen(
    provider,
    { goal: { originalRequest: '点击保存', revisions: ['圈出取消按钮'] }, config: { desktop: true } },
    IMAGE,
    signal,
    clickPayload,
  )
  assert.equal(revisedToMark[0].name, 'mark')
  assert.equal(revisedToMark[0].label, '圈出取消按钮')

  // Revising only the target of a mark goal preserves mark safeguard; explicitly switching to click allows click.
  const keepMark = await planValen(
    provider,
    { goal: { originalRequest: 'Circle Save', revisions: ['Use Cancel instead'] }, config: { desktop: true } },
    IMAGE,
    signal,
    clickPayload,
  )
  assert.equal(keepMark[0].name, 'mark')

  const multiRevisionMark = await planValen(
    provider,
    {
      goal: { originalRequest: 'Click Save', revisions: ['Circle the Open button', 'Use Cancel instead'] },
      config: { desktop: true },
    },
    IMAGE,
    signal,
    clickPayload,
  )
  assert.equal(multiRevisionMark[0].name, 'mark')

  const switchToClick = await planValen(
    provider,
    { goal: { originalRequest: 'Circle Save', revisions: ['Click Cancel instead'] }, config: { desktop: true } },
    IMAGE,
    signal,
    clickPayload,
  )
  assert.equal(switchToClick[0].name, 'click')

  // Quoted type text prefers the latest revision and falls back to the original request when only the target changed.
  const replacedType = await planValen(
    provider,
    {
      goal: { originalRequest: 'Click search then type "old"', revisions: ['Actually type "new"'] },
      config: { desktop: true },
    },
    IMAGE,
    signal,
    clickPayload,
  )
  assert.deepEqual(replacedType.map((a) => a.name), ['click', 'type'])
  assert.equal(replacedType[1].text, 'new')

  const keptType = await planValen(
    provider,
    {
      goal: { originalRequest: 'Click search then type "hello"', revisions: ['Use the top search box instead'] },
      config: { desktop: true },
    },
    IMAGE,
    signal,
    clickPayload,
  )
  assert.deepEqual(keptType.map((a) => a.name), ['click', 'type'])
  assert.equal(keptType[1].text, 'hello')
  const targetChange = { originalRequest: '点击搜索框，输入“你好”', revisions: ['改用上面的输入框'] }
  const updated = await planValen(provider, { goal: targetChange }, IMAGE, signal, clickPayload)
  assert.equal(updated[1].text, '你好')
  const veto = { originalRequest: '点击保存', revisions: ['不要再点击'] }
  const stopped = await planValen(provider, { goal: veto }, IMAGE, signal, clickPayload)
  assert.equal(stopped[0].name, 'mark')
  const literal = { originalRequest: 'Click search', revisions: ['Type "Do not click or type"'] }
  const literalPlan = await planValen(provider, { goal: literal }, IMAGE, signal, clickPayload)
  assert.equal(literalPlan[1].text, 'Do not click or type')

  for (const revision of ['Use the Send button instead', '改成输入框', '改成发送按钮，不要点击', 'Don’t click, just highlight']) {
    const goal = { originalRequest: 'Circle Save', revisions: [revision] }
    const plan = await planValen(provider, { goal }, IMAGE, signal, clickPayload)
    assert.equal(plan[0].name, 'mark', revision)
  }
  for (const revision of ['Just click the search box. Do not type anything.', '只点击搜索框，不要输入', 'Type something else', 'Don’t type "old"']) {
    const goal = { originalRequest: 'Click search then type "old"', revisions: [revision, 'Use the top box'] }
    const plan = await planValen(provider, { goal }, IMAGE, signal, clickPayload)
    assert.deepEqual(plan.map((a) => a.name), ['click'], revision)
  }

  // Empty or non-goal objects must be rejected rather than coerced.
  let calls = 0
  for (const badGoal of [null, undefined, '', '   ', {}, { originalRequest: '  ', revisions: [] }, 42]) {
    await assert.rejects(
      planValen(provider, { goal: badGoal, config: { desktop: true } }, IMAGE, signal, async () => {
        calls++
        return clickPayload()
      }),
      /请提供要执行的指令/,
    )
  }
  assert.equal(calls, 0)
})

test('planValen settles activity timing and request callbacks on failed round-1 and post-action requests', async () => {
  const provider = selectModel(loadConfig('/missing', {}), 'valen')
  const signal = new AbortController().signal

  for (const history of [[], [{ name: 'click', x: 500, y: 500 }]]) {
    let now = 100
    const activity = new Activity(() => (now += 25))
    activity.budget = new TaskBudget({ unit: 'calls', limit: 3 }, () => {})

    await assert.rejects(
      planValen(provider, { goal: 'Click Save', history, activity, config: { desktop: true } }, IMAGE, signal, async () =>
        new Response('', { status: 502 }),
      ),
      /HTTP 502/,
    )
    const report = activity.report()
    assert.equal(report.requests.length, 1)
    assert.equal(typeof report.requests[0].ms, 'number')
    assert.ok(report.requests[0].ms >= 0)
    assert.equal(report.requests[0].usage, null)
  }

  // Also verify settlement invokes TaskBudget's settle callback when a custom request hook is used.
  let settledCount = 0
  const activity = {
    request: () => (usage) => {
      settledCount++
      assert.equal(usage, undefined)
    },
  }
  await assert.rejects(
    planValen(provider, { goal: 'Click Save', activity, config: { desktop: true } }, IMAGE, signal, async () => {
      throw Error('network down')
    }),
    /连接失败/,
  )
  assert.equal(settledCount, 1)
})

test('askValen and queryValen abort stalled res.json() body reads on caller abort or 30s timeout and cancel the body', async (t) => {
  const provider = selectModel(loadConfig('/missing', {}), 'valen')
  const question = { name: 'ok', type: 'predicate', instructions: 'Ready?' }
  const payload = { text: 'Status check', questions: [question] }
  const makeStalled = () => {
    const state = { cancelled: false }
    return {
      state,
      send: async () => ({
        ok: true,
        bodyUsed: true,
        body: { cancel: async () => { state.cancelled = true } },
        json: () => new Promise(() => {}),
      }),
    }
  }

  // Caller abort during stalled body read in queryValen and askValen.
  for (const run of [
    (signal, send) => queryValen(provider, payload, signal, send),
    (signal, send) => askValen({ text: 'Status check', questions: [question], signal, fetcher: send }),
  ]) {
    const controller = new AbortController()
    const { state, send } = makeStalled()
    const pending = run(controller.signal, send)
    await new Promise((r) => setImmediate(r))
    controller.abort(new DOMException('user stopped', 'AbortError'))
    await assert.rejects(pending, { name: 'AbortError' })
    assert.equal(state.cancelled, true)
  }

  // 30s timeout during stalled body read in queryValen and askValen.
  for (const [run, expected] of [
    [(send) => queryValen(provider, payload, new AbortController().signal, send), /30 秒内没有响应/],
    [(send) => askValen({ text: 'Status check', questions: [question], fetcher: send }), { name: 'TimeoutError' }],
  ]) {
    const timeoutController = new AbortController()
    const timeoutMock = t.mock.method(AbortSignal, 'timeout', () => timeoutController.signal)
    const { state, send } = makeStalled()
    try {
      const pending = run(send)
      await new Promise((r) => setImmediate(r))
      timeoutController.abort(new DOMException('timed out', 'TimeoutError'))
      await assert.rejects(pending, expected)
      assert.equal(state.cancelled, true)
    } finally {
      timeoutMock.mock.restore()
    }
  }
})
