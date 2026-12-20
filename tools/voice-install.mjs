// Download only on explicit request. Never extract an unverified model.
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { join, resolve, win32 } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { defaultModel, modelFiles, modelName, modelSha256, voiceHome } from '../desktop/speech.mjs'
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

export async function installVoice({
  archive,
  envFile = new URL('../.env', import.meta.url),
  fetchImpl = fetch,
  exec = execFileSync,
  platform = process.platform,
  env = process.env,
  exists = existsSync,
  home = voiceHome,
  target = defaultModel,
  expectedSha256 = modelSha256,
  checkFiles = modelFiles,
  log = console.log,
} = {}) {
  if (checkFiles(target)) {
    log('本地语音包已就绪', target)
    return false
  }
  mkdirSync(home, { recursive: true })
  const temp = mkdtempSync(join(home, 'download-'))
  try {
    const file = archive ? resolve(archive) : join(temp, 'speech.tar.bz2')
    if (archive) {
      const hash = createHash('sha256')
      for await (const data of createReadStream(file)) hash.update(data)
      if (hash.digest('hex') !== expectedSha256) throw Error('语音模型校验失败')
    } else {
      // Check each source before accepting it, so a bad mirror can be skipped.
      await downloadVoiceArchive({
        url: voiceArchiveUrl(modelName),
        file,
        expectedSha256,
        env: voiceSettings(env, envFile),
        fetchImpl,
        log,
      })
    }
    exec(resolveTarCommand({ platform, env, exists }), ['-xjf', file, '-C', temp], { windowsHide: true })
    const dir = join(temp, modelName)
    if (!checkFiles(dir)) throw Error('语音包缺少必要文件')
    rmSync(target, { recursive: true, force: true })
    renameSync(dir, target)
    log('语音包安装完成', target)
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
    await installVoice({ archive: process.argv[2] })
  } catch (error) {
    if (!(error instanceof VoiceSourceError)) throw error
    console.error(error.message)
    process.exitCode = 2 // Source failure, distinct from local installation errors.
  }
}
