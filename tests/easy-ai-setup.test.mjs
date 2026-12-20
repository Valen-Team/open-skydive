import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import {
  CODEX_RELEASE_ASSETS,
  CODEX_RELEASE_SOURCE,
  CODEX_RELEASE_TAG,
  codexAssetInfo,
  codexDownloadSources,
  createCodexBootstrapController,
  importCodexArchive,
  prepareCodexBinary,
  privateCodexPath,
  resolveCodexBinary,
  resolveCodexCandidates,
} from '../desktop/codex-bootstrap.mjs'
import {
  cancelCodexLogin,
  detectCodexCli,
  readCodexStatus,
  startCodexLogin,
} from '../desktop/codex-planner.mjs'
import { defaultVisionSlot, hasExplicitOpenAiKey, loadConfig, modelMenu, selectModel } from '../desktop/config.mjs'
import { discoverLocalModels } from '../desktop/local-discovery.mjs'
import { probeConnection } from '../desktop/probe.mjs'
import { createSetup } from '../desktop/setup.mjs'
import { inspectApiKey, providerHost, requiresProviderConfirmation } from '../src/key-detect.mjs'

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function makeFakeCodexTarball(t, { versionOutput = 'codex-cli 0.179.0', failVersion = false, binaryFileName = 'codex' } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'skydive-codex-tar-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const srcDir = join(work, 'src')
  mkdirSync(srcDir, { recursive: true })
  const binPath = join(srcDir, binaryFileName)
  const script = failVersion
    ? '#!/bin/sh\necho "broken" >&2\nexit 1\n'
    : `#!/bin/sh\necho "${versionOutput}"\n`
  writeFileSync(binPath, script, { mode: 0o755 })
  const archivePath = join(work, 'codex-test.tar.gz')
  execFileSync('tar', ['-czf', archivePath, '-C', srcDir, binaryFileName])
  const bytes = readFileSync(archivePath)
  return {
    archivePath,
    bytes,
    asset: {
      target: `${process.platform}-${process.arch}`,
      source: CODEX_RELEASE_SOURCE,
      tag: CODEX_RELEASE_TAG,
      url: `${CODEX_RELEASE_SOURCE}/download/${CODEX_RELEASE_TAG}/codex-test.tar.gz`,
      file: 'codex-test.tar.gz',
      bytes: bytes.byteLength,
      sha256: sha256Buffer(bytes),
      archiveType: 'tar.gz',
      binaryName: process.platform === 'win32' ? 'codex.exe' : 'codex',
    },
  }
}

function makeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  }
}

test('pinned official Codex release assets match exact version, filenames, sizes, and SHA-256 digests', () => {
  assert.equal(CODEX_RELEASE_SOURCE, 'https://github.com/openai/codex/releases')
  assert.equal(CODEX_RELEASE_TAG, 'rust-v0.179.0')
  const expected = {
    'darwin-arm64': [
      'codex-aarch64-apple-darwin.tar.gz',
      119935290,
      '284f2bc9c57035c21502ccbec64ffee0f3b10f869f84c639b2cfaf636c9bfb60',
    ],
    'darwin-x64': [
      'codex-x86_64-apple-darwin.tar.gz',
      130017036,
      'f5fc19594f8154963cb3f38eb9fd1f98c2f5288a6c7f2b3a6ae5b76aab0011ff',
    ],
    'linux-x64': [
      'codex-x86_64-unknown-linux-musl.tar.gz',
      125716598,
      '8b465d21c85547983e2b4c789f5c05075b746fcff7cd67455b65481c78c93e74',
    ],
    'linux-arm64': [
      'codex-aarch64-unknown-linux-musl.tar.gz',
      127298425,
      '822d7addc8c196cb61a6e34a6f5f95bbd8a60932c348784e70d6535582097a04',
    ],
    'win32-x64': [
      'codex-x86_64-pc-windows-msvc.exe.zip',
      205904572,
      'd82d17aad11c86801df9d00182335bd20e95e6dd412abeef5fde441387e2873d',
    ],
    'win32-arm64': [
      'codex-aarch64-pc-windows-msvc.exe.zip',
      190742225,
      'd5305aba4639e2d5aeae453427d1939ec8161c6634494dc9d083a2f81de08a78',
    ],
  }
  for (const [target, [file, bytes, sha256]] of Object.entries(expected)) {
    const [platform, arch] = target.split('-')
    const info = codexAssetInfo(platform, arch)
    assert.equal(CODEX_RELEASE_ASSETS[target].file, file)
    assert.equal(info.file, file)
    assert.equal(info.bytes, bytes)
    assert.equal(info.sha256, sha256)
    assert.equal(info.url, `https://github.com/openai/codex/releases/download/rust-v0.179.0/${file}`)
  }
  assert.equal(codexAssetInfo('freebsd', 'x64'), null)
})

