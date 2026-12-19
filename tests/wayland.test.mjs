import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { Control, applyControlCapabilitiesToSettings } from '../desktop/control.mjs'
import { snapshotWithMeta } from '../desktop/capture.mjs'
import {
  LINUX_BTN_LEFT,
  LINUX_BTN_RIGHT,
  PORTAL_DEVICE_KEYBOARD,
  PORTAL_DEVICE_POINTER,
  createPortalClient,
  evaluateWaylandCapabilities,
  hasVerifiedWaylandEmergencyStop,
  isWaylandPortalDisabled,
  isWaylandSession,
  mapPointToStream,
  openWaylandPortal,
  resolveStreamDisplay,
  verifyStreamCaptureMatch,
  waylandPortalHelperPath,
} from '../desktop/wayland.mjs'

function createFakePortalProcess(handler) {
  const proc = new EventEmitter()
  proc.stdin = new PassThrough()
  proc.stdout = new PassThrough()
  proc.stderr = new PassThrough()
  proc.exitCode = null
  proc.signalCode = null
  proc.killed = false
  proc.kills = []
  proc.requests = []
  proc.kill = (sig = 'SIGTERM') => {
    proc.kills.push(sig)
    proc.killed = true
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.signalCode = sig
      queueMicrotask(() => proc.emit('exit', null, sig))
    }
    return true
  }
  proc.pushEvent = (evt) => {
    proc.stdout.write(JSON.stringify({ type: 'event', ...evt }) + '\n')
  }

  let buf = ''
  proc.stdin.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    let idx
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line) continue
      const req = JSON.parse(line)
      proc.requests.push(req)
      Promise.resolve(handler(req, proc)).then(
        (reply) => {
          if (reply === undefined) return
          proc.stdout.write(JSON.stringify({ id: req.id, ...reply }) + '\n')
        },
        (err) => {
          proc.stdout.write(JSON.stringify({ id: req.id, ok: false, code: 'error', message: err.message }) + '\n')
        },
      )
    }
  })
  return proc
}

function defaultAuthResult(overrides = {}) {
  return {
    sessionHandle: '/org/freedesktop/portal/desktop/session/1_42/skydive_sess_1',
    portal: {
      remoteDesktopVersion: 2,
      screenCastVersion: 4,
      availableDeviceTypes: PORTAL_DEVICE_KEYBOARD | PORTAL_DEVICE_POINTER,
      availableSourceTypes: 1,
      availableCursorModes: 3,
    },
    devices: PORTAL_DEVICE_KEYBOARD | PORTAL_DEVICE_POINTER,
    streams: [
      {
        nodeId: 77,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        hasPosition: true,
        sourceType: 1,
        mappingId: 'monitor-1',
        id: '77',
      },
    ],
    restoreToken: 'opaque-portal-token-v2',
    pipewireCaptureAvailable: true,
    capabilities: {
      pointerSample: false,
      pointerButtons: false,
      keyState: false,
      focusTracking: false,
      windowActivation: false,
    },
    ...overrides,
  }
}

