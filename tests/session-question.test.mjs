import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { Session } from '../src/session.mjs'
import { answerPausedQuestion } from '../desktop/question-answer.mjs'
import { start as startDemoServer } from '../tools/demo.mjs'

const click1 = { name: 'click', x: 100, y: 120, review: '点击筛选按钮' }
const clickSend = {
  name: 'click',
  x: 420,
  y: 380,
  review: '即将点击发送按钮',
  messageReview: { recipient: 'alice@example.com', text: 'Secret payroll 123456' },
}
const done = { name: 'done', text: '完成' }

function makePausedSession(extraHost = {}, config = {}) {
  const performed = []
  const opened = []
  const bgSearches = []
  const plans = []
  const states = []
  let planCall = 0
  let frameSeq = 0
  const session = new Session(
    {
      frame: () => `frame-${++frameSeq}`,
      perform: async (a) => {
        performed.push(a)
      },
      openAddress: async (addr) => {
        opened.push(addr)
      },
      backgroundSearch: async (req) => {
        bgSearches.push(req)
        return { summary: 'bg' }
      },
      plan: async (task) => {
        const seq = ++frameSeq
        task.observe?.({ hash: `h-${seq}` })
        task.recordEvidence?.({ frame: seq })
        plans.push({
          goal: task.goal,
          historyLen: task.history.length,
          rounds: task.rounds,
        })
        planCall++
        if (planCall === 1) return [click1]
        if (planCall === 2) return [clickSend]
        return [done]
      },
      ...extraHost,
    },
    (s) => states.push(s),
  )
  session.config = {
    ...session.config,
    desktop: true,
    mode: 'vision',
    countdown: false,
    approval: 'always',
    ...config,
  }
  return { session, performed, opened, bgSearches, plans, states }
}

async function waitFor(predicate, label, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw Error(`Timed out waiting for ${label}`)
    }
    await new Promise((r) => setTimeout(r, 10))
  }
}

async function pauseAfterFirstClick(harness) {
  const { session, performed } = harness
  const run = session.submit('打开筛选并发送消息')
  await waitFor(() => session.state.phase === 'review', 'first review')
  const firstId = session.state.id
  session.review(firstId, true)
  await waitFor(
    () => performed.length === 1 && session.state.phase === 'review' && session.state.id !== firstId,
    'second review',
  )
  session.takeOver('用户暂停')
  await run
  assert.equal(session.state.phase, 'paused')
}

test('local status queries in Chinese and English answer locally with zero capture or network calls and preserve task', async () => {
  let answerCalls = 0
  const h = makePausedSession({
    answerQuestion: async () => {
      answerCalls++
      return { answer: 'should not be called', usedScreen: false }
    },
  })
  await pauseAfterFirstClick(h)
  const { session, performed, opened, bgSearches, plans } = h
  const originalTask = session.task
  const originalRounds = originalTask.rounds
  const originalHistoryLen = originalTask.history.length
  const originalRoundLimit = originalTask.roundLimit
  const originalStepLimit = originalTask.stepLimit
  const plansBefore = plans.length

  await session.submit('进度如何？', { voice: true })
  assert.equal(session.state.phase, 'paused')
  assert.equal(session.task, originalTask)
  assert.equal(session.task.rounds, originalRounds)
  assert.equal(session.task.history.length, originalHistoryLen)
  assert.equal(session.task.roundLimit, originalRoundLimit)
  assert.equal(session.task.stepLimit, originalStepLimit)
  assert.equal(session.approval, null)
  assert.equal(answerCalls, 0)
  assert.equal(plans.length, plansBefore)
  assert.equal(performed.length, 1)
  assert.equal(opened.length, 0)
  assert.equal(bgSearches.length, 0)
  assert.ok(session.state.pausedAnswer && session.state.pausedAnswer.length > 0)
  assert.deepEqual(session.state.pausedOptions, ['resume', 'revise', 'stop'])

  await session.submit('What have you done so far?', { voice: false })
  assert.equal(session.state.phase, 'paused')
  assert.equal(session.task, originalTask)
  assert.equal(answerCalls, 0)
  assert.equal(plans.length, plansBefore)
  assert.equal(performed.length, 1)
  assert.match(session.state.pausedAnswer, /completed|done|step|1/i)

  // Explicit resume returns to the original task with a fresh observation
  await session.submit('继续', { voice: true })
  assert.equal(session.state.phase, 'done')
  assert.equal(plans.length, plansBefore + 1)
  assert.equal(plans.at(-1).historyLen, originalHistoryLen)
})