test('resolveCodexCandidates and detectCodexCli follow SKYDIVE_CODEX_PATH -> private userData/bin -> system PATH order', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-codex-order-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const envBin = join(dir, 'env-codex')
  const privateBin = privateCodexPath(dir, 'darwin')
  mkdirSync(join(dir, 'bin'), { recursive: true })
  writeFileSync(envBin, 'env')
  writeFileSync(privateBin, 'priv')

  const list = resolveCodexCandidates({
    userDataDir: dir,
    platform: 'darwin',
    env: { SKYDIVE_CODEX_PATH: envBin },
  })
  assert.equal(list[0], envBin)
  assert.equal(list[1], privateBin)
  assert.equal(list[2], 'codex')

  assert.equal(resolveCodexBinary({ userDataDir: dir, platform: 'darwin', env: { SKYDIVE_CODEX_PATH: envBin } }), envBin)
  assert.equal(resolveCodexBinary({ userDataDir: dir, platform: 'darwin', env: {} }), privateBin)
  assert.equal(
    resolveCodexBinary({ userDataDir: join(dir, 'missing-ud'), platform: 'win32', env: {} }),
    'codex.exe',
  )

  // detectCodexCli finds app private binary and reports source === 'private'
  const detectedPrivate = await detectCodexCli({
    userDataDir: dir,
    platform: 'darwin',
    env: {},
    execFile: async (bin) => {
      if (bin === privateBin) return { stdout: 'codex-cli 0.179.0\n' }
      const e = Error('ENOENT')
      e.code = 'ENOENT'
      throw e
    },
  })
  assert.deepEqual(detectedPrivate, { binary: privateBin, version: '0.179.0', source: 'private' })

  // SKYDIVE_CODEX_PATH overrides private binary
  const detectedEnv = await detectCodexCli({
    userDataDir: dir,
    platform: 'darwin',
    env: { SKYDIVE_CODEX_PATH: envBin },
    execFile: async (bin) => ({ stdout: bin === envBin ? 'codex 0.180.0\n' : 'codex 0.179.0\n' }),
  })
  assert.deepEqual(detectedEnv, { binary: envBin, version: '0.180.0', source: 'env' })
})

test('Codex downloads never contact mirrors without a separate opt-in', async (t) => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'skydive-codex-sources-'))
  t.after(() => rmSync(userDataDir, { recursive: true, force: true }))
  const custom = 'https://private.invalid/component'
  for (const [env, offerMirrors] of [
    [{}, true],
    [{ SKYDIVE_GITHUB_MIRRORS: 'auto' }, true],
    [{ SKYDIVE_GITHUB_MIRRORS: 'off' }, false],
    [{ SKYDIVE_CODEX_DOWNLOAD_URL: custom }, false],
  ]) {
    const ctrl = createCodexBootstrapController({ userDataDir, env })
    const requests = []
    const fetchImpl = async (url) => {
      requests.push(url)
      return new Response(null, { status: 503 })
    }
    const result = await ctrl.prepare({ fetchImpl })
    assert.equal(result.code, 'downloadFailed')
    assert.equal(result.offerMirrors, offerMirrors)
    if (!offerMirrors) assert.equal((await ctrl.prepare({ fetchImpl, useMirrors: true })).ok, false)
    assert.deepEqual(requests, [env.SKYDIVE_CODEX_DOWNLOAD_URL || ctrl.assetInfo().url])
  }
})

