import test from 'node:test'
import assert from 'node:assert/strict'
import { appBundles, frameFor, layoutCommand, windowLayout } from '../desktop/window-layout.mjs'
const area = { x: -1001, y: 0, width: 1001, height: 800 }
const workArea = { ...area, y: 24, height: 776 }
const scope = () => ({ area, workArea })

test('offline grammar only opens exact app directories from fixed roots', () => {
  assert.deepEqual(layoutCommand('右半屏 Safari'), { op: 'right', name: 'Safari' })
  assert.deepEqual(layoutCommand('/app open TextEdit'), { op: 'open', name: 'TextEdit' })
  for (const name of ['../App', 'file:app', '/tmp/X', '.hidden', 'X\\Y'])
    assert.equal(layoutCommand('/app open ' + name), null)
  assert.deepEqual(
    appBundles('TextEdit', (dir) =>
      dir === '/Applications'
        ? [
            { name: 'TextEdit.app', isDirectory: () => true },
            { name: 'TextEdit.app', isDirectory: () => false },
          ]
        : [],
    ),
    ['/Applications/TextEdit.app'],
  )
  assert.deepEqual(frameFor('left', workArea), { x: -1001, y: 24, width: 500, height: 776 })
  assert.deepEqual(frameFor('right', workArea), { x: -501, y: 24, width: 501, height: 776 })
})
function setup() {
  const ws = [1, 2].map((id) => ({
    pid: 80001,
    id,
    alpha: 1,
    layer: 0,
    rect: { x: -900 + id * 30, y: 60, width: 300, height: 260 },
  }))
  const env = { ws, writes: [], refs: [1, 2], released: [], activated: [] }
  const driver = { focusName: () => 'Editor', activate: (id) => env.activated.push(id) }
  const api = {
    onScreenWindows: () => ws.map((w) => ({ ...w })),
    createApplication: () => 12,
    setTimeout() {},
    close() {},
    copyAttribute: () => ({ refs: env.refs }),
    getWindowId: (ref) => ref % 10,
    equal: (a, b) => a === b,
    raiseWindow: () => true,
    setWindowGeometry(ref, kind, rect) {
      assert.ok(rect.x >= area.x && rect.x + rect.width <= area.x + area.width)
      assert.ok(rect.y >= area.y && rect.y + rect.height <= area.y + area.height)
      if (env.rejectMove && kind === 'position') return false
      ws[(ref % 10) - 1].rect = rect
      env.writes.push(ref)
      return true
    },
    release: (ref) => env.released.push(ref),
  }
  const layout = windowLayout(driver, api)
  env.run = (
    op,
    choose = async (labels) => {
      assert.equal(labels.length, 2)
      return 1
    },
  ) => layout.run({ op, name: 'Editor' }, scope, choose, inverse => { env.inverse = inverse })
  env.undo = () => layout.run(env.inverse, scope, async labels => {
    assert.equal(labels.length, 1)
    return 0
  })
  env.close = layout.close
  return env
}
test('undo restores the previous layout and rejects a moved or replaced window', async () => {
  const e = setup()
  await e.run('left')
  const left = { ...e.ws[1].rect }
  await e.run('right')
  await e.undo()
  assert.deepEqual(e.ws[1].rect, left)
  await e.run('maximize')
  const count = e.writes.length
  e.ws[1].rect.x += 12
  await assert.rejects(e.undo())
  e.ws[1].rect.x -= 12
  e.refs = [1, 12]
  await assert.rejects(e.undo())
  assert.equal(e.writes.length, count)
  e.close()
})
test('multiple windows require a choice, restore moves only that window back to its initial bounds', async () => {
  const e = setup()
  const original = structuredClone(e.ws)
  await e.run('switch')
  assert.equal(e.writes.length, 0)
  await e.run('left')
  assert.deepEqual(e.ws[1].rect, frameFor('left', workArea))
  await e.run('maximize')
  assert.deepEqual(e.ws[1].rect, workArea)
  await e.run('restore')
  assert.deepEqual(e.ws, original)
  assert.deepEqual(e.writes, [2, 2, 2, 2, 2])
  await assert.rejects(e.run('restore'))
  e.close()
})
test('cancellation, lost identity, stale bounds and recycled window ids fail closed', async () => {
  const e = setup()
  assert.equal(await e.run('left', async () => -1), false)
  await assert.rejects(
    e.run('left', async () => {
      e.ws[1].id = 5
      return 1
    }),
  )
  e.ws[1].id = 2
  await assert.rejects(
    e.run('left', async () => {
      e.ws[1].rect = { ...e.ws[1].rect, y: 70 }
      return 1
    }),
  )
  assert.deepEqual(e.writes, [])
  await e.run('left')
  e.refs = [1, 12]
  await assert.rejects(e.run('restore'))
  assert.deepEqual(e.writes, [2, 2])
  e.close()
})
test('closing while the picker is open cannot reactivate the app', async () => {
  const e = setup()
  assert.equal(
    await e.run('switch', async () => {
      e.close()
      return 0
    }),
    false,
  )
  assert.deepEqual(e.activated, [])
})

test('a refused move cannot expand a window across the display edge', async () => {
  const e = setup()
  e.ws[1].rect = { x: -300, y: 24, width: 300, height: 300 }
  e.rejectMove = true
  await assert.rejects(e.run('maximize'))
  assert.deepEqual(e.writes, [])
  e.close()
})