test('Wayland Portal authorization succeeds with honest capability grading, scaled stream mapping, and no fake X11 state', async (t) => {
  const proc = createFakePortalProcess((req) => {
    if (req.op === 'authorize') {
      return {
        ok: true,
        result: defaultAuthResult({
          streams: [
            {
              nodeId: 88,
              x: 1920,
              y: 0,
              width: 1920,
              height: 1080,
              hasPosition: true,
              sourceType: 1,
              mappingId: 'DP-2',
              id: '88',
            },
          ],
        }),
      }
    }
    if (req.op === 'close') return { ok: true, result: { closed: true } }
    return { ok: true, result: { ok: true } }
  })

  // Secondary 1.5x scaled monitor at x=1920: logical 1280x720, Portal stream 1920x1080.
  const display = {
    id: 2,
    scaleFactor: 1.5,
    bounds: { x: 1920, y: 0, width: 1280, height: 720 },
    size: { width: 1280, height: 720 },
    workArea: { x: 1920, y: 0, width: 1280, height: 720 },
  }
  const region = { x: 200, y: 100, width: 800, height: 500 }

  const driver = await openWaylandPortal(
    { screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display] } },
    display,
    {
      env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      emergencyStopAvailable: true,
      persistMode: 2,
      restoreToken: 'prev-token',
      spawnProcess: () => proc,
    },
  )

  // Verify honest capabilities: no global pointer sample, no borrow-return, no focus tracking -> keyboard disabled.
  assert.equal(driver.capabilities.backend, 'wayland-portal')
  assert.equal(driver.capabilities.mode, 'pointer-only')
  assert.equal(driver.capabilities.pointerSample, false)
  assert.equal(driver.capabilities.pointerBorrowReturn, false)
  assert.equal(driver.capabilities.focusTracking, false)
  assert.equal(driver.capabilities.keyboardInject, false)
  assert.equal(driver.capabilities.pointerInject, true)
  assert.equal(driver.capabilities.restoreTokenSupported, true)
  assert.ok(driver.capabilities.warnings.some((w) => /借还归位/.test(w)))
  assert.ok(driver.capabilities.warnings.some((w) => /禁用键盘/.test(w)))
  assert.equal(driver.restoreToken, 'opaque-portal-token-v2')

  // Verify authorize sent persistMode/restoreToken cleanly.
  assert.equal(proc.requests[0].op, 'authorize')
  assert.equal(proc.requests[0].devices, PORTAL_DEVICE_POINTER)
  assert.equal(proc.requests[0].persistMode, 2)
  assert.equal(proc.requests[0].restoreToken, 'prev-token')

  // Verify ZERO fake coordinates/focus/key state.
  assert.deepEqual(driver.sample(), {
    x: null,
    y: null,
    esc: null,
    typing: null,
    buttons: null,
    unknown: true,
    trusted: false,
  })
  assert.equal(driver.foreground(), null)
  assert.throws(() => driver.activate(123), /无法确认或切换目标窗口焦点/)

  // Verify Control works on scaled offset region and blocks keyboard injection cleanly.
  const faults = []
  const overlays = []
  const control = new Control(
    { screen: { getPrimaryDisplay: () => display } },
    { getBounds: () => ({ x: 1920, y: 0, width: 100, height: 40 }), isFocused: () => false, blur() {} },
    { region, overlay: (a) => overlays.push(a), escape() {}, user() {}, fault: (m) => faults.push(m) },
    () => driver,
    'linux',
  )
  t.after(() => control.close())

  // Keyboard actions MUST be rejected without dispatching any keysym to Portal.
  await assert.rejects(
    control.perform({ name: 'key', key: 'enter' }, { guide: false, speed: 'fast' }, new AbortController().signal),
    /禁用键盘输入/,
  )
  await assert.rejects(
    control.perform({ name: 'type', text: 'hello' }, { guide: false, speed: 'fast' }, new AbortController().signal),
    /禁用键盘输入/,
  )
  assert.equal(proc.requests.some((r) => r.op === 'keyboard_keysym'), false)

  // Click at center (500, 500) of region { x: 200, y: 100, width: 800, height: 500 } inside display at x=1920:
  // toPoint -> { x: 1920 + 200 + round(0.5 * 799) = 2520, y: 100 + round(0.5 * 499) = 350 }
  // rel in display: (600, 350) -> stream 1920x1080 (1.5x): (900, 525)
  await control.perform(
    { name: 'click', x: 500, y: 500 },
    { guide: false, speed: 'normal' },
    new AbortController().signal,
  )
  const motion = proc.requests.find((r) => r.op === 'pointer_motion_absolute')
  assert.deepEqual(motion, { id: motion.id, op: 'pointer_motion_absolute', stream: 88, x: 900, y: 525 })

  const buttons = proc.requests.filter((r) => r.op === 'pointer_button')
  assert.deepEqual(
    buttons.map(({ button, down }) => ({ button, down })),
    [
      { button: LINUX_BTN_LEFT, down: true },
      { button: LINUX_BTN_LEFT, down: false },
    ],
  )

  // Right click & scroll map cleanly.
  await control.perform(
    { name: 'rightClick', x: 500, y: 500 },
    { guide: false, speed: 'fast' },
    new AbortController().signal,
  )
  assert.ok(proc.requests.some((r) => r.op === 'pointer_button' && r.button === LINUX_BTN_RIGHT && r.down === true))

  // Unpositioned scroll must be rejected when pointerSample is unavailable (never scrolls at stale/unknown cursor).
  await assert.rejects(
    control.perform({ name: 'scroll', dy: 180, dx: -90 }, { guide: false, speed: 'fast' }, new AbortController().signal),
    /必须提供明确目标坐标/,
  )
  assert.equal(proc.requests.some((r) => r.op === 'pointer_axis'), false)

  // Positioned scroll succeeds inside area and is rejected when covered by the floating panel.
  await control.perform(
    { name: 'scroll', x: 500, y: 500, dy: 180, dx: -90 },
    { guide: false, speed: 'fast' },
    new AbortController().signal,
  )
  const axis = proc.requests.find((r) => r.op === 'pointer_axis')
  assert.deepEqual({ dy: axis.dy, dx: axis.dx }, { dy: 2, dx: -1 })

  const drag = { name: 'drag', x: 500, y: 500, x2: 800, y2: 900 }
  await control.perform(drag, {}, new AbortController().signal)
  assert.deepEqual(proc.requests.slice(-4).map((r) => [r.op, r.down]), [
    ['pointer_motion_absolute', undefined],
    ['pointer_button', true],
    ['pointer_motion_absolute', undefined],
    ['pointer_button', false],
  ])
  const count = proc.requests.length
  await assert.rejects(control.perform(drag, {}, new AbortController().signal, null, null, {
    checkProtectedDrag: () => true,
  }), /受保护区域/)
  const stop = new AbortController()
  await assert.rejects(control.perform({ name: 'click', x: 500, y: 500 }, {}, stop.signal, null,
    () => stop.abort(Error('cancelled before press'))), /cancelled before press/)
  assert.equal(proc.requests.length, count)

  // Verify koffi was NEVER loaded during Wayland path.
  const loaded = Object.keys(createRequire(import.meta.url).cache)
  assert.equal(loaded.some((p) => /koffi/i.test(p)), false)
  assert.deepEqual(faults, [])
})

test('Wayland Portal user denial rejects cleanly and terminates helper subprocess', async () => {
  const proc = createFakePortalProcess((req) => {
    if (req.op === 'authorize') {
      return { ok: false, code: 'user_denied', message: 'User cancelled authorization' }
    }
    return { ok: true, result: {} }
  })
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 } }
  await assert.rejects(
    openWaylandPortal({}, display, {
      env: { WAYLAND_DISPLAY: 'wayland-0' },
      emergencyStopAvailable: true,
      spawnProcess: () => proc,
    }),
    /已取消或拒绝 Wayland Portal 授权/,
  )
  assert.equal(proc.killed, true)
})

