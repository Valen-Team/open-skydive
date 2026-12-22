import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { decode, encode } from '../desktop/frame-delta-codec.mjs'
import { diffFrame } from '../desktop/frame-delta.mjs'
import { cropFrame } from '../desktop/ocr-region-delta.mjs'

const pillowAvailable = spawnSync('python3', ['-c', 'from PIL import Image'], { stdio: 'ignore', timeout: 5000 }).status === 0

test('optional local Pillow codec round-trips a generated RGBA frame and exact patches', { skip: !pillowAvailable }, async () => {
  const before = { width: 200, height: 160, pixels: Buffer.alloc(200 * 160 * 4, 255) }
  const after = { ...before, pixels: Buffer.from(before.pixels) }
  for (let y = 70; y < 75; y++) for (let x = 44; x < 51; x++) {
    after.pixels[(y * after.width + x) * 4] = 0
  }
  const signal = new AbortController().signal
  const first = await decode(encode(before), signal)
  const second = await decode(encode(after), signal)
  assert.deepEqual(first, before)
  assert.deepEqual(second, after)
  const decision = diffFrame(first, second, { tileSize: 32 })
  assert.equal(decision.kind, 'delta')
  const reconstructed = Buffer.from(first.pixels)
  for (const rect of decision.rects) {
    const patch = await decode(encode(cropFrame(second, rect)), signal)
    assert.equal(patch.width, rect.width)
    assert.equal(patch.height, rect.height)
    for (let y = 0; y < rect.height; y++) {
      patch.pixels.copy(reconstructed, ((rect.y + y) * first.width + rect.x) * 4,
        y * rect.width * 4, (y + 1) * rect.width * 4)
    }
  }
  assert.deepEqual(reconstructed, after.pixels)
})

test('invalid image is rejected, allowing the caller to use its legacy full result', { skip: !pillowAvailable }, async () => {
  await assert.rejects(decode('data:image/png;base64,AAAA', new AbortController().signal), /decode|pipe/i)
})
