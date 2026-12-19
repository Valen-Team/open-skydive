#!/usr/bin/env python3
"""XDG Desktop Portal helper for Wayland RemoteDesktop + ScreenCast sessions.

Speaks newline-delimited JSON over stdio so desktop/wayland.mjs can:
1. Probe host Portal / PyGObject / PipeWire availability (`--probe`).
2. Authorize ScreenCast, adding RemoteDesktop only for pointer control.
3. Capture frames directly from the authorized PipeWire stream node.
4. Inject absolute pointer motion, buttons, discrete scroll, and keysyms.
5. Immediately report Session.Closed revocations and exit cleanly without zombies.

This helper never fabricates global pointer coordinates, window focus, or key state.
"""

from __future__ import annotations

import base64
import json
import os
import signal
import sys
import threading
import uuid

PORTAL_BUS = 'org.freedesktop.portal.Desktop'
PORTAL_PATH = '/org/freedesktop/portal/desktop'
REQUEST_IFACE = 'org.freedesktop.portal.Request'
SESSION_IFACE = 'org.freedesktop.portal.Session'
REMOTE_DESKTOP_IFACE = 'org.freedesktop.portal.RemoteDesktop'
SCREENCAST_IFACE = 'org.freedesktop.portal.ScreenCast'
PROPERTIES_IFACE = 'org.freedesktop.DBus.Properties'

DEVICE_KEYBOARD = 1
DEVICE_POINTER = 2
SOURCE_MONITOR = 1
CURSOR_HIDDEN = 1
CURSOR_EMBEDDED = 2

BTN_LEFT = 272
BTN_RIGHT = 273
BTN_MIDDLE = 274


def _load_gi():
  try:
    import gi  # type: ignore

    gi.require_version('Gio', '2.0')
    gi.require_version('GLib', '2.0')
    from gi.repository import Gio, GLib  # type: ignore

    return gi, Gio, GLib, None
  except Exception as exc:
    return None, None, None, str(exc)


def _load_gst(gi):
  if gi is None:
    return None, False, 'PyGObject (gi) unavailable'
  try:
    gi.require_version('Gst', '1.0')
    from gi.repository import Gst  # type: ignore

    Gst.init(None)
    factory = Gst.ElementFactory.find('pipewiresrc')
    appsink = Gst.ElementFactory.find('appsink')
    videoconvert = Gst.ElementFactory.find('videoconvert')
    ok = bool(factory and appsink and videoconvert)
    missing = []
    if not factory:
      missing.append('pipewiresrc')
    if not videoconvert:
      missing.append('videoconvert')
    if not appsink:
      missing.append('appsink')
    return Gst, ok, '' if ok else 'missing GStreamer elements: ' + ', '.join(missing)
  except Exception as exc:
    return None, False, str(exc)


def _get_props(bus, Gio, GLib, iface: str) -> dict:
  res = bus.call_sync(
    PORTAL_BUS,
    PORTAL_PATH,
    PROPERTIES_IFACE,
    'GetAll',
    GLib.Variant('(s)', (iface,)),
    GLib.VariantType('(a{sv})'),
    Gio.DBusCallFlags.NONE,
    3000,
    None,
  )
  return res.unpack()[0]


