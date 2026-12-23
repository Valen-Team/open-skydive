import test from 'node:test'
import assert from 'node:assert/strict'
import { localTag, guideLocalModel, localChoices, sampleToolbar } from '../desktop/local-guide.mjs'
import { localModelPost } from '../desktop/local-discovery.mjs'
const full = { ram: 12, disk: 30, vram: 7 }
const empty = { provider: 'ollama', models: [], status: 'empty' }
test('capacity shortlists prefer GPU fit, allow CPU, and reuse installed models on full disks', () => {
  assert.deepEqual(
    localChoices(empty, full).map((x) => x.tag),
    ['4b', '2b', '8b'],
  )
  assert.equal(localChoices(empty, { ...full, unified: true })[0].tag, '8b')
  assert.deepEqual(localChoices(empty, { ...full, ram: 3 }), [])
  assert.deepEqual(localChoices(empty, { ...full, disk: 2 }), [])
  assert.deepEqual(localChoices({ ...empty, status: 'unavailable' }, full), [])
  const list = localChoices({ ...empty, models: [{ id: 'qwen3-vl:latest' }] }, { ...full, disk: 0 })
  assert.equal(list[0].download, false)
  assert.equal(list[0].tag, '8b')
  const studio = localChoices(
    { ...empty, provider: 'lmstudio', models: [{ id: 'qwen/qwen3-vl-4b' }, { id: 'qwen3-vl:8b-cloud' }] },
    full,
  )
  assert.equal(studio.length, 1)
  assert.equal(studio[0].model, 'qwen/qwen3-vl-4b')
  assert.equal(studio[0].download, false)
})
test('toolbar fixture has one blue target, no screen capture', () => {
  const pixel = sampleToolbar({
    createFromBitmap: (data, { width }) => ({
      toDataURL: () => Array.from(data.subarray((112 * width + 240) * 4, (112 * width + 240) * 4 + 4)),
    }),
  })
  assert.deepEqual(pixel, [232, 100, 20, 255])
})
for (const reason of ['pull', 'resident', 'appeared', 'cancel', 'space', 'missing', 'wrong', 'aborted']) {
  test('local guide · ' + reason, async () => {
    const ac = new AbortController()
    let seen = 0,
      checked = 0,
      installed = reason === 'resident',
      confirmed = false
    const requests = []
    const run = () =>
      guideLocalModel('ollama', ac.signal, {
        capacity: () => (reason === 'space' && checked++ ? { ...full, disk: 0 } : full),
        inventory: async () => ({ models: installed ? [{ name: 'qwen3-vl:4b' }] : [] }),
        discover: async () => {
          if (++seen === 2 && reason === 'appeared') installed = true
          return { services: [{ ...empty, models: installed ? [{ id: 'qwen3-vl:4b' }] : [] }] }
        },
        choose: (_, choices) => {
          assert.equal(choices[0].tag, '4b')
          confirmed = true
          if (reason === 'aborted') ac.abort()
          return reason === 'cancel' ? -1 : 0
        },
        sample: () => 'fixture',
        post: async (provider, path, body) => {
          assert.ok(confirmed)
          assert.equal(provider, 'ollama')
          assert.equal(body.model, 'qwen3-vl:4b')
          requests.push(path)
          if (path === '/api/pull') {
            installed = reason !== 'missing'
            return { status: 'success' }
          }
          assert.equal(body.messages[0].content[1].image_url.url, 'fixture')
          return { choices: [{ message: { content: reason === 'wrong' ? '{"x":15,"y":2}' : '{"x":750,"y":700}' } }] }
        },
      })
    if (['space', 'missing', 'aborted'].includes(reason)) await assert.rejects(run())
    else if (reason === 'cancel') assert.equal(await run(), null)
    else assert.equal((await run()).ok, reason !== 'wrong')
    if (['cancel', 'aborted', 'space'].includes(reason)) assert.deepEqual(requests, [])
    else if (reason === 'missing') assert.deepEqual(requests, ['/api/pull'])
    else
      assert.deepEqual(
        requests,
        ['resident', 'appeared'].includes(reason) ? ['/v1/chat/completions'] : ['/api/pull', '/v1/chat/completions'],
      )
  })
}
test('unfiltered tag guard sees the 51st model and blocks renamed cloud aliases', () => {
  const models = Array.from({ length: 50 }, (_, i) => ({ name: 'other-' + i }))
  const name = 'qwen3-vl:4b'
  models.push({ name })
  assert.equal(localTag({ models }, name), true)
  models.at(-1).remote_model = 'outside'
  assert.throws(() => localTag({ models }, name))
  assert.throws(() => localTag({}, name))
})
test('local model requests cannot target arbitrary services or endpoints', () => {
  assert.throws(() => localModelPost('https://example.invalid', '/api/pull', {}))
  assert.throws(() => localModelPost('lmstudio', '/api/pull', {}))
  assert.throws(() => localModelPost('ollama', '/api/delete', {}))
})