test('Wayland Portal without guaranteed emergency stop degrades to Guide-only (annotations work, all input blocked)', async (t) => {
  const proc = createFakePortalProcess((req) => {
    if (req.op === 'authorize') return { ok: true, result: defaultAuthResult() }
    return { ok: true, result: { ok: true } }
  })
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  const driver = await openWaylandPortal({}, display, {
    env: { XDG_SESSION_TYPE: 'wayland' },
    emergencyStopAvailable: false,
    spawnProcess: () => proc,
  })
  assert.equal(driver.capabilities.mode, 'guide-only')
  assert.equal(proc.requests[0].devices, 0)
  assert.equal(driver.capabilities.pointerInject, false)
  assert.equal(driver.capabilities.keyboardInject, false)
  assert.ok(driver.capabilities.warnings.some((w) => /Guide-only/.test(w)))

  const overlays = []
  const control = new Control(
    { screen: { getPrimaryDisplay: () => display } },
    { getBounds: () => ({ x: 0, y: 0, width: 100, height: 40 }), isFocused: () => false, blur() {} },
    { overlay: (a) => overlays.push(a), escape() {}, user() {}, fault() {} },
    () => driver,
    'linux',
  )
  t.after(() => control.close())

  // Overlay annotation still succeeds in guide-only mode.
  await control.perform(
    { name: 'mark', x: 500, y: 500, shape: 'circle', width: 50, height: 50, color: 'blue' },
    { guide: false, speed: 'fast' },
    new AbortController().signal,
  )
  assert.equal(overlays.length, 1)

  // Every pointer and keyboard action is strictly refused with zero events sent to Portal.
  for (const act of [
    { name: 'click', x: 500, y: 500 },
    { name: 'move', x: 500, y: 500 },
    { name: 'scroll', dy: 120 },
    { name: 'key', key: 'enter' },
    { name: 'type', text: 'nope' },
  ]) {
    await assert.rejects(
      control.perform(act, { guide: false, speed: 'fast' }, new AbortController().signal),
      /仅标注模式/,
    )
  }
  assert.deepEqual(
    proc.requests.map((r) => r.op),
    ['authorize'],
  )
})

test('Wayland cancels pending authorization and capture verification without resurrecting control', async () => {
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  for (const stage of ['authorize', 'verify']) {
    const abort = new AbortController()
    const proc = createFakePortalProcess((req) => {
      if (req.op === 'authorize' && stage === 'authorize') {
        queueMicrotask(() => abort.abort(Error('exited')))
        return
      }
      return { ok: true, result: defaultAuthResult({ pipewireCaptureAvailable: false }) }
    })
    const desktopCapturer = {
      getSources() {
        queueMicrotask(() => abort.abort(Error('exited')))
        return new Promise(() => {})
      },
    }
    await assert.rejects(openWaylandPortal({ desktopCapturer }, display, {
      env: { WAYLAND_DISPLAY: 'wayland-0' },
      signal: abort.signal,
      guide: true,
      emergencyStopAvailable: true,
      spawnProcess: () => proc,
    }), /exited/)
    assert.equal(proc.requests[0].devices, 0)
    assert.equal(proc.killed, true)
  }
})

test('Wayland Portal mid-session revocation immediately stops capture, cancels queued input, faults Control, and closes subprocess', async () => {
  let holdMotion = null
  const proc = createFakePortalProcess((req) => {
    if (req.op === 'authorize') return { ok: true, result: defaultAuthResult() }
    if (req.op === 'pointer_motion_absolute') {
      return new Promise((resolve) => {
        holdMotion = resolve
      })
    }
    return { ok: true, result: { ok: true } }
  })
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  const driver = await openWaylandPortal({}, display, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    emergencyStopAvailable: true,
    spawnProcess: () => proc,
  })

  const faults = []
  const control = new Control(
    { screen: { getPrimaryDisplay: () => display } },
    { getBounds: () => ({ x: 0, y: 0, width: 100, height: 40 }), isFocused: () => false, blur() {} },
    { overlay() {}, escape() {}, user() {}, fault: (reason) => faults.push(reason) },
    () => driver,
    'linux',
  )

  // Start an in-flight click + queue a second move behind it.
  const inFlightClick = control.perform(
    { name: 'click', x: 500, y: 500 },
    { guide: false, speed: 'fast' },
    new AbortController().signal,
  )
  const queuedMove = driver.move({ x: 300, y: 300 })

  // Simulate top-bar Portal revocation signal (org.freedesktop.portal.Session.Closed).
  proc.pushEvent({ event: 'revoked', reason: 'portal_session_closed', details: {} })

  await assert.rejects(inFlightClick, /已撤销|已关闭|停止/)
  await assert.rejects(queuedMove, /已撤销|已断开/)

  // Capture and all further input must fail immediately with zero new requests sent.
  const countAfterRevoke = proc.requests.filter((r) => r.op !== 'close').length
  await assert.rejects(driver.captureFrame(new AbortController().signal), /已撤销|已断开/)
  assert.throws(() => driver.move({ x: 400, y: 400 }), /已撤销|已断开/)
  assert.equal(proc.requests.filter((r) => r.op !== 'close').length, countAfterRevoke)

  assert.equal(control.closed, true)
  assert.equal(proc.killed, true)
  assert.equal(faults.length, 1)
  assert.match(faults[0], /撤销|断开/)
  holdMotion?.({ ok: true, result: {} })
})

