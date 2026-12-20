import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MIRROR_PREFIXES,
  VoiceSourceError,
  downloadVoiceArchive,
  probeSource,
  rankSources,
  voiceArchiveUrl,
  voiceSources,
} from '../tools/voice-download.mjs'

const payload = Buffer.from('speech-pack-payload')
const expectedSha256 = createHash('sha256').update(payload).digest('hex')
const modelUrl = voiceArchiveUrl('example-model')

function rangeOf(headers) {
  const match = /^bytes=(\d+)-(\d+)$/.exec(headers?.range ?? headers?.Range ?? '')
  return match ? { start: Number(match[1]), end: Number(match[2]) } : null
}

function respond(body, init) {
  const range = rangeOf(init.headers)
  if (range) {
    const end = Math.min(range.end, body.length - 1)
    const part = body.subarray(range.start, end + 1)
    return new Response(part, {
      status: 206,
      headers: {
        'content-range': `bytes ${range.start}-${end}/${body.length}`,
        'content-length': String(part.length),
      },
    })
  }
  return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
}

test('voiceSources lists direct GitHub plus HTTPS mirrors and allows overrides', () => {
  assert.deepEqual(voiceSources(modelUrl, {}), [{ id: 'direct', label: 'GitHub', url: modelUrl }])
  const defaults = voiceSources(modelUrl, { SKYDIVE_GITHUB_MIRRORS: 'auto' })
  assert.deepEqual(
    defaults.slice(1).map((source) => source.url),
    MIRROR_PREFIXES.map((prefix) => prefix + modelUrl),
  )

  const configured = voiceSources(modelUrl, {
    SKYDIVE_GITHUB_MIRRORS:
      'https://a.example, https://b.example/path/, http://insecure.example, https://me:pass@other.example',
  })
  assert.deepEqual(
    configured.map((source) => source.url),
    [modelUrl, 'https://a.example/' + modelUrl, 'https://b.example/path/' + modelUrl],
  )

  const custom = voiceSources(modelUrl, { SKYDIVE_VOICE_URL: 'https://downloads.example/pack.tar.bz2' })
  assert.deepEqual(custom, [
    { id: 'custom', label: 'downloads.example', url: 'https://downloads.example/pack.tar.bz2' },
  ])
  assert.throws(
    () => voiceSources(modelUrl, { SKYDIVE_VOICE_URL: 'http://downloads.example/pack.tar.bz2' }),
    /HTTPS/,
  )
})

test('rankSources prefers a fast direct route and otherwise the fastest reachable mirror', () => {
  const probe = (id, bytesPerSecond, ok = true) => ({
    id,
    label: id,
    url: id,
    ok,
    bytes: ok ? 1024 : 0,
    bytesPerSecond,
  })

  assert.deepEqual(
    rankSources([probe('mirror', 5e6), probe('direct', 2e6)]).map((item) => item.id),
    ['direct', 'mirror'],
  )
  assert.deepEqual(
    rankSources([probe('mirror', 5e6), probe('direct', 200e3)]).map((item) => item.id),
    ['mirror', 'direct'],
  )
  assert.deepEqual(
    rankSources([probe('mirror-b', 1e6), probe('mirror-a', 3e6), probe('direct', 0, false)]).map(
      (item) => item.id,
    ),
    ['mirror-a', 'mirror-b'],
  )
  assert.deepEqual(rankSources([]), [])
})

test('probeSource reads a bounded ranged sample and learns the total size', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return respond(payload, init)
  }
  const source = { id: 'mirror', label: 'mirror.example', url: 'https://mirror.example/file' }
  const probe = await probeSource(source, { fetchImpl, sampleBytes: 4, timeoutMs: 1000 })

  assert.equal(probe.ok, true)
  assert.equal(probe.bytes, 4)
  assert.equal(probe.total, payload.length)
  assert.ok(Number.isFinite(probe.bytesPerSecond) && probe.bytesPerSecond > 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.headers.range, 'bytes=0-3')
  assert.equal(calls[0].init.redirect, 'manual')
  assert.match(calls[0].init.headers['user-agent'], /open-skydive/)

  await assert.rejects(
    probeSource(source, {
      fetchImpl: async () => new Response('busy', { status: 503 }),
      sampleBytes: 4,
      timeoutMs: 1000,
    }),
    /HTTP 503/,
  )
})

