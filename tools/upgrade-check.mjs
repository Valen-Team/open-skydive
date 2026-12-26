// Disposable hosted VMs only. No publishing, credentials, microphone or model.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { _electron } from 'playwright-core'
import { openPractice } from './launch-practice.mjs'

const { platform } = process
const win = platform === 'win32'
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit', timeout: 180000 })
const temp = mkdtempSync(join(tmpdir(), 'upgrade-'))
const profile = join(temp, 'profile')

async function check(executablePath, version, create) {
  const child = await _electron.launch({
    executablePath,
    chromiumSandbox: true,
    args: ['--user-data-dir=' + profile, '--use-fake-device-for-media-stream', '--disable-gpu',
      '--disable-dev-shm-usage', ...(process.argv[2] === 'local' ? ['.'] : []), ...(platform === 'darwin' ? ['--use-mock-keychain'] : [])],
    timeout: 60000,
  })
  try {
    const page = await child.firstWindow()
    page.setDefaultTimeout(25000)
    const actual = await child.evaluate(({ app }) => app.getVersion())
    console.log('Running', actual, platform, process.arch)
    assert.equal(actual, version)
    await openPractice(page)
    await page.bringToFront()
    const call = (op,data) => page.evaluate(([op,data]) => window.sky.call(op,data), [op,data])
    const submit = async text => {
      await page.locator('#prompt').fill(text)
      await page.locator('#prompt').press('Enter')
    }
    const done = title => page.waitForFunction(title => document.querySelector('#title').value === title &&
      document.querySelector('#feedback').dataset.phase === 'done', title)
    const voice = (await call('boot', 'en')).voice
    console.log('Speech pack ready:', Boolean(voice))
    if (create) {
      assert.equal((await call('setShortcuts', {globalPttEnabled: false, shortcuts:{globalPtt:'Alt+Shift+V'}})).ok,true)
      await submit('把标题改成 Blue Horizon')
      await done('Blue Horizon')
      const draft = await call('workflowLastDraft')
      assert.equal(draft.workflow.scope, 'canvas')
      await call('workflowSave', {...draft.workflow, name:'Poster title'})
    }
    assert.equal((await call('getShortcuts')).shortcuts.values.globalPtt,'Alt+Shift+V')
    assert.ok((await call('workflowList')).some(w=>w.name==='Poster title'))
    await submit('run workflow Poster title')
    await page.locator('#wfParamFields input').fill(create ? 'Old Forest' : 'Green Valley')
    await page.locator('#wfParamSubmit').click()
    await done(create ? 'Old Forest' : 'Green Valley')
    console.log(version, 'shortcut + workflow + offline replay passed', create ? 'before upgrade' : 'after upgrade')
    if (!create) assert.ok(voice)
  } finally { await child.close() }
}

function fetchFile(name, version, digest) {
  const path = join(temp, name)
  run(win ? 'curl.exe':'curl', '-fsSL', '--retry','3', '-o', path,
    'https://github.com/Valen-Team/open-skydive/releases/download/v' + version + '/' + name)
  const hash = createHash('sha256').update(readFileSync(path)).digest('hex')
  assert.equal(hash, digest)
  console.log(name, hash)
  return path
}

if (process.argv[2] === 'local') {
  // Exercise the same profile round trip on the local source build.
  const { default: electron } = await import('electron')
  for (const create of [true,false]) await check(electron, JSON.parse(readFileSync('package.json')).version, create)
} else {
  assert.equal(process.env.GITHUB_ACTIONS,'true')
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
  if (platform === 'linux' && !process.env.DISPLAY) {
    run('xvfb-run','-a',process.execPath,process.argv[1])
    process.exit()
  }
  for (const version of ['0.6.3','0.6.5']) {
    const old = version === '0.6.3'
    if (platform === 'linux') {
      const deb = fetchFile('open-skydive_' + version + '_amd64.deb', version,
        old ? '1aac680a07b2b83e687999a01931aa07292e4a97f0837b2aaf50b105fa8afa06' : 'a8cb7e51f8df404b0c0251b12515500d367e3fa704279fd593aae444c82284cf')
      run('sudo','apt-get','install','-y',deb)
      run('dpkg-query','-W','open-skydive')
      await check('/usr/bin/open-skydive',version,old)
    } else if (win) {
      const exe = fetchFile('Open-Skydive-' + version + '-windows-x64.exe', version,
        old ? 'eeaefd1c69b26cc6eba53aecf47bbdfcbd7b2071c17f8a0f6f1569bae338d924' : 'f7e62d4bdbe3251323bd184fa784a5b6920e1af91a9afb38a780d279016ec138')
      process.env.SAMPLE_EXE = exe
      run('pwsh','-NoProfile','-Command','(Get-AuthenticodeSignature -LiteralPath $env:SAMPLE_EXE).Status.ToString()')
      run(exe,'/S')
      await check(join(process.env.LOCALAPPDATA,'Programs','Open Skydive','Open Skydive.exe'),version,old)
    } else {
      assert.equal(process.arch,'arm64')
      const pkg = fetchFile('Open-Skydive-' + version + '-mac-arm64.pkg',version,
        old ? '274e9ed7fed75cf2dedd3ed4e4240868ddd29c961d4c4179de9e6c128fdef556' : '919163f162ef9987dad2498a958eec2df6e5ddf2dd8b9689b6b657c2a47920fd')
      if (old) {
        // The pinned 0.6.3 baseline predates Developer ID. Only its checksum and upgrade are under test.
        console.log('0.6.3 unsigned upgrade baseline (digest matched)')
      } else {
        run('pkgutil','--check-signature',pkg)
        run('xcrun','stapler','validate',pkg)
        run('spctl','--assess','--type','install','--verbose=2',pkg)
      }
      run('sudo','installer','-pkg',pkg,'-target','/')
      const app = '/Applications/Open Skydive.app'
      if (!old) {
        run('codesign','--verify','--deep','--strict',app)
        run('spctl','--assess','--type','execute','--verbose=2',app)
      }
      await check(join(app,'Contents/MacOS/Electron'),version,old)
      if (!old) {
        const dmg = fetchFile('Open-Skydive-0.6.5-mac-arm64.dmg',version,'028bc8cf33f6ce4b15a272e755c5dceec27b09a21dc778d339bdad8ae2b58937')
        run('codesign','--verify','--strict',dmg)
        run('xcrun','stapler','validate',dmg)
        run('spctl','--assess','--type','open','--context','context:primary-signature','--verbose=2',dmg)
        const mount = join(temp,'image')
        run('hdiutil','attach','-readonly','-nobrowse','-mountpoint',mount,dmg)
        const copy = join(temp,'Open Skydive.app')
        try { run('ditto',join(mount,'Open Skydive.app'),copy) } finally { run('hdiutil','detach',mount) }
        run('codesign','--verify','--strict','--deep',copy)
        run('spctl','--assess','--type','execute',copy)
        await check(join(copy,'Contents/MacOS/Electron'),version,false)
      }
    }
  }
}