test('Wayland Portal capture consistency uses direct PipeWire stream frames and rejects mismatched nodeId or ambiguous multi-monitor Electron fallback', async () => {
  const width = 400,
    height = 200
  const bgra = Buffer.alloc(width * height * 4, 66)
  let returnedNodeId = 77
  const events = []
  const overlay = {
    hideForCapture() { events.push('hide'); return true },
    restoreAfterCapture() { events.push('restore') },
  }
  const proc = createFakePortalProcess((req) => {
    if (req.op === 'authorize') {
      return {
        ok: true,
        result: defaultAuthResult({
          streams: [
            { nodeId: 77, x: 0, y: 0, width, height, hasPosition: true, sourceType: 1, mappingId: '1', id: '77' },
          ],
        }),
      }
    }
    if (req.op === 'capture') {
      events.push('capture')
      return {
        ok: true,
        result: {
          width,
          height,
          format: 'bgra',
          nodeId: returnedNodeId,
          dataBase64: bgra.toString('base64'),
        },
      }
    }
    return { ok: true, result: { ok: true } }
  })

  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 400, height: 200 } }
  const driver = await openWaylandPortal({}, display, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    emergencyStopAvailable: true,
    spawnProcess: () => proc,
  })

  let desktopCapturerCalled = false
  const fakeNativeImage = {
    createFromBitmap(pixels, size) {
      return {
        isEmpty: () => false,
        getSize: () => size,
        crop(b) {
          return fakeNativeImage.createFromBitmap(Buffer.alloc(b.width * b.height * 4, 66), {
            width: b.width,
            height: b.height,
          })
        },
        resize(opts) {
          return fakeNativeImage.createFromBitmap(Buffer.alloc(opts.width * opts.height * 4, 66), opts)
        },
        toBitmap: () => Buffer.from(pixels),
        toJPEG: () => Buffer.from('pipewire-jpg'),
      }
    },
  }
  const platform = {
    desktopCapturer: {
      async getSources() {
        desktopCapturerCalled = true
        return []
      },
    },
    nativeImage: fakeNativeImage,
    screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display] },
  }

  const meta = await snapshotWithMeta(
    platform,
    { display: driver.display, driver, capabilities: driver.capabilities, assertDisplay() {} },
    { getBounds: () => ({ x: 0, y: 0, width: 80, height: 40 }) },
    null,
    new AbortController().signal,
    false,
    { overlay },
  )
  assert.deepEqual(events, ['hide', 'capture', 'restore'])
  assert.equal(desktopCapturerCalled, false, 'PipeWire capture must not invoke Electron desktopCapturer')
  assert.equal(meta.frame, 'data:image/jpeg;base64,' + Buffer.from('pipewire-jpg').toString('base64'))

  // Mismatched PipeWire nodeId must be rejected!
  returnedNodeId = 999
  await assert.rejects(
    snapshotWithMeta(
      platform,
      { display: driver.display, driver, capabilities: driver.capabilities, assertDisplay() {} },
      { getBounds: () => ({ x: 0, y: 0, width: 80, height: 40 }) },
      null,
      new AbortController().signal,
      false,
      { overlay },
    ),
    /来源与 Wayland 授权流不一致/,
  )
  assert.deepEqual(events.slice(-3), ['hide', 'capture', 'restore'])
  driver.close()

  // Without PipeWire capture AND with ambiguous multi-monitor setup, openWaylandPortal MUST refuse!
  const procNoPw = createFakePortalProcess((req) => {
    if (req.op === 'authorize') {
      return {
        ok: true,
        result: defaultAuthResult({
          pipewireCaptureAvailable: false,
          streams: [{ nodeId: 5, x: 0, y: 0, width: 1920, height: 1080, hasPosition: false, sourceType: 1, mappingId: '', id: '' }],
        }),
      }
    }
    return { ok: true, result: {} }
  })
  const d1 = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  const d2 = { id: 2, scaleFactor: 1, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } }
  await assert.rejects(
    openWaylandPortal(
      {
        desktopCapturer: {
          async getSources() {
            return [
              { id: 'screen:1:0', display_id: '1' },
              { id: 'screen:2:0', display_id: '2' },
            ]
          },
        },
        screen: { getAllDisplays: () => [d1, d2] },
      },
      d1,
      {
        env: { WAYLAND_DISPLAY: 'wayland-0' },
        emergencyStopAvailable: true,
        spawnProcess: () => procNoPw,
      },
    ),
    /唯一映射到具体显示器|无法从 Wayland Portal 授权流获取一致画面/,
  )
  assert.equal(procNoPw.killed, true)
})

test('Wayland Portal helper subprocess abnormal exit faults Control and leaves zero zombie processes', async () => {
  // Spawn a real child Node process speaking the stdio JSON-lines protocol, then crash it mid-session.
  const mockHelperCode = `
    const readline = require('node:readline');
    const rl = readline.createInterface({ input: process.stdin });
    rl.on('line', (line) => {
      const req = JSON.parse(line);
      if (req.op === 'authorize') {
        process.stdout.write(JSON.stringify({
          id: req.id,
          ok: true,
          result: {
            sessionHandle: '/session/real-child',
            portal: { remoteDesktopVersion: 2, screenCastVersion: 4 },
            devices: 3,
            streams: [{ nodeId: 12, x: 0, y: 0, width: 1280, height: 720, hasPosition: true, sourceType: 1, mappingId: '', id: '' }],
            pipewireCaptureAvailable: true,
            capabilities: { pointerSample: false, pointerButtons: false, keyState: false, focusTracking: false, windowActivation: false }
          }
        }) + '\\n');
      } else if (req.op === 'pointer_motion_absolute') {
        process.exit(42);
      } else if (req.op === 'close') {
        process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { closed: true } }) + '\\n');
        process.exit(0);
      }
    });
  `
  const client = createPortalClient({
    python: process.execPath,
    helperPath: '-e',
    spawnProcess: (_cmd, _args, opts) => spawn(process.execPath, ['-e', mockHelperCode], opts),
    killGraceMs: 200,
  })
  const pid = client.child.pid
  assert.ok(Number.isInteger(pid) && pid > 0)

  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 } }
  const driver = await openWaylandPortal({}, display, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    emergencyStopAvailable: true,
    client,
  })
  const faults = []
  const control = new Control(
    { screen: { getPrimaryDisplay: () => display } },
    { getBounds: () => ({ x: 0, y: 0, width: 50, height: 30 }), isFocused: () => false, blur() {} },
    { overlay() {}, escape() {}, user() {}, fault: (msg) => faults.push(msg) },
    () => driver,
    'linux',
  )

  await assert.rejects(
    control.perform({ name: 'move', x: 500, y: 500 }, { guide: false, speed: 'fast' }, new AbortController().signal),
    /意外退出/,
  )
  assert.equal(control.closed, true)
  assert.equal(faults.length, 1)
  assert.match(faults[0], /意外退出/)

  // Verify the child process is completely gone (no zombie/orphan left behind).
  await new Promise((r) => setTimeout(r, 50))
  assert.throws(() => process.kill(pid, 0), /ESRCH/)
})

