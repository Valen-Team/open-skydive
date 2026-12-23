import test from 'node:test'
import assert from 'node:assert/strict'
import { searchNotes } from '../desktop/notes-search.mjs'

function fixture(reason) {
  const front = process.pid + 501,
    notes = front + 1
  const rect = { x: 10, y: 20, width: 800, height: 500 }
  let writes = [],
    refs = 0,
    focus = 0,
    windows = 0
  const tree = {
    [front]: {},
    [notes]: { AXWindows: ['w'] },
    w: { AXChildren: ['toolbar', 'note'] },
    note: { AXRole: 'AXTextArea' },
    toolbar: { AXRole: 'AXToolbar', AXChildren: reason === 'duplicate' ? ['q', 'q'] : ['q'] },
    q: {
      AXRole: 'AXTextField',
      AXSubrole: reason === 'secure' ? 'AXSecureTextField' : 'AXSearchField',
      AXPosition: { kind: 'point', x: 200, y: 40 },
      AXSize: { kind: 'size', width: 100, height: 20 },
      AXEnabled: true,
      AXWindow: 'w',
    },
  }
  const api = {
    isTrusted: () => true,
    setTimeout() {},
    getWindowId: () => 321,
    bundleIdForPid: (pid, requiredPath) => {
      const actual = reason === 'copy' || (reason === 'replaced' && windows >= 3)
        ? '/tmp/Notes.app/Contents/MacOS/Notes' : '/System/Applications/Notes.app/Contents/MacOS/Notes'
      if (requiredPath && requiredPath !== actual) return ''
      return reason === 'impostor' ? 'other' : 'com.apple.Notes'
    },
    onScreenWindows: () =>
      ++windows >= 3 && reason === 'closed' ? [] : [{ pid: notes, id: 321, layer: 0, alpha: 1, rect }],
    createApplication(pid) {
      refs++
      return pid
    },
    copyAttribute(ref, k) {
      assert.notEqual(k, 'AXValue')
      if (k === 'AXFocusedUIElement') {
        refs++
        return { ref: reason === 'changed' && focus++ ? 'different' : 'editor' }
      }
      if (k === 'AXNumberOfCharacters')
        return { value: reason === 'nonempty' ? 1 : reason === 'ignored' ? 0 : writes[0]?.[1].length || 0 }
      const v = tree[ref][k]
      if (k === 'AXWindow') {
        refs++
        return { ref: v }
      }
      if (Array.isArray(v)) {
        refs += v.length
        return { refs: v }
      }
      return v?.kind ? v : { value: v }
    },
    equal: (a, b) => a === b,
    release() {
      refs--
    },
    close() {
      assert.equal(refs, 0)
    },
    setSearchValue(r, q) {
      writes.push([r, q])
      return true
    },
  }
  const options = {
    scope: () => ({ front, area: rect }),
    choose: (labels) => {
      assert.match(labels[0], /Notes #321/)
      return reason === 'cancel' ? -1 : 0
    },
    waitForFront: (id) => assert.equal(id, front),
  }
  return { run: () => searchNotes('order 42', options, api), writes }
}
for (const reason of ['ok', 'cancel', 'nonempty', 'secure', 'duplicate', 'closed', 'impostor', 'copy', 'replaced', 'changed', 'ignored'])
  test('Notes only · ' + reason, async () => {
    const f = fixture(reason)
    if (['ok', 'cancel'].includes(reason)) assert.equal(await f.run(), reason === 'ok')
    else await assert.rejects(f.run(), /备忘录/)
    assert.deepEqual(f.writes, ['ok', 'ignored'].includes(reason) ? [['q', 'order 42']] : [])
  })
