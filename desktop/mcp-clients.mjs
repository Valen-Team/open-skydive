import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

export function clientCommand(exe, { APPIMAGE, APPDIR }) {
  return APPIMAGE && isAbsolute(APPIMAGE) && APPDIR && exe.startsWith(APPDIR + '/') ? APPIMAGE : exe
}

const name = 'open-skydive'
const conflict = () => {
  throw Error('配置已有自定义项目或格式不受支持，请手动检查')
}
function codex(text, entry) {
  const block =
    '\n# Open Skydive MCP\n[mcp_servers.open-skydive]\ncommand = ' +
    JSON.stringify(entry.command) +
    '\nargs = ["--skydive-mcp"]\n# End Open Skydive MCP\n'
  const start = text.indexOf(block)
  const remove = start !== -1
  const rest = remove ? text.slice(0, start) + text.slice(start + block.length) : text
  // Do not guess at inline tables, escaped table names or multiline strings.
  if (
    /"""|'''|^\s*["']?mcp_servers["']?\s*[=.]|^\s*\[\[?\s*["']?mcp_servers.*open-skydive|^\s*\[\s*"[^"]*\\/im.test(rest)
  )
    conflict()
  if (/^\s*["']?open-skydive["']?\s*[=.]/im.test(rest)) conflict()
  if (remove && !/^\s*(?:\[|$)/.test(text.slice(start + block.length))) conflict()
  return { remove, diff: block.trim(), next: remove ? rest : text + block }
}
function cursor(text, entry) {
  const source = text || '{}'
  let config
  try {
    config = JSON.parse(source)
  } catch {
    conflict()
  }
  const servers = config?.mcpServers
  const object = (value) => value && typeof value === 'object' && !Array.isArray(value)
  if (!object(config) || (servers !== undefined && !object(servers))) conflict()
  const diff = JSON.stringify(name) + ': ' + JSON.stringify(entry)
  const remove = servers && Object.hasOwn(servers, name)
  const headers = [...source.matchAll(/"mcpServers"\s*:\s*\{/g)]
  if (headers.length !== (servers ? 1 : 0)) conflict()
  let next
  if (!servers) {
    next = source.replace('{', () => '{"mcpServers":{' + diff + '}' + (Object.keys(config).length ? ',' : ''))
  } else {
    const pos = headers[0].index + headers[0][0].length
    const tail = source.slice(pos)
    if (remove) {
      if (!tail.startsWith(diff)) conflict()
      next = source.slice(0, pos) + tail.slice(diff.length).replace(/^,/, '')
    } else next = source.slice(0, pos) + diff + (Object.keys(servers).length ? ',' : '') + tail
  }
  // Check the edited path, including escaped keys and nested lookalikes.
  const expected = { ...config, mcpServers: { ...servers } }
  if (remove) delete expected.mcpServers[name]
  else expected.mcpServers = { [name]: entry, ...servers }
  if (
    JSON.stringify(JSON.parse(next)) !==
    JSON.stringify(servers ? expected : { mcpServers: expected.mcpServers, ...config })
  )
    conflict()
  return { remove: !!remove, diff, next }
}

function read(path) {
  try {
    const st = lstatSync(path)
    if (!st.isFile() || st.size > 2 ** 20) conflict()
    const data = readFileSync(path)
    const text = data.toString('utf8')
    if (!Buffer.from(text).equals(data)) conflict()
    return text
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw e
  }
}

export function registration(client, command, { home = homedir(), codexHome = process.env.CODEX_HOME } = {}) {
  if (!['codex', 'cursor'].includes(client)) throw Error('/mcp codex | cursor')
  const path =
    client === 'codex' ? join(codexHome || join(home, '.codex'), 'config.toml') : join(home, '.cursor', 'mcp.json')
  const before = read(path)
  const { remove, diff, next } = (client === 'codex' ? codex : cursor)(before ?? '', {
    command,
    args: ['--skydive-mcp'],
  })
  return {
    path,
    remove,
    diff: diff
      .split('\n')
      .map((line) => (remove ? '- ' : '+ ') + line)
      .join('\n'),
    apply() {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      const tmp = path + '.' + randomUUID()
      writeFileSync(tmp, next, { mode: 0o600, flag: 'wx' })
      try {
        if (read(path) !== before) throw Error('预览后配置已变化，请重新确认')
        renameSync(tmp, path)
      } catch (e) {
        unlinkSync(tmp)
        throw e
      }
    },
  }
}