def probe_environment() -> dict:
  gi, Gio, GLib, gi_err = _load_gi()
  result = {
    'ok': False,
    'python': f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}',
    'pygobject': gi is not None,
    'dbus': False,
    'portal': False,
    'remoteDesktop': False,
    'screenCast': False,
    'pipewireCapture': False,
    'remoteDesktopVersion': 0,
    'screenCastVersion': 0,
    'availableDeviceTypes': 0,
    'availableSourceTypes': 0,
    'availableCursorModes': 0,
    'missing': [],
    'errors': {},
  }
  if gi is None:
    result['missing'].append('PyGObject (python3-gi)')
    result['errors']['pygobject'] = gi_err or 'unavailable'
    return result

  _, gst_ok, gst_err = _load_gst(gi)
  result['pipewireCapture'] = gst_ok
  if not gst_ok:
    result['missing'].append('GStreamer pipewiresrc (gstreamer1.0-pipewire)')
    result['errors']['pipewire'] = gst_err

  try:
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    result['dbus'] = True
  except Exception as exc:
    result['missing'].append('D-Bus session bus')
    result['errors']['dbus'] = str(exc)
    return result

  try:
    rd = _get_props(bus, Gio, GLib, REMOTE_DESKTOP_IFACE)
    result['portal'] = True
    result['remoteDesktop'] = True
    result['remoteDesktopVersion'] = int(rd.get('version', 0))
    result['availableDeviceTypes'] = int(rd.get('AvailableDeviceTypes', 0))
  except Exception as exc:
    result['missing'].append('org.freedesktop.portal.RemoteDesktop')
    result['errors']['remoteDesktop'] = str(exc)

  try:
    sc = _get_props(bus, Gio, GLib, SCREENCAST_IFACE)
    result['portal'] = True
    result['screenCast'] = True
    result['screenCastVersion'] = int(sc.get('version', 0))
    result['availableSourceTypes'] = int(sc.get('AvailableSourceTypes', 0))
    result['availableCursorModes'] = int(sc.get('AvailableCursorModes', 0))
  except Exception as exc:
    result['missing'].append('org.freedesktop.portal.ScreenCast')
    result['errors']['screenCast'] = str(exc)

  result['ok'] = bool(
    result['pygobject']
    and result['dbus']
    and result['remoteDesktop']
    and result['screenCast']
    and result['pipewireCapture']
  )
  return result


def parse_stream_entry(entry) -> dict:
  node_id, props = entry
  pos = props.get('position')
  size = props.get('size')
  has_position = bool(isinstance(pos, (list, tuple)) and len(pos) == 2)
  x = int(pos[0]) if has_position else 0
  y = int(pos[1]) if has_position else 0
  width = int(size[0]) if isinstance(size, (list, tuple)) and len(size) == 2 else 0
  height = int(size[1]) if isinstance(size, (list, tuple)) and len(size) == 2 else 0
  return {
    'nodeId': int(node_id),
    'x': x,
    'y': y,
    'width': width,
    'height': height,
    'hasPosition': has_position,
    'sourceType': int(props.get('source_type', SOURCE_MONITOR)),
    'mappingId': str(props.get('mapping_id', '') or ''),
    'id': str(props.get('id', '') or ''),
  }


class PortalError(Exception):
  def __init__(self, code: str, message: str):
    super().__init__(message)
    self.code = code
    self.message = message


class PipeWireGrabber:
  """Pulls fresh BGRA frames directly from an authorized PipeWire ScreenCast node."""

  def __init__(self, Gst, pw_fd: int, node_id: int, serial=None):
    self._Gst = Gst
    self._pw_fd = pw_fd
    self._node_id = int(node_id)
    # ScreenCast v6 provides a stable PipeWire serial. Older portals only return a reusable node ID.
    self._target = f'target-object={int(serial)}' if serial is not None else f'path={self._node_id}'
    self._pipeline = None
    self._sink = None
    self._lock = threading.Lock()
    self._closed = False

  def _ensure_pipeline(self):
    if self._closed:
      raise PortalError('revoked', 'PipeWire stream closed')
    if self._pipeline is not None:
      return
    Gst = self._Gst
    desc = (
      f'pipewiresrc fd={self._pw_fd} {self._target} do-timestamp=true keepalive-time=1000 '
      '! videoconvert ! video/x-raw,format=BGRA '
      '! appsink name=sink emit-signals=false max-buffers=1 drop=true sync=false'
    )
    pipeline = Gst.parse_launch(desc)
    sink = pipeline.get_by_name('sink')
    if sink is None:
      pipeline.set_state(Gst.State.NULL)
      raise PortalError('capture_unavailable', 'GStreamer appsink unavailable')
    state_res = pipeline.set_state(Gst.State.PLAYING)
    if state_res == Gst.StateChangeReturn.FAILURE:
      pipeline.set_state(Gst.State.NULL)
      raise PortalError('capture_unavailable', 'Failed to start PipeWire capture pipeline')
    self._pipeline = pipeline
    self._sink = sink

  def capture(self, timeout_ms: int = 4000) -> dict:
    with self._lock:
      if self._sink is not None:
        # Drop the frame queued before the overlay was hidden.
        self._sink.emit('try-pull-sample', 0)
      self._ensure_pipeline()
      Gst = self._Gst
      timeout_ns = max(500, int(timeout_ms)) * 1_000_000
      sample = self._sink.emit('try-pull-sample', timeout_ns)
      if sample is None:
        raise PortalError('capture_timeout', 'Timed out waiting for a frame from PipeWire stream')
      caps = sample.get_caps()
      struct = caps.get_structure(0)
      ok_w, width = struct.get_int('width')
      ok_h, height = struct.get_int('height')
      if not (ok_w and ok_h and width > 0 and height > 0):
        raise PortalError('capture_error', 'Invalid PipeWire frame dimensions')
      buf = sample.get_buffer()
      ok_map, map_info = buf.map(Gst.MapFlags.READ)
      if not ok_map:
        raise PortalError('capture_error', 'Failed to map PipeWire frame buffer')
      try:
        raw = bytes(map_info.data)
      finally:
        buf.unmap(map_info)
      expected = width * height * 4
      if len(raw) < expected:
        raise PortalError('capture_error', 'Truncated PipeWire BGRA frame')
      if len(raw) > expected:
        stride = len(raw) // height
        packed = bytearray(expected)
        row_bytes = width * 4
        for row in range(height):
          src_off = row * stride
          dst_off = row * row_bytes
          packed[dst_off : dst_off + row_bytes] = raw[src_off : src_off + row_bytes]
        raw = bytes(packed)
      return {
        'width': int(width),
        'height': int(height),
        'format': 'bgra',
        'nodeId': self._node_id,
        'dataBase64': base64.b64encode(raw).decode('ascii'),
      }

  def close(self):
    with self._lock:
      self._closed = True
      if self._pipeline is not None:
        try:
          self._pipeline.set_state(self._Gst.State.NULL)
        except Exception:
          pass
        self._pipeline = None
        self._sink = None
      if self._pw_fd is not None and self._pw_fd >= 0:
        try:
          os.close(self._pw_fd)
        except OSError:
          pass
        self._pw_fd = -1


