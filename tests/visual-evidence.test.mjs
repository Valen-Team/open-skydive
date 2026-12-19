import test from 'node:test'
import assert from 'node:assert/strict'
import { visualEvidence, compareEvidence, inspectTarget, isTargetStable, selectionPanels, revalidateAction } from '../desktop/capture.mjs'

const click = { name: 'click', x: 500, y: 500 }
const unchanged = { changed: false, target: false, body: false, relevant: false }
const label = (x, y) => (x >= 77 && x <= 83 && y >= 48 && y <= 52 ? 16 : 240)

// Emulate Electron's opaque BGRA bitmap. No native desktop access or fixtures.
function screen(paint = label, width = 160, height = 100) {
  const bytes = Buffer.alloc(width * height * 4, 255)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = paint(x, y)
      const rgb = Array.isArray(pixel) ? pixel : [pixel, pixel, pixel]
      bytes.set(rgb, (y * width + x) * 4)
    }
  }
  return {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    toBitmap: () => bytes,
  }
}
const evidence = (...args) => visualEvidence({ createFromDataURL: () => screen(...args) }, 'data:image/jpeg,...')

test('a clock tick, banner or small unrelated animation cannot validate a click', () => {
  const before = evidence()
  const after = evidence((x, y) => (x < 38 && y < 30 ? 24 : label(x, y)))
  assert.deepEqual(compareEvidence(before, after, click), { ...unchanged, changed: true })
  assert.equal(inspectTarget(before, after, click), true)
  const same = evidence((x, y) => label(x, y) + 4)
  assert.deepEqual(compareEvidence(before, same, click), unchanged)
  assert.ok(inspectTarget(before, same, click))
})

test('local recolor or movement invalidate the original approval target', () => {
  const before = evidence()
  const after = evidence((x, y) => (label(x, y) === 16 ? [16, 16, 220] : 240))
  assert.deepEqual(compareEvidence(before, after, click), {
    changed: true,
    target: true,
    body: false,
    relevant: true,
  })
  assert.equal(inspectTarget(before, after, click), false)
  const shifted = evidence((x, y) => label(x + 1, y))
  assert.equal(inspectTarget(before, shifted, click), false)
  assert.equal(compareEvidence(before, after, click, { targetFraction: 0.9 }).relevant, false)
})

test('a large content transition can justify reinspection away from the click', () => {
  const before = evidence()
  const after = evidence((x, y) => (x > 22 && x < 130 && y > 14 && y < 66 ? 130 : label(x, y)))
  const corner = { ...click, x: 50, y: 40 }
  assert.deepEqual(compareEvidence(before, after, corner), {
    changed: true,
    target: false,
    body: true,
    relevant: true,
  })
  assert.equal(compareEvidence(before, after, corner, { bodyFraction: 0.9 }).body, false)
})

test('an expanding panel mask does not count as content or a stable approval target', () => {
  const before = evidence()
  const masked = evidence((x, y) => (y < 68 ? [238, 233, 229] : label(x, y)))
  assert.deepEqual(compareEvidence(before, masked, click), unchanged)
  assert.deepEqual(compareEvidence(masked, before, click), unchanged)
  assert.equal(inspectTarget(before, masked, click), false)
  assert.equal(inspectTarget(masked, masked, click), false)
})

test('isolated panel-colour pixels on a JPEG button label do not hide a stable target', () => {
  // The six-button desktop fixture uses #edf5ff with #142742 text. After
  // downsampling, pixels along the glyph edges can match the mask exactly.
  const button = (x, y, grey = [239, 233, 228]) => {
    if ((y === 47 && x >= 78 && x <= 81) || (x === 84 && y === 51)) return grey
    return label(x, y) === 16 ? [66, 39, 20] : [255, 245, 237]
  }
  const before = evidence(button)
  const reencoded = evidence((x, y) => button(x, y, [246, 238, 232]))
  assert.ok(inspectTarget(before, before, click))
  assert.ok(inspectTarget(before, reencoded, click))
  assert.deepEqual(compareEvidence(before, reencoded, click), unchanged)
  const moved = evidence((x, y) => button(x + 1, y))
  assert.equal(inspectTarget(before, moved, click), false)

  // The rest of the label remains textured, but this solid patch overlaps it.
  const covered = evidence((x, y) =>
    x >= 82 && x <= 84 && y >= 49 && y <= 51 ? [238, 233, 229] : button(x, y),
  )
  assert.equal(inspectTarget(before, covered, click), false)
  assert.equal(inspectTarget(covered, covered, click), false)
})

test('no approval from blank space, a straight divider, invalid coordinates, or untrusted images', () => {
  const before = evidence()
  const blank = evidence(() => 128)
  const divider = evidence((x) => (x < 80 ? 0 : 255))
  for (const sample of [blank, divider]) assert.equal(inspectTarget(sample, sample, click), false)
  for (const x of [NaN, null, undefined, -1, 1001])
    assert.equal(inspectTarget(before, before, { x, y: 500 }), false)
  const corrupt = visualEvidence(
    {
      createFromDataURL() {
        throw Error()
      },
    },
    'broken',
  )
  assert.equal(corrupt, null)
  const differentSize = visualEvidence({ createFromDataURL: () => screen(label, 159) }, 'other')
  for (const sample of [differentSize, { ...before }, corrupt]) {
    assert.equal(inspectTarget(before, sample, click), false)
    assert.deepEqual(compareEvidence(before, sample, click), unchanged)
  }
})