test('explicit mirror retry streams and verifies the component, installs atomically with 0700 and preserves ~/.codex', { skip: process.platform === 'win32' }, async (t) => {
  const userData = mkdtempSync(join(tmpdir(), 'skydive-codex-dl-'))
  const fakeHome = mkdtempSync(join(tmpdir(), 'skydive-codex-home-'))
  t.after(() => {
    rmSync(userData, { recursive: true, force: true })
    rmSync(fakeHome, { recursive: true, force: true })
  })
  const codexHome = join(fakeHome, '.codex')
  mkdirSync(codexHome, { recursive: true })
  writeFileSync(join(codexHome, 'config.toml'), 'model = "keep-me"\n')

  const { bytes, asset } = makeFakeCodexTarball(t, {
    versionOutput: 'codex-cli 0.179.0',
    binaryFileName: 'codex-aarch64-apple-darwin',
  })

  // Verify non-HTTPS sources are rejected
  await assert.rejects(
    prepareCodexBinary({
      userDataDir: userData,
      assetOverride: asset,
      sourcesOverride: ['http://insecure.example.invalid/codex.tar.gz'],
    }),
    (err) => err.code === 'invalidUrl',
  )

  const requests = []
  const progressEvents = []
  const fetchImpl = async (url) => {
    requests.push(url)
    if (requests.length === 1) return new Response(null, { status: 503 })
    const mid = Math.max(1, Math.floor(bytes.byteLength / 2))
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, mid))
        controller.enqueue(bytes.subarray(mid))
        controller.close()
      },
    })
    return new Response(stream, {
      status: 200,
      headers: { 'content-length': String(bytes.byteLength) },
    })
  }

  const options = {
    userDataDir: userData,
    assetOverride: asset,
    env: { ...process.env, HOME: fakeHome, SKYDIVE_CODEX_DOWNLOAD_URL: '', SKYDIVE_GITHUB_MIRRORS: 'https://mirror.example.invalid/' },
    fetchImpl,
    onProgress: (p) => progressEvents.push(p),
  }
  await assert.rejects(prepareCodexBinary(options), { code: 'downloadFailed', offerMirrors: true })
  assert.equal(requests.length, 1)
  const res = await prepareCodexBinary({ ...options, useMirrors: true })

  assert.equal(res.ok, true)
  assert.equal(res.version, '0.179.0')
  assert.equal(res.source, 'mirror.example.invalid')
  assert.equal(requests.length, 2)
  assert.ok(requests[0].startsWith('https://github.com/openai/codex/releases/'))
  assert.ok(requests[1].startsWith('https://mirror.example.invalid/https://github.com/'))
  assert.ok(progressEvents.some((p) => p.phase === 'downloading' && p.received > 0))
  assert.ok(progressEvents.some((p) => p.phase === 'verifying'))
  assert.ok(progressEvents.some((p) => p.phase === 'extracting'))
  assert.ok(progressEvents.some((p) => p.phase === 'checking'))
  assert.ok(progressEvents.some((p) => p.phase === 'ready'))

  const target = privateCodexPath(userData)
  assert.equal(existsSync(target), true)
  assert.equal(statSync(target).mode & 0o777, 0o700)
  assert.equal(statSync(join(userData, 'bin')).mode & 0o777, 0o700)
  // No leftover temp directories
  assert.deepEqual(readdirSync(join(userData, 'bin')), ['codex'])
  // ~/.codex untouched
  assert.equal(readFileSync(join(codexHome, 'config.toml'), 'utf8'), 'model = "keep-me"\n')
})

