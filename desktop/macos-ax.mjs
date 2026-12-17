import { createRequire } from 'node:module'
import { inspectTarget } from './capture.mjs'

export const MAX_AX_CONTROLS = 64
export const MAX_AX_NODES = 280
export const MAX_AX_DEPTH = 12

const INTERACTIVE_ROLES = new Set([
  'AXButton',
  'AXCheckBox',
  'AXRadioButton',
  'AXTextField',
  'AXTextArea',
  'AXSearchField',
  'AXPopUpButton',
  'AXComboBox',
  'AXMenuButton',
  'AXMenuItem',
  'AXTab',
  'AXTabButton',
  'AXLink',
  'AXSlider',
  'AXSwitch',
  'AXDisclosureTriangle',
  'AXIncrementor',
])

const CONTAINER_ROLES = new Set([
  'AXApplication',
  'AXWindow',
  'AXSheet',
  'AXDialog',
  'AXGroup',
  'AXSplitGroup',
  'AXTabGroup',
  'AXToolbar',
  'AXPopover',
  'AXScrollArea',
  'AXDrawer',
  'AXSection',
  'AXLandmarkMain',
  'AXLandmarkRegion',
  'AXWebArea',
  'AXList',
  'AXOutline',
  'AXTable',
])

const PANEL_ROLES = new Set([
  'AXWindow',
  'AXSheet',
  'AXDialog',
  'AXGroup',
  'AXSplitGroup',
  'AXTabGroup',
  'AXToolbar',
  'AXPopover',
  'AXDrawer',
  'AXSection',
  'AXLandmarkMain',
  'AXLandmarkRegion',
])

const CLICK_ACTIONS = new Set(['click', 'doubleClick', 'rightClick'])
const IGNORE_AX_LABELS = new Set(['', 'group', 'scroll area', 'web area', 'panel'])

function cleanText(value, limit = 80) {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
}

function normText(value) {
  return cleanText(value, 160).toLowerCase()
}

function validBounds(b) {
  return (
    !!b &&
    Number.isFinite(b.x) &&
    Number.isFinite(b.y) &&
    Number.isFinite(b.width) &&
    Number.isFinite(b.height) &&
    b.width > 0 &&
    b.height > 0
  )
}

function intersectRect(a, b) {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (right <= left || bottom <= top) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function pointInRect(x, y, rect) {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
}

function coveredByPanel(bounds, panel) {
  if (!validBounds(panel)) return false
  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  if (pointInRect(cx, cy, panel)) return true
  const overlap = intersectRect(bounds, panel)
  if (!overlap) return false
  return overlap.width * overlap.height >= bounds.width * bounds.height * 0.65
}

function isInteractive(node) {
  if (!node || typeof node !== 'object') return false
  if (INTERACTIVE_ROLES.has(node.role)) return true
  if (CONTAINER_ROLES.has(node.role)) return false
  if (Array.isArray(node.actions) && node.actions.includes('AXPress')) return true
  return false
}

function nodeLabel(node) {
  for (const field of [node.title, node.label, node.name, node.description]) {
    const cleaned = cleanText(field)
    if (cleaned) return cleaned
  }
  if (typeof node.value === 'string') return cleanText(node.value)
  return ''
}

function panelHeading(node) {
  if (!PANEL_ROLES.has(node.role)) return ''
  for (const field of [node.title, node.label, node.name, node.description]) {
    const cleaned = cleanText(field)
    if (cleaned && !IGNORE_AX_LABELS.has(cleaned.toLowerCase())) return cleaned
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children.slice(0, 4)) {
      if (child?.role === 'AXHeading' || child?.role === 'AXStaticText') {
        const cleaned = nodeLabel(child)
        if (cleaned) return cleaned
      }
    }
  }
  return ''
}

function toNormalizedControl(node, panelName, area) {
  if (!validBounds(node.bounds) || !validBounds(area)) return null
  if (node.visible === false || node.hidden === true) return null
  const clipped = intersectRect(node.bounds, area)
  if (!clipped) return null
  const cx = node.bounds.x + node.bounds.width / 2
  const cy = node.bounds.y + node.bounds.height / 2
  if (!pointInRect(cx, cy, area)) return null

  const toX = (px) => Math.max(0, Math.min(1000, Math.round(((px - area.x) * 1000) / area.width)))
  const toY = (py) => Math.max(0, Math.min(1000, Math.round(((py - area.y) * 1000) / area.height)))

  const left = toX(clipped.x)
  const top = toY(clipped.y)
  const right = toX(clipped.x + clipped.width)
  const bottom = toY(clipped.y + clipped.height)
  const width = Math.max(1, right - left)
  const height = Math.max(1, bottom - top)
  const name = nodeLabel(node)
  const role = cleanText(node.role || 'AXUnknown', 40)

  const control = {
    name,
    role,
    enabled: node.enabled !== false,
    ...(panelName && { panel: panelName }),
    ...(typeof node.focused === 'boolean' && { focused: node.focused }),
    ...(typeof node.selected === 'boolean' && { selected: node.selected }),
    ...(typeof node.checked === 'boolean' && { checked: node.checked }),
    x: toX(cx),
    y: toY(cy),
    width,
    height,
    bounds: { left, top, right, bottom },
  }
  if (typeof node.value === 'string' && cleanText(node.value) && cleanText(node.value) !== name) {
    control.value = cleanText(node.value)
  }
  return control
}