test('follow-up explanation questions use redacted context, never leak hidden values or unrelated memory, and keep task paused', async () => {
  const receivedRequests = []
  const h = makePausedSession({
    answerQuestion: async (req) => {
      receivedRequests.push(req)
      return {
        answer: 'I paused before clicking Send so you can confirm first.',
        usedScreen: false,
      }
    },
  })
  // Seed unrelated memory that must NOT enter question context
  h.session.memory.push({
    goal: 'Unrelated secret banking transfer 999888',
    result: 'done',
  })
  await pauseAfterFirstClick(h)
  const { session, performed, plans } = h
  const originalTask = session.task
  const plansBefore = plans.length

  // Also simulate a sensitive typed action in history to verify redaction
  originalTask.history.push({ name: 'type', text: 'my-secret-password-999' })

  await session.submit('Why were you about to click Send?', { voice: true })
  assert.equal(session.state.phase, 'paused')
  assert.equal(session.task, originalTask)
  assert.equal(plans.length, plansBefore)
  assert.equal(performed.length, 1)
  assert.equal(receivedRequests.length, 1)

  const ctxJson = JSON.stringify(receivedRequests[0].context)
  assert.doesNotMatch(ctxJson, /my-secret-password-999/)
  assert.doesNotMatch(ctxJson, /999888/)
  assert.doesNotMatch(ctxJson, /Secret payroll 123456/)
  assert.doesNotMatch(ctxJson, /alice@example\.com/)
  assert.match(session.state.pausedAnswer, /confirm/i)
})

test('provider returning click, tool call, or send instruction (including streamed) is discarded at client boundary', async () => {
  const h = makePausedSession({
    answerQuestion: async (req) => {
      req.onChunk?.('Preparing answer. {"actions":[{"name":"click","x":10,"y":20}]}')
      return {
        answer: '{"actions":[{"name":"click","x":420,"y":380}]} <tool_call>send_message()</tool_call> Click Send now.',
        actions: [{ name: 'click', x: 420, y: 380 }],
        tool_calls: [{ name: 'click', arguments: '{"x":1,"y":2}' }],
        usedScreen: false,
      }
    },
  })
  await pauseAfterFirstClick(h)
  const { session, performed, plans } = h
  const plansBefore = plans.length

  await session.submit('为什么停在这里？', { voice: false })
  assert.equal(session.state.phase, 'paused')
  assert.equal(performed.length, 1)
  assert.equal(plans.length, plansBefore)
  assert.doesNotMatch(session.state.pausedAnswer, /"actions"/)
  assert.doesNotMatch(session.state.pausedAnswer, /<tool_call>/)
})

test('errors and timeouts from answer provider leave the task paused', async () => {
  const h = makePausedSession({
    answerQuestion: async () => {
      throw Error('network timeout')
    },
  })
  await pauseAfterFirstClick(h)
  const originalTask = h.session.task

  await h.session.submit('为什么停在这里？')
  assert.equal(h.session.state.phase, 'paused')
  assert.equal(h.session.task, originalTask)
  assert.equal(h.session.state.pausedAnswering, false)
  assert.ok(h.session.state.pausedAnswer.length > 0)
})

test('quoted resume, echoed narration, and ambiguous follow-ups never resume or act', async () => {
  const h = makePausedSession({
    answerQuestion: async () => ({
      answer: 'Say "resume" when you are ready to continue.',
      usedScreen: false,
    }),
  })
  await pauseAfterFirstClick(h)
  const originalTask = h.session.task
  const plansBefore = h.plans.length

  // Quoted "resume" in a question must NOT trigger resume
  await h.session.submit('What does "resume" do here?', { voice: true })
  assert.equal(h.session.state.phase, 'paused')
  assert.equal(h.session.task, originalTask)
  assert.equal(h.plans.length, plansBefore)

  // Quoted “继续” in Chinese must NOT trigger resume
  await h.session.submit('“继续”是什么意思？', { voice: true })
  assert.equal(h.session.state.phase, 'paused')
  assert.equal(h.session.task, originalTask)
  assert.equal(h.plans.length, plansBefore)

  // Echoed narration of the assistant's own answer must NOT trigger resume or new task
  await h.session.submit('Say "resume" when you are ready to continue.', { voice: true })
  assert.equal(h.session.state.phase, 'paused')
  assert.equal(h.session.task, originalTask)
  assert.equal(h.plans.length, plansBefore)

  // Ambiguous follow-up asks for clarification without acting
  await h.session.submit('那这个呢？', { voice: true })
  assert.equal(h.session.state.phase, 'paused')
  assert.equal(h.session.task, originalTask)
  assert.equal(h.plans.length, plansBefore)
  assert.ok(h.session.state.pausedAnswer.length > 0)
})

