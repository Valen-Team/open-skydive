import assert from 'node:assert/strict'
import test from 'node:test'
import { deskCanvasFeedback, deskCanvasOutside, deskCanvasRect, deskCanvasToScreen } from '../desktop/chat-vision.mjs'
import { action, actionAlias, isMetadataAction, parseResult } from '../src/actions.mjs'

const card = [
  { id: 'u1', name: '铅笔', role: 'Button', x: 100, y: 100, w: 40, h: 40 },
  { id: 'u2', name: '在画布上使用 铅笔 工具', role: 'Group', x: 500, y: 500, w: 800, h: 600 },
]

test('deskCanvasRect reads the Paint canvas box and keeps a small margin', () => {
  const r = deskCanvasRect(card)
  assert.equal(r.cx, 500)
  assert.equal(r.cy, 500)
  assert.equal(r.w, 800)
  assert.equal(r.h, 600)
  assert.equal(r.x1, 92)
  assert.equal(r.x2, 908)
  assert.equal(r.y1, 192)
  assert.equal(r.y2, 808)
  assert.equal(deskCanvasRect([{ name: 'Save', role: 'Button', x: 1, y: 1, w: 1, h: 1 }]), null)
  assert.equal(deskCanvasRect([]), null)
})

test('space:"canvas" maps canvas-local coordinates to whole-screenshot coordinates', () => {
  const r = deskCanvasRect(card)
  const stroke = deskCanvasToScreen({ name: 'drag', space: 'canvas', x: 0, y: 0, x2: 1000, y2: 1000 }, r)
  assert.deepEqual([stroke.x, stroke.y, stroke.x2, stroke.y2], [100, 200, 900, 800])
  assert.equal(stroke.space, undefined)
  const draw = deskCanvasToScreen({ name: 'draw', space: 'canvas', points: [[500, 500]] }, r)
  assert.deepEqual(draw.points, [[500, 500]])
})

test('deskCanvasOutside rejects any stroke point outside the drawing area', () => {
  const r = deskCanvasRect(card)
  assert.equal(deskCanvasOutside({ name: 'drag', x: 300, y: 300, x2: 600, y2: 600 }, r), null)
  assert.deepEqual(deskCanvasOutside({ name: 'drag', x: 300, y: 300, x2: 950, y2: 600 }, r), { x: 950, y: 600 })
  assert.deepEqual(deskCanvasOutside({ name: 'draw', points: [[500, 500], [50, 40]] }, r), { x: 50, y: 40 })
  assert.equal(deskCanvasOutside({ name: 'click', x: 5, y: 5 }, r), null)
  assert.match(deskCanvasFeedback(r, { x: 950, y: 500 }), /x 100\.\.900, y 200\.\.800/)
})

test('commentary note objects are ignored as metadata, even with text', () => {
  assert.equal(isMetadataAction({ name: 'note', text: 'drawing the head' }), true)
  assert.equal(isMetadataAction({ name: 'note', x: 10, y: 20, text: 'real click' }), false)
  assert.equal(isMetadataAction({ name: 'click', x: 10, y: 20 }), false)
  const parsed = parseResult('{"actions":[{"name":"note","text":"step 1"},{"name":"wait","ms":50}]}')
  assert.deepEqual(parsed.map((a) => a.name), ['wait'])
})

test('invented drawing verbs normalize to draw and undo/redo to key', () => {
  const ellipse = action({ name: 'ellipse', cx: 500, cy: 500, rx: 100, ry: 100 })
  assert.equal(ellipse.name, 'draw')
  assert.equal(ellipse.points.length, 25)
  const rect = action({ name: 'rectangle', x: 100, y: 100, x2: 300, y2: 200 })
  assert.deepEqual(rect.points, [[100, 100], [300, 100], [300, 200], [100, 200], [100, 100]])
  const line = action({ name: 'line', x: 10, y: 20, x2: 30, y2: 40 })
  assert.deepEqual(line.points, [[10, 20], [30, 40]])
  assert.equal(actionAlias({ name: 'undo' }).key, 'primary+z')
  assert.equal(actionAlias({ name: 'redo' }).key, 'primary+shift+z')
})