// Collect interactive controls inside the shared working area while preserving
// enclosing panel labels and excluding Open Skydive's own panel overlay.
export function collectAxControls(
  root,
  {
    area,
    panel = null,
    maxControls = MAX_AX_CONTROLS,
    maxNodes = MAX_AX_NODES,
    maxDepth = MAX_AX_DEPTH,
  } = {},
) {
  if (!root || !validBounds(area)) return []
  const controls = []
  const queue = [{ node: root, depth: 0, panelName: '' }]
  let visited = 0

  while (queue.length && visited < maxNodes && controls.length < maxControls) {
    const { node, depth, panelName } = queue.shift()
    if (!node || typeof node !== 'object') continue
    visited++
    if (node.visible === false || node.hidden === true) continue

    const heading = panelHeading(node)
    const nextPanel = heading || panelName

    if (isInteractive(node) && validBounds(node.bounds) && !coveredByPanel(node.bounds, panel)) {
      const control = toNormalizedControl(node, panelName, area)
      if (control && (control.name || control.role !== 'AXUnknown')) controls.push(control)
    }

    if (depth >= maxDepth || !Array.isArray(node.children)) continue
    for (const child of node.children) {
      if (queue.length + visited >= maxNodes) break
      queue.push({ node: child, depth: depth + 1, panelName: nextPanel })
    }
  }
  return controls
}

function controlContains(control, x, y, pad = 4) {
  const b = control?.bounds
  if (!b) return false
  return x >= b.left - pad && x <= b.right + pad && y >= b.top - pad && y <= b.bottom + pad
}

function controlArea(control) {
  const b = control?.bounds
  if (!b) return Infinity
  return Math.max(1, (b.right - b.left) * (b.bottom - b.top))
}

export function controlAtPoint(controls, x, y) {
  if (!Array.isArray(controls) || !Number.isFinite(x) || !Number.isFinite(y)) return null
  const hits = controls.filter((c) => controlContains(c, x, y, 4))
  if (!hits.length) return null
  hits.sort((a, b) => controlArea(a) - controlArea(b))
  return hits[0]
}

export function resolveAxTarget(controls, { label, panel, x, y } = {}) {
  if (!Array.isArray(controls) || !controls.length) return { ok: false, reason: 'empty' }

  if (typeof label === 'string' && cleanText(label)) {
    const wanted = normText(label)
    const byLabel = controls.filter((c) => normText(c.name) === wanted)
    if (!byLabel.length) return { ok: false, reason: 'not_found' }

    const panelQuery = typeof panel === 'string' ? normText(panel) : ''
    const scoped = panelQuery
      ? byLabel.filter((c) => {
          const cp = normText(c.panel)
          return cp && (cp === panelQuery || cp.includes(panelQuery) || panelQuery.includes(cp))
        })
      : byLabel

    if (!scoped.length) return { ok: false, reason: 'not_found' }
    const enabled = scoped.filter((c) => c.enabled !== false)
    if (!enabled.length) return { ok: false, reason: 'disabled', control: scoped[0] }
    if (enabled.length > 1) return { ok: false, reason: 'ambiguous', candidates: enabled }
    return { ok: true, control: enabled[0] }
  }

  if (Number.isFinite(x) && Number.isFinite(y)) {
    const hit = controlAtPoint(controls, x, y)
    if (!hit) return { ok: false, reason: 'not_found' }
    if (hit.enabled === false) return { ok: false, reason: 'disabled', control: hit }
    return { ok: true, control: hit }
  }

  return { ok: false, reason: 'not_found' }
}

