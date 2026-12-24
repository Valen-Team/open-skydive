import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { MAX_UPDATE_BYTES, compareVersions, createUpdater, detectInstallTarget } from '../desktop/updater.mjs'

const hexSha = (buf) => createHash('sha256').update(buf).digest('hex')

test('compareVersions orders semantic versions and rejects malformed tags', () => {
  assert.equal(compareVersions('0.6.0', '0.6.0'), 0)
  assert.equal(compareVersions('0.7.0', '0.6.9'), 1)
  assert.equal(compareVersions('0.6.2', '0.6.10'), -1)
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1)
  assert.throws(() => compareVersions('v0.6.0', '0.6.0'))
  assert.throws(() => compareVersions('0.6', '0.6.0'))
})

test('detectInstallTarget only allows in-place replacement on writable packaged locations', () => {
  const macApps = detectInstallTarget({
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: true,
    execPath: '/Applications/Open Skydive.app/Contents/MacOS/Electron',
    access: () => {},
  })
  assert.equal(macApps.assetKey, 'darwin-arm64-dmg')
  assert.equal(macApps.canInstallInPlace, true)
  assert.equal(macApps.targetPath, '/Applications/Open Skydive.app')

  const macVolume = detectInstallTarget({
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: true,
    execPath: '/Volumes/Open Skydive/Open Skydive.app/Contents/MacOS/Electron',
    access: () => {},
  })
  assert.equal(macVolume.canInstallInPlace, false)

  const linuxDeb = detectInstallTarget({
    platform: 'linux',
    arch: 'x64',
    isPackaged: true,
    execPath: '/opt/open-skydive/open-skydive',
    access: () => {},
    stat: () => ({ mode: 0o104755 }),
  })
  assert.equal(linuxDeb.canInstallInPlace, false)

  const linuxPortable = detectInstallTarget({
    platform: 'linux',
    arch: 'x64',
    isPackaged: true,
    execPath: '/home/alice/.local/opt/open-skydive/open-skydive',
    access: () => {},
    stat: () => ({ mode: 0o100755 }),
  })
  assert.equal(linuxPortable.assetKey, 'linux-x64-tar')
  assert.equal(linuxPortable.canInstallInPlace, true)

  const winUser = detectInstallTarget({
    platform: 'win32',
    arch: 'x64',
    isPackaged: true,
    execPath: 'C:\\Users\\alice\\AppData\\Local\\Programs\\Open Skydive\\Open Skydive.exe',
    access: () => {},
  })
  assert.equal(winUser.assetKey, 'win32-x64-exe')
  assert.equal(winUser.canInstallInPlace, true)

  const devRun = detectInstallTarget({
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: false,
    execPath: '/Applications/Open Skydive.app/Contents/MacOS/Electron',
    access: () => {},
  })
  assert.equal(devRun.canInstallInPlace, false)
})