test('downloadVoiceArchive uses a mirror when GitHub is unreachable', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'skydive-voice-'))
  const file = join(directory, 'speech.tar.bz2')
  const mirrorUrl = 'https://mirror.example/' + modelUrl
  const requested = []
  const fetchImpl = async (url, init) => {
    requested.push(url)
    if (url === mirrorUrl) return respond(payload, init)
    throw Error('blocked')
  }
  try {
    const progress = []
    const logs = []
    const source = await downloadVoiceArchive({
      expectedSha256,
      url: modelUrl,
      file,
      env: { SKYDIVE_GITHUB_MIRRORS: 'https://mirror.example/' },
      fetchImpl,
      log: (line) => logs.push(line),
      onProgress: (received, total) => progress.push([received, total]),
      probeTimeoutMs: 500,
    })

    assert.equal(source.id, 'mirror.example')
    assert.deepEqual(readFileSync(file), payload)
    assert.deepEqual(progress.at(-1), [payload.length, payload.length])
    assert.ok(requested.includes(modelUrl))
    assert.ok(logs.some((line) => line.includes('mirror.example')))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('downloadVoiceArchive retries the next source when a mirror fails mid-download', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'skydive-voice-'))
  const file = join(directory, 'speech.tar.bz2')
  const fastUrl = 'https://fast.example/' + modelUrl
  const slowUrl = 'https://slow.example/' + modelUrl
  const fetchImpl = async (url, init) => {
    if (url === fastUrl) {
      if (rangeOf(init.headers)) return respond(payload, init)
      return new Response('busy', { status: 503 })
    }
    if (url === slowUrl) {
      if (rangeOf(init.headers)) await new Promise((resolve) => setTimeout(resolve, 30))
      return respond(payload, init)
    }
    throw Error('blocked')
  }
  try {
    const logs = []
    const source = await downloadVoiceArchive({
      expectedSha256,
      url: modelUrl,
      file,
      env: { SKYDIVE_GITHUB_MIRRORS: 'https://slow.example/,https://fast.example/' },
      fetchImpl,
      log: (line) => logs.push(line),
      probeTimeoutMs: 1000,
    })

    assert.equal(source.id, 'slow.example')
    assert.deepEqual(readFileSync(file), payload)
    assert.ok(logs.some((line) => line.includes('下载失败（fast.example）')))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('downloadVoiceArchive rejects an incomplete response and an unreachable network', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'skydive-voice-'))
  const file = join(directory, 'speech.tar.bz2')
  try {
    await assert.rejects(
      downloadVoiceArchive({
        expectedSha256,
        url: modelUrl,
        file,
        env: { SKYDIVE_GITHUB_MIRRORS: 'https://short.example/' },
        fetchImpl: async (url, init) => {
          if (!rangeOf(init.headers)) {
            return new Response(payload, { status: 200, headers: { 'content-length': '999' } })
          }
          return respond(payload, init)
        },
        log: () => {},
        probeTimeoutMs: 500,
      }),
      /下载不完整/,
    )
    await assert.rejects(
      downloadVoiceArchive({
        expectedSha256,
        url: modelUrl,
        file,
        env: { SKYDIVE_GITHUB_MIRRORS: 'https://offline.example/' },
        fetchImpl: async () => {
          throw Error('offline')
        },
        log: () => {},
        probeTimeoutMs: 200,
      }),
      (error) => error instanceof VoiceSourceError && /无法连接 GitHub 或镜像/.test(error.message),
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'skydive-voice-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return { url: modelUrl, file: join(directory, 'speech.tar.bz2'), env: {}, expectedSha256, log() {} }
}

test('a local file error is not reported as a failed download source', async (t) => {
  const options = fixture(t)
  await assert.rejects(
    downloadVoiceArchive({
      ...options,
      file: join(options.file, 'missing', 'archive'),
      fetchImpl: async () => new Response(payload),
    }),
    { code: 'ENOENT' },
  )
})

test('a truncated direct download retries with a fresh file', async (t) => {
  const options = fixture(t)
  let attempts = 0
  await downloadVoiceArchive({
    ...options,
    fetchImpl: async () => new Response(++attempts === 1 ? payload.subarray(0, 2) : payload, {
      headers: { 'content-length': String(payload.length) },
    }),
  })
  assert.equal(attempts, 2)
  assert.deepEqual(readFileSync(options.file), payload)
})

test('a single direct or custom URL skips probing, retries temporary failures and accepts HTTPS redirects', async (t) => {
  const options = fixture(t)
  for (const env of [
    {},
    { SKYDIVE_VOICE_URL: 'https://custom.example/pack', SKYDIVE_GITHUB_MIRRORS: 'auto' },
  ]) {
    const calls = []
    const initial = env.SKYDIVE_VOICE_URL ?? modelUrl
    await downloadVoiceArchive({
      ...options,
      env,
      fetchImpl: async (url, init) => {
        calls.push(url)
        assert.equal(init.headers.range, undefined)
        assert.equal(init.credentials, 'omit')
        assert.equal(init.redirect, 'manual')
        if (calls.length === 1) return new Response(null, { status: 503 })
        if (calls.length === 2) return Response.redirect('https://cdn.example/pack')
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(payload.subarray(0, 2))
              controller.enqueue(payload.subarray(2))
              controller.close()
            },
          }),
        )
      },
    })
    assert.deepEqual(calls, [initial, initial, 'https://cdn.example/pack'])
    assert.deepEqual(readFileSync(options.file), payload)
  }
})

