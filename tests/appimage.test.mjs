import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, normalize } from 'node:path'
import { manifest, root, stageApp } from '../tools/stage-app.mjs'
import {
  appImageFilename,
  packAppImage,
  parsePackageArgs,
  populateAppDir,
  renderAppRun,
  renderDesktopEntry,
  verifyAppDir,
} from '../tools/package-desktop.mjs'

const hexSha = (buf) => createHash('sha256').update(buf).digest('hex')

test('package-desktop CLI argument parsing preserves default tar.gz and supports explicit --appimage', () => {
  assert.deepEqual(parsePackageArgs([]), { tar: true, appimage: false })
  assert.deepEqual(parsePackageArgs(['--appimage']), { tar: false, appimage: true })
  assert.deepEqual(parsePackageArgs(['--tar']), { tar: true, appimage: false })
  assert.deepEqual(parsePackageArgs(['--tar', '--appimage']), { tar: true, appimage: true })
  assert.throws(() => parsePackageArgs(['--unknown']), /Unknown option/)
  assert.equal(appImageFilename('0.6.1'), 'Open-Skydive-0.6.1-x86_64.AppImage')
  assert.match(renderAppRun(), /^#!\/bin\/sh\n/)
  assert.match(renderAppRun(), /exec "\$APP_DIR\/open-skydive" "\$@"/)
  assert.match(renderDesktopEntry('0.6.1'), /X-AppImage-Version=0\.6\.1/)
})

test('Linux x64 AppImage AppDir packaging structure, staged runtime manifest, and checksum sidecar validation', async () => {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages
  const temp = mkdtempSync(join(tmpdir(), 'skydive-appimage-test-'))
  const previousNative = process.env.SKYDIVE_NATIVE_MODULES
  try {
    // 1. Prepare mock Linux x64 native modules matching package-lock.json.
    const native = join(temp, 'native')
    const writePkg = (pkg) => {
      const dir = join(native, pkg)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: pkg, version: lock['node_modules/' + pkg].version }))
      return dir
    }
    const koffiDir = writePkg('@koromix/koffi-linux-x64')
    mkdirSync(join(koffiDir, 'linux_x64'), { recursive: true })
    writeFileSync(join(koffiDir, 'linux_x64', 'koffi.node'), 'mock-koffi-elf')
    const sherpaDir = writePkg('sherpa-onnx-linux-x64')
    writeFileSync(join(sherpaDir, 'sherpa-onnx.node'), 'mock-sherpa-elf')
    writeFileSync(join(sherpaDir, 'libonnxruntime.so.1'), 'mock-onnx-so')
    writeFileSync(join(sherpaDir, 'libsherpa-onnx-c-api.so'), 'mock-sherpa-so')

    // 2. Stage full bundle + Electron binary stubs.
    const bundleDir = join(temp, 'bundle')
    const appDirInsideBundle = join(bundleDir, 'resources/app')
    mkdirSync(bundleDir, { recursive: true })
    writeFileSync(join(bundleDir, 'open-skydive'), '#!/bin/sh\nprintf "%s" "$LD_LIBRARY_PATH"\n', { mode: 0o755 })
    writeFileSync(join(bundleDir, 'install-voice'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })

    process.env.SKYDIVE_NATIVE_MODULES = native
    const stagedFiles = stageApp('linux-x64', appDirInsideBundle)
    for (const file of ['desktop/wayland.mjs', 'desktop/wayland-portal.py', 'desktop/x11.mjs', 'assets/icon.png'])
      assert.ok(stagedFiles.includes(normalize(file)), file)

    // 3. Populate and verify AppDir structure.
    const appDir = join(temp, 'Open-Skydive.AppDir')
    populateAppDir({ appDir, bundleDir, version: manifest.version })
    assert.deepEqual(verifyAppDir(appDir, { version: manifest.version, expectedAppFiles: stagedFiles }), { ok: true })
    if (process.platform !== 'win32') {
      const appRun = join(appDir, 'AppRun')
      assert.ok((statSync(appRun).mode & 0o111) !== 0)
      for (const path of ['', '/usr/local/lib']) {
        const output = execFileSync(appRun, { env: { PATH: process.env.PATH, LD_LIBRARY_PATH: path }, encoding: 'utf8' })
        assert.equal(output, [join(appDir, 'usr/lib/open-skydive'), path].filter(Boolean).join(':'))
      }
      chmodSync(appRun, 0o644)
      assert.throws(() => verifyAppDir(appDir), /not executable: AppRun/)
      chmodSync(appRun, 0o755)
    }
    assert.ok(existsSync(join(appDir, 'usr/lib/open-skydive/resources/app/desktop/wayland-portal.py')))
    assert.ok(existsSync(join(appDir, 'usr/lib/open-skydive/resources/app/node_modules/@koromix/koffi-linux-x64/linux_x64/koffi.node')))
    assert.ok(existsSync(join(appDir, 'usr/lib/open-skydive/resources/app/node_modules/sherpa-onnx-linux-x64/libonnxruntime.so.1')))

    // 4. Mock appimagetool and verify atomic delivery + .sha256 sidecar.
    const mockToolDir = join(temp, 'bin')
    mkdirSync(mockToolDir, { recursive: true })
    const mockTool = join(mockToolDir, 'appimagetool')
    writeFileSync(mockTool, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    chmodSync(mockTool, 0o755)

    const outDir = join(temp, 'out')
    let seenCall = null
    const payload = Buffer.from('ELF-MOCK-APPIMAGE-PAYLOAD')
    const delivered = await packAppImage({
      appDir,
      outDir,
      version: manifest.version,
      env: { PATH: [join(temp, 'empty'), mockToolDir].join(delimiter) },
      exec(cmd, args, opts) {
        seenCall = { cmd, args, arch: opts.env.ARCH }
        writeFileSync(args.at(-1), payload)
      },
    })
    assert.equal(seenCall.cmd, mockTool)
    assert.equal(seenCall.arch, 'x86_64')
    assert.equal(delivered.filename, appImageFilename(manifest.version))
    assert.equal(delivered.sha256, hexSha(payload))
    assert.ok(existsSync(join(outDir, delivered.filename)))
    if (process.platform !== 'win32') assert.ok((statSync(join(outDir, delivered.filename)).mode & 0o111) !== 0)
    assert.equal(
      readFileSync(join(outDir, delivered.filename + '.sha256'), 'utf8'),
      `${hexSha(payload)}  ${delivered.filename}\n`,
    )

    // 5. Missing appimagetool fails cleanly with an actionable error.
    await assert.rejects(
      packAppImage({ appDir, outDir, version: manifest.version, env: { PATH: '' } }),
      /Missing appimagetool/,
    )

    // 6. Structural verification catches missing helper script, broken icon, or leaked voice test artifacts.
    const bundledVoiceDir = join(appDir, 'usr/lib/open-skydive/resources/voice/sherpa-onnx-x-asr-160ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05')
    mkdirSync(bundledVoiceDir, { recursive: true })
    writeFileSync(join(bundledVoiceDir, 'test_onnx.py'), 'print("bad")')
    assert.throws(() => verifyAppDir(appDir, { version: manifest.version }), /unexpected upstream test artifact/)
    unlinkSync(join(bundledVoiceDir, 'test_onnx.py'))

    unlinkSync(join(appDir, 'usr/lib/open-skydive/resources/app/desktop/wayland-portal.py'))
    assert.throws(() => verifyAppDir(appDir, { version: manifest.version }), /wayland-portal\.py/)
    writeFileSync(join(appDir, 'open-skydive.png'), 'not-a-png')
    assert.throws(() => verifyAppDir(appDir, { version: manifest.version }), /invalid PNG header/)
  } finally {
    if (previousNative === undefined) delete process.env.SKYDIVE_NATIVE_MODULES
    else process.env.SKYDIVE_NATIVE_MODULES = previousNative
    rmSync(temp, { recursive: true, force: true })
  }
})
