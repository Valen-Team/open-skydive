import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { build } from 'esbuild'
import { modelName } from '../desktop/speech.mjs'
import { manifest, root, stageApp } from '../tools/stage-app.mjs'

test('the desktop package includes all local imports of the app and workers', async () => {
  const files = new Set(stageApp(process.platform + '-' + process.arch))
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: [manifest.main, 'desktop/speech-worker.mjs', 'desktop/ax-worker.mjs'],
    platform: 'node',
    format: 'esm',
    packages: 'external',
    bundle: true,
    metafile: true,
    write: false,
    outdir: 'out/check-imports',
  })
  for (const path of Object.keys(metafile.inputs))
    assert.ok(files.has(normalize(path)), 'Missing from desktop package: ' + path)
  for (const extra of ['desktop/wayland.mjs', 'desktop/wayland-portal.py', 'assets/icon.png'])
    assert.ok(files.has(normalize(extra)), 'Missing runtime asset/helper from desktop package: ' + extra)
  assert.ok(files.has(normalize('desktop/bridge.mjs')))
  assert.equal(files.has(normalize('desktop/mcp.mjs')), false, 'Standalone MCP CLI must stay outside desktop bundle')
  assert.equal(
    files.has(normalize('skills/open-skydive/SKILL.md')),
    false,
    'Coding agent skill must stay outside desktop bundle',
  )
})

test('stageApp resolves lockfile keys and ONNX runtime libraries across Windows and POSIX targets', () => {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages
  const temp = mkdtempSync(join(tmpdir(), 'skydive-stage-app-'))
  const previous = process.env.SKYDIVE_NATIVE_MODULES
  try {
    const cases = [
      {
        target: 'win32-x64',
        binding: 'win32_x64',
        runtime: 'onnxruntime.dll',
        extra: 'onnxruntime_providers_shared.dll',
      },
      {
        target: 'linux-x64',
        binding: 'linux_x64',
        runtime: 'libonnxruntime.so.1',
        extra: 'libsherpa-onnx-c-api.so',
      },
    ]
    for (const { target, binding, runtime, extra } of cases) {
      const native = join(temp, target, 'native')
      const out = join(temp, target, 'app')
      const koffi = '@koromix/koffi-' + target
      const sherpa = 'sherpa-onnx-' + target.replace('win32-', 'win-')
      const writePkg = (pkg) => {
        const dir = join(native, pkg)
        mkdirSync(dir, { recursive: true })
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({ name: pkg, version: lock['node_modules/' + pkg].version }),
        )
        return dir
      }
      const koffiDir = writePkg(koffi)
      mkdirSync(join(koffiDir, binding), { recursive: true })
      writeFileSync(join(koffiDir, binding, 'koffi.node'), '')
      const sherpaDir = writePkg(sherpa)
      writeFileSync(join(sherpaDir, 'sherpa-onnx.node'), '')
      writeFileSync(join(sherpaDir, extra), '')
      const runtimePath = join(sherpaDir, runtime)
      writeFileSync(runtimePath, '')

      process.env.SKYDIVE_NATIVE_MODULES = native
      const bundled = stageApp(target, out)
      const expectedRuntime = join('node_modules', sherpa, runtime)
      const expectedKoffi = join('node_modules', koffi, binding, 'koffi.node')
      assert.ok(bundled.includes(expectedRuntime), 'Missing runtime in staged list: ' + expectedRuntime)
      assert.ok(bundled.includes(expectedKoffi), 'Missing koffi binding in staged list: ' + expectedKoffi)
      assert.ok(existsSync(join(out, expectedRuntime)))
      assert.ok(existsSync(join(out, 'package.json')))

      unlinkSync(runtimePath)
      assert.throws(() => stageApp(target), /Missing ONNX runtime/)
    }
  } finally {
    if (previous === undefined) delete process.env.SKYDIVE_NATIVE_MODULES
    else process.env.SKYDIVE_NATIVE_MODULES = previous
    rmSync(temp, { recursive: true, force: true })
  }
})