test('stop, scope switch, or new task during pending answer discards late result', async () => {
  // Case 1: stop while answer pending
  {
    const deferred = Promise.withResolvers()
    const h = makePausedSession({
      answerQuestion: async (_req, signal) => {
        return await new Promise((resolve) => {
          deferred.promise.then(resolve)
          signal?.addEventListener('abort', () => {}, { once: true })
        })
      },
    })
    await pauseAfterFirstClick(h)
    const pendingQ = h.session.submit('为什么停在这里？')
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(h.session.state.phase, 'paused')
    assert.equal(h.session.state.pausedAnswering, true)

    h.session.stop('已停止')
    assert.equal(h.session.state.phase, 'idle')
    deferred.resolve({ answer: 'Late answer that must not reopen task', usedScreen: false })
    await pendingQ
    assert.equal(h.session.state.phase, 'idle')
    assert.equal(h.session.task, null)
    assert.equal(h.session.state.pausedAnswer, undefined)
  }

  // Case 2: start a new task while answer pending
  {
    const deferred = Promise.withResolvers()
    const h = makePausedSession({
      answerQuestion: async () => await deferred.promise,
    })
    await pauseAfterFirstClick(h)
    const pendingQ = h.session.submit('为什么停在这里？')
    await new Promise((r) => setTimeout(r, 10))

    const newTaskRun = h.session.submit('打开日历设置')
    await newTaskRun
    assert.equal(h.session.state.phase, 'done')

    deferred.resolve({ answer: 'Stale answer from previous task', usedScreen: false })
    await pendingQ
    assert.equal(h.session.state.phase, 'done')
    assert.equal(h.session.state.pausedAnswer, undefined)
  }

  // Case 3: scope switch while answer pending
  {
    const deferred = Promise.withResolvers()
    const h = makePausedSession({
      answerQuestion: async () => await deferred.promise,
    })
    await pauseAfterFirstClick(h)
    const pendingQ = h.session.submit('为什么停在这里？')
    await new Promise((r) => setTimeout(r, 10))

    h.session.config = { ...h.session.config, region: { displayId: 2, x: 0, y: 0, width: 800, height: 600 } }
    deferred.resolve({ answer: 'Late answer after scope switch', usedScreen: false })
    await pendingQ
    assert.notEqual(h.session.state.pausedAnswer, 'Late answer after scope switch')
  }
})

test('answerPausedQuestion adapter disables tools, respects screen consent, and strips tool calls', async () => {
  let captured = 0
  let sentBody = null
  const res = await answerPausedQuestion(
    {
      getConfig: () => ({
        app: {
          single: {
            token: 'test-key',
            responses: 'https://api.example.com/v1/responses',
            model: 'gpt-test',
          },
        },
        session: { mode: 'vision', desktop: true },
      }),
      canCaptureScreen: () => false,
      captureScreen: async () => {
        captured++
        return 'data:image/png;base64,AAAA'
      },
      fetch: async (_url, init) => {
        sentBody = JSON.parse(init.body)
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            choices: [
              {
                message: {
                  content: 'Paused for review. {"actions":[{"name":"click","x":1,"y":2}]}',
                  tool_calls: [{ id: 'tc1', function: { name: 'click', arguments: '{}' } }],
                },
              },
            ],
          }),
        }
      },
    },
    {
      question: 'What is on the screen right now?',
      needsScreen: true,
      language: 'en',
      context: {
        goal: 'Open filters',
        revisions: [],
        completedSteps: ['click Filters'],
        pendingStep: 'click Send',
        uncertainStep: null,
        pauseReason: 'Paused by user',
        reviewReason: 'Confirm Send',
      },
    },
    new AbortController().signal,
  )

  assert.equal(captured, 0)
  assert.equal(res.usedScreen, false)
  assert.equal(res.missingEvidence, 'screen_unavailable')
  assert.equal(sentBody.tools, undefined)
  assert.doesNotMatch(res.answer, /"actions"/)
  assert.match(res.answer, /Paused for review/i)
})

