import { toPoint } from '../src/actions.mjs'

export function gridCells(path = '') {
  if (!/^[1-9]{0,4}$/.test(path)) throw Error('Use 1–9, up to four levels')
  let left = 0,
    top = 0,
    size = 1000
  for (const digit of path) {
    size /= 3
    left += ((digit - 1) % 3) * size
    top += Math.floor((digit - 1) / 3) * size
  }
  const center = { x: Math.round(left + size / 2), y: Math.round(top + size / 2) }
  const items = Array.from({ length: 9 }, (_, i) => ({
    number: i + 1,
    left: left + ((i % 3) * size) / 3,
    top: top + (Math.floor(i / 3) * size) / 3,
    size: size / 3,
  }))
  return { center, items }
}

export function parseGrid(text, active) {
  const value = text
    .toLowerCase()
    .replace(/[\s，,。.!！、]/gu, '')
    .replace(/[一二三四五六七八九]/g, (c) => String('一二三四五六七八九'.indexOf(c) + 1))
  if (/^(hidegrid|关闭网格|隐藏网格)$/.test(value)) return 'hide'
  if (/^(gridclick|点击网格|网格点击)$/.test(value)) return 'click'
  const match = value.match(/^(?:showgrid|grid|显示网格|网格)([1-9]*)$/)
  if (match) return match[1] || 'show'
  if (active && /^[1-9]+$/.test(value)) return value
  if (/^(?:showgrid|grid|显示网格|网格)/.test(value) || (active && /^\d+$/.test(value))) return 'invalid'
  return null
}

export function createGrid({ numbers, scope, capture, unchanged, mark, click, failed, interval = 1600 }) {
  let current
  function clear() {
    if (!current) return
    current.controller.abort()
    clearTimeout(current.timer)
    current = null
    mark({ name: 'clearControlNumbers' })
    mark({ name: 'pointer', state: 'clear' })
  }
  function report(grid, error) {
    if (current !== grid) return
    clear()
    failed(error.message)
  }
  function assertScope(grid) {
    const { owner, focus } = scope()
    if (!owner || owner !== grid.owner || !focus || focus !== grid.focus) throw Error('目标窗口已切换')
    owner.assertDisplay()
  }
  async function verify(grid, point, signal) {
    assertScope(grid)
    const fresh = await capture(signal)
    signal.throwIfAborted()
    assertScope(grid)
    if (!fresh || !unchanged(grid.before, fresh, point)) throw Error('画面已变化，请重新显示网格')
  }
  function monitor(grid) {
    const timer = grid.timer = setTimeout(async () => {
      if (current !== grid) return
      try {
        await verify(grid, gridCells(grid.path).center, grid.controller.signal)
        if (current === grid && grid.timer === timer && !grid.busy) monitor(grid)
      } catch (error) {
        report(grid, error)
      }
    }, interval)
    grid.timer.unref?.()
  }
  async function run(grid, cmd) {
    if (grid.busy) throw Error('网格正在更新，请重新定位')
    grid.busy = true
    clearTimeout(grid.timer)
    const { signal } = grid.controller
    const path = grid.path + (['show', 'click'].includes(cmd) ? '' : cmd)
    const { center, items } = gridCells(path)
    if (!grid.before) {
      assertScope(grid)
      grid.before = await capture(signal)
      signal.throwIfAborted()
      assertScope(grid)
      if (!grid.before) throw Error('无法核验画面')
    } else await verify(grid, center, signal)
    signal.throwIfAborted()
    if (cmd === 'click') {
      if (!path) throw Error('请先选择网格')
      const point = toPoint(center, grid.owner.area)
      const windowId = grid.windowId
      if (!windowId || grid.owner.driver.trialWindowAt(point, grid.focus) !== windowId) throw Error('无法确认目标窗口')
      const assertTarget = () => {
        assertScope(grid)
        if (grid.owner.driver.trialWindowAt(point, grid.focus) !== windowId) throw Error('目标窗口已变化')
      }
      clear()
      return click(center, { assertTarget, checkClick: (s) => verify(grid, center, s) })
    }
    grid.path = path
    grid.windowId = path && grid.owner.driver.trialWindowAt?.(toPoint(center,grid.owner.area),grid.focus)
    mark({ name: 'controlNumbers', mode: 'grid', items })
    if (path) mark({ name: 'pointer', state: 'aim', ...center })
    grid.busy = false
    monitor(grid)
  }
  return {
    clear,
    command(text) {
      const cmd = parseGrid(text, !!current)
      if (cmd === null) return null
      if (cmd === 'invalid') {
        clear()
        failed('请用 1 至 9 定位，另说“网格点击”')
        return true
      }
      if (cmd === 'hide' || cmd === 'show') clear()
      if (cmd === 'hide') return true
      if (!current) {
        if (cmd === 'click') {
          failed('请先显示网格')
          return true
        }
        numbers?.invalidate('cleared')
        current = { ...scope(), path: '', controller: new AbortController() }
      }
      const grid = current
      return run(grid, cmd).catch((error) => {
        if (cmd === 'click' && !current) failed(error.message)
        else report(grid, error)
      })
    },
  }
}