test('a failed Wayland button release ends the session before any queued move can drag', async () => {
  const proc = createFakePortalProcess((req) => {
    if (req.op === 'authorize') return { ok: true, result: defaultAuthResult() }
    if (req.op === 'pointer_button' && !req.down) return { ok: false, code: 'internal_error', message: 'release failed' }
    return { ok: true, result: {} }
  })
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  const driver = await openWaylandPortal({}, display, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    emergencyStopAvailable: true,
    spawnProcess: () => proc,
  })
  const faults = []
  driver.onRevoked((reason) => faults.push(reason))
  await driver.button('left', true)
  const release = driver.button('left', false)
  const move = driver.move({ x: 100, y: 100 })
  await assert.rejects(release, /release failed/)
  await assert.rejects(move, /已撤销|已断开/)
  assert.equal(faults.length, 1)
  assert.match(faults[0], /松开/)
  assert.deepEqual(proc.requests.map((r) => r.op), ['authorize', 'pointer_button', 'pointer_button', 'close'])
})

test('Wayland Portal helper exits cleanly on close() without leaving lingering processes', async () => {
  const sleepingServer = `
    const readline = require('node:readline');
    const rl = readline.createInterface({ input: process.stdin });
    const keepAlive = setInterval(() => {}, 10000);
    rl.on('line', (line) => {
      const req = JSON.parse(line);
      if (req.op === 'authorize') {
        process.stdout.write(JSON.stringify({
          id: req.id,
          ok: true,
          result: {
            sessionHandle: '/session/close-test',
            portal: { remoteDesktopVersion: 2, screenCastVersion: 4 },
            devices: 2,
            streams: [{ nodeId: 19, x: 0, y: 0, width: 1280, height: 720, hasPosition: true, sourceType: 1, mappingId: '', id: '' }],
            pipewireCaptureAvailable: true,
            capabilities: { pointerSample: false, pointerButtons: false, keyState: false, focusTracking: false, windowActivation: false }
          }
        }) + '\\n');
      } else if (req.op === 'close') {
        clearInterval(keepAlive);
        process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { closed: true } }) + '\\n');
        process.exit(0);
      }
    });
  `
  const client = createPortalClient({
    spawnProcess: (_cmd, _args, opts) => spawn(process.execPath, ['-e', sleepingServer], opts),
    killGraceMs: 200,
  })
  const pid = client.child.pid
  const driver = await openWaylandPortal({}, { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 } }, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    emergencyStopAvailable: true,
    client,
  })
  driver.close()
  await new Promise((resolve) => {
    if (client.child.exitCode !== null || client.child.signalCode !== null) return resolve()
    client.child.once('exit', resolve)
  })
  assert.equal(client.child.exitCode, 0, 'helper must finish close before shutdown')
  assert.throws(() => process.kill(pid, 0), /ESRCH/)
})

test('Wayland session detection, opt-out rollback flag, coordinate mapping, and source verification enforce strict invariants', async () => {
  assert.equal(isWaylandSession({ XDG_SESSION_TYPE: 'wayland' }), true)
  assert.equal(isWaylandSession({ WAYLAND_DISPLAY: 'wayland-1' }), true)
  assert.equal(isWaylandSession({ DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' }), false)

  assert.equal(isWaylandPortalDisabled({ SKYDIVE_WAYLAND_PORTAL: '0' }), true)
  assert.equal(isWaylandPortalDisabled({ SKYDIVE_WAYLAND_PORTAL: 'off' }), true)
  assert.equal(isWaylandPortalDisabled({}), false)

  await assert.rejects(
    openWaylandPortal({}, { id: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 } }, {
      env: { WAYLAND_DISPLAY: 'wayland-0', SKYDIVE_WAYLAND_PORTAL: '0' },
    }),
    /SKYDIVE_WAYLAND_PORTAL=0/,
  )

  // Coordinate mapping with fractional scaling and negative left-monitor offset.
  assert.deepEqual(
    mapPointToStream(
      { x: -640, y: 360 },
      { x: -1280, y: 0, width: 1280, height: 720 },
      { width: 1600, height: 900 },
    ),
    { x: 800, y: 450 },
  )
  assert.throws(
    () => mapPointToStream({ x: 1280, y: 10 }, { x: 0, y: 0, width: 1280, height: 720 }, { width: 1280, height: 720 }),
    /超出 Wayland 授权流范围/,
  )

  // Portal IDs can collide with Electron IDs. Only a unique monitor position binds multiple displays.
  const d1 = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  const d2 = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } }
  const stream = { nodeId: 9, width: 1920, height: 1080, hasPosition: false, id: '1', mappingId: '1' }
  assert.equal(resolveStreamDisplay(stream, d1, [d1, d2]), null)
  assert.equal(resolveStreamDisplay({ ...stream, sourceType: 2 }, d1, [d1]), null)
  assert.equal(verifyStreamCaptureMatch(stream, d1, { display_id: '' }, [d1]), false)
  assert.equal(
    verifyStreamCaptureMatch(
      { nodeId: 1, x: 0, y: 0, width: 1920, height: 1080, hasPosition: true, mappingId: '', id: '' },
      d1,
      { id: 'screen:1:0', display_id: '1' },
      [d1],
    ),
    true,
  )
  // Without position or mappingId, multi-monitor is ambiguous -> false.
  assert.equal(
    verifyStreamCaptureMatch(
      { nodeId: 1, x: 0, y: 0, width: 1920, height: 1080, hasPosition: false, mappingId: '', id: '' },
      d1,
      { id: 'screen:1:0', display_id: '1' },
      [d1, d2],
    ),
    false,
  )
  // Unique (x, y) position + matching source.display_id resolves d1 and rejects d2.
  assert.equal(
    verifyStreamCaptureMatch(
      { nodeId: 1, x: 0, y: 0, width: 1920, height: 1080, hasPosition: true, mappingId: '', id: '' },
      d1,
      { id: 'screen:1:0', display_id: '1' },
      [d1, d2],
    ),
    true,
  )
  assert.equal(
    verifyStreamCaptureMatch(
      { nodeId: 1, x: 0, y: 0, width: 1920, height: 1080, hasPosition: true, mappingId: '', id: '' },
      d2,
      { id: 'screen:2:0', display_id: '2' },
      [d1, d2],
    ),
    false,
  )
  assert.equal(
    verifyStreamCaptureMatch(
      { nodeId: 1, x: 0, y: 0, width: 1920, height: 1080, hasPosition: true, mappingId: '1', id: '' },
      d1,
      { id: 'screen:1:0', display_id: '1' },
      [d1, d2],
    ),
    true,
  )

  // Capability evaluator forbids borrow-return whenever pointerSample is false.
  const caps = evaluateWaylandCapabilities(defaultAuthResult(), { emergencyStopAvailable: true })
  assert.equal(caps.pointerBorrowReturn, false)
  assert.equal(caps.keyboardInject, false)
})

