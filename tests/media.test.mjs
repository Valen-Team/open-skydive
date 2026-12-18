import assert from 'node:assert/strict'
import test from 'node:test'
import { endMic, listMicrophones, openMic } from '../ui/media.mjs'

function makeError(name, message = name) {
  const error = new Error(message)
  error.name = name
  return error
}

function createFakeStream() {
  const track = {
    stopped: false,
    onended: null,
    stop() {
      this.stopped = true
    },
  }
  return {
    track,
    getTracks: () => [track],
    getAudioTracks: () => [track],
  }
}

function installBrowserEnv(getUserMedia, enumerateDevices) {
  const prev = {
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    AudioContext: Object.getOwnPropertyDescriptor(globalThis, 'AudioContext'),
    AudioWorkletNode: Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode'),
  }
  const state = {
    audioChunks: [],
    skyCalls: [],
    contexts: [],
    workletNodes: [],
  }

  class FakeAudioContext {
    constructor(options) {
      this.options = options
      this.closed = false
      this.resumed = false
      this.destination = { kind: 'destination' }
      this.addedModules = []
      this.audioWorklet = {
        addModule: async (url) => {
          this.addedModules.push(url)
        },
      }
      state.contexts.push(this)
    }
    createMediaStreamSource(stream) {
      this.stream = stream
      return {
        connect: (target) => target,
      }
    }
    createGain() {
      return {
        gain: { value: 1 },
        connect: (target) => target,
      }
    }
    async resume() {
      this.resumed = true
    }
    async close() {
      this.closed = true
    }
  }

  class FakeAudioWorkletNode {
    constructor(context, name, options) {
      this.context = context
      this.name = name
      this.options = options
      this.port = { onmessage: null }
      state.workletNodes.push(this)
    }
    connect(target) {
      return target
    }
  }

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia,
        enumerateDevices,
      },
    },
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sky: {
        audio: (data) => state.audioChunks.push(data),
        call: (op, value) => state.skyCalls.push([op, value]),
      },
    },
  })
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    value: FakeAudioContext,
  })
  Object.defineProperty(globalThis, 'AudioWorkletNode', {
    configurable: true,
    value: FakeAudioWorkletNode,
  })

  return {
    state,
    restore() {
      endMic()
      for (const [name, desc] of Object.entries(prev)) {
        if (desc) Object.defineProperty(globalThis, name, desc)
        else delete globalThis[name]
      }
    },
  }
}

async function loadLanguage(lang) {
  const prev = {
    location: Object.getOwnPropertyDescriptor(globalThis, 'location'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  }
  const restore = (name, desc) => {
    if (desc) Object.defineProperty(globalThis, name, desc)
    else delete globalThis[name]
  }
  try {
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: { search: '?lang=' + lang },
    })
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: () => null },
    })
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { language: lang },
    })
    return await import(`../ui/language.mjs?mic-picker=${lang}-${Math.random()}`)
  } finally {
    restore('location', prev.location)
    restore('localStorage', prev.localStorage)
    restore('navigator', prev.navigator)
  }
}

test('listMicrophones filters audioinput devices, skips defaults, deduplicates and handles errors', async () => {
  const devices = await listMicrophones({
    enumerateDevices: async () => [
      null,
      { kind: 'audioinput', deviceId: '', label: '' },
      { kind: 'audioinput', deviceId: 'default', label: 'Default - Built-in Mic' },
      { kind: 'audiooutput', deviceId: 'spk-1', label: 'Speakers' },
      { kind: 'videoinput', deviceId: 'cam-1', label: 'FaceTime Camera' },
      { kind: 'audioinput', deviceId: ' usb-1 ', label: '  USB Yeti  ' },
      { kind: 'audioinput', deviceId: 'usb-1', label: 'Duplicate USB Yeti' },
      { kind: 'audioinput', deviceId: 'mic-2', label: '   ' },
      { kind: 'audioinput', deviceId: 'mic-3' },
    ],
  })
  assert.deepEqual(devices, [
    { deviceId: 'usb-1', label: 'USB Yeti' },
    { deviceId: 'mic-2', label: '' },
    { deviceId: 'mic-3', label: '' },
  ])

  assert.deepEqual(await listMicrophones(null), [])
  assert.deepEqual(await listMicrophones({}), [])
  assert.deepEqual(
    await listMicrophones({
      enumerateDevices: async () => {
        throw new Error('blocked')
      },
    }),
    [],
  )
  assert.deepEqual(
    await listMicrophones({
      enumerateDevices: async () => null,
    }),
    [],
  )
})

test('openMic uses default audio constraints when no specific deviceId is chosen', async () => {
  const calls = []
  const streams = []
  const env = installBrowserEnv(async (constraints) => {
    calls.push(constraints)
    const stream = createFakeStream()
    streams.push(stream)
    return stream
  })
  try {
    for (const options of [undefined, {}, { deviceId: '' }, { deviceId: 'default' }, { deviceId: '  ' }]) {
      const ok = await openMic(16000, options)
      assert.equal(ok, true)
      const last = calls.at(-1)
      assert.deepEqual(last, {
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })
      assert.equal('deviceId' in last.audio, false)
      endMic()
    }
    assert.equal(streams.every((s) => s.track.stopped), true)
    assert.equal(env.state.contexts.every((c) => c.resumed && c.closed), true)
  } finally {
    env.restore()
  }
})

