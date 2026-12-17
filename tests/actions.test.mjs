import test from 'node:test'
import assert from 'node:assert/strict'
import { action, describe, extremeAction, needsReview, ocrTarget, parseResult, toPoint } from '../src/actions.mjs'

test('draw action validates point tuple structure before indexing', () => {
  assert.deepEqual(
    action({
      name: 'draw',
      points: [
        [0.4, 10.6],
        [500, 600],
      ],
      color: 'green',
      label: 'Route',
    }),
    {
      name: 'draw',
      points: [
        [0, 11],
        [500, 600],
      ],
      color: 'green',
      label: 'Route',
    },
  )

  for (const points of [
    [null, [100, 100]],
    [undefined, [100, 100]],
    [{ x: 10, y: 20 }, [100, 100]],
    [[100], [200, 200]],
    [
      [100, 200, 300],
      [200, 200],
    ],
    ['100,200', [200, 200]],
  ]) {
    assert.throws(() => action({ name: 'draw', points }), /动作格式无效/)
  }

  for (const raw of [
    JSON.stringify({ actions: [{ name: 'draw', points: [null, [10, 20]] }] }),
    JSON.stringify({ actions: [{ name: 'draw', points: [[10], [10, 20]] }] }),
  ]) {
    assert.throws(() => parseResult(raw), /动作格式无效/)
  }
})

test('scroll, mark, needsReview, describe and toPoint handle boundary values', () => {
  assert.throws(() => action({ name: 'scroll', dy: 0 }), /为零/)
  assert.deepEqual(action({ name: 'scroll', dy: -200 }), { name: 'scroll', dy: -200 })
  assert.deepEqual(action({ name: 'scroll', dy: 200, x: 500, y: 500 }), {
    name: 'scroll',
    dy: 200,
    x: 500,
    y: 500,
  })
  assert.deepEqual(action({ name: 'mark', x: 500, y: 500 }), {
    name: 'mark',
    x: 500,
    y: 500,
    width: 110,
    height: 100,
    shape: 'circle',
    color: 'blue',
  })
  assert.equal(needsReview({ name: 'click', x: 1, y: 1 }, { desktop: true, fastClicks: true }), false)
  assert.equal(
    needsReview({ name: 'click', x: 1, y: 1, review: 'Check' }, { desktop: true, fastClicks: true }),
    true,
  )
  assert.equal(needsReview({ name: 'type', text: 'hi' }, { desktop: true, fastClicks: true }), true)
  const delegated = { desktop: true, delegate: true }
  assert.equal(needsReview({ name: 'click', x: 1, y: 1 }, delegated), false)
  assert.equal(needsReview({ name: 'type', text: '会议纪要里写了付款' }, delegated), false)
  assert.equal(needsReview({ name: 'key', key: 'enter' }, delegated), false)
  assert.equal(needsReview({ name: 'drag', x: 1, y: 1, x2: 2, y2: 2 }, delegated), false)
  assert.equal(needsReview({ name: 'click', x: 1, y: 1, review: '确认' }, delegated), false)
  assert.equal(needsReview({ name: 'click', x: 1, y: 1, review: 'OCR · Sunset' }, delegated), false)
  assert.equal(needsReview({ name: 'click', x: 1, y: 1, review: 'Voice · 搜索' }, delegated), false)
  assert.equal(extremeAction({ name: 'click', review: 'OCR · Pay now' }), true)
  assert.equal(needsReview({ name: 'click', x: 1, y: 1, review: '确认付款' }, delegated), true)
  assert.equal(needsReview({ name: 'click', x: 1, y: 1, [ocrTarget]: '删除' }, delegated), true)
  assert.equal(needsReview({ name: 'click', x: 1, y: 1, review: 'Valen · Risk unknown' }, delegated), true)
  assert.equal(needsReview({ name: 'click', x: 1, y: 1, review: 'DeepSeek · 需确认' }, delegated), true)
  assert.equal(needsReview({ name: 'type', text: 'secret', review: '输入密码' }, delegated), true)
  assert.equal(describe({ name: 'scroll', dy: -100 }), '向上滚动')
  assert.deepEqual(toPoint({ x: 500, y: 500 }, { x: 100, y: 200, width: 1001, height: 501 }), {
    x: 600,
    y: 450,
  })
})
