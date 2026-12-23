import { readdirSync } from 'node:fs'
import { posix } from 'node:path'
import { macAxApi } from './ax-macos.mjs'

const verbs = new Map([
  ['打开应用', 'open'],
  ['切换应用', 'switch'],
  ['左半屏', 'left'],
  ['右半屏', 'right'],
  ['最大化', 'maximize'],
  ['恢复布局', 'restore'],
])
export function layoutCommand(text) {
  const match = text
    .trim()
    .match(
      /^(?:\/app\s+(open|switch|left|right|maximize|restore)\s+|(打开应用|切换应用|左半屏|右半屏|最大化|恢复布局)\s*)(.+)$/i,
    )
  if (!match) return null
  const name = match[3].trim()
  if (!name || name.length > 100 || /[\/\\:\x00-\x1f]/.test(name) || name.startsWith('.')) return null
  return { op: match[1]?.toLowerCase() || verbs.get(match[2]), name }
}

export function appBundles(name, read = readdirSync) {
  return ['/Applications', '/System/Applications', '/System/Applications/Utilities'].flatMap((dir) => {
    try {
      return read(dir, { withFileTypes: true })
        .filter((file) => file.isDirectory() && file.name.toLowerCase() === name.toLowerCase() + '.app')
        .map((file) => posix.join(dir, file.name))
    } catch {
      return []
    }
  })
}

export function frameFor(op, area) {
  const { x, y, width, height } = area
  const half = Math.floor(width / 2)
  if (op === 'left') return { x, y, width: half, height }
  if (op === 'right') return { x: x + half, y, width: width - half, height }
  if (op === 'maximize') return { x, y, width, height }
  throw Error('Unknown window layout')
}

const inside = (r, a) =>
  r && r.x >= a.x && r.y >= a.y && r.x + r.width <= a.x + a.width && r.y + r.height <= a.y + a.height
const same = (a, b) => a && b && ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= 2)

export function windowLayout(driver, api = macAxApi()) {
  const saved = new Map()
  let closed = false
  function windows(pid) {
    const app = api.createApplication(pid)
    if (!app) return []
    try {
      api.setTimeout(app, 0.12)
      const value = api.copyAttribute(app, 'AXWindows')
      return value.refs || []
    } finally {
      api.release(app)
    }
  }
  function forget(id) {
    if (saved.has(id)) api.release(saved.get(id).ref)
    saved.delete(id)
  }
  function close() {
    closed = true
    for (const id of saved.keys()) forget(id)
    api.close()
  }
  async function run({ op, name, undo }, scope, choose, record) {
    const { area } = scope()
    const visible = () =>
      api
        .onScreenWindows()
        .filter(
          (w) =>
            w.pid !== process.pid &&
            w.layer === 0 &&
            w.alpha > 0 &&
            inside(w.rect, area) &&
            driver.focusName(w.pid)?.toLowerCase() === name.toLowerCase(),
        )
    const list = visible().filter(w => !undo || (
      undo.id === w.id && undo.pid === w.pid && same(undo.after, w.rect) && saved.get(w.id) === undo.original
    ))
    if (!list.length) throw Error('当前屏幕没有匹配的可见窗口')
    const index = await choose(
      list.map(
        ({ pid, id, rect: r }) => name + ' #' + id + ' · ' + r.width + '×' + r.height + ' @ ' + r.x + ', ' + r.y,
      ),
    )
    if (closed || index < 0) return false
    const item = list[index]
    const { workArea } = scope()
    if (
      !item ||
      !inside(workArea, area) ||
      !visible().some((w) => w.pid === item.pid && w.id === item.id && same(w.rect, item.rect))
    )
      throw Error('窗口或工作区已变化')
    const refs = windows(item.pid)
    let retained
    try {
      const matches = refs.filter((ref) => api.getWindowId(ref) === item.id)
      if (matches.length !== 1) throw Error('无法核验窗口')
      const ref = matches[0]
      api.setTimeout(ref, 0.2)
      const prior = saved.get(item.id)
      if (prior && (prior.pid !== item.pid || !api.equal(ref, prior.ref))) forget(item.id)
      const original = saved.get(item.id)
      if ((op === 'restore' || undo) && !original) throw Error('此窗口没有保存的布局')
      scope()
      driver.activate(item.pid)
      if (!api.raiseWindow(ref)) throw Error('无法切换窗口')
      if (op === 'switch') return true
      const target = undo ? undo.before : op === 'restore' ? original.rect : frameFor(op, workArea)
      if (!inside(target, area)) throw Error('布局超出屏幕')
      if (!original) {
        if (saved.size >= 32) forget(saved.keys().next().value)
        saved.set(item.id, { ref, pid: item.pid, rect: item.rect })
        retained = ref
      }
      // Shrink before moving, then expand only after the new position is verified.
      const read = () => visible().find(w => w.id === item.id && w.pid === item.pid)?.rect
      let rect = read()
      if (!same(rect, item.rect)) throw Error('窗口已变化')
      const change = (kind, next) => {
        if (same(rect, next)) return
        scope()
        if (!inside(next, area) || !api.setWindowGeometry(ref, kind, next))
          throw Error('窗口不支持请求的布局，请尝试恢复布局')
        rect = read()
        if (!same(rect, next)) throw Error('应用未采用请求的尺寸，请检查窗口')
      }
      change('size', { ...rect, width: Math.min(rect.width, target.width), height: Math.min(rect.height, target.height) })
      change('position', { ...rect, x: target.x, y: target.y })
      change('size', { ...rect, width: target.width, height: target.height })
      if (op === 'restore' || (undo && same(original.rect, target))) forget(item.id)
      else if (!undo && !same(item.rect, rect)) {
        record?.({ op: 'undo', name, undo: {
          id: item.id, pid: item.pid, original: saved.get(item.id), before: item.rect, after: rect,
        } })
      }
      return true
    } finally {
      for (const ref of refs) if (ref !== retained) api.release(ref)
    }
  }
  return { run, close }
}