test('desktop/wayland-portal.py compiles cleanly and --probe returns structured JSON on any host', () => {
  const helper = waylandPortalHelperPath()
  const py = spawnSync('python3', ['--version'], { encoding: 'utf8' })
  if (py.error || py.status !== 0) return

  const compile = spawnSync(
    'python3',
    ['-B', '-c', 'import sys; compile(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1], "exec")', helper],
    { encoding: 'utf8' },
  )
  assert.equal(compile.status, 0, compile.stderr)

  const probe = spawnSync('python3', ['-B', helper, '--probe'], { encoding: 'utf8' })
  assert.equal(probe.status, 0, probe.stderr)
  const parsed = JSON.parse(probe.stdout)
  assert.equal(typeof parsed.ok, 'boolean')
  assert.equal(typeof parsed.pygobject, 'boolean')
  assert.equal(typeof parsed.pipewireCapture, 'boolean')
  assert.ok(Array.isArray(parsed.missing))
})

test('Fix 1: PipeWire and Electron paths enforce strict 1:1 multi-monitor stream-to-display mapping and reject mismatches', async (t) => {
  const monA = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    size: { width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  }
  const monB = {
    id: 2,
    scaleFactor: 1,
    bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
    size: { width: 1920, height: 1080 },
    workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
  }

  // Portal chooses secondary monitor B (even with PipeWire enabled); effectiveDisplay MUST bind to monB!
  const procB = createFakePortalProcess((req) => {
    if (req.op === 'authorize') {
      return {
        ok: true,
        result: defaultAuthResult({
          pipewireCaptureAvailable: true,
          streams: [
            { nodeId: 55, x: 1920, y: 0, width: 1920, height: 1080, hasPosition: true, sourceType: 1, mappingId: '2', id: '55' },
          ],
        }),
      }
    }
    return { ok: true, result: { ok: true } }
  })
  let liveDisplays = [monA, monB]
  const screen = { getPrimaryDisplay: () => monA, getAllDisplays: () => liveDisplays }
  const driverB = await openWaylandPortal({ screen }, monA, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    emergencyStopAvailable: true,
    spawnProcess: () => procB,
  })
  assert.equal(driverB.display.id, 2)
  assert.deepEqual(driverB.display.bounds, monB.bounds)

  // Control.assertDisplay() uses getAllDisplays() so monB succeeds while attached, and fails if monB disconnects.
  const panelOnB = { x: 2000, y: 20, width: 300, height: 80 }
  const ctrl = new Control(
    { screen },
    { getBounds: () => panelOnB, isFocused: () => false, blur() {} },
    { overlay() {}, escape() {}, user() {}, fault() {} },
    () => driverB,
    'linux',
  )
  t.after(() => ctrl.close())
  assert.doesNotThrow(() => ctrl.assertDisplay())
  // Floating panel on monB is properly guarded against clicks inside monB's bounds!
  await assert.rejects(
    ctrl.perform({ name: 'click', x: 100, y: 50 }, { guide: false, speed: 'fast' }, new AbortController().signal),
    /控制条遮挡/,
  )
  liveDisplays = [monA] // monB unplugged
  assert.throws(() => ctrl.assertDisplay(), /显示器已变化/)

  // If user selected a region on monA (displayId: 1) but Portal returned monB, MUST fail closed!
  const procMismatch = createFakePortalProcess((req) => {
    if (req.op === 'authorize') {
      return {
        ok: true,
        result: defaultAuthResult({
          pipewireCaptureAvailable: true,
          streams: [
            { nodeId: 56, x: 1920, y: 0, width: 1920, height: 1080, hasPosition: true, sourceType: 1, mappingId: '2', id: '56' },
          ],
        }),
      }
    }
    return { ok: true, result: {} }
  })
  await assert.rejects(
    openWaylandPortal({ screen: { getPrimaryDisplay: () => monA, getAllDisplays: () => [monA, monB] } }, monA, {
      env: { WAYLAND_DISPLAY: 'wayland-0' },
      region: { displayId: 1, x: 10, y: 10, width: 400, height: 300 },
      emergencyStopAvailable: true,
      spawnProcess: () => procMismatch,
    }),
    /与所选区域或显示器不一致/,
  )
  assert.equal(procMismatch.killed, true)

  // Ambiguous dual 1080p monitors without position or mappingId MUST fail closed even with PipeWire!
  const procAmbiguous = createFakePortalProcess((req) => {
    if (req.op === 'authorize') {
      return {
        ok: true,
        result: defaultAuthResult({
          pipewireCaptureAvailable: true,
          streams: [
            { nodeId: 57, x: 0, y: 0, width: 1920, height: 1080, hasPosition: false, sourceType: 1, mappingId: '', id: '' },
          ],
        }),
      }
    }
    return { ok: true, result: {} }
  })
  await assert.rejects(
    openWaylandPortal({ screen: { getPrimaryDisplay: () => monA, getAllDisplays: () => [monA, monB] } }, monA, {
      env: { WAYLAND_DISPLAY: 'wayland-0' },
      emergencyStopAvailable: true,
      spawnProcess: () => procAmbiguous,
    }),
    /唯一映射到具体显示器/,
  )
  assert.equal(procAmbiguous.killed, true)

  // verifyStreamCaptureMatch MUST NOT accept monitor 2's source for monitor 1 even when stream.mappingId === '2'!
  const streamForMon2 = { nodeId: 2, x: 1920, y: 0, width: 1920, height: 1080, hasPosition: true, mappingId: '2', id: '' }
  assert.equal(verifyStreamCaptureMatch(streamForMon2, monA, { id: 'screen:2:0', display_id: '2' }, [monA, monB]), false)
  assert.equal(verifyStreamCaptureMatch(streamForMon2, monA, { id: 'screen:1:0', display_id: '1' }, [monA, monB]), false)
  assert.equal(verifyStreamCaptureMatch(streamForMon2, monB, { id: 'screen:2:0', display_id: '2' }, [monA, monB]), true)
  assert.equal(resolveStreamDisplay(streamForMon2, monA, [monA, monB])?.id, 2)
})

