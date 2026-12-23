import { readFileSync, renameSync, writeFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { containsSecretOrSensitive } from '../src/workflows.mjs'

function validate(app, notes) {
  if (
    typeof app !== 'string' ||
    !app.trim() ||
    app.length > 160 ||
    !Array.isArray(notes) ||
    notes.length > 5 ||
    notes.some(
      (n) =>
        typeof n !== 'string' || !n.trim() || n.length > 160 || /[\x00-\x1f]/.test(n) || containsSecretOrSensitive(n),
    )
  )
    throw Error('每个应用最多 5 条偏好，每条最多 160 个字符，不能包含敏感信息')
}

export function appPreferences(directory) {
  const path = join(directory, 'app-preferences.json')
  let store
  function load() {
    if (store) return store
    try {
      const file = lstatSync(path)
      if (!file.isFile() || file.size > 512 * 1024) throw Error()
      const pairs = JSON.parse(readFileSync(path, 'utf8'))
      if (!Array.isArray(pairs) || pairs.length > 100) throw Error()
      for (const [app, notes] of pairs) validate(app, notes)
      store = new Map(pairs)
    } catch (e) {
      if (e.code !== 'ENOENT') throw Error('无法读取应用偏好')
      store = new Map()
    }
    return store
  }
  function list(app) {
    return [...(load().get(app) ?? [])]
  }
  function edit(app, cmd) {
    const notes = list(app)
    if (cmd.startsWith('add ')) notes.push(cmd.slice(4).trim())
    else if (/^remove [1-5]$/.test(cmd) && Number(cmd.at(-1)) <= notes.length) notes.splice(Number(cmd.at(-1)) - 1, 1)
    else if (cmd === 'clear') notes.length = 0
    else throw Error('/prefs list | add … | remove 1 | clear')
    validate(app, notes)
    const next = new Map(store)
    if (notes.length) next.set(app, notes)
    else next.delete(app)
    if (next.size > 100) throw Error('最多 100 个应用')
    const temp = path + '.' + randomUUID()
    writeFileSync(temp, JSON.stringify([...next]), { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
    store = next
    return list(app)
  }
  function recover() {
    try {
      load()
    } catch {
      if (!lstatSync(path).isFile()) throw Error('应用偏好路径无效')
      const backup = path + '.' + randomUUID() + '.bak'
      renameSync(path, backup)
      store = new Map()
      return backup
    }
    throw Error('偏好文件正常，无需恢复')
  }
  return { list, edit, recover }
}

// Resolve at planning time and check again when building the model payload.
// Never change execution settings or grant permission from a saved preference.
export function bindPreferences(store, identify) {
  const active = identify()
  if (!active?.app || active.id == null) return
  let notes
  try {
    notes = store.list(active.app)
  } catch {
    return { app: active.app, notes: ['偏好文件无法读取，本次已跳过。可用 /prefs recover 备份并重置。'] }
  }
  if (!notes.length) return
  return {
    app: active.app,
    notes,
    forRequest() {
      const current = identify()
      if (current?.id !== active.id || current.app !== active.app) throw Error('应用已切换，请重新下令')
      return notes.slice()
    },
  }
}