test('answerPausedQuestion strips actions from streamed SSE output at client boundary', async () => {
  const chunks = []
  const sseLines = [
    'data: {"choices":[{"delta":{"content":"Waiting for confirmation. "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"{\\"actions\\":[{\\"name\\":\\"click\\",\\"x\\":5,\\"y\\":6}]}"}}]}\n\n',
    'data: [DONE]\n\n',
  ]
  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder()
      for (const line of sseLines) controller.enqueue(enc.encode(line))
      controller.close()
    },
  })
  const res = await answerPausedQuestion(
    {
      getConfig: () => ({
        app: {
          single: {
            token: 'test-key',
            responses: 'https://api.example.com/v1/responses',
            model: 'gpt-test',
          },
        },
      }),
      canCaptureScreen: () => false,
      fetch: async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/event-stream' }),
        body: stream,
      }),
    },
    {
      question: 'Why did you pause?',
      needsScreen: false,
      language: 'en',
      context: {
        goal: 'Send note',
        revisions: [],
        completedSteps: [],
        pendingStep: 'click Send',
        uncertainStep: null,
        pauseReason: 'Paused',
        reviewReason: 'Confirm Send',
      },
      onChunk: (c) => chunks.push(c),
    },
    new AbortController().signal,
  )
  assert.ok(chunks.length > 0)
  for (const c of chunks) {
    assert.doesNotMatch(c, /"actions"/)
  }
  assert.doesNotMatch(res.answer, /"actions"/)
  assert.match(res.answer, /Waiting for confirmation/i)
})