test('createUpdater verifies SHA-256, supports legacy release fallback, blocks TOCTOU tampering, and spawns positional helper', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-updater-'))
  const payload = Buffer.from('fake-windows-installer-binary-v0.7.0')
  const digest = hexSha(payload)
  let remoteVersion = '0.6.0'
  let useManifest = false
  let serveCorrupt = false

  const server = createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}/releases`
    if (req.url === '/releases/latest/download/latest.json') {
      if (!useManifest) {
        res.writeHead(404).end('not found')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          version: remoteVersion,
          tag: `v${remoteVersion}`,
          releaseUrl: 'https://evil.example/phish',
          assets: {
            'win32-x64-exe': {
              name: `Open-Skydive-${remoteVersion}-windows-x64.exe`,
              url: `${base}/download/v${remoteVersion}/Open-Skydive-${remoteVersion}-windows-x64.exe`,
              sha256: digest,
            },
          },
        }),
      )
      return
    }
    if (req.url === '/releases/latest') {
      res.writeHead(302, { location: `${base}/tag/v${remoteVersion}` }).end()
      return
    }
    if (req.url === `/releases/tag/v${remoteVersion}`) {
      res.writeHead(200).end('ok')
      return
    }
    if (req.url === `/releases/download/v${remoteVersion}/Open-Skydive-${remoteVersion}-windows-x64.exe`) {
      const body = serveCorrupt ? Buffer.from('corrupt-payload') : payload
      res.writeHead(200, { 'content-length': String(body.length) }).end(body)
      return
    }
    res.writeHead(404).end()
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = `http://127.0.0.1:${server.address().port}/releases`

  try {
    const events = []
    let quitCount = 0
    const spawned = []
    const targetExe = join(dir, 'Programs', 'Open Skydive $1', 'Open Skydive.exe')
    mkdirSync(join(dir, 'Programs', 'Open Skydive $1'), { recursive: true })

    // 1. Legacy v0.6.0 fallback without latest.json reports up-to-date cleanly.
    const updater = createUpdater({
      currentVersion: '0.6.0',
      directory: join(dir, 'userData'),
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      pid: 4242,
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      installTarget: {
        assetKey: 'win32-x64-exe',
        canInstallInPlace: true,
        targetPath: targetExe,
        installRoot: join(dir, 'Programs', 'Open Skydive $1'),
      },
      spawnImpl(cmd, args, opts) {
        spawned.push({ cmd, args, opts })
        return { unref() {} }
      },
      onStatus: (s) => events.push(s.phase),
      quit: () => {
        quitCount++
      },
    })

    const same = await updater.check()
    assert.equal(same.phase, 'up-to-date')

    // 2. Corrupt download fails SHA-256 check and does not leave a partial file.
    useManifest = true
    remoteVersion = '0.7.0'
    serveCorrupt = true
    const failed = await updater.check()
    assert.equal(failed.phase, 'error')
    assert.equal(existsSync(join(dir, 'userData', 'updates', 'Open-Skydive-0.7.0-windows-x64.exe')), false)

    // 3. Valid download reaches ready state and clamps untrusted releaseUrl to trusted origin.
    serveCorrupt = false
    const ready = await updater.check()
    assert.equal(ready.phase, 'ready')
    assert.equal(ready.latestVersion, '0.7.0')
    assert.equal(ready.releaseUrl, `${baseUrl}/tag/v0.7.0`)

    // 4. Post-download TOCTOU tampering before apply() is caught and blocked.
    const stagedExe = join(dir, 'userData', 'updates', 'Open-Skydive-0.7.0-windows-x64.exe')
    writeFileSync(stagedExe, 'tampered-on-disk')
    await assert.rejects(() => updater.apply(), /校验未通过/)
    assert.equal(quitCount, 0)

    // 5. Re-download and apply cleanly (concurrent and sequential apply() calls deduplicate); verify positional argv and preference persistence.
    const readyAgain = await updater.check()
    assert.equal(readyAgain.phase, 'ready')
    const [outcome, duplicateOutcome] = await Promise.all([updater.apply(), updater.apply()])
    assert.equal(outcome.action, 'restarting')
    assert.deepEqual(duplicateOutcome, outcome)
    assert.equal(updater.status().phase, 'restarting')
    const postRestartApply = await updater.apply()
    assert.deepEqual(postRestartApply, { action: 'restarting' })
    assert.equal(quitCount, 1)
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].cmd, 'powershell.exe')
    const installRoot = join(dir, 'Programs', 'Open Skydive $1')
    assert.equal(spawned[0].args.at(-3), targetExe)
    assert.equal(spawned[0].args.at(-2), installRoot)
    assert.equal(spawned[0].args.at(-1), spawned[0].args[7])
    const scriptText = readFileSync(spawned[0].args[7], 'utf8')
    assert.equal(scriptText.includes('Open Skydive $1'), false)
    assert.match(scriptText, /param\(\[int\]\$OldPid, \[string\]\$Installer, \[string\]\$ExpectedSha, \[string\]\$TargetExe, \[string\]\$InstallRoot, \[string\]\$SelfScript\)/)
    assert.match(scriptText, /-ArgumentList "\/S \/D=\$InstallRoot"/)

    assert.equal(updater.status().autoCheck, false)
    updater.setAutoCheck(true)
    const reloaded = createUpdater({
      currentVersion: '0.6.0',
      directory: join(dir, 'userData'),
      env: { SKYDIVE_UPDATE_URL: baseUrl },
    })
    assert.equal(reloaded.status().autoCheck, true)

    // 6. Read-only / non-replaceable installs expose openExternal release link instead of downloading.
    const readonlyUpdater = createUpdater({
      currentVersion: '0.6.0',
      directory: join(dir, 'readonlyData'),
      isPackaged: false,
      platform: 'linux',
      arch: 'x64',
      env: { SKYDIVE_UPDATE_URL: baseUrl },
    })
    const avail = await readonlyUpdater.check()
    assert.equal(avail.phase, 'available')
    const ext = await readonlyUpdater.apply()
    assert.deepEqual(ext, { action: 'openExternal', url: `${baseUrl}/tag/v0.7.0` })
  } finally {
    server.closeAllConnections?.()
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createUpdater enforces metadata read timeouts, byte caps, and cancels legacy /latest HTML stream', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-updater-meta-'))
  let mode = 'stall-manifest'
  const openSockets = new Set()

  const server = createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}/releases`
    if (req.url === '/releases/latest/download/latest.json') {
      if (mode === 'stall-manifest') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.write('{"version":')
        return
      }
      if (mode === 'oversized-header') {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(2 * 1024 * 1024) })
        res.end('{}')
        return
      }
      if (mode === 'oversized-stream') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"pad":"' + 'a'.repeat(1024 * 1024 + 64) + '"}')
        return
      }
      if (mode === 'legacy-stall-sha' || mode === 'legacy-oversized-sha') {
        res.writeHead(404).end('not found')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ version: '0.6.0', tag: 'v0.6.0', assets: {} }))
      return
    }
    if (req.url === '/releases/latest') {
      res.writeHead(302, { location: `${base}/tag/v0.7.0` }).end()
      return
    }
    if (req.url === '/releases/tag/v0.7.0') {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<html>release</html>')
      return
    }
    if (req.url === '/releases/download/v0.7.0/open-skydive-linux-x64.tar.gz.sha256') {
      if (mode === 'legacy-stall-sha') {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.write('abcd')
        return
      }
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('a'.repeat(1024 * 1024 + 64))
      return
    }
    res.writeHead(404).end()
  })
  server.on('connection', (sock) => {
    openSockets.add(sock)
    sock.on('close', () => openSockets.delete(sock))
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = `http://127.0.0.1:${server.address().port}/releases`

  try {
    const updater = createUpdater({
      currentVersion: '0.6.0',
      directory: join(dir, 'userData'),
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      checkTimeoutMs: 120,
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      installTarget: {
        assetKey: 'linux-x64-tar',
        canInstallInPlace: true,
        targetPath: join(dir, 'opt', 'open-skydive', 'open-skydive'),
        installRoot: join(dir, 'opt', 'open-skydive'),
      },
    })

    // 1. Stalled latest.json body aborts on timeout and does not wedge inflight.
    const stalled = await updater.check()
    assert.equal(stalled.phase, 'error')

    // 2. Oversized latest.json rejected via both Content-Length and chunked stream cap.
    mode = 'oversized-header'
    assert.equal((await updater.check()).phase, 'error')
    mode = 'oversized-stream'
    assert.equal((await updater.check()).phase, 'error')

    // 3. Stalled and oversized legacy .sha256 body reads also abort cleanly.
    mode = 'legacy-stall-sha'
    assert.equal((await updater.check()).phase, 'error')
    mode = 'legacy-oversized-sha'
    assert.equal((await updater.check()).phase, 'error')

    // 4. Subsequent healthy check succeeds (proving inflight was not wedged).
    mode = 'healthy'
    const ok = await updater.check()
    assert.equal(ok.phase, 'up-to-date')

    // 5. Legacy /latest redirect cancels the final HTML response body without consuming it.
    let htmlBodyCancelled = false
    let htmlBodyRead = false
    const legacyUpdater = createUpdater({
      currentVersion: '0.6.0',
      directory: join(dir, 'legacyData'),
      isPackaged: false,
      platform: 'linux',
      arch: 'x64',
      env: { SKYDIVE_UPDATE_URL: 'https://releases.example.test/releases' },
      async fetchImpl(url) {
        if (url.endsWith('/latest.json')) {
          return new Response('not found', { status: 404 })
        }
        if (url.endsWith('/latest')) {
          return new Response(null, {
            status: 302,
            headers: { location: 'https://releases.example.test/releases/tag/v0.6.0' },
          })
        }
        if (url.endsWith('/tag/v0.6.0')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'text/html' }),
            body: {
              getReader() {
                htmlBodyRead = true
                throw Error('HTML body must not be read')
              },
              async cancel() {
                htmlBodyCancelled = true
              },
            },
          }
        }
        return new Response('not found', { status: 404 })
      },
    })
    const legacyRes = await legacyUpdater.check()
    assert.equal(legacyRes.phase, 'up-to-date')
    assert.equal(htmlBodyCancelled, true)
    assert.equal(htmlBodyRead, false)
  } finally {
    for (const sock of openSockets) sock.destroy()
    server.closeAllConnections?.()
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createUpdater extracts Linux archive inside installRoot parentDir and cleans up extractDir', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-updater-linux-'))
  const userDataDir = join(dir, 'userData')
  const installParent = join(dir, 'opt-mount')
  const installRoot = join(installParent, 'open-skydive')
  mkdirSync(installRoot, { recursive: true })
  const payload = Buffer.from('fake-linux-tar-gz-v0.7.0')
  const digest = hexSha(payload)
  const baseUrl = 'https://releases.example.test/releases'

  function makeFetch() {
    return async (url) => {
      if (url.endsWith('/latest.json')) {
        return new Response(
          JSON.stringify({
            version: '0.7.0',
            tag: 'v0.7.0',
            assets: {
              'linux-x64-tar': {
                name: 'open-skydive-linux-x64.tar.gz',
                url: `${baseUrl}/download/v0.7.0/open-skydive-linux-x64.tar.gz`,
                sha256: digest,
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/open-skydive-linux-x64.tar.gz')) {
        return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } })
      }
      return new Response('not found', { status: 404 })
    }
  }

  try {
    // 1. Failure path still cleans up extractDir created under installParent.
    let failedExtractDir = ''
    const failingUpdater = createUpdater({
      currentVersion: '0.6.0',
      directory: userDataDir,
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      pid: 7001,
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      fetchImpl: makeFetch(),
      installTarget: {
        assetKey: 'linux-x64-tar',
        canInstallInPlace: true,
        targetPath: join(installRoot, 'open-skydive'),
        installRoot,
      },
      execFileSyncImpl(cmd, args) {
        assert.equal(cmd, 'tar')
        failedExtractDir = args[3]
        assert.equal(dirname(failedExtractDir), installParent)
        // Intentionally leave archive empty so bin existence check fails.
      },
      spawnImpl() {
        throw Error('should not spawn on extraction failure')
      },
    })
    assert.equal((await failingUpdater.check()).phase, 'ready')
    await assert.rejects(() => failingUpdater.apply(), /缺少可执行文件/)
    assert.equal(existsSync(failedExtractDir), false)
    assert.deepEqual(
      readdirSync(installParent).filter((name) => name.startsWith('.open-skydive.')),
      [],
    )

    // 2. Success path creates extractDir inside installParent (same FS as stagedDir) and removes extractDir.
    let extractDirSeen = ''
    const spawned = []
    let quitCount = 0
    const updater = createUpdater({
      currentVersion: '0.6.0',
      directory: userDataDir,
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      pid: 7002,
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      fetchImpl: makeFetch(),
      installTarget: {
        assetKey: 'linux-x64-tar',
        canInstallInPlace: true,
        targetPath: join(installRoot, 'open-skydive'),
        installRoot,
      },
      execFileSyncImpl(cmd, args) {
        assert.equal(cmd, 'tar')
        extractDirSeen = args[3]
        assert.equal(dirname(extractDirSeen), installParent)
        const unpacked = join(extractDirSeen, 'open-skydive-linux-x64')
        mkdirSync(unpacked, { recursive: true })
        writeFileSync(join(unpacked, 'open-skydive'), '#!/bin/sh\n')
      },
      spawnImpl(cmd, args, opts) {
        spawned.push({ cmd, args, opts })
        return { unref() {} }
      },
      quit: () => {
        quitCount++
      },
    })

    assert.equal((await updater.check()).phase, 'ready')
    const outcome = await updater.apply()
    assert.deepEqual(outcome, { action: 'restarting' })
    assert.equal(quitCount, 1)
    assert.equal(spawned.length, 1)
    assert.equal(existsSync(extractDirSeen), false)
    const stagedDir = join(installParent, '.open-skydive.update-7002')
    assert.equal(existsSync(join(stagedDir, 'open-skydive')), true)
    assert.equal(spawned[0].args[2], installRoot)
    assert.equal(spawned[0].args[3], stagedDir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createUpdater rejects unsafe Windows installRoot and blocks concurrent/post-apply check() and duplicate apply()', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-updater-win-race-'))
  const payload = Buffer.from('fake-windows-installer-binary-v0.8.0')
  const digest = hexSha(payload)
  const baseUrl = 'https://releases.example.test/releases'
  let fetchCount = 0

  async function fetchImpl(url) {
    fetchCount++
    if (url.endsWith('/latest.json')) {
      return new Response(
        JSON.stringify({
          version: '0.8.0',
          tag: 'v0.8.0',
          assets: {
            'win32-x64-exe': {
              name: 'Open-Skydive-0.8.0-windows-x64.exe',
              url: `${baseUrl}/download/v0.8.0/Open-Skydive-0.8.0-windows-x64.exe`,
              sha256: digest,
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (url.endsWith('/Open-Skydive-0.8.0-windows-x64.exe')) {
      return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } })
    }
    return new Response('not found', { status: 404 })
  }

  try {
    // 1. Unsafe Windows installRoot characters are rejected before spawning helper.
    for (const badRoot of ['C:\\Bad"Dir', 'C:\\Bad\nDir', 'C:\\Bad\rDir', 'C:\\Bad\x07Dir', '  ', ' C:\\Leading']) {
      let spawnedCount = 0
      let quitCount = 0
      const badUpdater = createUpdater({
        currentVersion: '0.7.0',
        directory: join(dir, 'badData'),
        isPackaged: true,
        platform: 'win32',
        arch: 'x64',
        pid: 8001,
        env: { SKYDIVE_UPDATE_URL: baseUrl },
        fetchImpl,
        installTarget: {
          assetKey: 'win32-x64-exe',
          canInstallInPlace: true,
          targetPath: 'C:\\Custom\\Open Skydive.exe',
          installRoot: badRoot,
        },
        spawnImpl() {
          spawnedCount++
          return { unref() {} }
        },
        quit: () => {
          quitCount++
        },
      })
      assert.equal((await badUpdater.check()).phase, 'ready')
      await assert.rejects(() => badUpdater.apply(), /无效的 Windows 安装目录/)
      assert.equal(spawnedCount, 0)
      assert.equal(quitCount, 0)
      assert.equal(badUpdater.status().phase, 'ready')
    }

    // 2. Concurrent check() during apply() and after apply() is suppressed, and downloaded installer stays intact.
    const customRoot = join(dir, 'Custom Apps', 'Open Skydive')
    const customExe = join(customRoot, 'Open Skydive.exe')
    const spawned = []
    let quitCount = 0
    const updater = createUpdater({
      currentVersion: '0.7.0',
      directory: join(dir, 'raceData'),
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      pid: 8002,
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      fetchImpl,
      installTarget: {
        assetKey: 'win32-x64-exe',
        canInstallInPlace: true,
        targetPath: customExe,
        installRoot: customRoot,
      },
      spawnImpl(cmd, args, opts) {
        spawned.push({ cmd, args, opts })
        return { unref() {} }
      },
      quit: () => {
        quitCount++
      },
    })

    assert.equal((await updater.check()).phase, 'ready')
    const stagedExe = join(dir, 'raceData', 'updates', 'Open-Skydive-0.8.0-windows-x64.exe')
    assert.equal(existsSync(stagedExe), true)
    const fetchesBeforeApply = fetchCount

    // Fire apply() and immediately call check() while apply() is awaiting fileSha256().
    const applyPromise = updater.apply()
    const checkDuringApply = await updater.check()
    assert.equal(checkDuringApply.phase, 'ready')
    assert.equal(fetchCount, fetchesBeforeApply)

    const firstApply = await applyPromise
    assert.deepEqual(firstApply, { action: 'restarting' })
    assert.equal(updater.status().phase, 'restarting')
    assert.equal(spawned.length, 1)
    assert.equal(quitCount, 1)

    // Subsequent check() and apply() after restarting latch are no-ops and preserve staged installer.
    const checkAfterApply = await updater.check()
    assert.equal(checkAfterApply.phase, 'restarting')
    assert.equal(fetchCount, fetchesBeforeApply)
    assert.equal(existsSync(stagedExe), true)

    const secondApply = await updater.apply()
    assert.equal(secondApply.action, 'restarting')
    assert.equal(spawned.length, 1)
    assert.equal(quitCount, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createUpdater supports bundled-voice installer sizes above 300 MiB up to MAX_UPDATE_BYTES (600 MiB) and blocks oversized payloads', async () => {
  assert.equal(MAX_UPDATE_BYTES, 600 * 1024 * 1024)
  const dir = mkdtempSync(join(tmpdir(), 'skydive-updater-size-'))
  const baseUrl = 'https://releases.example.test/releases'

  try {
    // 1. Default MAX_UPDATE_BYTES accepts Content-Length > 300 MiB (e.g. 350 MiB bundled-voice installer)
    //    at the header check and reaches body reading, whereas 600 MiB + 1 is rejected before reading body.
    for (const { contentLength, expectBodyRead } of [
      { contentLength: 350 * 1024 * 1024, expectBodyRead: true },
      { contentLength: MAX_UPDATE_BYTES + 1, expectBodyRead: false },
    ]) {
      let bodyRead = false
      const updater = createUpdater({
        currentVersion: '0.6.2',
        directory: join(dir, `case-${contentLength}`),
        isPackaged: true,
        platform: 'darwin',
        arch: 'arm64',
        env: { SKYDIVE_UPDATE_URL: baseUrl },
        installTarget: {
          assetKey: 'darwin-arm64-dmg',
          canInstallInPlace: true,
          targetPath: join(dir, 'Open Skydive.app'),
          installRoot: dir,
        },
        async fetchImpl(url) {
          if (url.endsWith('/latest.json')) {
            return new Response(
              JSON.stringify({
                version: '0.6.3',
                tag: 'v0.6.3',
                assets: {
                  'darwin-arm64-dmg': {
                    name: 'Open-Skydive-0.6.3-mac-arm64.dmg',
                    url: `${baseUrl}/download/v0.6.3/Open-Skydive-0.6.3-mac-arm64.dmg`,
                    sha256: 'a'.repeat(64),
                  },
                },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-length': String(contentLength) }),
            body: {
              getReader() {
                bodyRead = true
                return {
                  async read() {
                    return { done: true, value: undefined }
                  },
                  async cancel() {},
                  releaseLock() {},
                }
              },
              async cancel() {},
            },
          }
        },
      })
      const status = await updater.check()
      assert.equal(status.phase, 'error')
      assert.equal(bodyRead, expectBodyRead)
    }

    // 2. Streamed download enforces maxUpdateBytes on chunked responses without Content-Length and cleans up .part files.
    const smallPayload = Buffer.alloc(1024, 0x42)
    const smallSha = hexSha(smallPayload)
    const capUpdater = createUpdater({
      currentVersion: '0.6.2',
      directory: join(dir, 'cap-data'),
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      maxUpdateBytes: 512,
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      installTarget: {
        assetKey: 'linux-x64-tar',
        canInstallInPlace: true,
        targetPath: join(dir, 'open-skydive', 'open-skydive'),
        installRoot: join(dir, 'open-skydive'),
      },
      async fetchImpl(url) {
        if (url.endsWith('/latest.json')) {
          return new Response(
            JSON.stringify({
              version: '0.6.3',
              tag: 'v0.6.3',
              assets: {
                'linux-x64-tar': {
                  name: 'open-skydive-linux-x64.tar.gz',
                  url: `${baseUrl}/download/v0.6.3/open-skydive-linux-x64.tar.gz`,
                  sha256: smallSha,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(smallPayload, { status: 200 })
      },
    })
    assert.equal((await capUpdater.check()).phase, 'error')
    assert.deepEqual(readdirSync(join(dir, 'cap-data', 'updates')), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createUpdater aborts stalled download reads on idleTimeoutMs, removes partial files, and recovers on retry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-updater-stall-'))
  const payload = Buffer.from('healthy-linux-archive-v0.7.0')
  const digest = hexSha(payload)
  const baseUrl = 'https://releases.example.test/releases'
  const linuxTarget = (root) => ({
    assetKey: 'linux-x64-tar',
    canInstallInPlace: true,
    targetPath: join(root, 'open-skydive'),
    installRoot: root,
  })
  const manifestBody = (base, version) =>
    JSON.stringify({
      version,
      tag: `v${version}`,
      assets: {
        'linux-x64-tar': {
          name: 'open-skydive-linux-x64.tar.gz',
          url: `${base}/download/v${version}/open-skydive-linux-x64.tar.gz`,
          sha256: digest,
        },
      },
    })
  const withGuard = (promise, label, ms = 1000) => {
    let timer
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(`${label} hung past ${ms}ms`)), ms)
        timer.unref?.()
      }),
    ]).finally(() => clearTimeout(timer))
  }

  let mode = 'stall-stream'
  let cancelCalled = false
  let signalAborted = false

  try {
    const updater = createUpdater({
      currentVersion: '0.6.0',
      directory: join(dir, 'userData'),
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      idleTimeoutMs: 60,
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      installTarget: linuxTarget(join(dir, 'open-skydive')),
      async fetchImpl(url, init) {
        if (url.endsWith('/latest.json')) {
          return new Response(manifestBody(baseUrl, '0.7.0'), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (mode === 'stall-stream') {
          init?.signal?.addEventListener('abort', () => { signalAborted = true }, { once: true })
          let reads = 0
          const stallCancel = () => {
            cancelCalled = true
            return new Promise(() => {})
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-length': String(payload.length) }),
            body: {
              getReader: () => ({
                read: () => (++reads === 1 ? Promise.resolve({ done: false, value: payload.subarray(0, 4) }) : new Promise(() => {})),
                cancel: stallCancel,
                releaseLock() {},
              }),
              cancel: stallCancel,
            },
          }
        }
        return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } })
      },
    })

    // 1. Stalled stream whose read() and cancel() never settle aborts on idleTimeoutMs and cleans .part-*.
    assert.equal((await withGuard(updater.check(), 'stalled stream download')).phase, 'error')
    assert.equal(signalAborted, true)
    assert.equal(cancelCalled, true)
    assert.deepEqual(readdirSync(join(dir, 'userData', 'updates')), [])

    // 2. Subsequent healthy check succeeds without wedged inflight state.
    mode = 'healthy'
    assert.equal((await withGuard(updater.check(), 'recovered download')).phase, 'ready')
    assert.equal(existsSync(join(dir, 'userData', 'updates', 'open-skydive-linux-x64.tar.gz')), true)

    // 3. Real loopback HTTP server stalling mid-body also aborts on idleTimeoutMs and leaves no .part-* file.
    const openSockets = new Set()
    const server = createServer((req, res) => {
      const srvBase = `http://127.0.0.1:${server.address().port}/releases`
      if (req.url === '/releases/latest/download/latest.json') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(manifestBody(srvBase, '0.7.0'))
        return
      }
      if (req.url === '/releases/download/v0.7.0/open-skydive-linux-x64.tar.gz') {
        res.writeHead(200, { 'content-length': String(payload.length) })
        res.write(payload.subarray(0, 4))
        return
      }
      res.writeHead(404).end()
    })
    server.on('connection', (sock) => {
      openSockets.add(sock)
      sock.on('close', () => openSockets.delete(sock))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const httpUpdater = createUpdater({
        currentVersion: '0.6.0',
        directory: join(dir, 'httpData'),
        isPackaged: true,
        platform: 'linux',
        arch: 'x64',
        idleTimeoutMs: 80,
        env: { SKYDIVE_UPDATE_URL: `http://127.0.0.1:${server.address().port}/releases` },
        installTarget: linuxTarget(join(dir, 'open-skydive')),
      })
      assert.equal((await withGuard(httpUpdater.check(), 'loopback HTTP stalled download')).phase, 'error')
      assert.deepEqual(readdirSync(join(dir, 'httpData', 'updates')), [])
    } finally {
      for (const sock of openSockets) sock.destroy()
      server.closeAllConnections?.()
      server.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createUpdater dispose() aborts in-flight checks and downloads, cleans partial files, and suppresses post-dispose updates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-updater-dispose-'))
  const payload = Buffer.from('disposed-linux-archive-v0.8.0')
  const digest = hexSha(payload)
  const baseUrl = 'https://releases.example.test/releases'
  const withGuard = (promise, label, ms = 1000) => {
    let timer
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(`${label} hung past ${ms}ms`)), ms)
        timer.unref?.()
      }),
    ]).finally(() => clearTimeout(timer))
  }

  try {
    // 1. Disposing during an active download aborts the stream, cleans up .part-*, and suppresses post-dispose status/checks.
    let downloadStarted
    const downloadEntered = new Promise((resolve) => { downloadStarted = resolve })
    let downloadAborted = false
    let readerCancelled = false
    let fetchCalls = 0
    let disposed = false
    const statusesAfterDispose = []

    const updater = createUpdater({
      currentVersion: '0.6.0',
      directory: join(dir, 'downloadData'),
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      installTarget: {
        assetKey: 'linux-x64-tar',
        canInstallInPlace: true,
        targetPath: join(dir, 'open-skydive', 'open-skydive'),
        installRoot: join(dir, 'open-skydive'),
      },
      onStatus: (s) => { if (disposed) statusesAfterDispose.push(s) },
      async fetchImpl(url, init) {
        fetchCalls++
        if (url.endsWith('/latest.json')) {
          return new Response(
            JSON.stringify({
              version: '0.8.0',
              tag: 'v0.8.0',
              assets: {
                'linux-x64-tar': {
                  name: 'open-skydive-linux-x64.tar.gz',
                  url: `${baseUrl}/download/v0.8.0/open-skydive-linux-x64.tar.gz`,
                  sha256: digest,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        init?.signal?.addEventListener('abort', () => { downloadAborted = true }, { once: true })
        let reads = 0
        const markCancel = () => { readerCancelled = true; return Promise.resolve() }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-length': String(payload.length) }),
          body: {
            getReader: () => ({
              read() {
                if (++reads === 1) return Promise.resolve({ done: false, value: payload.subarray(0, 4) })
                downloadStarted()
                return new Promise(() => {})
              },
              cancel: markCancel,
              releaseLock() {},
            }),
            cancel: markCancel,
          },
        }
      },
    })

    const inflightDownload = updater.check()
    await withGuard(downloadEntered, 'waiting for download start')
    disposed = true
    updater.dispose()
    await withGuard(inflightDownload, 'disposed download settlement')
    assert.equal(downloadAborted, true)
    assert.equal(readerCancelled, true)
    assert.deepEqual(statusesAfterDispose, [])
    assert.deepEqual(readdirSync(join(dir, 'downloadData', 'updates')), [])

    const callsAtDispose = fetchCalls
    await updater.check()
    assert.equal(fetchCalls, callsAtDispose)

    // 2. Disposing during metadata fetch aborts immediately and does not write updater.json or emit status.
    let metaStarted
    const metaEntered = new Promise((resolve) => { metaStarted = resolve })
    let metaAborted = false
    let metaDisposed = false
    const metaStatusesAfterDispose = []
    const metaDir = join(dir, 'metaData')
    const metaUpdater = createUpdater({
      currentVersion: '0.6.0',
      directory: metaDir,
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      env: { SKYDIVE_UPDATE_URL: baseUrl },
      onStatus: (s) => { if (metaDisposed) metaStatusesAfterDispose.push(s) },
      fetchImpl(_url, init) {
        init?.signal?.addEventListener('abort', () => { metaAborted = true }, { once: true })
        metaStarted()
        return new Promise(() => {})
      },
    })

    const inflightMeta = metaUpdater.check()
    await withGuard(metaEntered, 'waiting for metadata fetch')
    metaDisposed = true
    metaUpdater.dispose()
    await withGuard(inflightMeta, 'disposed metadata settlement')
    assert.equal(metaAborted, true)
    assert.deepEqual(metaStatusesAfterDispose, [])
    assert.equal(existsSync(join(metaDir, 'updater.json')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