test('offline import accepts valid archive, rejects bad SHA-256 and failing self-check while preserving existing working binary', { skip: process.platform === 'win32' }, async (t) => {
  const userData = mkdtempSync(join(tmpdir(), 'skydive-codex-import-'))
  t.after(() => rmSync(userData, { recursive: true, force: true }))

  const goodV1 = makeFakeCodexTarball(t, { versionOutput: 'codex-cli 0.179.0' })
  const imported = await importCodexArchive({
    archivePath: goodV1.archivePath,
    userDataDir: userData,
    assetOverride: goodV1.asset,
  })
  assert.equal(imported.ok, true)
  assert.equal(imported.version, '0.179.0')
  const installedPath = privateCodexPath(userData)
  const originalContent = readFileSync(installedPath, 'utf8')

  // Bad SHA-256 archive is rejected and preserves old binary
  const tamperedArchive = join(userData, 'tampered.tar.gz')
  const tamperedBuf = Buffer.from(goodV1.bytes)
  tamperedBuf[tamperedBuf.length - 1] ^= 0xff
  writeFileSync(tamperedArchive, tamperedBuf)

  await assert.rejects(
    importCodexArchive({
      archivePath: tamperedArchive,
      userDataDir: userData,
      assetOverride: goodV1.asset,
    }),
    (err) => err.code === 'checksumMismatch',
  )
  assert.equal(readFileSync(installedPath, 'utf8'), originalContent)
  assert.deepEqual(readdirSync(join(userData, 'bin')), ['codex'])

  // Failing --version self-check is rejected and preserves old binary
  const broken = makeFakeCodexTarball(t, { failVersion: true })
  await assert.rejects(
    importCodexArchive({
      archivePath: broken.archivePath,
      userDataDir: userData,
      assetOverride: broken.asset,
    }),
    (err) => err.code === 'selfCheckFailed',
  )
  assert.equal(readFileSync(installedPath, 'utf8'), originalContent)
  assert.deepEqual(readdirSync(join(userData, 'bin')), ['codex'])

  // Path traversal entry in archive is rejected before extraction and preserves old binary
  await assert.rejects(
    importCodexArchive({
      archivePath: goodV1.archivePath,
      userDataDir: userData,
      assetOverride: goodV1.asset,
      execFile: async (_cmd, args) => {
        if (args[0] === '-tzf') return { stdout: '../evil-escape\ncodex\n' }
        throw Error('must not extract unsafe archive')
      },
    }),
    (err) => err.code === 'unsafeArchive',
  )
  assert.equal(readFileSync(installedPath, 'utf8'), originalContent)
  assert.deepEqual(readdirSync(join(userData, 'bin')), ['codex'])

  // TOCTOU protection: tar must exclusively operate on a 0600 private staged copy inside tempDir,
  // never the external mutable archivePath, so mutating source after staging cannot alter extracted binary.
  const externalCopy = join(userData, 'mutable-offline.tar.gz')
  writeFileSync(externalCopy, goodV1.bytes)
  const observedTarPaths = []
  let mutatedExternal = false
  const toctouRes = await importCodexArchive({
    archivePath: externalCopy,
    userDataDir: userData,
    assetOverride: goodV1.asset,
    execFile: async (cmd, args, opts) => {
      if (cmd === 'tar') {
        const archiveArg = args[1]
        observedTarPaths.push(archiveArg)
        assert.notEqual(archiveArg, externalCopy, 'tar must never read the external archive path directly')
        assert.ok(archiveArg.startsWith(join(userData, 'bin', '.codex-import-')), 'staged archive must live inside private tempDir')
        assert.equal(statSync(archiveArg).mode & 0o777, 0o600, 'staged archive must be 0600')
        if (!mutatedExternal) {
          mutatedExternal = true
          writeFileSync(externalCopy, Buffer.from('corrupted-after-verify'))
        }
      }
      return { stdout: execFileSync(cmd, args, { env: opts?.env, encoding: 'utf8' }) }
    },
  })
  assert.equal(toctouRes.ok, true)
  assert.equal(toctouRes.version, '0.179.0')
  assert.equal(observedTarPaths.length, 2)
  assert.equal(mutatedExternal, true)
  assert.deepEqual(readdirSync(join(userData, 'bin')), ['codex'])
})

test('cancelling mid-download aborts stream immediately, cleans temp dir, and preserves existing binary', { skip: process.platform === 'win32' }, async (t) => {
  const userData = mkdtempSync(join(tmpdir(), 'skydive-codex-cancel-'))
  t.after(() => rmSync(userData, { recursive: true, force: true }))
  const good = makeFakeCodexTarball(t, { versionOutput: 'codex-cli 0.179.0' })
  await importCodexArchive({ archivePath: good.archivePath, userDataDir: userData, assetOverride: good.asset })
  const originalContent = readFileSync(privateCodexPath(userData), 'utf8')

  const ctrl = createCodexBootstrapController({ userDataDir: userData })
  let abortedObserved = false
  const fetchImpl = async (_url, { signal }) => {
    signal.addEventListener('abort', () => {
      abortedObserved = true
    })
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(good.bytes.subarray(0, 16))
        setTimeout(() => ctrl.cancel(), 20)
      },
      cancel() {
        abortedObserved = true
      },
    })
    return new Response(stream, {
      status: 200,
      headers: { 'content-length': String(good.bytes.byteLength) },
    })
  }

  const outcome = await ctrl.prepare({ assetOverride: good.asset, fetchImpl })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'cancelled')
  assert.equal(outcome.offerMirrors, false)
  assert.equal(abortedObserved, true)
  assert.equal(readFileSync(privateCodexPath(userData), 'utf8'), originalContent)
  assert.deepEqual(readdirSync(join(userData, 'bin')), ['codex'])
})