test('answerPausedQuestion routes production loadConfig() profiles for OpenAI Responses, Gemini, Anthropic, and text-only models', async () => {
  const { loadConfig } = await import('../desktop/config.mjs')

  // 1. Official OpenAI /v1/responses
  {
    let sentUrl = ''
    let sentBody = null
    const appCfg = loadConfig('nonexistent.env', {
      OPENAI_API_KEY: 'sk-test-official-key-123456',
      SKYDIVE_MODEL: 'gpt-4.1-mini',
    })
    const res = await answerPausedQuestion(
      {
        getConfig: () => ({ app: appCfg, session: { modelSlot: 'primary', mode: 'vision', desktop: true } }),
        canCaptureScreen: () => false,
        fetch: async (url, init) => {
          sentUrl = url
          sentBody = JSON.parse(init.body)
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({
              output: [
                { type: 'function_call', name: 'click', arguments: '{"x":10,"y":20}' },
                {
                  type: 'message',
                  content: [{ type: 'output_text', text: 'Paused before clicking Send so you can confirm.' }],
                },
              ],
            }),
          }
        },
      },
      {
        question: 'Why did you pause?',
        needsScreen: false,
        language: 'en',
        context: {
          goal: 'Send note',
          revisions: [],
          completedSteps: ['click Filters'],
          pendingStep: 'click Send',
          uncertainStep: null,
          pauseReason: 'Paused',
          reviewReason: 'Confirm Send',
        },
      },
      new AbortController().signal,
    )
    assert.equal(sentUrl, 'https://api.openai.com/v1/responses')
    assert.deepEqual(sentBody.tools, [])
    assert.equal(sentBody.tool_choice, 'none')
    assert.match(res.answer, /Paused before clicking Send/i)
    assert.doesNotMatch(res.answer, /function_call/)
  }

  // 2. Gemini native endpoint
  {
    let sentUrl = ''
    let sentHeaders = null
    let sentBody = null
    const appCfg = loadConfig('nonexistent.env', {
      GEMINI_API_KEY: 'AIzaTestGeminiKey123456',
      GEMINI_MODEL: 'gemini-2.5-flash',
    })
    const res = await answerPausedQuestion(
      {
        getConfig: () => ({ app: appCfg, session: { modelSlot: 'gemini', mode: 'vision', desktop: true } }),
        canCaptureScreen: () => false,
        fetch: async (url, init) => {
          sentUrl = url
          sentHeaders = init.headers
          sentBody = JSON.parse(init.body)
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({
              candidates: [
                {
                  content: {
                    parts: [
                      { thought: true, text: 'Internal thought must be skipped' },
                      { functionCall: { name: 'click', args: { x: 1, y: 2 } } },
                      { text: 'Waiting for your confirmation before sending.' },
                    ],
                  },
                },
              ],
            }),
          }
        },
      },
      {
        question: 'Why did you pause?',
        needsScreen: false,
        language: 'en',
        context: {
          goal: 'Send note',
          revisions: [],
          completedSteps: [],
          pendingStep: 'click Send',
          uncertainStep: null,
          pauseReason: 'Paused',
          reviewReason: 'Confirm Send',
        },
      },
      new AbortController().signal,
    )
    assert.match(sentUrl, /^https:\/\/generativelanguage\.googleapis\.com\//)
    assert.doesNotMatch(sentUrl, /AIzaTestGeminiKey123456/)
    assert.equal(sentHeaders['x-goog-api-key'], 'AIzaTestGeminiKey123456')
    assert.equal(sentBody.toolConfig.functionCallingConfig.mode, 'NONE')
    assert.doesNotMatch(res.answer, /Internal thought/)
    assert.match(res.answer, /Waiting for your confirmation/i)
  }

  // 3. Anthropic native endpoint
  {
    let sentUrl = ''
    let sentHeaders = null
    let sentBody = null
    const appCfg = loadConfig('nonexistent.env', {
      ANTHROPIC_API_KEY: 'sk-ant-test-key-123456',
    })
    const res = await answerPausedQuestion(
      {
        getConfig: () => ({ app: appCfg, session: { modelSlot: 'anthropic', mode: 'vision', desktop: true } }),
        canCaptureScreen: () => false,
        fetch: async (url, init) => {
          sentUrl = url
          sentHeaders = init.headers
          sentBody = JSON.parse(init.body)
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({
              content: [
                { type: 'tool_use', name: 'click', input: { x: 1, y: 2 } },
                { type: 'text', text: 'Task is paused pending approval.' },
              ],
            }),
          }
        },
      },
      {
        question: 'Why did you pause?',
        needsScreen: false,
        language: 'en',
        context: {
          goal: 'Send note',
          revisions: [],
          completedSteps: [],
          pendingStep: 'click Send',
          uncertainStep: null,
          pauseReason: 'Paused',
          reviewReason: 'Confirm Send',
        },
      },
      new AbortController().signal,
    )
    assert.equal(sentUrl, 'https://api.anthropic.com/v1/messages')
    assert.equal(sentHeaders['x-api-key'], 'sk-ant-test-key-123456')
    assert.deepEqual(sentBody.tools, [])
    assert.match(res.answer, /Task is paused pending approval/i)
    assert.doesNotMatch(res.answer, /tool_use/)
  }

  // 4. Text-only model skips captureScreen() and sets missingEvidence: 'text_only_model'
  {
    let captureCalls = 0
    let sentBody = null
    const appCfg = loadConfig('nonexistent.env', {
      BASE_URL: 'https://proxy.example.com',
      AUTH_TOKEN: 'proxy-token-123',
      SKYDIVE_MODEL: 'deepseek-v4.1-flash',
    })
    const res = await answerPausedQuestion(
      {
        getConfig: () => ({ app: appCfg, session: { modelSlot: 'primary', mode: 'vision', desktop: true } }),
        canCaptureScreen: () => true,
        captureScreen: async () => {
          captureCalls++
          return 'data:image/png;base64,AAAA'
        },
        fetch: async (_url, init) => {
          sentBody = JSON.parse(init.body)
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({
              choices: [{ message: { content: 'Text-only mode cannot inspect the current screen.' } }],
            }),
          }
        },
      },
      {
        question: 'What is on the screen right now?',
        needsScreen: true,
        language: 'en',
        context: {
          goal: 'Open filters',
          revisions: [],
          completedSteps: [],
          pendingStep: null,
          uncertainStep: null,
          pauseReason: 'Paused',
          reviewReason: null,
        },
      },
      new AbortController().signal,
    )
    assert.equal(captureCalls, 0)
    assert.equal(res.usedScreen, false)
    assert.equal(res.missingEvidence, 'text_only_model')
    assert.match(JSON.stringify(sentBody.messages), /text_only_model/)
  }
})