test('large frames are reduced once and private descriptors cannot enter serialized task data', () => {
  const large = {
    isEmpty: () => false,
    getSize: () => ({ width: 1440, height: 960 }),
    resize(options) {
      assert.deepEqual(options, { width: 768, height: 512, quality: 'good' })
      return screen(label, options.width, options.height)
    },
  }
  const sample = visualEvidence({ createFromDataURL: () => large }, 'image')
  assert.deepEqual(JSON.parse(JSON.stringify(sample)), {
    width: 768,
    height: 512,
    sourceWidth: 1440,
    sourceHeight: 960,
  })
})

test('a faint tab outline together with changed rows permits reinspection but never standalone success', () => {
  const before = evidence()
  const frame = (rows, outline) =>
    evidence((x, y) => {
      if (rows && (y === 22 || y === 34) && x >= 35 && x <= 108) return 80
      if (outline && y === 47 && x >= 73 && x <= 87) return 216
      return label(x, y)
    })
  for (const [rows, outline] of [
    [true, true],
    [true, false],
    [false, true],
  ]) {
    const next = frame(rows, outline)
    assert.equal(compareEvidence(before, next, click).relevant, false)
    const change = compareEvidence(before, next, click, { allowListUpdate: true })
    assert.equal(change.relevant, rows && outline)
    assert.equal(change.target, false)
    assert.equal(change.body, false)
  }
})

test('selection comparison crops the same region, bounds it and stacks before above after', () => {
  const bounds = []
  const images = {
    createFromDataURL: (key) => ({
      isEmpty: () => false,
      getSize: () => ({ width: key === 'moved' ? 999 : 1000, height: 640 }),
      crop(rect) {
        bounds.push(rect)
        return { toBitmap: () => Buffer.alloc(rect.width * rect.height * 4, key === 'before' ? 1 : 2) }
      },
    }),
    createFromBitmap: (buffer, size) => ({ toDataURL: () => ({ buffer, size }) }),
  }
  const result = selectionPanels(images, 'before', 'after', { x: 998, y: 20 })
  assert.deepEqual(bounds, Array(2).fill({ x: 280, y: 0, width: 720, height: 320 }))
  assert.deepEqual(result.size, { width: 720, height: 640 })
  assert.equal(result.buffer[720 * 320 * 4 - 1], 1)
  assert.equal(result.buffer[720 * 320 * 4], 2)
  assert.equal(selectionPanels(images, 'before', 'moved', click), undefined)
  assert.equal(selectionPanels(images, null, 'after', click), undefined)
  assert.equal(selectionPanels(images, 'before', 'after', { x: NaN, y: 1 }), undefined)
})

const modal = evidence((x, y) => (x > 22 && x < 129 && y > 9 && y < 43 ? 135 : label(x, y)))
const covered = evidence((x, y) => (x > 70 && x < 90 && y > 39 && y < 58 ? 128 : label(x, y)))

function reviewAction({ frames, review = () => assert.fail('Unexpected model review'), action = click, ...options }) {
  return revalidateAction({
    planned: { evidence: evidence() },
    action,
    capture: async () => {
      assert.ok(frames.length, 'Unexpected additional capture')
      return { evidence: frames.shift() }
    },
    review,
    signal: new AbortController().signal,
    verifyTarget: action.name === 'click',
    ...options,
  })
}

test('before dispatch an obstructed click is rejected locally and an isolated corner update needs no review', async () => {
  const corner = evidence((x, y) => (x < 24 && y < 20 ? 95 : label(x, y)))
  assert.equal(await reviewAction({ frames: [covered] }), false)
  assert.equal(await reviewAction({ frames: [corner] }), true)
})

test('a remote dialog requires a fresh decision, and only keep with a stable screen can release a click', async () => {
  for (const verdict of ['unknown', 'replan', 'keep']) {
    const frames = verdict === 'keep' ? [modal, modal] : [modal]
    const result = await reviewAction({
      frames,
      review: async (current) => {
        assert.equal(current.evidence, modal)
        return verdict
      },
    })
    assert.equal(result, verdict === 'keep')
    assert.equal(frames.length, 0)
  }
  assert.equal(await reviewAction({ frames: [modal, covered], review: async () => 'keep' }), false)
})

test('a resized frame cannot release keyboard input, including when it arrives after keep', async () => {
  const resized = evidence(label, 140)
  const action = { name: 'key', key: 'Enter' }
  assert.equal(await reviewAction({ action, frames: [resized] }), false)
  assert.equal(await reviewAction({ action, frames: [modal, resized], review: async () => 'keep' }), false)
  assert.equal(await reviewAction({ action, frames: [modal, null], review: async () => 'keep' }), false)
})