class WaylandPortalHelper:
  def __init__(self, emit):
    self._emit = emit
    self._gi, self._Gio, self._GLib, self._gi_err = _load_gi()
    self._Gst, self._gst_ok, self._gst_err = _load_gst(self._gi)
    self._bus = None
    self._loop = None
    self._loop_thread = None
    self._session_handle = None
    self._closed_sub = None
    self._grabber = None
    self._granted_devices = 0
    self._streams = []
    self._held_buttons = set()
    self._held_keysyms = set()
    self._revoked = False
    self._closed = False
    self._state_lock = threading.Lock()

  def _ensure_bus(self):
    if self._gi is None:
      raise PortalError('missing_dependency', f'PyGObject unavailable: {self._gi_err}')
    if self._bus is None:
      try:
        self._bus = self._Gio.bus_get_sync(self._Gio.BusType.SESSION, None)
      except Exception as exc:
        raise PortalError('dbus_unavailable', f'Failed to connect to session D-Bus: {exc}')
      self._loop = self._GLib.MainLoop()
      self._loop_thread = threading.Thread(target=self._loop.run, name='portal-glib', daemon=True)
      self._loop_thread.start()

  def _request_object_path(self, token: str) -> str:
    unique = self._bus.get_unique_name().lstrip(':').replace('.', '_')
    return f'/org/freedesktop/portal/desktop/request/{unique}/{token}'

  def _call_portal_request(self, iface: str, method: str, signature: str, args: tuple, timeout_s: float = 120.0):
    token = f'skydive_{uuid.uuid4().hex}'
    req_path = self._request_object_path(token)
    done = threading.Event()
    outcome = {}

    def on_response(_conn, _sender, _path, _iface, _signal, params):
      code, results = params.unpack()
      outcome['code'] = int(code)
      outcome['results'] = results
      done.set()

    sub_id = self._bus.signal_subscribe(
      PORTAL_BUS,
      REQUEST_IFACE,
      'Response',
      req_path,
      None,
      self._Gio.DBusSignalFlags.NO_MATCH_RULE,
      on_response,
    )
    try:
      # Inject handle_token into the final a{sv} options dict.
      options = dict(args[-1])
      options['handle_token'] = self._GLib.Variant('s', token)
      call_args = (*args[:-1], options)
      ret = self._bus.call_sync(
        PORTAL_BUS,
        PORTAL_PATH,
        iface,
        method,
        self._GLib.Variant(signature, call_args),
        self._GLib.VariantType('(o)'),
        self._Gio.DBusCallFlags.NONE,
        15000,
        None,
      )
      returned_path = ret.unpack()[0]
      if returned_path != req_path:
        self._bus.signal_unsubscribe(sub_id)
        sub_id = self._bus.signal_subscribe(
          PORTAL_BUS,
          REQUEST_IFACE,
          'Response',
          returned_path,
          None,
          self._Gio.DBusSignalFlags.NO_MATCH_RULE,
          on_response,
        )
      if not done.wait(timeout_s):
        raise PortalError('timeout', f'Timed out waiting for {iface}.{method}')
      return outcome['code'], outcome['results']
    finally:
      if sub_id:
        try:
          self._bus.signal_unsubscribe(sub_id)
        except Exception:
          pass

  def _on_session_closed(self, _conn, _sender, _path, _iface, _signal, params):
    details = params.unpack() if params is not None else ()
    with self._state_lock:
      if self._revoked or self._closed:
        return
      self._revoked = True
      self._session_handle = None
      grabber = self._grabber
      self._grabber = None
    self._emit({
      'type': 'event',
      'event': 'revoked',
      'reason': 'portal_session_closed',
      'details': details[0] if details and isinstance(details[0], dict) else {},
    })
    if grabber is not None:
      grabber.close()

  def _require_active(self):
    with self._state_lock:
      if self._closed:
        raise PortalError('closed', 'Wayland Portal session is closed')
      if self._revoked or not self._session_handle:
        raise PortalError('revoked', 'Wayland Portal session was revoked or disconnected')
      return self._session_handle

  def _cleanup_session_only(self):
    with self._state_lock:
      session_handle = self._session_handle
      self._session_handle = None
      sub_id = self._closed_sub
      self._closed_sub = None
      grabber = self._grabber
      self._grabber = None
    if grabber is not None:
      grabber.close()
    if self._bus is not None and session_handle:
      try:
        self._bus.call_sync(
          PORTAL_BUS,
          session_handle,
          SESSION_IFACE,
          'Close',
          None,
          None,
          self._Gio.DBusCallFlags.NONE,
          1000,
          None,
        )
      except Exception:
        pass
    if self._bus is not None and sub_id:
      try:
        self._bus.signal_unsubscribe(sub_id)
      except Exception:
        pass

  def authorize(self, req: dict) -> dict:
    self._ensure_bus()
    GLib = self._GLib
    Gio = self._Gio

    requested_devices = int(req.get('devices', 0)) & DEVICE_POINTER
    rd_props = _get_props(self._bus, Gio, GLib, REMOTE_DESKTOP_IFACE) if requested_devices else {}
    sc_props = _get_props(self._bus, Gio, GLib, SCREENCAST_IFACE)
    rd_ver = int(rd_props.get('version', 0))
    sc_ver = int(sc_props.get('version', 1))
    avail_devices = int(rd_props.get('AvailableDeviceTypes', 0))
    avail_sources = int(sc_props.get('AvailableSourceTypes', 0))
    avail_cursors = int(sc_props.get('AvailableCursorModes', 0))

    device_mask = requested_devices & avail_devices
    session_iface = REMOTE_DESKTOP_IFACE if device_mask else SCREENCAST_IFACE
    session_token = f'skydive_sess_{uuid.uuid4().hex}'
    code, res = self._call_portal_request(
      session_iface,
      'CreateSession',
      '(a{sv})',
      ({'session_handle_token': GLib.Variant('s', session_token)},),
    )
    if code == 1:
      raise PortalError('user_denied', 'User cancelled Wayland Portal session creation')
    if code != 0 or 'session_handle' not in res:
      raise PortalError('portal_error', f'CreateSession failed with response {code}')

    session_handle = str(res['session_handle'])
    with self._state_lock:
      self._session_handle = session_handle
      self._revoked = False
    self._closed_sub = self._bus.signal_subscribe(
      PORTAL_BUS,
      SESSION_IFACE,
      'Closed',
      session_handle,
      None,
      Gio.DBusSignalFlags.NONE,
      self._on_session_closed,
    )

    try:
      if device_mask:
        dev_opts = {'types': GLib.Variant('u', device_mask)}
        if rd_ver >= 2:
          if req.get('persistMode') in (0, 1, 2):
            dev_opts['persist_mode'] = GLib.Variant('u', int(req['persistMode']))
          restore_token = req.get('restoreToken')
          if isinstance(restore_token, str) and restore_token:
            dev_opts['restore_token'] = GLib.Variant('s', restore_token)

        code, _ = self._call_portal_request(
          REMOTE_DESKTOP_IFACE,
          'SelectDevices',
          '(oa{sv})',
          (session_handle, dev_opts),
        )
        if code == 1:
          raise PortalError('user_denied', 'User cancelled RemoteDesktop device selection')
        if code != 0:
          raise PortalError('portal_error', f'SelectDevices failed with response {code}')

      source_mask = int(req.get('sourceTypes', SOURCE_MONITOR)) & (avail_sources or SOURCE_MONITOR)
      if not source_mask:
        raise PortalError('unsupported', 'Portal cannot share a monitor')
      sc_opts = {
        'types': GLib.Variant('u', source_mask),
        'multiple': GLib.Variant('b', False),
      }
      preferred_cursor = int(req.get('cursorMode', CURSOR_HIDDEN))
      if avail_cursors & preferred_cursor:
        sc_opts['cursor_mode'] = GLib.Variant('u', preferred_cursor)
      elif avail_cursors & CURSOR_EMBEDDED:
        sc_opts['cursor_mode'] = GLib.Variant('u', CURSOR_EMBEDDED)

      code, _ = self._call_portal_request(
        SCREENCAST_IFACE,
        'SelectSources',
        '(oa{sv})',
        (session_handle, sc_opts),
      )
      if code == 1:
        raise PortalError('user_denied', 'User cancelled ScreenCast source selection')
      if code != 0:
        raise PortalError('portal_error', f'SelectSources failed with response {code}')

      parent_window = str(req.get('parentWindow', '') or '')
      code, start_res = self._call_portal_request(
        session_iface,
        'Start',
        '(osa{sv})',
        (session_handle, parent_window, {}),
        timeout_s=180.0,
      )
      if code == 1:
        raise PortalError('user_denied', 'User denied Wayland Portal RemoteDesktop/ScreenCast authorization')
      if code != 0:
        raise PortalError('portal_error', f'Portal Start failed with response {code}')

      granted_devices = int(start_res.get('devices', 0)) & device_mask
      raw_streams = start_res.get('streams') or []
      streams = [parse_stream_entry(entry) for entry in raw_streams]
      if len(streams) != 1 or streams[0]['sourceType'] != SOURCE_MONITOR or streams[0]['width'] <= 0 or streams[0]['height'] <= 0:
        raise PortalError('portal_error', 'Portal Start returned no valid ScreenCast stream dimensions')

      pipewire_available = False
      if self._gst_ok:
        try:
          ret, fd_list = self._bus.call_with_unix_fd_list_sync(
            PORTAL_BUS,
            PORTAL_PATH,
            SCREENCAST_IFACE,
            'OpenPipeWireRemote',
            GLib.Variant('(oa{sv})', (session_handle, {})),
            GLib.VariantType('(h)'),
            Gio.DBusCallFlags.NONE,
            5000,
            None,
            None,
          )
          fd_idx = int(ret.unpack()[0])
          pw_fd = fd_list.get(fd_idx)
          serial = raw_streams[0][1].get('pipewire-serial')
          self._grabber = PipeWireGrabber(self._Gst, pw_fd, streams[0]['nodeId'], serial)
          pipewire_available = True
        except Exception:
          pipewire_available = False

      with self._state_lock:
        self._granted_devices = granted_devices
        self._streams = streams

      restore_out = start_res.get('restore_token')
      return {
        'sessionHandle': session_handle,
        'portal': {
          'remoteDesktopVersion': rd_ver,
          'screenCastVersion': sc_ver,
          'availableDeviceTypes': avail_devices,
          'availableSourceTypes': avail_sources,
          'availableCursorModes': avail_cursors,
        },
        'devices': granted_devices,
        'streams': streams,
        'restoreToken': str(restore_out) if isinstance(restore_out, str) and restore_out else None,
        'pipewireCaptureAvailable': pipewire_available,
        'capabilities': {
          # XDG Desktop Portal RemoteDesktop does not expose global pointer readback,
          # hardware key/button state, or active foreground window ownership.
          'pointerSample': False,
          'pointerButtons': False,
          'keyState': False,
          'focusTracking': False,
          'windowActivation': False,
        },
      }
    except Exception:
      self._cleanup_session_only()
      raise

  def capture(self, req: dict) -> dict:
    self._require_active()
    grabber = self._grabber
    if grabber is None:
      raise PortalError('capture_unavailable', 'PipeWire stream capture is not available')
    frame = grabber.capture(int(req.get('timeoutMs', 4000)))
    self._require_active()
    return frame

  def pointer_motion_absolute(self, req: dict) -> dict:
    session_handle = self._require_active()
    if not (self._granted_devices & DEVICE_POINTER):
      raise PortalError('permission_denied', 'Pointer device was not authorized')
    stream_id = int(req['stream'])
    x = float(req['x'])
    y = float(req['y'])
    self._bus.call_sync(
      PORTAL_BUS,
      PORTAL_PATH,
      REMOTE_DESKTOP_IFACE,
      'NotifyPointerMotionAbsolute',
      self._GLib.Variant('(oa{sv}udd)', (session_handle, {}, stream_id, x, y)),
      None,
      self._Gio.DBusCallFlags.NONE,
      3000,
      None,
    )
    return {'ok': True}

  def pointer_button(self, req: dict) -> dict:
    session_handle = self._require_active()
    if not (self._granted_devices & DEVICE_POINTER):
      raise PortalError('permission_denied', 'Pointer device was not authorized')
    button = int(req['button'])
    down = bool(req['down'])
    self._bus.call_sync(
      PORTAL_BUS,
      PORTAL_PATH,
      REMOTE_DESKTOP_IFACE,
      'NotifyPointerButton',
      self._GLib.Variant('(oa{sv}iu)', (session_handle, {}, button, 1 if down else 0)),
      None,
      self._Gio.DBusCallFlags.NONE,
      3000,
      None,
    )
    if down:
      self._held_buttons.add(button)
    else:
      self._held_buttons.discard(button)
    return {'ok': True}

  def pointer_axis(self, req: dict) -> dict:
    session_handle = self._require_active()
    if not (self._granted_devices & DEVICE_POINTER):
      raise PortalError('permission_denied', 'Pointer device was not authorized')
    dy = int(req.get('dy', 0))
    dx = int(req.get('dx', 0))
    if dy:
      self._bus.call_sync(
        PORTAL_BUS,
        PORTAL_PATH,
        REMOTE_DESKTOP_IFACE,
        'NotifyPointerAxisDiscrete',
        self._GLib.Variant('(oa{sv}ui)', (session_handle, {}, 0, dy)),
        None,
        self._Gio.DBusCallFlags.NONE,
        3000,
        None,
      )
    if dx:
      self._bus.call_sync(
        PORTAL_BUS,
        PORTAL_PATH,
        REMOTE_DESKTOP_IFACE,
        'NotifyPointerAxisDiscrete',
        self._GLib.Variant('(oa{sv}ui)', (session_handle, {}, 1, dx)),
        None,
        self._Gio.DBusCallFlags.NONE,
        3000,
        None,
      )
    return {'ok': True}

  def keyboard_keysym(self, req: dict) -> dict:
    session_handle = self._require_active()
    if not (self._granted_devices & DEVICE_KEYBOARD):
      raise PortalError('permission_denied', 'Keyboard device was not authorized')
    keysym = int(req['keysym'])
    down = bool(req['down'])
    self._bus.call_sync(
      PORTAL_BUS,
      PORTAL_PATH,
      REMOTE_DESKTOP_IFACE,
      'NotifyKeyboardKeysym',
      self._GLib.Variant('(oa{sv}iu)', (session_handle, {}, keysym, 1 if down else 0)),
      None,
      self._Gio.DBusCallFlags.NONE,
      3000,
      None,
    )
    if down:
      self._held_keysyms.add(keysym)
    else:
      self._held_keysyms.discard(keysym)
    return {'ok': True}

  def close(self) -> dict:
    with self._state_lock:
      if self._closed:
        return {'closed': True}
      self._closed = True
      session_handle = self._session_handle
      self._session_handle = None
      grabber = self._grabber
      self._grabber = None
      held_buttons = list(self._held_buttons)
      self._held_buttons.clear()
      held_keysyms = list(self._held_keysyms)
      self._held_keysyms.clear()
      sub_id = self._closed_sub
      self._closed_sub = None
    if grabber is not None:
      grabber.close()
    if self._bus is not None and session_handle:
      for btn in held_buttons:
        try:
          self._bus.call_sync(
            PORTAL_BUS,
            PORTAL_PATH,
            REMOTE_DESKTOP_IFACE,
            'NotifyPointerButton',
            self._GLib.Variant('(oa{sv}iu)', (session_handle, {}, int(btn), 0)),
            None,
            self._Gio.DBusCallFlags.NONE,
            1000,
            None,
          )
        except Exception:
          pass
      for sym in held_keysyms:
        try:
          self._bus.call_sync(
            PORTAL_BUS,
            PORTAL_PATH,
            REMOTE_DESKTOP_IFACE,
            'NotifyKeyboardKeysym',
            self._GLib.Variant('(oa{sv}iu)', (session_handle, {}, int(sym), 0)),
            None,
            self._Gio.DBusCallFlags.NONE,
            1000,
            None,
          )
        except Exception:
          pass
      try:
        self._bus.call_sync(
          PORTAL_BUS,
          session_handle,
          SESSION_IFACE,
          'Close',
          None,
          None,
          self._Gio.DBusCallFlags.NONE,
          1000,
          None,
        )
      except Exception:
        pass
    if self._bus is not None and sub_id:
      try:
        self._bus.signal_unsubscribe(sub_id)
      except Exception:
        pass
    if self._loop is not None:
      try:
        self._loop.quit()
      except Exception:
        pass
    return {'closed': True}