test('invalid hashes and URLs are rejected before sending requests', async (t) => {
  const options = fixture(t)
  let requests = 0
  const fetchImpl = async () => {
    requests++
    return new Response(payload)
  }
  for (const hash of [undefined, '123', 'z'.repeat(64)]) {
    await assert.rejects(downloadVoiceArchive({ ...options, fetchImpl, expectedSha256: hash }), /SHA-256/)
  }
  for (const url of ['http://plain.example/pack', 'https://user:password@example.org/pack']) {
    await assert.rejects(downloadVoiceArchive({ ...options, url, fetchImpl }), /HTTPS/)
    await assert.rejects(
      downloadVoiceArchive({ ...options, env: { SKYDIVE_VOICE_URL: url }, fetchImpl }),
      /HTTPS/,
    )
    await assert.rejects(probeSource({ url }, { fetchImpl }), /HTTPS/)
  }
  assert.equal(requests, 0)
})

test('probe and download reject insecure redirects, embedded credentials and infinite loops', async (t) => {
  const options = fixture(t)
  for (const location of ['http://plain.example/unsafe', 'https://alice@example.com/unsafe', '/loop']) {
    const calls = []
    const fetchImpl = async (url, init) => {
      calls.push(url)
      assert.equal(init.redirect, 'manual')
      return new Response(null, { status: 302, headers: { location } })
    }
    const message = location === '/loop' ? /重定向/ : /HTTPS/
    await assert.rejects(probeSource({ url: modelUrl }, { fetchImpl }), message)
    await assert.rejects(downloadVoiceArchive({ ...options, fetchImpl }), message)
    assert.equal(calls.length, location === '/loop' ? 12 : 2)
    assert.ok(calls.every((url) => url.startsWith('https://github.com/')))
  }
})

test('checksum mismatch falls through to another source and never leaves a damaged file', async (t) => {
  const options = fixture(t)
  const transfers = []
  const corrupt = Buffer.alloc(payload.length)
  await downloadVoiceArchive({
    ...options,
    env: { SKYDIVE_GITHUB_MIRRORS: 'https://mirror.example' },
    minDirectBytesPerSecond: 0,
    fetchImpl: async (url, init) => {
      if (rangeOf(init.headers)) return respond(payload, init)
      transfers.push(url)
      return respond(url === modelUrl ? corrupt : payload, init)
    },
  })
  assert.deepEqual(transfers, [modelUrl, 'https://mirror.example/' + modelUrl])
  assert.deepEqual(readFileSync(options.file), payload)
  await assert.rejects(
    downloadVoiceArchive({ ...options, fetchImpl: async () => new Response(corrupt) }),
    /校验失败/,
  )
  assert.equal(existsSync(options.file), false)
})

test('archive limit applies with or without a trustworthy Content-Length', async (t) => {
  const options = fixture(t)
  const size = 256 * 1024 * 1024 + 1
  const huge = { byteLength: size }
  for (const headers of [{ 'content-length': String(size) }, {}]) {
    // A simulated over-limit chunk must be rejected before attempting to write it.
    const fetchImpl = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(huge)
            controller.close()
          },
        }),
        { headers },
      )
    await assert.rejects(downloadVoiceArchive({ ...options, fetchImpl }), /256 MiB/)
    assert.equal(existsSync(options.file), false)
  }
})