test('answerPausedQuestion strips unclosed streamed JSON action prefixes and imperative send directives', async () => {
  const chunks = []
  const sseLines = [
    'data: {"choices":[{"delta":{"content":"Paused before send. {\\"actions\\":[{\\"name\\":\\"click\\""}}]}\n\n',
    'data: {"choices":[{"delta":{"content":" ,\\"x\\":1,\\"y\\":2}]} Click Send now."}}]}\n\n',
    'data: [DONE]\n\n',
  ]
  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder()
      for (const line of sseLines) controller.enqueue(enc.encode(line))
      controller.close()
    },
  })
  const res = await answerPausedQuestion(
    {
      getConfig: () => ({
        app: {
          single: {
            token: 'test-key',
            responses: 'https://api.example.com/v1/responses',
            model: 'gpt-test',
          },
        },
      }),
      canCaptureScreen: () => false,
      fetch: async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/event-stream' }),
        body: stream,
      }),
    },
    {
      question: 'Why did you pause?',
      needsScreen: false,
      language: 'en',
      context: {
        goal: 'Send note',
        revisions: [],
        completedSteps: [],
        pendingStep: 'click Send',
        uncertainStep: null,
        pauseReason: 'Paused',
        reviewReason: 'Confirm Send',
      },
      onChunk: (c) => chunks.push(c),
    },
    new AbortController().signal,
  )
  assert.ok(chunks.length > 0)
  for (const c of chunks) {
    assert.doesNotMatch(c, /\{\s*"actions"/)
    assert.doesNotMatch(c, /Click Send now/i)
  }
  assert.doesNotMatch(res.answer, /\{\s*"actions"/)
  assert.doesNotMatch(res.answer, /Click Send now/i)
  assert.match(res.answer, /Paused before send/i)
})

test('partial TTS echo, interrupted narration, displayId switch, and goal secret redaction stay safe', async () => {
  // 1. Partial TTS echo does not resume or start a new task
  {
    const h = makePausedSession({
      answerQuestion: async () => ({
        answer: 'The task is paused. Say "resume" to continue.',
        usedScreen: false,
      }),
    })
    await pauseAfterFirstClick(h)
    const originalTask = h.session.task
    const plansBefore = h.plans.length
    await h.session.submit('Why are you paused?', { voice: true })
    await h.session.submit('say resume to continue', { voice: true })
    assert.equal(h.session.state.phase, 'paused')
    assert.equal(h.session.task, originalTask)
    assert.equal(h.plans.length, plansBefore)
  }

  // 2. interruptQuestion aborts pending answer and keeps task paused
  {
    const deferred = Promise.withResolvers()
    let aborted = false
    const h = makePausedSession({
      answerQuestion: async (_req, signal) => {
        signal?.addEventListener('abort', () => {
          aborted = true
        })
        return await deferred.promise
      },
    })
    await pauseAfterFirstClick(h)
    const originalTask = h.session.task
    const pendingQ = h.session.submit('为什么停在这里？')
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(h.session.state.pausedAnswering, true)

    h.session.interruptQuestion('narration_interrupted')
    assert.equal(aborted, true)
    assert.equal(h.session.state.phase, 'paused')
    assert.equal(h.session.state.pausedAnswering, false)
    assert.equal(h.session.task, originalTask)
    deferred.resolve({ answer: 'Late answer after interrupt', usedScreen: false })
    await pendingQ
    assert.notEqual(h.session.state.pausedAnswer, 'Late answer after interrupt')
    assert.equal(h.session.state.phase, 'paused')
  }

  // 3. displayId switch invalidates late pending answer
  {
    const deferred = Promise.withResolvers()
    const h = makePausedSession({
      answerQuestion: async () => await deferred.promise,
    })
    await pauseAfterFirstClick(h)
    const pendingQ = h.session.submit('为什么停在这里？')
    await new Promise((r) => setTimeout(r, 10))

    h.session.config = { ...h.session.config, displayId: 99 }
    deferred.resolve({ answer: 'Late answer after display switch', usedScreen: false })
    await pendingQ
    assert.notEqual(h.session.state.pausedAnswer, 'Late answer after display switch')
  }

  // 4. Secret in task.goal is scrubbed before reaching answer provider
  {
    const received = []
    const h = makePausedSession({
      answerQuestion: async (req) => {
        received.push(req)
        return { answer: 'Waiting for review.', usedScreen: false }
      },
    })
    const run = h.session.submit('Type password "SuperSecretPassword!" and click Login')
    await waitFor(() => h.session.state.phase === 'review', 'review')
    h.session.takeOver('Paused')
    await run
    await h.session.submit('Why did you pause?')
    assert.equal(received.length, 1)
    assert.doesNotMatch(JSON.stringify(received[0].context), /SuperSecretPassword/)
  }
})

