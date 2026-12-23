import { macAxApi } from './ax-macos.mjs'
import { sameRect } from './virtual-pointer.mjs'

const inside = (r, a) => r.x >= a.x && r.y >= a.y && r.x + r.width <= a.x + a.width && r.y + r.height <= a.y + a.height
const fail = () => {
  throw Error('无法核验备忘录窗口、空搜索框或前台焦点。请手动检查，未尝试其他输入方式。')
}

// Typed, explicitly approved searches only. Never activate the app, press
// Return, read note text or fall back to the foreground input driver.
export async function searchNotes(query, { scope, choose, waitForFront }, api = macAxApi()) {
  const held = []
  const hold = (ref) => {
    if (!ref) fail()
    held.push(ref)
    return ref
  }
  let deadline
  const attr = (ref, name) => {
    if (performance.now() > deadline || held.length > 256) fail()
    api.setTimeout(ref, 0.08)
    const v = api.copyAttribute(ref, name)
    if (v.ref) hold(v.ref)
    if (v.refs) held.push(...v.refs)
    if (name === 'AXWindow' || name === 'AXFocusedUIElement') return v.ref || fail()
    if (name === 'AXWindows' || name === 'AXChildren') return v.refs || []
    if (v.kind === 'point' || v.kind === 'size') return v
    return v.value
  }
  const unique = (arr) => {
    if (arr.length !== 1) fail()
    return arr[0]
  }
  try {
    if (!query || query.length > 100 || /[\p{Cc}\p{Cf}]/u.test(query) || !api.isTrusted()) fail()
    const { area, front } = scope()
    const visible = () =>
      api
        .onScreenWindows()
        .filter(
          (w) =>
            w.alpha > 0 &&
            w.layer === 0 &&
            w.pid !== front &&
            inside(w.rect, area) &&
            api.bundleIdForPid(w.pid, '/System/Applications/Notes.app/Contents/MacOS/Notes') === 'com.apple.Notes',
        )
    const list = visible()
    if (!front || front === process.pid || !list.length || list.length > 8) fail()
    const index = await choose(
      list.map(({ id, rect: r }) => 'Notes #' + id + ' · ' + r.width + '×' + r.height + ' @ ' + r.x + ', ' + r.y),
    )
    if (index < 0) return false
    const item = list[index]
    if (!item) fail()
    await waitForFront(front)
    deadline = performance.now() + 1200
    const check = () => {
      const now = scope()
      if (
        now.front !== front ||
        !sameRect(area, now.area) ||
        !visible().some((w) => w.id === item.id && w.pid === item.pid && sameRect(item.rect, w.rect))
      )
        fail()
    }
    check()
    const editor = hold(api.createApplication(front))
    const focus = () => attr(editor, 'AXFocusedUIElement') || fail()
    const active = focus()
    const app = hold(api.createApplication(item.pid))
    const win = unique((attr(app, 'AXWindows') || []).filter((w) => api.getWindowId(w) === item.id))
    const children = (r) => attr(r, 'AXChildren') || []
    const toolbar = unique(children(win).filter((c) => attr(c, 'AXRole') === 'AXToolbar'))
    const fields = []
    const visit = (parent, depth) => {
      for (const ref of children(parent)) {
        const role = attr(ref, 'AXRole')
        if (role === 'AXSearchField' || (role === 'AXTextField' && attr(ref, 'AXSubrole') === 'AXSearchField'))
          fields.push(ref)
        else if (['AXGroup', 'AXToolbarItem'].includes(role) && depth < 4) visit(ref, depth + 1)
      }
    }
    visit(toolbar, 0)
    const field = unique(fields)
    const p = attr(field, 'AXPosition'),
      s = attr(field, 'AXSize')
    if (
      !p ||
      !s ||
      !(s.width > 0 && s.height > 0) ||
      !inside({ ...p, ...s }, item.rect) ||
      attr(field, 'AXHidden') === true ||
      attr(field, 'AXEnabled') !== true ||
      attr(field, 'AXNumberOfCharacters') !== 0
    )
      fail()
    const verify = () => {
      if (
        !api.equal(focus(), active) ||
        !api.equal(attr(field, 'AXWindow') || fail(), win) ||
        api.getWindowId(win) !== item.id
      )
        fail()
      check()
    }
    verify()
    if (attr(field, 'AXNumberOfCharacters') !== 0 || !api.setSearchValue(field, query)) fail()
    try {
      verify()
      if (attr(field, 'AXNumberOfCharacters') !== query.length) fail()
    } catch {
      throw Error('已请求搜索但无法确认状态，请手动检查备忘录，不会重试')
    }
    return true
  } finally {
    for (const ref of held) api.release(ref)
    api.close()
  }
}