test('openMic passes exact deviceId when a specific microphone is chosen', async () => {
  const calls = []
  const fallbacks = []
  let activeStream
  const env = installBrowserEnv(async (constraints) => {
    calls.push(constraints)
    activeStream = createFakeStream()
    return activeStream
  })
  try {
    const ok = await openMic(16000, {
      deviceId: 'usb-yeti-42',
      onFallback: (id, err) => fallbacks.push({ id, name: err.name }),
    })
    assert.equal(ok, true)
    assert.deepEqual(fallbacks, [])
    assert.deepEqual(calls, [
      {
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          deviceId: { exact: 'usb-yeti-42' },
        },
        video: false,
      },
    ])
    env.state.workletNodes[0].port.onmessage({ data: new Float32Array([0.5]) })
    assert.equal(env.state.audioChunks.length, 1)
    activeStream.track.onended()
    assert.deepEqual(env.state.skyCalls, [['mic', false]])
  } finally {
    env.restore()
  }
})

for (const errorName of ['OverconstrainedError', 'NotFoundError', 'ConstraintNotSatisfiedError']) {
  test(`openMic falls back to default audio on ${errorName} for unavailable saved device`, async () => {
    const calls = []
    const fallbacks = []
    const env = installBrowserEnv(async (constraints) => {
      calls.push(constraints)
      if (constraints.audio.deviceId) throw makeError(errorName, 'device gone')
      return createFakeStream()
    })
    try {
      const ok = await openMic(16000, {
        deviceId: 'unplugged-usb-mic',
        onFallback: (id, err) => fallbacks.push({ id, name: err.name }),
      })
      assert.equal(ok, true)
      assert.deepEqual(calls, [
        {
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            deviceId: { exact: 'unplugged-usb-mic' },
          },
          video: false,
        },
        {
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        },
      ])
      assert.deepEqual(fallbacks, [{ id: 'unplugged-usb-mic', name: errorName }])
    } finally {
      env.restore()
    }
  })
}

test('openMic does not fall back on NotAllowedError or NotReadableError', async () => {
  for (const errorName of ['NotAllowedError', 'NotReadableError']) {
    const calls = []
    const fallbacks = []
    const env = installBrowserEnv(async (constraints) => {
      calls.push(constraints)
      throw makeError(errorName, 'denied')
    })
    try {
      await assert.rejects(
        () =>
          openMic(16000, {
            deviceId: 'usb-mic-1',
            onFallback: (id) => fallbacks.push(id),
          }),
        { name: errorName },
      )
      assert.equal(calls.length, 1)
      assert.deepEqual(fallbacks, [])
    } finally {
      env.restore()
    }
  }
})

test('openMic does not retry NotFoundError when already requesting default audio', async () => {
  const calls = []
  const env = installBrowserEnv(async (constraints) => {
    calls.push(constraints)
    throw makeError('NotFoundError', 'no mic')
  })
  try {
    await assert.rejects(() => openMic(16000), { name: 'NotFoundError' })
    assert.equal(calls.length, 1)
  } finally {
    env.restore()
  }
})

test('openMic stops fallback and tracks if endMic cancels an in-flight request', async () => {
  let rejectFirst
  const calls = []
  const fallbacks = []
  const env = installBrowserEnv(
    (constraints) =>
      new Promise((resolve, reject) => {
        calls.push(constraints)
        rejectFirst = reject
      }),
  )
  try {
    const pending = openMic(16000, {
      deviceId: 'stale-mic',
      onFallback: (id) => fallbacks.push(id),
    })
    endMic()
    rejectFirst(makeError('OverconstrainedError'))
    assert.equal(await pending, undefined)
    assert.equal(calls.length, 1)
    assert.deepEqual(fallbacks, [])
  } finally {
    env.restore()
  }

  let resolveFallback
  const fallbackStream = createFakeStream()
  const calls2 = []
  const fallbacks2 = []
  const env2 = installBrowserEnv(async (constraints) => {
    calls2.push(constraints)
    if (constraints.audio.deviceId) throw makeError('OverconstrainedError')
    return new Promise((resolve) => {
      resolveFallback = resolve
    })
  })
  try {
    const pending = openMic(16000, {
      deviceId: 'stale-mic',
      onFallback: (id) => fallbacks2.push(id),
    })
    await Promise.resolve()
    endMic()
    resolveFallback(fallbackStream)
    assert.equal(await pending, undefined)
    assert.equal(calls2.length, 2)
    assert.equal(fallbackStream.track.stopped, true)
    assert.deepEqual(fallbacks2, [])
    assert.equal(env2.state.contexts.length, 0)
  } finally {
    env2.restore()
  }
})

test('microphone picker labels are localized in English and preserved in Chinese', async () => {
  const zh = await loadLanguage('zh-CN')
  const en = await loadLanguage('en')
  assert.equal(zh.t('麦克风'), '麦克风')
  assert.equal(en.t('麦克风'), 'Microphone')
  assert.equal(zh.t('系统默认'), '系统默认')
  assert.equal(en.t('系统默认'), 'System default')
})