function ocrBoxesAt(ocrLabels, x, y, bounds) {
  if (!Array.isArray(ocrLabels) || !ocrLabels.length) return []
  return ocrLabels.filter((box) => {
    if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y)) return false
    const halfW = Math.max(8, (box.width || 0) / 2 + 4)
    const halfH = Math.max(8, (box.height || 0) / 2 + 4)
    if (Math.abs(x - box.x) <= halfW && Math.abs(y - box.y) <= halfH) return true
    if (!bounds) return false
    const bLeft = box.x - (box.width || 0) / 2
    const bRight = box.x + (box.width || 0) / 2
    const bTop = box.y - (box.height || 0) / 2
    const bBottom = box.y + (box.height || 0) / 2
    return bRight >= bounds.left && bLeft <= bounds.right && bBottom >= bounds.top && bTop <= bounds.bottom
  })
}

function labelsCompatible(axName, ocrTexts) {
  const ax = normText(axName)
  if (!ax) return true
  const combined = normText(ocrTexts.join(' '))
  if (!combined) return true
  if (ax === combined || ax.includes(combined) || combined.includes(ax)) return true
  const axTokens = new Set(ax.split(/[\s·\-_/]+/).filter((t) => t.length >= 2))
  const ocrTokens = combined.split(/[\s·\-_/]+/).filter((t) => t.length >= 2)
  if (axTokens.size && ocrTokens.some((t) => axTokens.has(t))) return true
  return false
}

// Verify that an interactive action agrees with the AX tree and visible screen.
// Empty AX trees (e.g. a canvas with no accessible controls) fall back cleanly to vision.
export function verifyAxAgreement({ action, axControls, ocrLabels, evidence, inspect = inspectTarget } = {}) {
  if (!Array.isArray(axControls) || !axControls.length) {
    return { ok: true, mode: 'vision-fallback' }
  }
  if (!action || !CLICK_ACTIONS.has(action.name)) {
    return { ok: true }
  }
  if (!Number.isFinite(action.x) || !Number.isFinite(action.y)) {
    return { ok: true }
  }

  const control = controlAtPoint(axControls, action.x, action.y)
  if (control && control.enabled === false) {
    const label = control.name || control.role || '目标控件'
    return {
      ok: false,
      reason: 'disabled',
      control,
      message: `目标控件“${label}”当前已禁用，已暂停操作`,
    }
  }

  if (control?.name && Array.isArray(ocrLabels) && ocrLabels.length) {
    const boxes = ocrBoxesAt(ocrLabels, action.x, action.y, control.bounds)
    const texts = boxes.map((b) => cleanText(b.text)).filter(Boolean)
    if (texts.length && !labelsCompatible(control.name, texts)) {
      return {
        ok: false,
        reason: 'disagreement',
        control,
        ocrText: texts.join(' '),
        message: `无障碍树（${control.name}）与屏幕文字（${texts.join(' ')}）不一致，已暂停核对`,
      }
    }
  }

  if (control && evidence && !inspect(evidence, evidence, action)) {
    return {
      ok: false,
      reason: 'disagreement',
      control,
      message: '无障碍树与屏幕画面不一致，已暂停核对',
    }
  }

  return { ok: true, ...(control && { control }) }
}

export function assertAxAgreement(options) {
  const verdict = verifyAxAgreement(options)
  if (!verdict.ok) throw Error(verdict.message)
  return verdict
}

const kCFStringEncodingUTF8 = 0x08000100
const kAXValueTypeCGPoint = 1
const kAXValueTypeCGSize = 2

