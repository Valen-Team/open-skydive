// Build on a clean Linux x64 npm ci installation with Electron already installed.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { modelName } from '../desktop/speech.mjs'
import { manifest, root, sha256, stageApp } from './stage-app.mjs'

if (process.platform !== 'linux' || process.arch !== 'x64') throw Error('Build on Linux x64')
const json = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
const lock = json('package-lock.json').packages
const dist = 'node_modules/electron/dist'
const runtime = readFileSync(join(root, dist, 'version'), 'utf8')
  .trim()
  .replace(/^v/, '')
if (runtime !== manifest.devDependencies.electron || runtime !== lock['node_modules/electron'].version)
  throw Error('Install the pinned Electron distribution first')

const stem = 'open-skydive-linux-x64'
const stage = mkdtempSync(join(tmpdir(), 'skydive-package-'))
const bundle = join(stage, stem)
const app = join(bundle, 'resources/app')
const out = join(root, 'out')
const archive = stem + '.tar.gz'

function copy(file, destination, executable = false) {
  const source = join(root, file)
  if (realpathSync(source) !== source || !lstatSync(source).isFile()) throw Error('Unexpected file: ' + file)
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(source, destination)
  chmodSync(destination, executable ? 0o755 : 0o644)
}

function smokeTest() {
  // Resolve from the staged tree, away from the project's own node_modules.
  execFileSync(
    join(bundle, 'open-skydive'),
    [
      '--input-type=module',
      '-e',
      `
    import koffi from 'koffi'
    import { createRequire } from 'node:module'
    const { OnlineRecognizer } = createRequire(import.meta.url)('sherpa-onnx-node')
    if (![OnlineRecognizer, koffi.load].every(f => typeof f === 'function'))
      throw Error('Missing runtime dependency')
  `,
    ],
    {
      cwd: app,
      stdio: 'inherit',
      env: {
        PATH: process.env.PATH,
        LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
        ELECTRON_RUN_AS_NODE: '1',
      },
    },
  )
  // Exercise the end-user launcher without fetching a model or touching the user's cache.
  const home = join(stage, 'mock home')
  const model = join(home, '.cache/open-skydive', modelName)
  mkdirSync(model, { recursive: true })
  for (const file of ['tokens.txt', 'encoder.onnx', 'decoder.onnx', 'joiner.onnx'])
    writeFileSync(join(model, file), 'x')
  execFileSync(join(bundle, 'install-voice'), [join(home, 'unused.tar.bz2')], {
    cwd: home,
    env: { HOME: home, PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH },
  })
}

async function pack() {
  mkdirSync(out, { recursive: true })
  const temporary = mkdtempSync(join(out, '.pack-'))
  try {
    const path = join(temporary, archive)
    execFileSync(
      'tar',
      [
        '--sort=name',
        '--mtime=@0',
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '--mode=u+rw,go+r,a+X,go-w,a-s',
        '-czf',
        path,
        '-C',
        stage,
        stem,
      ],
      { env: { PATH: process.env.PATH, LC_ALL: 'C' } },
    )
    const checksum = (await sha256(path)) + '  ' + archive + '\n'
    writeFileSync(path + '.sha256', checksum)
    for (const suffix of ['', '.sha256']) renameSync(path + suffix, join(out, archive + suffix))
    console.log(checksum.trim())
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

try {
  copy(dist + '/electron', join(bundle, 'open-skydive'), true)
  for (const binary of ['chrome-sandbox', 'chrome_crashpad_handler'])
    copy(dist + '/' + binary, join(bundle, binary), true)
  for (const file of [
    'LICENSE',
    'LICENSES.chromium.html',
    'chrome_100_percent.pak',
    'chrome_200_percent.pak',
    'icudtl.dat',
    'libffmpeg.so',
    'libvk_swiftshader.so',
    'libvulkan.so.1',
    'resources.pak',
    'snapshot_blob.bin',
    'v8_context_snapshot.bin',
    'version',
    'vk_swiftshader_icd.json',
  ])
    copy(dist + '/' + file, join(bundle, file))
  for (const file of readdirSync(join(root, dist)))
    if (['libEGL.so', 'libGLESv2.so'].includes(file)) copy(join(dist, file), join(bundle, file))
  const locales = join(dist, 'locales')
  for (const file of readdirSync(join(root, locales)))
    if (/^[\w-]+\.pak$/.test(file)) copy(join(locales, file), join(bundle, 'locales', file))
  stageApp('linux-x64', app)
  writeFileSync(
    join(bundle, 'install-voice'),
    `#!/bin/sh
set -eu
dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
export ELECTRON_RUN_AS_NODE=1
exec "$dir/open-skydive" "$dir/resources/app/tools/voice-install.mjs" "$@"
`,
    { mode: 0o755 },
  )
  smokeTest()
  await pack()
} finally {
  rmSync(stage, { recursive: true, force: true })
}
