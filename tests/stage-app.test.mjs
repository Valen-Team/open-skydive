import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { build } from 'esbuild'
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