test('Fix 2: XWayland globalShortcut does not forge Wayland emergency stop, and guide-only syncs session settings', () => {
  // Standard GNOME/KDE Wayland with XWayland DISPLAY=:0 and registered XGrabKey shortcut -> still NOT verified!
  assert.equal(
    hasVerifiedWaylandEmergencyStop({ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }, true),
    false,
  )
  assert.equal(
    hasVerifiedWaylandEmergencyStop({ XDG_SESSION_TYPE: 'wayland', SKYDIVE_WAYLAND_VERIFIED_GLOBAL_STOP: '1' }, false),
    false,
  )
  assert.equal(
    hasVerifiedWaylandEmergencyStop({ XDG_SESSION_TYPE: 'wayland', SKYDIVE_WAYLAND_VERIFIED_GLOBAL_STOP: '1' }, true),
    true,
  )

  // Downgrading to guide-only synchronizes settings.guide=true and disables auto-control flags.
  const inputSettings = {
    desktop: true,
    guide: false,
    fastClicks: true,
    autoOrdinary: true,
    turbo: true,
    continuous: true,
    mode: 'vision',
  }
  const downgraded = applyControlCapabilitiesToSettings(inputSettings, { mode: 'guide-only' })
  assert.equal(downgraded.guide, true)
  assert.equal(downgraded.fastClicks, false)
  assert.equal(downgraded.autoOrdinary, false)
  assert.equal(downgraded.turbo, false)
  assert.equal(downgraded.continuous, false)
  assert.equal(downgraded.askPolicy, 'always')
  assert.equal(downgraded.fastDecision, false)
  assert.equal(downgraded.desktop, true)

  // Non-guide-only modes preserve settings untouched.
  assert.deepEqual(applyControlCapabilitiesToSettings(inputSettings, { mode: 'pointer-only' }), inputSettings)
})