test('startCodexLogin allows auth.openai.com and chatgpt.com, rejects other hosts, and cancels cleanly', async () => {
  const makeSpawn = (authUrl) => {
    const spawns = []
    const spawn = () => {
      const child = new EventEmitter()
      child.stdin = new PassThrough()
      child.stdout = new PassThrough()
      child.stderr = new PassThrough()
      child.exitCode = null
      child.signalCode = null
      child.killed = false
      const send = (msg) => child.stdout.write(JSON.stringify(msg) + '\n')
      child.kill = (sig = 'SIGTERM') => {
        child.killed = true
        child.signalCode = sig
        queueMicrotask(() => {
          child.stdout.end()
          child.emit('exit', null, sig)
        })
        return true
      }
      let buf = ''
      child.stdin.on('data', (chunk) => {
        buf += chunk.toString('utf8')
        let nl
        while ((nl = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, nl).trim()
          buf = buf.slice(nl + 1)
          if (!line) continue
          const msg = JSON.parse(line)
          if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: {} })
          else if (msg.method === 'config/read') {
            send({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                config: {
                  sandbox_mode: 'read-only',
                  approval_policy: 'on-request',
                  web_search: 'disabled',
                  history: { persistence: 'none' },
                  project_doc_max_bytes: 0,
                  instructions: '',
                  developer_instructions: '',
                  mcp_servers: {},
                  features: Object.fromEntries(
                    [
                      'apply_patch_freeform', 'apps', 'browser_use', 'code_mode', 'code_mode_host',
                      'code_mode_only', 'computer_use', 'deferred_executor', 'enable_fanout',
                      'enable_mcp_apps', 'hooks', 'in_app_browser', 'in_app_local_automation',
                      'js_repl', 'js_repl_tools_only', 'multi_agent', 'multi_agent_v2',
                      'plugin_hooks', 'plugins', 'request_permissions_tool', 'search_tool',
                      'shell_tool', 'shell_zsh_fork', 'standalone_web_search', 'tool_search',
                      'unified_exec', 'unified_exec_zsh_fork', 'view_image',
                    ].map((k) => [k, false]),
                  ),
                },
              },
            })
          } else if (msg.method === 'mcpServerStatus/list') send({ jsonrpc: '2.0', id: msg.id, result: { data: [], nextCursor: null } })
          else if (msg.method === 'account/login/start') {
            send({ jsonrpc: '2.0', id: msg.id, result: { type: 'chatgpt', loginId: 'l-1', authUrl } })
          } else if (msg.method === 'account/login/cancel') {
            send({ jsonrpc: '2.0', id: msg.id, result: { status: 'canceled' } })
          }
        }
      })
      spawns.push(child)
      return child
    }
    return { spawn, spawns }
  }

  // chatgpt.com official auth URL is allowed and cancellable
  const chatgpt = makeSpawn('https://chatgpt.com/auth/login?state=123')
  const opened = []
  const out = await startCodexLogin({
    binary: '/fake/codex',
    spawn: chatgpt.spawn,
    onAuthUrl: (url) => {
      opened.push(url)
      queueMicrotask(() => cancelCodexLogin())
    },
  })
  assert.deepEqual(opened, ['https://chatgpt.com/auth/login?state=123'])
  assert.equal(out.ok, false)
  assert.equal(out.code, 'cancelled')
  assert.equal(chatgpt.spawns[0].killed, true)

  // Non-official host is blocked and never opened
  const evil = makeSpawn('https://evil.example.invalid/oauth')
  let openedEvil = false
  const blocked = await startCodexLogin({
    binary: '/fake/codex',
    spawn: evil.spawn,
    onAuthUrl: () => {
      openedEvil = true
    },
  })
  assert.equal(openedEvil, false)
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, 'invalid')
})

