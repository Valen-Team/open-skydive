// Download only on explicit request. Never extract an unverified model.
import {
  createReadStream,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
} from 'node:fs'
import { dirname, join, resolve, win32 } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { modelFiles, modelName, modelSha256, voiceHome } from '../desktop/speech.mjs'
import { downloadVoiceArchive, voiceArchiveUrl, VoiceSourceError } from './voice-download.mjs'

function readWindowsEnv(env, name) {
  if (!env || typeof env !== 'object') return undefined
  if (env[name] !== undefined) return env[name]
  const lower = name.toLowerCase()
  const key = Object.keys(env).find((k) => k.toLowerCase() === lower && env[k] !== undefined)
  return key === undefined ? undefined : env[key]
}

export function resolveTarCommand({ platform = process.platform, env = process.env, exists = existsSync } = {}) {
  if (platform !== 'win32') return 'tar'
  const systemRoot =
    [readWindowsEnv(env, 'SystemRoot'), readWindowsEnv(env, 'WINDIR')]
      .find((value) => typeof value === 'string' && value.trim())
      ?.trim() || 'C:\\Windows'
  const candidate = win32.join(systemRoot, 'System32', 'tar.exe')
  return exists(candidate) ? candidate : 'tar'
}

// Read only the two download settings. Never copy provider credentials into
// downloader options or override a value set by the launching process.
function voiceSettings(env, file) {
  let dot = {}
  try {
    dot = parseEnv(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return {
    SKYDIVE_VOICE_URL: env.SKYDIVE_VOICE_URL ?? dot.SKYDIVE_VOICE_URL,
    SKYDIVE_GITHUB_MIRRORS: env.SKYDIVE_GITHUB_MIRRORS ?? dot.SKYDIVE_GITHUB_MIRRORS,
  }
}

async function fileDigest(file) {
  const hash = createHash('sha256')
  for await (const data of createReadStream(file)) hash.update(data)
  return hash.digest('hex')
}

export function parseVoiceInstallArgs(argv = []) {
  let archive
  let target
  let downloadOnly
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--target' || arg.startsWith('--target=')) {
      const value = arg.includes('=') ? arg.slice('--target='.length) : argv[++i]
      if (!value || value.startsWith('--')) throw Error('Missing value for --target')
      target = value
    } else if (arg === '--archive' || arg.startsWith('--archive=')) {
      const value = arg.includes('=') ? arg.slice('--archive='.length) : argv[++i]
      if (!value || value.startsWith('--')) throw Error('Missing value for --archive')
      archive = value
    } else if (arg === '--download-only' || arg.startsWith('--download-only=')) {
      const value = arg.includes('=') ? arg.slice('--download-only='.length) : argv[++i]
      if (!value || value.startsWith('--')) throw Error('Missing value for --download-only')
      downloadOnly = value
    } else if (arg.startsWith('--')) {
      throw Error('Unknown option: ' + arg)
    } else if (!archive) {
      archive = arg
    } else {
      throw Error('Unexpected argument: ' + arg)
    }
  }
  if (downloadOnly && (archive || target)) {
    throw Error('--download-only cannot be combined with --archive or --target')
  }
  return { archive, target, downloadOnly }
}

export async function installVoice({
  archive,
  downloadOnly,
  envFile = new URL('../.env', import.meta.url),
  fetchImpl = fetch,
  exec = execFileSync,
  platform = process.platform,
  env = process.env,
  exists = existsSync,
  home = voiceHome,
  target,
  expectedSha256 = modelSha256,
  checkFiles = modelFiles,
  log = console.log,
} = {}) {
  const expected = String(expectedSha256).toLowerCase()
  if (downloadOnly) {
    const dest = resolve(downloadOnly)
    const info = lstatSync(dest, { throwIfNoEntry: false })
    if (info?.isDirectory()) throw Error('Expected a file path for --download-only, not a directory: ' + dest)
    if (info?.isFile() && (await fileDigest(dest)) === expected) {
      log('离线语音归档已就绪', dest)
      return false
    }
    if (info) throw Error('Refusing to overwrite existing file: ' + dest)
    const parent = dirname(dest)
    mkdirSync(parent, { recursive: true })
    const temp = mkdtempSync(join(parent, 'download-'))
    try {
      const staged = join(temp, 'speech.tar.bz2')
      await downloadVoiceArchive({
        url: voiceArchiveUrl(modelName),
        file: staged,
        expectedSha256: expected,
        env: voiceSettings(env, envFile),
        fetchImpl,
        log,
      })
      // Publish only if the destination is still absent after the download.
      linkSync(staged, dest)
      log('离线语音归档下载完成', dest)
      return true
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  }

  // Only the managed cache can be repaired in place. A matching basename
  // does not make a caller-supplied directory ours to remove.
  const managed = target === undefined
  const resolvedTarget = resolve(target ?? join(home, modelName))
  const resolvedHome = dirname(resolvedTarget)
  if (managed && checkFiles(resolvedTarget, { pinned: true })) {
    log('本地语音包已就绪', resolvedTarget)
    return false
  }
  const targetInfo = lstatSync(resolvedTarget, { throwIfNoEntry: false })
  if (!managed && targetInfo) {
    if (!targetInfo.isDirectory()) throw Error('Expected an empty directory: ' + resolvedTarget)
    if (readdirSync(resolvedTarget).length)
      throw Error('Refusing to overwrite non-empty directory: ' + resolvedTarget)
  }
  mkdirSync(resolvedHome, { recursive: true })
  const temp = mkdtempSync(join(resolvedHome, 'download-'))
  try {
    const file = archive ? resolve(archive) : join(temp, 'speech.tar.bz2')
    if (archive) {
      const info = lstatSync(file, { throwIfNoEntry: false })
      if (!info?.isFile()) throw Error('离线语音归档无效')
      if ((await fileDigest(file)) !== expected) throw Error('语音模型校验失败')
    } else {
      // Check each source before accepting it, so a bad mirror can be skipped.
      await downloadVoiceArchive({
        url: voiceArchiveUrl(modelName),
        file,
        expectedSha256: expected,
        env: voiceSettings(env, envFile),
        fetchImpl,
        log,
      })
    }
    exec(resolveTarCommand({ platform, env, exists }), ['-xjf', file, '-C', temp], { windowsHide: true })
    const dir = join(temp, modelName)
    if (!checkFiles(dir)) throw Error('语音包缺少必要文件')
    if (managed) rmSync(resolvedTarget, { recursive: true, force: true })
    // rmdir fails if another process populated the directory while we waited.
    else if (targetInfo) rmdirSync(resolvedTarget)
    renameSync(dir, resolvedTarget)
    log('语音包安装完成', resolvedTarget)
    return true
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return false
  }
}

if (isMain()) {
  try {
    await installVoice(parseVoiceInstallArgs(process.argv.slice(2)))
  } catch (error) {
    if (!(error instanceof VoiceSourceError)) throw error
    console.error(error.message)
    process.exitCode = 2 // Source failure, distinct from local installation errors.
  }
}