test('Fix 3: stderr flood (>128KB) never deadlocks helper, parent exit SIGKILLs stuck child, and Python helper cleans up failed authorize & held keysyms', async () => {
  // 1. Subprocess floods >128KB (>2x OS pipe buffer) to stderr without deadlocking.
  const noisyServer = `
    const readline = require('node:readline');
    const rl = readline.createInterface({ input: process.stdin });
    const chunk = 'WARN GStreamer pipewiresrc diagnostic line\\n'.repeat(100);
    rl.on('line', (line) => {
      const req = JSON.parse(line);
      for (let i = 0; i < 40; i++) process.stderr.write(chunk);
      if (req.op === 'authorize') {
        process.stdout.write(JSON.stringify({
          id: req.id,
          ok: true,
          result: {
            sessionHandle: '/session/noisy',
            portal: { remoteDesktopVersion: 2, screenCastVersion: 4 },
            devices: 2,
            streams: [{ nodeId: 9, x: 0, y: 0, width: 1280, height: 720, hasPosition: true, sourceType: 1, mappingId: '1', id: '' }],
            pipewireCaptureAvailable: true,
            capabilities: { pointerSample: false, pointerButtons: false, keyState: false, focusTracking: false, windowActivation: false }
          }
        }) + '\\n');
      } else if (req.op === 'close') {
        process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { closed: true } }) + '\\n');
        process.exit(0);
      }
    });
  `
  const noisyClient = createPortalClient({
    spawnProcess: (_cmd, _args, opts) => spawn(process.execPath, ['-e', noisyServer], opts),
    killGraceMs: 200,
  })
  const noisyDriver = await openWaylandPortal(
    {},
    { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 } },
    { env: { WAYLAND_DISPLAY: 'wayland-0' }, emergencyStopAvailable: true, client: noisyClient },
  )
  assert.ok(noisyClient.getStderrTail().length > 0 && noisyClient.getStderrTail().length <= 4096)
  noisyDriver.close()

  // 2. Parent exiting immediately while child ignores SIGTERM still SIGKILLs child (no orphan left behind).
  const parentScript = `
    import { spawn } from 'node:child_process';
    import { createPortalClient } from './desktop/wayland.mjs';
    const stubborn = "process.on('SIGTERM', () => {}); setInterval(() => {}, 10000);";
    const client = createPortalClient({
      spawnProcess: (_cmd, _args, opts) => spawn(process.execPath, ['-e', stubborn], opts),
      killGraceMs: 5000,
    });
    process.stdout.write(String(client.child.pid) + '\\n');
    client.close();
    process.exit(0);
  `
  const parentRun = spawnSync(process.execPath, ['--input-type=module', '-e', parentScript], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
  })
  assert.equal(parentRun.status, 0, parentRun.stderr)
  const orphanPid = Number(parentRun.stdout.trim())
  assert.ok(Number.isInteger(orphanPid) && orphanPid > 0)
  await new Promise((r) => setTimeout(r, 100))
  assert.throws(() => process.kill(orphanPid, 0), /ESRCH/)

  // 3. Python helper unit test: failed SelectDevices after CreateSession closes session; close() releases held keysyms.
  const py = spawnSync('python3', ['--version'], { encoding: 'utf8' })
  if (!py.error && py.status === 0) {
    const pyCheck = spawnSync(
      'python3',
      [
        '-B',
        '-c',
        `
import importlib.util, sys
spec = importlib.util.spec_from_file_location('wp', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

assert mod.PipeWireGrabber(None, -1, 12)._target == 'path=12'
assert mod.PipeWireGrabber(None, -1, 12, 9007199254740993)._target == 'target-object=9007199254740993'

calls = []
class FakeVariant:
  def __init__(self, sig, val): self.sig, self.val = sig, val
class FakeGLib:
  Variant = FakeVariant
  VariantType = lambda s: s
class FakeGio:
  class DBusCallFlags: NONE = 0
  class DBusSignalFlags: NONE = 0
class FakeBus:
  def __init__(self): self.unsubs = []
  def signal_subscribe(self, *args): return 42
  def call_sync(self, bus, path, iface, method, params, *rest):
    calls.append((path, iface, method, getattr(params, 'val', None)))
  def signal_unsubscribe(self, sub_id):
    self.unsubs.append(sub_id)

h = mod.WaylandPortalHelper(lambda e: None)
h._GLib = FakeGLib
h._Gio = FakeGio
h._bus = FakeBus()
h._session_handle = '/sess/1'
h._closed_sub = 99
h._granted_devices = 3
h.keyboard_keysym({'keysym': 0xffe3, 'down': True})
h.pointer_button({'button': 272, 'down': True})
h.close()
assert ('/org/freedesktop/portal/desktop', mod.REMOTE_DESKTOP_IFACE, 'NotifyPointerButton', ('/sess/1', {}, 272, 0)) in calls
assert ('/org/freedesktop/portal/desktop', mod.REMOTE_DESKTOP_IFACE, 'NotifyKeyboardKeysym', ('/sess/1', {}, 0xffe3, 0)) in calls
assert ('/sess/1', mod.SESSION_IFACE, 'Close', None) in calls
assert 99 in h._bus.unsubs

# Verify _cleanup_session_only cleans up session handle & subscription when authorize fails midway
calls.clear()
h2 = mod.WaylandPortalHelper(lambda e: None)
h2._GLib = FakeGLib
h2._Gio = FakeGio
h2._bus = FakeBus()
h2._session_handle = '/sess/half-open'
h2._closed_sub = 77
h2._cleanup_session_only()
assert h2._session_handle is None
assert ('/sess/half-open', mod.SESSION_IFACE, 'Close', None) in calls
assert 77 in h2._bus.unsubs

def get_props(bus, gio, glib, iface):
  assert iface == mod.SCREENCAST_IFACE
  return {'version': 4, 'AvailableSourceTypes': 1}
mod._get_props = get_props
requests = []
def request(iface, method, signature, args, **kwargs):
  assert iface == mod.SCREENCAST_IFACE
  requests.append((method, signature))
  if method == 'CreateSession': return 0, {'session_handle': '/sess/guide'}
  if method == 'Start': return 0, {'streams': [(12, {'size': (800, 600), 'source_type': 1})]}
  return 0, {}
h2._ensure_bus = lambda: None
h2._gst_ok = False
h2._call_portal_request = request
auth = h2.authorize({'devices': 0})
assert auth['devices'] == 0 and auth['streams'][0]['nodeId'] == 12
assert requests == [('CreateSession', '(a{sv})'), ('SelectSources', '(oa{sv})'), ('Start', '(osa{sv})')]
h2.close()
print('PY_CLEANUP_OK')
`,
        waylandPortalHelperPath(),
      ],
      { encoding: 'utf8' },
    )
    assert.equal(pyCheck.status, 0, pyCheck.stderr)
    assert.match(pyCheck.stdout, /PY_CLEANUP_OK/)
  }
})

test('Fix 4: positioned scroll respects panel occlusion guard and null coordinates never match contains()', async (t) => {
  const proc = createFakePortalProcess((req) => {
    if (req.op === 'authorize') return { ok: true, result: defaultAuthResult() }
    return { ok: true, result: { ok: true } }
  })
  const display = { id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  const driver = await openWaylandPortal({ screen: { getAllDisplays: () => [display] } }, display, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    emergencyStopAvailable: true,
    spawnProcess: () => proc,
  })
  const control = new Control(
    { screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display] } },
    { getBounds: () => ({ x: 0, y: 0, width: 500, height: 300 }), isFocused: () => false, blur() {} },
    { overlay() {}, escape() {}, user() {}, fault() {} },
    () => driver,
    'linux',
  )
  t.after(() => control.close())

  // Scroll targeting a point covered by the floating panel at (0,0,500,300) must be blocked by guard().
  await assert.rejects(
    control.perform({ name: 'scroll', x: 50, y: 50, dy: 120 }, { guide: false, speed: 'fast' }, new AbortController().signal),
    /控制条遮挡/,
  )
  assert.equal(proc.requests.some((r) => r.op === 'pointer_axis'), false)

  // Observe with null sample coordinates must never trigger false takeover or panel hit.
  control.observe()
  assert.equal(control.sample.x, null)
})