test('session-only save preserves persisted connection across restart, and explicitOpenAiKey stays strictly isolated', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-session-preserve-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const safeStorage = makeSafeStorage()
  const base = loadConfig(devNull, {})
  const start = () => createSetup({ base, safeStorage, directory: dir, platform: 'linux' })

  const s1 = start()
  s1.save({ provider: 'openai', model: 'gpt-6.1-terra', token: 'sk-official-openai-key', persist: true })
  assert.equal(s1.hasSaved(), true)
  assert.equal(s1.config.provider, 'openai')
  assert.equal(s1.config.explicitOpenAiKey, 'sk-official-openai-key')
  assert.equal(hasExplicitOpenAiKey(s1.config), true)

  // Session-only switch to ChatGPT/Codex must NOT erase saved OpenAI connection on disk
  s1.save({ provider: 'codex', model: '', persist: false })
  assert.equal(s1.status().source, 'session')
  assert.equal(s1.hasSaved(), true)
  assert.equal(s1.config.codexEnabled, true)
  assert.equal(s1.config.provider, 'codex')
  assert.equal(s1.config.explicitOpenAiKey, '')
  assert.equal(hasExplicitOpenAiKey(s1.config), false)

  // Restart recovers original saved OpenAI connection
  const restarted = start()
  assert.equal(restarted.status().source, 'saved')
  assert.equal(restarted.config.provider, 'openai')
  assert.equal(restarted.config.explicitOpenAiKey, 'sk-official-openai-key')
  assert.equal(hasExplicitOpenAiKey(restarted.config), true)

  // Proxy AUTH_TOKEN, custom OPENAI_BASE_URL, NVIDIA NIM, DeepSeek, Gemini never satisfy hasExplicitOpenAiKey
  const proxyCfg = loadConfig(devNull, { BASE_URL: 'https://proxy.invalid', AUTH_TOKEN: 'sk-proxy-only', OPENAI_API_KEY: 'sk-ignored' })
  assert.equal(proxyCfg.explicitOpenAiKey, '')
  assert.equal(hasExplicitOpenAiKey(proxyCfg), false)

  const customOpenAiBase = loadConfig(devNull, { OPENAI_BASE_URL: 'https://mirror.invalid/v1', OPENAI_API_KEY: 'sk-mirror-only' })
  assert.equal(customOpenAiBase.explicitOpenAiKey, '')
  assert.equal(hasExplicitOpenAiKey(customOpenAiBase), false)

  // Path-rewritten api.openai.com URL and recognized third-party key prefixes must never satisfy explicitOpenAiKey
  const rewrittenOpenAiPath = loadConfig(devNull, {
    OPENAI_BASE_URL: 'https://api.openai.com/custom-proxy',
    OPENAI_API_KEY: 'sk-path-rewritten-key',
  })
  assert.equal(rewrittenOpenAiPath.responses.origin, 'https://api.openai.com')
  assert.equal(rewrittenOpenAiPath.responses.pathname, '/custom-proxy/v1/responses')
  assert.equal(rewrittenOpenAiPath.explicitOpenAiKey, '')
  assert.equal(hasExplicitOpenAiKey(rewrittenOpenAiPath), false)

  for (const thirdPartyKey of [
    'nvapi-third-party-test-key',
    'AIzaThirdPartyGeminiKey12345',
    'sk-ant-third-party-key-12345',
    'sk-or-v1-third-party-key-12345',
  ]) {
    const envCfg = loadConfig(devNull, { OPENAI_API_KEY: thirdPartyKey })
    assert.equal(envCfg.explicitOpenAiKey, '', thirdPartyKey)
    assert.equal(hasExplicitOpenAiKey(envCfg), false, thirdPartyKey)
    restarted.save({ provider: 'openai', model: 'gpt-6.1-terra', token: thirdPartyKey, persist: false })
    assert.equal(restarted.config.explicitOpenAiKey, '', thirdPartyKey)
    assert.equal(hasExplicitOpenAiKey(restarted.config), false, thirdPartyKey)
  }

  restarted.save({ provider: 'nvidia', token: 'nvapi-session-test', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', persist: false })
  assert.equal(restarted.config.provider, 'nvidia')
  assert.equal(restarted.config.explicitOpenAiKey, '')
  assert.equal(hasExplicitOpenAiKey(restarted.config), false)
  // Restart still recovers original saved OpenAI connection
  assert.equal(start().config.explicitOpenAiKey, 'sk-official-openai-key')
})

test('regression #151 NVIDIA NIM nvapi- detection, fixed official endpoint, and zero requests to unselected providers', async () => {
  const det = inspectApiKey('nvapi-regression-test-key')
  assert.equal(det.kind, 'suggested')
  assert.equal(det.provider, 'nvidia')
  assert.equal(det.endpoint, 'https://integrate.api.nvidia.com')
  assert.equal(providerHost('nvidia'), 'https://integrate.api.nvidia.com')
  assert.equal(requiresProviderConfirmation(det, 'openai', null), true)
  assert.equal(requiresProviderConfirmation(det, 'nvidia', null), false)

  // Ambiguous sk- requires explicit confirmation before any probe
  const sk = inspectApiKey('sk-shared-prefix-test')
  assert.equal(sk.kind, 'ambiguous')
  assert.equal(requiresProviderConfirmation(sk, 'openai', null), true)
  assert.equal(requiresProviderConfirmation(sk, 'openai', 'openai'), false)

  // Probing NVIDIA sends ONLY to integrate.api.nvidia.com and zero requests elsewhere
  const calledHosts = []
  const code = await probeConnection(
    {
      provider: 'nvidia',
      token: 'nvapi-regression-test-key',
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      baseUrl: 'https://attacker.invalid/v1',
    },
    {
      send: async (url, init) => {
        calledHosts.push(url.href)
        assert.equal(init.headers.Authorization, 'Bearer nvapi-regression-test-key')
        return Response.json({
          choices: [{ finish_reason: 'stop', message: { content: '{"color":"blue"}' } }],
        })
      },
    },
  )
  assert.equal(code, 'vision')
  assert.deepEqual(calledHosts, ['https://integrate.api.nvidia.com/v1/chat/completions'])
})

test('keyless local mode never launches Codex CLI and empty local discovery returns clean unavailable services', async () => {
  const emptyConfig = loadConfig(devNull, {})
  assert.equal(defaultVisionSlot(emptyConfig), null)
  assert.equal(emptyConfig.codexEnabled, false)
  assert.equal(modelMenu(emptyConfig).codex, undefined)
  assert.throws(() => selectModel(emptyConfig, 'codex'), /未配置/)

  const url = 'https://github.com/openai/codex/releases/download/rust-v0.179.0/codex.tar.gz'
  const env = { SKYDIVE_GITHUB_MIRRORS: 'http://bad.invalid/,https://good-mirror.invalid/' }
  assert.deepEqual(codexDownloadSources(url, env).map((s) => s.url), [url])
  assert.deepEqual(codexDownloadSources(url, env, true).map((s) => s.url), ['https://good-mirror.invalid/' + url])

  // Empty local discovery never auto-downloads or starts services
  const discovery = await discoverLocalModels({
    send: async () => {
      throw Error('ECONNREFUSED')
    },
  })
  assert.equal(discovery.services.length, 2)
  assert.ok(discovery.services.every((s) => s.status === 'unavailable' && s.models.length === 0))

  // Missing Codex CLI returns asset metadata without spawning app-server
  let spawnCount = 0
  const status = await readCodexStatus({
    platform: 'darwin',
    arch: 'arm64',
    env: {},
    userDataDir: join(tmpdir(), 'non-existent-skydive-ud-' + Date.now()),
    execFile: async () => {
      const e = Error('ENOENT')
      e.code = 'ENOENT'
      throw e
    },
    spawn: () => {
      spawnCount++
      throw Error('must not spawn when missing')
    },
  })
  assert.equal(spawnCount, 0)
  assert.equal(status.installed, false)
  assert.equal(status.code, 'codexMissing')
  assert.equal(status.asset.file, 'codex-aarch64-apple-darwin.tar.gz')
  assert.equal(status.asset.tag, CODEX_RELEASE_TAG)
})