def run_stdio():
  write_lock = threading.Lock()

  def emit(payload: dict):
    line = json.dumps(payload, separators=(',', ':'), ensure_ascii=False)
    with write_lock:
      try:
        sys.stdout.write(line + '\n')
        sys.stdout.flush()
      except BrokenPipeError:
        pass

  helper = WaylandPortalHelper(emit)

  def handle_signal(_signum, _frame):
    # Never acquire non-reentrant locks or perform blocking D-Bus calls inside a
    # signal handler (would deadlock if SIGTERM arrives during capture()).
    # Exiting immediately lets the OS close D-Bus and PipeWire FDs so the portal
    # daemon tears down the session cleanly.
    os._exit(0)

  signal.signal(signal.SIGTERM, handle_signal)
  signal.signal(signal.SIGINT, handle_signal)

  try:
    for raw in sys.stdin:
      line = raw.strip()
      if not line:
        continue
      req_id = None
      try:
        req = json.loads(line)
        if not isinstance(req, dict):
          raise PortalError('invalid_request', 'Request must be a JSON object')
        req_id = req.get('id')
        op = req.get('op')
        if op == 'probe':
          res = probe_environment()
        elif op == 'authorize':
          res = helper.authorize(req)
        elif op == 'capture':
          res = helper.capture(req)
        elif op == 'pointer_motion_absolute':
          res = helper.pointer_motion_absolute(req)
        elif op == 'pointer_button':
          res = helper.pointer_button(req)
        elif op == 'pointer_axis':
          res = helper.pointer_axis(req)
        elif op == 'keyboard_keysym':
          res = helper.keyboard_keysym(req)
        elif op == 'close':
          res = helper.close()
          emit({'id': req_id, 'ok': True, 'result': res})
          break
        else:
          raise PortalError('unknown_op', f'Unknown operation: {op}')
        emit({'id': req_id, 'ok': True, 'result': res})
      except PortalError as err:
        emit({'id': req_id, 'ok': False, 'code': err.code, 'message': err.message})
      except Exception as exc:
        emit({'id': req_id, 'ok': False, 'code': 'internal_error', 'message': str(exc)})
  finally:
    helper.close()


def main():
  if '--probe' in sys.argv[1:]:
    sys.stdout.write(json.dumps(probe_environment(), ensure_ascii=False) + '\n')
    sys.stdout.flush()
    return
  run_stdio()


if __name__ == '__main__':
  main()