test('stageApp --with-voice bundles only inference files and licenses, excludes test scripts/wavs, verifies archive SHA-256, and rejects symlinks', () => {
  const target = process.platform + '-' + process.arch
  const temp = mkdtempSync(join(tmpdir(), 'skydive-stage-voice-'))
  try {
    // 1. Prepare a speech model directory containing both required inference files and upstream test artifacts.
    const voiceDir = join(temp, 'source-voice')
    mkdirSync(join(voiceDir, 'test_wavs'), { recursive: true })
    writeFileSync(join(voiceDir, 'tokens.txt'), 'a 0\n')
    writeFileSync(join(voiceDir, 'encoder.int8.onnx'), 'enc-bytes')
    writeFileSync(join(voiceDir, 'decoder.onnx'), 'dec-bytes')
    writeFileSync(join(voiceDir, 'joiner.int8.onnx'), 'joi-bytes')
    writeFileSync(join(voiceDir, 'bpe.model'), 'bpe-bytes')
    writeFileSync(join(voiceDir, 'test_onnx.py'), 'print("do not ship")')
    writeFileSync(join(voiceDir, 'test_wavs', '0.wav'), 'RIFF')
    writeFileSync(join(voiceDir, 'README.md'), 'upstream readme')

    // 2. Without --with-voice: no voice files or model notice are staged.
    const lightResources = join(temp, 'light', 'resources')
    const lightApp = join(lightResources, 'app')
    const lightFiles = stageApp(target, lightApp, { resourcesDir: lightResources })
    assert.equal(existsSync(join(lightResources, 'voice')), false)
    assert.equal(lightFiles.some((f) => f.includes('NOTICE-x-asr-model.txt')), false)

    // 3. With --with-voice (directory): bundles only inference files + Apache-2.0 license/notice into resources/voice/<modelName>.
    const fullResources = join(temp, 'full', 'resources')
    const fullApp = join(fullResources, 'app')
    const fullFiles = stageApp(target, fullApp, { withVoice: voiceDir, resourcesDir: fullResources })
    const destVoice = join(fullResources, 'voice', modelName)
    for (const file of [
      'tokens.txt',
      'encoder.int8.onnx',
      'decoder.onnx',
      'joiner.int8.onnx',
      'bpe.model',
      'NOTICE-x-asr-model.txt',
      'LICENSE-x-asr-model.txt',
    ]) {
      assert.equal(existsSync(join(destVoice, file)), true, `Missing bundled voice file: ${file}`)
    }
    assert.equal(existsSync(join(fullApp, 'NOTICE-x-asr-model.txt')), true)
    assert.match(readFileSync(join(destVoice, 'NOTICE-x-asr-model.txt'), 'utf8'), /Gilgamesh-J\/X-ASR/)
    assert.match(readFileSync(join(destVoice, 'LICENSE-x-asr-model.txt'), 'utf8'), /Apache License/)
    assert.equal(existsSync(join(destVoice, 'test_onnx.py')), false)
    assert.equal(existsSync(join(destVoice, 'test_wavs')), false)
    assert.equal(existsSync(join(destVoice, 'README.md')), false)
    assert.equal(fullFiles.some((f) => f.includes('test_onnx.py') || f.includes('test_wavs')), false)

    // 4. --check mode validates voice inputs without writing files.
    const checked = stageApp(target, undefined, { withVoice: voiceDir })
    assert.ok(checked.some((f) => f.endsWith(join('voice', modelName, 'LICENSE-x-asr-model.txt'))))

    // 5. With --with-voice (.tar.bz2 archive): bad SHA-256 is rejected before tar runs; good SHA-256 extracts and filters cleanly.
    const archivePath = join(temp, 'pack.tar.bz2')
    const archiveBytes = Buffer.from('mock-tar-bz2-payload')
    const goodSha = createHash('sha256').update(archiveBytes).digest('hex')
    writeFileSync(archivePath, archiveBytes)

    let extracts = 0
    assert.throws(
      () =>
        stageApp(target, undefined, {
          withVoice: archivePath,
          expectedSha256: '0'.repeat(64),
          exec: () => extracts++,
        }),
      /校验失败/,
    )
    assert.equal(extracts, 0)

    const archiveResources = join(temp, 'archive-out', 'resources')
    const archiveApp = join(archiveResources, 'app')
    stageApp(target, archiveApp, {
      withVoice: archivePath,
      resourcesDir: archiveResources,
      expectedSha256: goodSha,
      exec: (_cmd, args) => {
        extracts++
        const dest = join(args[args.indexOf('-C') + 1], modelName)
        mkdirSync(join(dest, 'test_wavs'), { recursive: true })
        writeFileSync(join(dest, 'tokens.txt'), 't\n')
        writeFileSync(join(dest, 'encoder.int8.onnx'), 'e')
        writeFileSync(join(dest, 'decoder.onnx'), 'd')
        writeFileSync(join(dest, 'joiner.int8.onnx'), 'j')
        writeFileSync(join(dest, 'test_onnx.py'), 'ignore')
        writeFileSync(join(dest, 'test_wavs', '0.wav'), 'ignore')
      },
    })
    assert.equal(extracts, 1)
    assert.equal(existsSync(join(archiveResources, 'voice', modelName, 'tokens.txt')), true)
    assert.equal(existsSync(join(archiveResources, 'voice', modelName, 'test_onnx.py')), false)
    assert.equal(existsSync(join(archiveResources, 'voice', modelName, 'test_wavs')), false)

    // 6. Symlinked voice input, symlinked model file, symlinked bpe.model, or zero-byte bpe.model are rejected.
    const linkedDir = join(temp, 'linked-voice')
    symlinkSync(voiceDir, linkedDir)
    assert.throws(() => stageApp(target, undefined, { withVoice: linkedDir }), /symbolic link/)

    const badBpeDir = join(temp, 'bad-bpe-voice')
    mkdirSync(badBpeDir, { recursive: true })
    for (const file of ['tokens.txt', 'encoder.int8.onnx', 'decoder.onnx', 'joiner.int8.onnx']) {
      writeFileSync(join(badBpeDir, file), 'ok')
    }
    writeFileSync(join(badBpeDir, 'bpe.model'), '')
    assert.throws(() => stageApp(target, undefined, { withVoice: badBpeDir }), /Incomplete or invalid/)

    unlinkSync(join(badBpeDir, 'bpe.model'))
    symlinkSync(join(voiceDir, 'bpe.model'), join(badBpeDir, 'bpe.model'))
    assert.throws(() => stageApp(target, undefined, { withVoice: badBpeDir }), /Incomplete or invalid/)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})