test('cancellation invalidates a late keep vote before the next capture', async () => {
  const controller = new AbortController()
  const pending = reviewAction({
    frames: [modal],
    signal: controller.signal,
    review: async () => {
      controller.abort(Error('focus changed'))
      return 'keep'
    },
  })
  await assert.rejects(pending, /focus changed/)
})

test('a transient approval overlay can settle but cannot earn a retry after review', async () => {
  const clean = evidence()
  const pauses = []
  const frames = [covered, clean]
  assert.equal(await reviewAction({
    settle: [40, 115, 160],
    capture: async (ms) => {
      pauses.push(ms)
      return { evidence: frames.shift() }
    },
  }), true)
  assert.deepEqual(pauses, [40, 115])
  const changed = [modal, covered, clean]
  assert.equal(await reviewAction({ frames: changed, settle: [40, 115, 160], review: async () => 'keep' }), false)
  assert.equal(changed.length, 1)
})

test('isTargetStable allows unchanged uniform input regions while rejecting masks, popups and shifted text', () => {
  const blank = evidence(() => 248)
  const sameBlank = evidence(() => 248)
  const caret = evidence((x, y) => (x === 80 && y >= 49 && y <= 51 ? 30 : 248))
  const popup = evidence((x, y) => (x >= 77 && x <= 83 && y >= 48 && y <= 52 ? 40 : 248))
  const panelMask = evidence(() => [239, 233, 228])
  assert.equal(inspectTarget(blank, sameBlank, click), false)
  assert.equal(isTargetStable(blank, sameBlank, click), true)
  assert.equal(isTargetStable(blank, caret, click), true)
  assert.equal(isTargetStable(blank, popup, click), false)
  assert.equal(isTargetStable(blank, panelMask, click), false)
  assert.equal(isTargetStable(panelMask, blank, click), false)
  assert.equal(isTargetStable(blank, sameBlank, click, { allowUniform: false }), false)
  // Textured targets still require strict inspectTarget stability.
  const textured = evidence()
  const shifted = evidence((x, y) => label(x + 1, y))
  assert.equal(isTargetStable(textured, textured, click), true)
  assert.equal(isTargetStable(textured, shifted, click), false)
})

test('inspectTarget with tolerateCaret allows a blinking text caret in a full-size field while rejecting shifts, popups and masks', () => {
  // Full-resolution visualEvidence frame (768x512 -> targetArea 41x41 around center (384,256)).
  const field = (x, y) => {
    const border = (y === 246 || y === 266) && x >= 364 && x <= 404
    const placeholder = y >= 253 && y <= 259 && x >= 372 && x <= 394 && (x + y) % 3 === 0
    return border || placeholder ? 40 : 248
  }
  const before = evidence(field, 768, 512)
  const caret = evidence((x, y) => (x === 370 && y >= 251 && y <= 259 ? 20 : field(x, y)), 768, 512)
  const shifted = evidence((x, y) => field(x + 1, y), 768, 512)
  const popup = evidence((x, y) => (x >= 378 && x <= 392 && y >= 250 && y <= 262 ? 60 : field(x, y)), 768, 512)
  const maskedPatch = evidence(
    (x, y) => (x >= 398 && x <= 404 && y >= 246 && y <= 254 ? [239, 233, 228] : field(x, y)),
    768,
    512,
  )

  assert.equal(inspectTarget(before, before, click), true)
  assert.equal(inspectTarget(before, caret, click), false)
  assert.equal(inspectTarget(before, caret, click, { tolerateCaret: true }), true)
  assert.equal(inspectTarget(caret, before, click, { tolerateCaret: true }), true)
  assert.equal(isTargetStable(before, caret, click), false)
  const movedCaret = evidence((x, y) => (x === 371 && y >= 251 && y <= 259 ? 20 : field(x, y)), 768, 512)
  const indicator = evidence((x, y) => (x >= 380 && x < 383 && y >= 260 && y < 263 ? 16 : field(x, y)), 768, 512)
  const dot = evidence((x, y) => (x === 380 && y === 261 ? 16 : field(x, y)), 768, 512)
  assert.equal(inspectTarget(caret, movedCaret, click, { tolerateCaret: true }), false)
  assert.equal(inspectTarget(before, indicator, click, { tolerateCaret: true }), false)
  assert.equal(inspectTarget(before, dot, click, { tolerateCaret: true }), false)
  // Downsampling a caret can leave a faint, incomplete adjacent column.
  const softened = evidence((x, y) => {
    if (x === 370 && y >= 251 && y <= 261) return 168
    if (x === 369 && y >= 251 && y <= 260) return 216
    return field(x, y)
  }, 768, 512)
  const broken = evidence((x, y) => (x === 370 && y >= 251 && y <= 261 && y !== 255 ? 20 : field(x, y)), 768, 512)
  assert.equal(inspectTarget(before, softened, click, { tolerateCaret: true }), true)
  assert.equal(inspectTarget(before, broken, click, { tolerateCaret: true }), false)
  assert.equal(inspectTarget(before, shifted, click, { tolerateCaret: true }), false)
  assert.equal(inspectTarget(before, popup, click, { tolerateCaret: true }), false)
  assert.equal(inspectTarget(before, maskedPatch, click, { tolerateCaret: true }), false)
})