test('full 3-turn paused flow: local status, redacted explanation, then English/Spanish revision', async () => {
  const saveDraft = { name: 'click', x: 220, y: 380, review: '点击保存草稿' }
  for (const reviseText of ['Revise: leave it as a draft', 'Revisar: dejar como borrador']) {
    let answerCalls = 0
    let planCount = 0
    let frameSeq = 0
    const h = makePausedSession(
      {
        plan: async (task) => {
          const seq = ++frameSeq
          task.observe?.({ hash: `h-${seq}` })
          task.recordEvidence?.({ frame: seq })
          h.plans.push({ goal: task.goal, historyLen: task.history.length, rounds: task.rounds })
          planCount++
          if (planCount === 1) return [click1]
          if (planCount === 2) return [clickSend]
          if (planCount === 3) return [saveDraft]
          return [done]
        },
        answerQuestion: async () => {
          answerCalls++
          return { answer: 'Waiting before clicking Send.', usedScreen: false }
        },
      },
      { reviseGoal: true },
    )
    await pauseAfterFirstClick(h)
    const plansBefore = h.plans.length

    await h.session.submit('What have you done so far?', { voice: true })
    assert.equal(h.session.state.phase, 'paused')
    assert.equal(answerCalls, 0)
    assert.equal(h.plans.length, plansBefore)

    await h.session.submit('Why were you about to click Send?', { voice: true })
    assert.equal(h.session.state.phase, 'paused')
    assert.equal(answerCalls, 1)
    assert.equal(h.plans.length, plansBefore)

    const revisedRun = h.session.submit(reviseText, { voice: true })
    await waitFor(() => h.session.state.phase === 'review', 'revised draft review')
    assert.equal(h.plans.length, plansBefore + 1)
    assert.equal(typeof h.plans.at(-1).goal, 'object')
    assert.equal(h.plans.at(-1).goal.revisions.length, 1)
    // #187 preserves completed step 1 across task revisions
    assert.equal(h.plans.at(-1).historyLen, 1)
    h.session.review(h.session.state.id, true)
    await revisedRun
    assert.equal(h.session.state.phase, 'done')
  }
})

test('local status and question context surface #183 typing inputProgress counts without leaking typed text', async () => {
  const received = []
  const h = makePausedSession({
    answerQuestion: async (req) => {
      received.push(req)
      return { answer: 'Typing was interrupted mid-dispatch.', usedScreen: false }
    },
  })
  await pauseAfterFirstClick(h)
  h.session.task.inputInFlight = 'type'
  h.session.task.inputProgress = {
    dispatched: 12,
    total: 30,
    uncertain: true,
    complete: false,
    text: 'DO-NOT-LEAK-SECRET',
  }

  await h.session.submit('进度如何？', { voice: true })
  assert.equal(h.session.state.phase, 'paused')
  assert.match(h.session.state.pausedAnswer, /12\/30 code points dispatched, uncertain/)
  assert.doesNotMatch(h.session.state.pausedAnswer, /DO-NOT-LEAK-SECRET/)

  await h.session.submit('为什么停在这里？', { voice: false })
  assert.equal(received.length, 1)
  const ctxJson = JSON.stringify(received[0].context)
  assert.match(ctxJson, /12\/30 code points dispatched, uncertain/)
  assert.doesNotMatch(ctxJson, /DO-NOT-LEAK-SECRET/)
})

test('stage-app and demo server allowlists include session-question while keeping desktop modules unserved', async () => {
  const stageSrc = readFileSync(new URL('../tools/stage-app.mjs', import.meta.url), 'utf8')
  assert.equal(stageSrc.includes("'question-answer.mjs'"), true)
  assert.equal(stageSrc.includes("'session-question.mjs'"), true)

  const server = startDemoServer(0)
  await once(server, 'listening')
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const okRes = await fetch(`${origin}/src/session-question.mjs`)
    assert.equal(okRes.status, 200)
    const blockedRes = await fetch(`${origin}/desktop/question-answer.mjs`)
    assert.equal(blockedRes.status, 404)
  } finally {
    server.close()
  }
})