function macAxApi() {
  const koffi = createRequire(import.meta.url)('koffi')
  const ax = koffi.load('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')
  const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')

  const CGPoint = koffi.struct('CGPoint', { x: 'double', y: 'double' })
  const CGSize = koffi.struct('CGSize', { width: 'double', height: 'double' })

  const createApp = ax.func('void *AXUIElementCreateApplication(int pid)')
  const copyAttr = ax.func('int32_t AXUIElementCopyAttributeValue(void *element, void *attr, void **value)')
  const setMessagingTimeout = ax.func('int32_t AXUIElementSetMessagingTimeout(void *element, float timeout)')
  const axValueGetValue = ax.func('bool AXValueGetValue(void *value, int type, void *out)')

  const cfRelease = cf.func('void CFRelease(void *cf)')
  const cfGetTypeID = cf.func('ulong CFGetTypeID(void *cf)')
  const cfStringType = cf.func('ulong CFStringGetTypeID()')()
  const cfBooleanType = cf.func('ulong CFBooleanGetTypeID()')()
  const cfArrayType = cf.func('ulong CFArrayGetTypeID()')()
  const cfStringCreate = cf.func('void *CFStringCreateWithCString(void *alloc, const char *str, uint32_t encoding)')
  const cfStringGetCString = cf.func('bool CFStringGetCString(void *str, char *buf, long size, uint32_t encoding)')
  const cfBooleanGetValue = cf.func('bool CFBooleanGetValue(void *boolRef)')
  const cfArrayGetCount = cf.func('long CFArrayGetCount(void *arr)')
  const cfArrayGetValueAtIndex = cf.func('void *CFArrayGetValueAtIndex(void *arr, long idx)')

  const attrCache = new Map()
  const attrRef = (name) => {
    if (!attrCache.has(name)) attrCache.set(name, cfStringCreate(null, name, kCFStringEncodingUTF8))
    return attrCache.get(name)
  }

  function readAttr(element, name) {
    const out = [null]
    const err = copyAttr(element, attrRef(name), out)
    if (err !== 0 || !out[0]) return null
    return out[0]
  }

  function readString(element, name) {
    const ref = readAttr(element, name)
    if (!ref) return ''
    try {
      if (cfGetTypeID(ref) !== cfStringType) return ''
      const buf = Buffer.alloc(512)
      return cfStringGetCString(ref, buf, buf.length, kCFStringEncodingUTF8)
        ? buf.toString('utf8').replace(/\0.*$/, '')
        : ''
    } finally {
      cfRelease(ref)
    }
  }

  function readBool(element, name) {
    const ref = readAttr(element, name)
    if (!ref) return undefined
    try {
      if (cfGetTypeID(ref) !== cfBooleanType) return undefined
      return Boolean(cfBooleanGetValue(ref))
    } finally {
      cfRelease(ref)
    }
  }

  function readPointOrSize(element, name, kind) {
    const ref = readAttr(element, name)
    if (!ref) return null
    try {
      const out = {}
      if (!axValueGetValue(ref, kind, out)) return null
      return out
    } finally {
      cfRelease(ref)
    }
  }

  function readNode(element, state) {
    if (!element || state.count >= state.maxNodes) return null
    state.count++
    const role = readString(element, 'AXRole')
    const title = readString(element, 'AXTitle')
    const description = readString(element, 'AXDescription')
    const value = readString(element, 'AXValue')
    const enabled = readBool(element, 'AXEnabled')
    const focused = readBool(element, 'AXFocused')
    const selected = readBool(element, 'AXSelected')
    const pos = readPointOrSize(element, 'AXPosition', kAXValueTypeCGPoint)
    const size = readPointOrSize(element, 'AXSize', kAXValueTypeCGSize)

    const node = {
      role,
      title,
      description,
      value,
      enabled,
      focused,
      selected,
      bounds: pos && size ? { x: pos.x, y: pos.y, width: size.width, height: size.height } : null,
      children: [],
    }

    if (state.depth < state.maxDepth && state.count < state.maxNodes) {
      const childrenRef = readAttr(element, 'AXChildren')
      if (childrenRef) {
        try {
          if (cfGetTypeID(childrenRef) === cfArrayType) {
            const count = Math.min(48, cfArrayGetCount(childrenRef))
            state.depth++
            for (let i = 0; i < count && state.count < state.maxNodes; i++) {
              const childRef = cfArrayGetValueAtIndex(childrenRef, i)
              if (childRef) {
                const childNode = readNode(childRef, state)
                if (childNode) node.children.push(childNode)
              }
            }
            state.depth--
          }
        } finally {
          cfRelease(childrenRef)
        }
      }
    }
    return node
  }

  return {
    CGPoint,
    CGSize,
    readTree(pid, { maxNodes = MAX_AX_NODES, maxDepth = MAX_AX_DEPTH } = {}) {
      const appRef = createApp(pid)
      if (!appRef) return null
      try {
        setMessagingTimeout(appRef, 0.15)
        return readNode(appRef, { count: 0, depth: 0, maxNodes, maxDepth })
      } finally {
        cfRelease(appRef)
      }
    },
    close() {
      for (const ref of attrCache.values()) cfRelease(ref)
      attrCache.clear()
    },
  }
}

export function readMacAxControls({
  platform = process.platform,
  systemPreferences,
  pid,
  area,
  panel = null,
  api = null,
  maxControls = MAX_AX_CONTROLS,
  maxNodes = MAX_AX_NODES,
  maxDepth = MAX_AX_DEPTH,
} = {}) {
  if (!validBounds(area)) return []
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return []
  if (!api) {
    if (platform !== 'darwin') return []
    if (!systemPreferences?.isTrustedAccessibilityClient?.(false)) return []
  }

  let ownedApi = null
  try {
    const reader = api ?? (ownedApi = macAxApi())
    const root = reader.readTree(pid, { maxNodes, maxDepth })
    return collectAxControls(root, { area, panel, maxControls, maxNodes, maxDepth })
  } catch {
    return []
  } finally {
    ownedApi?.close?.()
  }
}
