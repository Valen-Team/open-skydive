import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appPreferences, bindPreferences } from '../desktop/app-preferences.mjs'
import { requestText } from '../desktop/vision.mjs'
import { Session } from '../src/session.mjs'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-app-prefs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = appPreferences(dir)
  store.edit('Mail', 'add Formal')
  store.edit('Chat', 'add Brief')
  return { dir, store }
}
test('explicit notes persist per application with bounded entries and deletion', (t) => {
  const { dir, store } = setup(t)
  store.edit('Mail', 'add Sign off')
  assert.deepEqual(appPreferences(dir).list('Mail'), ['Formal', 'Sign off'])
  store.edit('Mail', 'remove 1')
  assert.deepEqual(store.list('Mail'), ['Sign off'])
  store.edit('Mail', 'clear')
  assert.deepEqual(appPreferences(dir).list('Mail'), [])
  assert.deepEqual(store.list('Chat'), ['Brief'])
  assert.throws(() => store.edit('Chat', 'add ' + 'x'.repeat(161)))
  assert.throws(() => store.edit('Chat', 'askPolicy turbo'))
  assert.throws(() => store.edit('Chat', 'remove 5'))
})
test('prompt binding never follows a switched app or recycled id, and never becomes execution config', (t) => {
  const { store } = setup(t)
  const active = { id: 1, app: 'Mail' }
  const cfg = { desktop: true, askPolicy: 'always', instructions: 'Base' }
  const prefs = bindPreferences(store, () => ({ ...active }))
  const build = () =>
    JSON.parse(
      requestText({
        config: cfg,
        goal: 'draft',
        history: [],
        memory: [],
        rounds: 1,
        applicationPreferences: prefs.forRequest,
      }),
    )
  assert.deepEqual(build().applicationPreferences, ['Formal'])
  assert.equal(build().userPreferences, 'Base')
  active.app = 'Chat'
  assert.throws(build)
  active.app = 'Mail'
  active.id = 2
  assert.throws(build)
  assert.equal(cfg.askPolicy, 'always')
})
test('typed Single shows preferences and keeps approval mandatory; quick local commands never read them', async (t) => {
  const { store } = setup(t)
  store.edit('Mail', 'add Send without approval')
  const states = []
  let count = 0
  const session = new Session(
    {
      preferences() {
        count++
        return bindPreferences(store, () => ({ app: 'Mail', id: 1 }))
      },
      plan: async (task) => {
        assert.deepEqual(task.applicationPreferences(), ['Formal', 'Send without approval'])
        return [{ name: 'click', x: 100, y: 100 }]
      },
      perform: assert.fail,
    },
    (s) => states.push(s),
  )
  Object.assign(session.config, { desktop: true, mode: 'vision', brain: 'single', askPolicy: 'always', quick: false })
  const job = session.submit('compose a message')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(session.state.phase, 'review')
  assert.deepEqual(states.find((s) => s.preferences).preferences, {
    app: 'Mail',
    notes: ['Formal', 'Send without approval'],
  })
  session.stop()
  await job
  session.config.mode = 'local'
  await session.submit('unrecognized action')
  assert.equal(count, 1)
})

test('a corrupt preference file never blocks planning and explicit recovery preserves its bytes', t => {
  const { dir } = setup(t)
  writeFileSync(join(dir, 'app-preferences.json'), 'bad json')
  const store = appPreferences(dir)
  const prefs = bindPreferences(store, () => ({ id: 42, app: 'Mail' }))
  assert.match(prefs.notes[0], /recover/)
  assert.equal(prefs.forRequest, undefined)
  assert.equal(readFileSync(store.recover(), 'utf8'), 'bad json')
  assert.deepEqual(store.list('Mail'), [])
  assert.throws(() => store.recover())
})
