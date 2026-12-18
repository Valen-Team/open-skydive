import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareVersions, createUpdater, detectInstallTarget } from '../desktop/updater.mjs'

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

    // 5. Re-download and apply cleanly (concurrent apply() calls deduplicate); verify positional argv and preference persistence.
    const readyAgain = await updater.check()
    assert.equal(readyAgain.phase, 'ready')
    const [outcome, duplicateOutcome] = await Promise.all([updater.apply(), updater.apply()])
    assert.equal(outcome.action, 'restarting')
    assert.deepEqual(duplicateOutcome, outcome)
    assert.equal(quitCount, 1)
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].cmd, 'powershell.exe')
    assert.equal(spawned[0].args.at(-2), targetExe)
    const scriptText = readFileSync(spawned[0].args[7], 'utf8')
    assert.equal(scriptText.includes('Open Skydive $1'), false)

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
