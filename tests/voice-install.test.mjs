import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { modelFiles, modelName } from '../desktop/speech.mjs'
import { installVoice, parseVoiceInstallArgs, resolveTarCommand } from '../tools/voice-install.mjs'

test('resolveTarCommand selects System32\\tar.exe on Windows when present and falls back safely', () => {
  assert.equal(
    resolveTarCommand({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      exists: (file) => file === 'C:\\Windows\\System32\\tar.exe',
    }),
    'C:\\Windows\\System32\\tar.exe',
  )

  assert.equal(
    resolveTarCommand({
      platform: 'win32',
      env: { windir: 'D:\\Win' },
      exists: (file) => file === 'D:\\Win\\System32\\tar.exe',
    }),
    'D:\\Win\\System32\\tar.exe',
  )

  assert.equal(
    resolveTarCommand({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      exists: () => false,
    }),
    'tar',
  )

  let probed = false
  for (const platform of ['linux', 'darwin']) {
    assert.equal(
      resolveTarCommand({
        platform,
        env: { SystemRoot: 'C:\\Windows' },
        exists: () => {
          probed = true
          return true
        },
      }),
      'tar',
    )
  }
  assert.equal(probed, false)
})

test('installVoice verifies the built-in download, selects the system tar and hides its window', async () => {
  const payload = Buffer.from('mock-voice-archive')
  const sha = createHash('sha256').update(payload).digest('hex')

  for (const [platform, expectedTar] of [
    ['win32', 'C:\\Windows\\System32\\tar.exe'],
    ['linux', 'tar'],
  ]) {
    const root = mkdtempSync(join(tmpdir(), 'skydive-voice-test-'))
    try {
      const target = join(root, modelName)
      const calls = []
      const exec = (cmd, args, options) => {
        calls.push({ cmd, args, options })
        const dest = args[args.indexOf('-C') + 1]
        const extracted = join(dest, modelName)
        mkdirSync(extracted, { recursive: true })
        writeFileSync(join(extracted, 'tokens.txt'), 'a\n')
        writeFileSync(join(extracted, 'encoder.onnx'), 'onnx')
        writeFileSync(join(extracted, 'decoder.onnx'), 'onnx')
        writeFileSync(join(extracted, 'joiner.onnx'), 'onnx')
      }

      const envFile = join(root, '.env')
      writeFileSync(envFile, 'SKYDIVE_VOICE_URL=https://downloads.example/pack.tar.bz2\n')
      const urls = []
      const installed = await installVoice({
        exec,
        envFile,
        fetchImpl: async (url) => {
          urls.push(String(url))
          return new Response(payload)
        },
        platform,
        env: { SystemRoot: 'C:\\Windows' },
        exists: (file) => file === 'C:\\Windows\\System32\\tar.exe',
        home: root,
        target,
        expectedSha256: sha,
        log: () => {},
      })

      assert.equal(installed, true)
      assert.equal(existsSync(join(target, 'tokens.txt')), true)
      assert.deepEqual(urls, ['https://downloads.example/pack.tar.bz2'])
      assert.equal(calls.length, 1)
      assert.equal(calls[0].cmd, expectedTar)
      assert.equal(calls[0].options.windowsHide, true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test('corrupt downloads and offline archives never reach extraction', async () => {
  const home = mkdtempSync(join(tmpdir(), 'skydive-hash-test-'))
  try {
    const envFile = join(home, '.env')
    const archive = join(home, 'offline.tar.bz2')
    writeFileSync(envFile, 'SKYDIVE_VOICE_URL=https://ignored.example/file\n')
    writeFileSync(archive, 'invalid')
    const urls = []
    let extracts = 0
    const options = {
      home,
      target: join(home, modelName),
      envFile,
      env: { SKYDIVE_VOICE_URL: 'https://explicit.example/file' },
      fetchImpl: async (url) => {
        urls.push(String(url))
        return new Response('invalid')
      },
      exec: () => extracts++,
      log() {},
    }
    await assert.rejects(installVoice({ ...options, archive }), /校验失败/)
    assert.equal(urls.length, 0)
    await assert.rejects(installVoice(options))
    assert.ok(urls.length > 0 && urls.every((url) => url === 'https://explicit.example/file'))
    assert.equal(extracts, 0)
    assert.equal(existsSync(archive), true)
    assert.equal(existsSync(options.target), false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('reinstall repairs an incomplete, zero-byte or non-directory speech pack target', async () => {
  const payload = Buffer.from('mock-voice-archive')
  const sha = createHash('sha256').update(payload).digest('hex')
  for (const damage of ['incomplete', 'zero-byte', 'file']) {
    const root = mkdtempSync(join(tmpdir(), 'skydive-voice-repair-'))
    try {
      const target = join(root, modelName)
      if (damage === 'incomplete') {
        mkdirSync(target, { recursive: true })
        writeFileSync(join(target, 'tokens.txt'), 'stale')
      } else if (damage === 'zero-byte') {
        mkdirSync(target, { recursive: true })
        writeFileSync(join(target, 'tokens.txt'), '')
        writeFileSync(join(target, 'encoder.onnx'), '')
        writeFileSync(join(target, 'decoder.onnx'), '')
        writeFileSync(join(target, 'joiner.onnx'), '')
      } else {
        writeFileSync(target, 'not a directory')
      }
      const installed = await installVoice({
        exec: (_command, args) => {
          const dest = args[args.indexOf('-C') + 1]
          const extracted = join(dest, modelName)
          mkdirSync(extracted, { recursive: true })
          writeFileSync(join(extracted, 'tokens.txt'), 'a')
          writeFileSync(join(extracted, 'encoder.onnx'), 'onnx')
          writeFileSync(join(extracted, 'decoder.onnx'), 'onnx')
          writeFileSync(join(extracted, 'joiner.onnx'), 'onnx')
        },
        envFile: join(root, '.env'),
        env: {},
        fetchImpl: async () => new Response(payload),
        home: root,
        expectedSha256: sha,
        log: () => {},
      })
      assert.equal(installed, true)
      const files = modelFiles(target)
      assert.ok(files)
      for (const file of Object.values(files)) assert.ok(statSync(file).size > 0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test('custom targets never erase files, even for model names or late writes', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'skydive-voice-target-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const archive = join(root, 'archive.tar.bz2')
  writeFileSync(archive, 'fixture')
  const options = { archive, expectedSha256: createHash('sha256').update('fixture').digest('hex') }
  const file = join(root, 'notes.txt')
  writeFileSync(file, 'keep')
  await assert.rejects(installVoice({ ...options, target: file }), /empty directory/)
  await assert.rejects(installVoice({ downloadOnly: file }), /overwrite existing file/)
  assert.equal(readFileSync(file, 'utf8'), 'keep')

  const target = join(root, modelName)
  mkdirSync(target)
  const sentinel = join(target, 'notes.txt')
  writeFileSync(sentinel, 'keep')
  await assert.rejects(installVoice({ ...options, target }), /non-empty directory/)
  assert.equal(readFileSync(sentinel, 'utf8'), 'keep')
  rmSync(sentinel)
  const exec = (_, args) => {
    writeFileSync(sentinel, 'arrived during extraction')
    const staged = join(args.at(-1), modelName)
    mkdirSync(staged)
    for (const f of ['tokens.txt', 'encoder.onnx', 'decoder.onnx', 'joiner.onnx']) writeFileSync(join(staged, f), 'ok')
  }
  await assert.rejects(installVoice({ ...options, target, exec }), /ENOTEMPTY|EEXIST/)
  assert.equal(readFileSync(sentinel, 'utf8'), 'arrived during extraction')
})

test('modelFiles rejects zero-byte token or ONNX files', () => {
  for (const empty of ['tokens.txt', 'encoder.onnx', 'decoder.onnx', 'joiner.onnx']) {
    const root = mkdtempSync(join(tmpdir(), 'skydive-voice-empty-'))
    try {
      const target = join(root, modelName)
      mkdirSync(target, { recursive: true })
      for (const file of ['tokens.txt', 'encoder.onnx', 'decoder.onnx', 'joiner.onnx']) {
        writeFileSync(join(target, file), file === empty ? '' : 'content')
      }
      assert.equal(modelFiles(target), undefined)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test('modelFiles treats a file at the model path as not installed', () => {
  const root = mkdtempSync(join(tmpdir(), 'skydive-voice-file-'))
  try {
    const target = join(root, modelName)
    writeFileSync(target, 'not a directory')
    assert.equal(modelFiles(target), undefined)
    assert.equal(modelFiles(join(root, 'missing')), undefined)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('modelFiles rejects symlinks and zero-byte bpe.model', () => {
  const root = mkdtempSync(join(tmpdir(), 'skydive-voice-symlink-'))
  try {
    const real = join(root, 'real')
    mkdirSync(real, { recursive: true })
    writeFileSync(join(real, 'tokens.txt'), 'a\n')
    writeFileSync(join(real, 'encoder.onnx'), 'enc')
    writeFileSync(join(real, 'decoder.onnx'), 'dec')
    writeFileSync(join(real, 'joiner.onnx'), 'joi')
    writeFileSync(join(real, 'bpe.model'), 'bpe')
    assert.ok(modelFiles(real))

    const linkedDir = join(root, 'linked-dir')
    symlinkSync(real, linkedDir)
    assert.equal(modelFiles(linkedDir), undefined)

    const withSymlinkFile = join(root, 'linked-file')
    mkdirSync(withSymlinkFile, { recursive: true })
    for (const f of ['tokens.txt', 'decoder.onnx', 'joiner.onnx']) writeFileSync(join(withSymlinkFile, f), 'ok')
    symlinkSync(join(real, 'encoder.onnx'), join(withSymlinkFile, 'encoder.onnx'))
    assert.equal(modelFiles(withSymlinkFile), undefined)

    const withEmptyBpe = join(root, 'empty-bpe')
    mkdirSync(withEmptyBpe, { recursive: true })
    for (const f of ['tokens.txt', 'encoder.onnx', 'decoder.onnx', 'joiner.onnx']) writeFileSync(join(withEmptyBpe, f), 'ok')
    writeFileSync(join(withEmptyBpe, 'bpe.model'), '')
    assert.equal(modelFiles(withEmptyBpe), undefined)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('parseVoiceInstallArgs and installVoice support --target, --download-only and verified offline archive import', async () => {
  assert.deepEqual(parseVoiceInstallArgs(['/tmp/pack.tar.bz2']), {
    archive: '/tmp/pack.tar.bz2',
    target: undefined,
    downloadOnly: undefined,
  })
  assert.deepEqual(parseVoiceInstallArgs(['--target', '/tmp/out', '--archive=/tmp/pack.tar.bz2']), {
    archive: '/tmp/pack.tar.bz2',
    target: '/tmp/out',
    downloadOnly: undefined,
  })
  assert.deepEqual(parseVoiceInstallArgs(['--download-only', '/tmp/speech.tar.bz2']), {
    archive: undefined,
    target: undefined,
    downloadOnly: '/tmp/speech.tar.bz2',
  })
  assert.throws(() => parseVoiceInstallArgs(['--download-only', '/tmp/a', '--target', '/tmp/b']), /cannot be combined/)
  assert.throws(() => parseVoiceInstallArgs(['--target']), /Missing value/)
  assert.throws(() => parseVoiceInstallArgs(['--unknown']), /Unknown option/)

  const root = mkdtempSync(join(tmpdir(), 'skydive-voice-offline-'))
  try {
    const payload = Buffer.from('verified-offline-archive')
    const sha = createHash('sha256').update(payload).digest('hex')
    const archiveFile = join(root, 'downloaded', 'speech.tar.bz2')
    let fetches = 0
    const fetchImpl = async () => {
      fetches++
      return new Response(payload)
    }

    // 1. --download-only fetches once, verifies SHA-256, and skips re-download on second call.
    const downloaded = await installVoice({
      downloadOnly: archiveFile,
      envFile: join(root, '.env'),
      env: { SKYDIVE_VOICE_URL: 'https://downloads.example/speech.tar.bz2' },
      fetchImpl,
      expectedSha256: sha,
      log: () => {},
    })
    assert.equal(downloaded, true)
    assert.equal(fetches, 1)
    assert.deepEqual(readFileSync(archiveFile), payload)

    const skipped = await installVoice({
      downloadOnly: archiveFile,
      envFile: join(root, '.env'),
      env: { SKYDIVE_VOICE_URL: 'https://downloads.example/speech.tar.bz2' },
      fetchImpl,
      expectedSha256: sha,
      log: () => {},
    })
    assert.equal(skipped, false)
    assert.equal(fetches, 1)

    // 2. Offline archive import into custom --target works with zero network calls.
    const targetDir = join(root, 'custom-target')
    const imported = await installVoice({
      archive: archiveFile,
      target: targetDir,
      expectedSha256: sha,
      fetchImpl: async () => {
        throw Error('Offline import must not use network')
      },
      exec: (_cmd, args) => {
        const dest = join(args[args.indexOf('-C') + 1], modelName)
        mkdirSync(dest, { recursive: true })
        for (const f of ['tokens.txt', 'encoder.onnx', 'decoder.onnx', 'joiner.onnx']) writeFileSync(join(dest, f), 'ok')
      },
      log: () => {},
    })
    assert.equal(imported, true)
    assert.ok(modelFiles(targetDir))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('installVoice refuses directory targets for --download-only and non-empty arbitrary directories for --target', async () => {
  const root = mkdtempSync(join(tmpdir(), 'skydive-voice-guards-'))
  try {
    const existingDir = join(root, 'keep-me-download-dir')
    mkdirSync(existingDir, { recursive: true })
    const keepFile = join(existingDir, 'important.txt')
    writeFileSync(keepFile, 'preserve')

    let fetches = 0
    let extracts = 0
    await assert.rejects(
      installVoice({
        downloadOnly: existingDir,
        envFile: join(root, '.env'),
        env: { SKYDIVE_VOICE_URL: 'https://downloads.example/speech.tar.bz2' },
        fetchImpl: async () => {
          fetches++
          return new Response('should-not-fetch')
        },
        log: () => {},
      }),
      /Expected a file path for --download-only, not a directory/,
    )
    assert.equal(fetches, 0)
    assert.equal(existsSync(keepFile), true)
    assert.equal(readFileSync(keepFile, 'utf8'), 'preserve')

    const nonEmptyTarget = join(root, 'arbitrary-non-empty')
    mkdirSync(nonEmptyTarget, { recursive: true })
    const sentinel = join(nonEmptyTarget, 'user-data.txt')
    writeFileSync(sentinel, 'do-not-wipe')

    const archiveFile = join(root, 'valid.tar.bz2')
    const archiveBytes = Buffer.from('valid-archive')
    const sha = createHash('sha256').update(archiveBytes).digest('hex')
    writeFileSync(archiveFile, archiveBytes)

    await assert.rejects(
      installVoice({
        archive: archiveFile,
        target: nonEmptyTarget,
        expectedSha256: sha,
        fetchImpl: async () => {
          fetches++
          return new Response('should-not-fetch')
        },
        exec: () => {
          extracts++
        },
        log: () => {},
      }),
      /Refusing to overwrite non-empty directory/,
    )
    assert.equal(fetches, 0)
    assert.equal(extracts, 0)
    assert.equal(existsSync(sentinel), true)
    assert.equal(readFileSync(sentinel, 'utf8'), 'do-not-wipe')

    // Empty custom --target directory is still allowed (e.g. CI staging dir).
    const emptyTarget = join(root, 'empty-voice-pack')
    mkdirSync(emptyTarget, { recursive: true })
    const installed = await installVoice({
      archive: archiveFile,
      target: emptyTarget,
      expectedSha256: sha,
      exec: (_cmd, args) => {
        const dest = join(args[args.indexOf('-C') + 1], modelName)
        mkdirSync(dest, { recursive: true })
        for (const f of ['tokens.txt', 'encoder.onnx', 'decoder.onnx', 'joiner.onnx']) writeFileSync(join(dest, f), 'ok')
      },
      log: () => {},
    })
    assert.equal(installed, true)
    assert.ok(modelFiles(emptyTarget))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
