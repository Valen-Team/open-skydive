// Dedicated real-Windows capability probe for desktop/windows-input-verifier.mjs (#178).
// Modes:
//   --observe         Pure passive read-only inspection of the currently focused control (0 writes).
//   --probe-winforms  Opens a temporary WinForms window with blank TextBox controls, prepares
//                     states via the WinForms harness itself (never via the verifier), and checks
//                     every verifier outcome via real koffi COM UIA.
//   --probe-notepad       Opens a temporary empty .txt in Windows Notepad, inspects UIA patterns,
//                         raw DocumentRange text/caret/selection on blank document, and runs capture().
//   --probe-edge-cases    Opens real WPF target, ApprovalDialog, and non-activating TopMost occluder
//                         to verify target switch, sharing revocation, approval focus roundtrip,
//                         HiDPI 125% coordinate space mismatch, and repeated resource release cycles.
//   --probe-notepad-edges Opens two scratch tabs + real ApprovalDialog against Windows 11 Notepad.
//
// Run with existing node_modules if not installed in this worktree:
//   $env:NODE_PATH='<repo>\node_modules'; node tools/check-windows-input-verifier.mjs --probe-edge-cases
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { physicalRectToDip, winAxApi } from '../desktop/ax-windows.mjs'
import { createWindowsInputVerifier } from '../desktop/windows-input-verifier.mjs'

const args = new Set(process.argv.slice(2))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SCRATCH_NOTEPAD_TITLE_RE = /^(approval-blank\.txt|tab1-blank\.txt|tab2-blank\.txt|open-skydive-178-)/i

function enablePerMonitorDpi() {
  try {
    const koffi = createRequire(import.meta.url)('koffi')
    const user32 = koffi.load('user32.dll')
    const setCtx = user32.func('int SetProcessDpiAwarenessContext(intptr_t)')
    const ok = setCtx(-4) // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
    const getDpi = user32.func('uint32_t GetDpiForSystem()')
    const getSysMetrics = user32.func('int GetSystemMetrics(int)')
    const dpi = getDpi() || 96
    const scaleFactor = dpi / 96
    const physWidth = getSysMetrics(0)
    const physHeight = getSysMetrics(1)
    return {
      dpiAwareOk: ok !== 0,
      dpi,
      scaleFactor,
      physicalBounds: { x: 0, y: 0, width: physWidth, height: physHeight },
      display: {
        id: 1,
        bounds: {
          x: 0,
          y: 0,
          width: Math.round(physWidth / scaleFactor),
          height: Math.round(physHeight / scaleFactor),
        },
        scaleFactor,
        physicalOrigin: { x: 0, y: 0 },
      },
    }
  } catch {
    return { dpiAwareOk: false, dpi: 96, scaleFactor: 1, display: null }
  }
}

function wrapApiWithReadCounter(rawApi) {
  let textReads = 0
  const proxy = new Proxy(rawApi, {
    get(target, prop) {
      if (prop === 'textReads') return textReads
      if (prop === 'readTextState') {
        return (...callArgs) => {
          textReads++
          return target.readTextState(...callArgs)
        }
      }
      const val = target[prop]
      return typeof val === 'function' ? val.bind(target) : val
    },
  })
  return proxy
}

function listNotepadProcesses() {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "Get-Process -Name Notepad -ErrorAction SilentlyContinue | Select-Object Id, MainWindowTitle | ConvertTo-Json -Compress",
      ],
      { encoding: 'utf8', timeout: 5000 },
    ).trim()
    if (!out) return []
    const parsed = JSON.parse(out)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

function closeScratchNotepadByTitle(allowedPids = null) {
  const closed = []
  for (const proc of listNotepadProcesses()) {
    const id = Number(proc?.Id)
    const title = String(proc?.MainWindowTitle || '')
    if (!id) continue
    if (allowedPids && !allowedPids.has(id)) continue
    if (SCRATCH_NOTEPAD_TITLE_RE.test(title)) {
      try {
        execFileSync('powershell.exe', ['-NoProfile', '-Command', `Stop-Process -Id ${id} -Force -ErrorAction SilentlyContinue`], {
          timeout: 3000,
        })
        closed.push({ id, title })
      } catch {}
    }
  }
  return closed
}

function getProcName(pid) {
  try {
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `(Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue).ProcessName`],
      { encoding: 'utf8', timeout: 3000 },
    ).trim()
  } catch {
    return ''
  }
}

function restoreWindowForeground(hwndStr) {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class RFg { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f); [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool fAltTab); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f); [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId(); public static void Force(IntPtr h) { ShowWindow(h, 9); SetWindowPos(h, (IntPtr)(-1), 0, 0, 0, 0, 3); SetWindowPos(h, (IntPtr)(-2), 0, 0, 0, 0, 3); BringWindowToTop(h); IntPtr fg = GetForegroundWindow(); if (fg == h) return; uint d; uint fgT = GetWindowThreadProcessId(fg, out d); uint curT = GetCurrentThreadId(); if (fgT != 0 && fgT != curT) AttachThreadInput(fgT, curT, true); SetForegroundWindow(h); if (fgT != 0 && fgT != curT) AttachThreadInput(fgT, curT, false); if (GetForegroundWindow() != h) SwitchToThisWindow(h, true); } }'; [RFg]::Force([IntPtr]::new(${hwndStr}))`,
    ],
    { timeout: 3000 },
  )
}

function inspectFocusedRaw(api) {
  const hwnd = api.getForegroundWindow()
  const focused = api.getFocusedElement()
  if (!focused?.ref) {
    return { hwnd, hasFocused: false, reason: focused?.accessDenied ? 'access_denied' : focused?.reason || 'none' }
  }
  const ref = focused.ref
  try {
    const info = api.getElementInfo(ref)
    const runtimeId = api.getRuntimeId(ref)
    const automationId = api.getAutomationId(ref)
    const frameworkId = api.getFrameworkId(ref)
    const textState = api.readTextState(ref, { authorized: true })
    // Report only structural metadata & safe lengths (or exact test marker lengths), never arbitrary user text.
    const rawMeta = textState.ok
      ? {
          ok: true,
          patterns: textState.patterns,
          supportedSelection: textState.supportedSelection,
          isReadOnly: textState.isReadOnly,
          textUtf16Len: textState.text.length,
          textCodePoints: Array.from(textState.text).length,
          textCharCodesTail: Array.from(textState.text.slice(-4)).map((c) => c.charCodeAt(0)),
          selectionCount: textState.selectionCount,
          selectionEmpty: textState.selectionEmpty,
          selectionStartUtf16: textState.selectionStartUtf16,
          selectionEndUtf16: textState.selectionEndUtf16,
          selectionAtStart: textState.selectionAtStart,
          selectionAtEnd: textState.selectionAtEnd,
          caretActive: textState.caretActive,
          caretDegenerate: textState.caretDegenerate,
          caretMatchesSelection: textState.caretMatchesSelection,
          caretAtEnd: textState.caretAtEnd,
        }
      : textState
    return {
      hwnd,
      hasFocused: true,
      info: info
        ? {
            controlType: info.controlType,
            processId: info.processId,
            isPassword: info.isPassword,
            hasKeyboardFocus: info.hasKeyboardFocus,
            isEnabled: info.isEnabled,
            isOffscreen: info.isOffscreen,
            nativeWindowHandle: info.nativeWindowHandle,
            className: info.className,
            ariaRole: info.ariaRole,
            localizedControlType: info.localizedControlType,
          }
        : null,
      runtimeId,
      automationId,
      frameworkId,
      textState: rawMeta,
    }
  } finally {
    api.release(ref)
  }
}

async function runObserve() {
  const api = winAxApi()
  if (!api.isSupported() || !api.isAvailable()) {
    console.log(JSON.stringify({ mode: 'observe', ok: false, reason: 'uia_unavailable' }, null, 2))
    return
  }
  try {
    console.log(
      JSON.stringify(
        {
          mode: 'observe',
          platform: process.platform,
          arch: process.arch,
          osVersion: process.env.OS,
          focused: inspectFocusedRaw(api),
        },
        null,
        2,
      ),
    )
  } finally {
    api.close()
  }
}

async function runWinFormsProbe({ richEdit = false } = {}) {
  const controlTypeName = richEdit ? 'RichTextBox' : 'TextBox'
  const dir = mkdtempSync(join(tmpdir(), 'skydive-178-wf-'))
  const psPath = join(dir, 'probe.ps1')
  const cmdFile = join(dir, 'cmd.txt')
  const ackFile = join(dir, 'ack.txt')
  const psScriptFixed = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win32Fg {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object System.Windows.Forms.Form
$form.Text = "OpenSkydive178Probe"
$form.Width = 520
$form.Height = 260
$form.StartPosition = "CenterScreen"
$form.TopMost = $true

$tbA = New-Object System.Windows.Forms.${controlTypeName}
$tbA.Name = "fieldA"
$tbA.Multiline = $true
$tbA.Left = 20; $tbA.Top = 20; $tbA.Width = 460; $tbA.Height = 70
$form.Controls.Add($tbA)

$tbB = New-Object System.Windows.Forms.${controlTypeName}
$tbB.Name = "fieldB"
$tbB.Left = 20; $tbB.Top = 110; $tbB.Width = 460; $tbB.Height = 28
$form.Controls.Add($tbB)

$tbPwd = New-Object System.Windows.Forms.TextBox
$tbPwd.Name = "fieldPwd"
$tbPwd.UseSystemPasswordChar = $true
$tbPwd.Left = 20; $tbPwd.Top = 155; $tbPwd.Width = 460; $tbPwd.Height = 28
$form.Controls.Add($tbPwd)

$cmdPath = '${cmdFile.replaceAll("'", "''")}'
$ackPath = '${ackFile.replaceAll("'", "''")}'
$lastSeq = 0

$form.Add_Shown({
  [Win32Fg]::ShowWindow($form.Handle, 5) | Out-Null
  [Win32Fg]::SetForegroundWindow($form.Handle) | Out-Null
  $tbA.Focus() | Out-Null
  [System.IO.File]::WriteAllText($ackPath, "0:READY:" + $PID + ":" + $form.Handle.ToInt64(), [System.Text.Encoding]::UTF8)
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 30
$timer.Add_Tick({
  if (-not (Test-Path $cmdPath)) { return }
  $raw = [System.IO.File]::ReadAllText($cmdPath, [System.Text.Encoding]::UTF8)
  if (-not $raw) { return }
  $idx = $raw.IndexOf(':')
  if ($idx -le 0) { return }
  $seq = [int]$raw.Substring(0, $idx)
  if ($seq -le $lastSeq) { return }
  $lastSeq = $seq
  $line = $raw.Substring($idx + 1)
  if ($line -eq "QUIT") {
    $timer.Stop()
    [System.IO.File]::WriteAllText($ackPath, "\${seq}:OK:QUIT", [System.Text.Encoding]::UTF8)
    $form.Close()
    return
  }
  $parts = $line.Split("|", 4)
  $cmd = $parts[0]
  if ($cmd -eq "FOCUS_FG") {
    [Win32Fg]::ShowWindow($form.Handle, 5) | Out-Null
    [Win32Fg]::SetForegroundWindow($form.Handle) | Out-Null
    $tbA.Focus() | Out-Null
  } elseif ($cmd -eq "SET") {
    $target = if ($parts[1] -eq "B") { $tbB } elseif ($parts[1] -eq "P") { $tbPwd } else { $tbA }
    $target.Focus() | Out-Null
    $target.Text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[2]))
    $target.SelectionStart = $target.Text.Length
    $target.SelectionLength = 0
  } elseif ($cmd -eq "SEL") {
    $target = if ($parts[1] -eq "B") { $tbB } elseif ($parts[1] -eq "P") { $tbPwd } else { $tbA }
    $target.Focus() | Out-Null
    $target.SelectionStart = [int]$parts[2]
    $target.SelectionLength = [int]$parts[3]
  }
  [System.IO.File]::WriteAllText($ackPath, "\${seq}:OK:$cmd", [System.Text.Encoding]::UTF8)
})
$timer.Start()
[System.Windows.Forms.Application]::Run($form)
`
  writeFileSync(psPath, '\ufeff' + psScriptFixed, 'utf8')
  const { readFileSync, existsSync } = await import('node:fs')
  const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', psPath], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
  let seq = 0
  const waitAck = async (expectedSeq, ms = 8000) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      if (existsSync(ackFile)) {
        const text = readFileSync(ackFile, 'utf8').trim()
        if (text.startsWith(`${expectedSeq}:`)) return text.slice(`${expectedSeq}:`.length)
      }
      await sleep(30)
    }
    throw Error(`probe timeout waiting for ack ${expectedSeq}; stderr=${stderr.slice(0, 400)}`)
  }
  const send = async (cmd) => {
    seq++
    writeFileSync(cmdFile, `${seq}:${cmd}`, 'utf8')
    await waitAck(seq)
    await sleep(100)
  }
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')

  const api = winAxApi()
  const verifier = createWindowsInputVerifier({ api })
  const results = {}
  try {
    const ready = await waitAck(0, 12000)
    const [, pidStr, hwndStr] = ready.split(':')
    const windowId = `${pidStr}:${hwndStr}`
    await sleep(250)
    await send('FOCUS_FG')
    results.targetWindow = windowId
    results.initialMetadata = inspectFocusedRaw(api)

    // 1. Empty capture for Chinese text
    const authZh = { granted: true, taskId: 'probe-zh', approvalId: 'a1' }
    const capZh = await verifier.capture({
      authorization: authZh,
      window: { windowId },
      scope: { shared: true },
      expectedText: '项目计划',
    })
    results.captureEmptyZh = capZh

    if (capZh.status === 'captured') {
      await send(`SET|A|${b64('项目')}`)
      results.partialZhPrefix = await verifier.check({ token: capZh.token, authorization: authZh, window: { windowId }, scope: { shared: true } })

      await send(`SET|A|${b64('项目计划')}`)
      results.completeZh = await verifier.check({ token: capZh.token, authorization: authZh, window: { windowId }, scope: { shared: true } })

      await send(`SET|A|${b64('新项目')}`)
      results.manualEdit = await verifier.check({ token: capZh.token, authorization: authZh, window: { windowId }, scope: { shared: true } })

      await send(`SET|A|${b64('')}`)
      results.cleared = await verifier.check({ token: capZh.token, authorization: authZh, window: { windowId }, scope: { shared: true } })

      await send(`SET|A|${b64('项目')}`)
      await send('SEL|A|1|0')
      results.caretMoved = await verifier.check({ token: capZh.token, authorization: authZh, window: { windowId }, scope: { shared: true } })

      await send('SEL|A|0|1')
      results.nonEmptySelection = await verifier.check({ token: capZh.token, authorization: authZh, window: { windowId }, scope: { shared: true } })

      await send(`SET|B|${b64('')}`)
      results.sameWindowFieldSwitch = await verifier.check({ token: capZh.token, authorization: authZh, window: { windowId }, scope: { shared: true } })

      await send(`SET|P|${b64('pw')}`)
      results.passwordFocused = await verifier.check({ token: capZh.token, authorization: authZh, window: { windowId }, scope: { shared: true } })
      verifier.release(capZh.token)
    }

    // 2. Emoji surrogate pair probe
    await send(`SET|A|${b64('')}`)
    const authEmoji = { granted: true, taskId: 'probe-emoji', approvalId: 'a2' }
    const capEmoji = await verifier.capture({
      authorization: authEmoji,
      window: { windowId },
      scope: { shared: true },
      expectedText: '发布🚀完成👍',
    })
    results.captureEmptyEmoji = capEmoji
    if (capEmoji.status === 'captured') {
      await send(`SET|A|${b64('发布🚀')}`)
      results.partialEmojiPrefix = await verifier.check({
        token: capEmoji.token,
        authorization: authEmoji,
        window: { windowId },
        scope: { shared: true },
      })
      await send(`SET|A|${b64('发布🚀完成👍')}`)
      results.completeEmoji = await verifier.check({
        token: capEmoji.token,
        authorization: authEmoji,
        window: { windowId },
        scope: { shared: true },
      })
      verifier.release(capEmoji.token)
    }

    // 3. CRLF multiline probe
    await send(`SET|A|${b64('')}`)
    const authCrlf = { granted: true, taskId: 'probe-crlf', approvalId: 'a3' }
    const capCrlf = await verifier.capture({
      authorization: authCrlf,
      window: { windowId },
      scope: { shared: true },
      expectedText: 'Line1\r\nLine2',
    })
    if (capCrlf.status === 'captured') {
      await send(`SET|A|${b64('Line1\r\n')}`)
      results.crlfPrefix = await verifier.check({
        token: capCrlf.token,
        authorization: authCrlf,
        window: { windowId },
        scope: { shared: true },
      })
      await send(`SET|A|${b64('Line1\r\nLine2')}`)
      results.crlfComplete = await verifier.check({
        token: capCrlf.token,
        authorization: authCrlf,
        window: { windowId },
        scope: { shared: true },
      })
      verifier.release(capCrlf.token)
    }

    // 4. Password initial capture rejection
    await send(`SET|P|${b64('')}`)
    results.passwordInitialCapture = await verifier.capture({
      authorization: { granted: true, taskId: 'probe-pwd', approvalId: 'a4' },
      window: { windowId },
      scope: { shared: true },
      expectedText: 'secret',
    })

    // 5. Wrong window check
    results.wrongWindowCheck = await verifier.capture({
      authorization: { granted: true, taskId: 'probe-win', approvalId: 'a5' },
      window: { windowId: `${pidStr}:999999` },
      scope: { shared: true },
      expectedText: 'abc',
    })

    console.log(JSON.stringify({ mode: richEdit ? 'winforms-richedit' : 'winforms-textbox', ok: true, results }, null, 2))
  } finally {
    try {
      seq++
      writeFileSync(cmdFile, `${seq}:QUIT`, 'utf8')
    } catch {}
    verifier.dispose()
    await sleep(250)
    try {
      child.kill()
    } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
}

async function runNotepadProbe() {
  const { execFileSync } = await import('node:child_process')
  const dir = mkdtempSync(join(tmpdir(), 'skydive-178-np-'))
  const file = join(dir, 'open-skydive-178-blank.txt')
  writeFileSync(file, '', 'utf8')
  const child = spawn('notepad.exe', [file], { stdio: 'ignore' })
  const api = winAxApi()
  const verifier = createWindowsInputVerifier({ api })
  const getProcName = (pid) => {
    try {
      return execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', `(Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue).ProcessName`],
        { encoding: 'utf8', timeout: 3000 },
      ).trim()
    } catch {
      return ''
    }
  }
  try {
    // Poll briefly for actual Notepad window (not an IDE/browser tab) to take foreground.
    let hwnd = null
    let pid = null
    let procName = ''
    const deadline = Date.now() + 6000
    let lastFocused = null
    while (Date.now() < deadline) {
      await sleep(250)
      const wins = api.onScreenWindows()
      const fg = api.getForegroundWindow()
      const fgWin = wins.find((w) => w.hwnd === fg)
      if (!fgWin) continue
      const pName = getProcName(fgWin.pid)
      if (!/^notepad$/i.test(pName)) continue
      lastFocused = inspectFocusedRaw(api)
      if (lastFocused.hasFocused && [50030, 50004].includes(lastFocused.info?.controlType)) {
        hwnd = fgWin.hwnd
        pid = fgWin.pid
        procName = pName
        break
      }
    }
    const windowId = pid && hwnd ? `${pid}:${hwnd}` : null
    const captureRes = windowId
      ? await verifier.capture({
          authorization: { granted: true, taskId: 'probe-np', approvalId: 'np1' },
          window: { windowId },
          scope: { shared: true },
          expectedText: '项目计划',
        })
      : { status: 'unknown', reason: 'notepad_not_foreground' }
    if (captureRes.status === 'captured') verifier.release(captureRes.token)
    console.log(
      JSON.stringify(
        {
          mode: 'notepad',
          spawnedPid: child.pid,
          foregroundProcess: procName || null,
          detectedWindowId: windowId,
          focused: lastFocused,
          captureEmptyResult: captureRes,
        },
        null,
        2,
      ),
    )
  } finally {
    verifier.dispose()
    try {
      child.kill()
    } catch {}
    await sleep(200)
    rmSync(dir, { recursive: true, force: true })
  }
}

async function runEdgeCasesProbe() {
  const dpiInfo = enablePerMonitorDpi()
  const dir = mkdtempSync(join(tmpdir(), 'skydive-178-edge-'))
  const psPath = join(dir, 'wpf-edge.ps1')
  const cmdFile = join(dir, 'cmd')
  const ackFile = join(dir, 'ack')
  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class EdgeWin32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern int SetProcessDpiAwarenessContext(IntPtr value);
  public static bool ForceForeground(IntPtr hWnd) {
    ShowWindow(hWnd, 5);
    IntPtr fg = GetForegroundWindow();
    if (fg == hWnd) return true;
    uint dummy;
    uint fgTid = GetWindowThreadProcessId(fg, out dummy);
    uint curTid = GetCurrentThreadId();
    if (fgTid != 0 && fgTid != curTid) AttachThreadInput(fgTid, curTid, true);
    bool ok = SetForegroundWindow(hWnd);
    if (fgTid != 0 && fgTid != curTid) AttachThreadInput(fgTid, curTid, false);
    return GetForegroundWindow() == hWnd || ok;
  }
}
"@
try { [EdgeWin32]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null } catch {}
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

$win = New-Object System.Windows.Window
$win.Title = "OpenSkydive178WpfTarget"
$win.Width = 520; $win.Height = 290
$win.Left = 100; $win.Top = 100
$win.Topmost = $true

$panel = New-Object System.Windows.Controls.StackPanel
$panel.Margin = New-Object System.Windows.Thickness(16)

$tbA = New-Object System.Windows.Controls.TextBox
$tbA.Name = "fieldA"
$tbA.AcceptsReturn = $true
$tbA.Height = 76
$tbA.Margin = New-Object System.Windows.Thickness(0, 0, 0, 10)
$panel.Children.Add($tbA) | Out-Null

$tbB = New-Object System.Windows.Controls.TextBox
$tbB.Name = "fieldB"
$tbB.Height = 32
$tbB.Margin = New-Object System.Windows.Thickness(0, 0, 0, 10)
$panel.Children.Add($tbB) | Out-Null

$btnOk = New-Object System.Windows.Controls.Button
$btnOk.Name = "btnOk"
$btnOk.Content = "OK"
$btnOk.Height = 32
$btnOk.Margin = New-Object System.Windows.Thickness(0, 0, 0, 10)
$panel.Children.Add($btnOk) | Out-Null

$tbPwd = New-Object System.Windows.Controls.PasswordBox
$tbPwd.Name = "fieldPwd"
$tbPwd.Height = 32
$panel.Children.Add($tbPwd) | Out-Null

$win.Content = $panel

$appr = New-Object System.Windows.Window
$appr.Title = "OpenSkydive178ApprovalDialog"
$appr.Width = 360; $appr.Height = 160
$appr.Left = 700; $appr.Top = 140
$appr.Topmost = $true
$apprBtn = New-Object System.Windows.Controls.Button
$apprBtn.Content = "Approve"
$apprBtn.Width = 100; $apprBtn.Height = 32
$appr.Content = $apprBtn

$occ = New-Object System.Windows.Window
$occ.Title = "OpenSkydive178Occluder"
$occ.Width = 220; $occ.Height = 80
$occ.WindowStyle = [System.Windows.WindowStyle]::None
$occ.ShowActivated = $false
$occ.Topmost = $true
$occ.AllowsTransparency = $false
$occ.Background = [System.Windows.Media.Brushes]::LightCoral
$occLbl = New-Object System.Windows.Controls.TextBlock
$occLbl.Text = "Occluder"
$occLbl.Margin = New-Object System.Windows.Thickness(8)
$occ.Content = $occLbl

$script:cmdDir = '${dir.replaceAll("'", "''")}'
$script:nextSeq = 1

function Write-Ack([int]$ackSeq, [string]$msg) {
  $target = Join-Path $script:cmdDir ("ack." + $ackSeq + ".txt")
  $tmp = $target + ".tmp"
  [System.IO.File]::WriteAllText($tmp, $msg, [System.Text.Encoding]::UTF8)
  Move-Item -LiteralPath $tmp -Destination $target -Force
}

function Focus-Control([string]$target) {
  $wih = New-Object System.Windows.Interop.WindowInteropHelper($win)
  [EdgeWin32]::ForceForeground($wih.Handle) | Out-Null
  $win.Activate() | Out-Null
  if ($target -eq "B") {
    $tbB.Focus() | Out-Null
  } elseif ($target -eq "BTN") {
    $btnOk.Focus() | Out-Null
  } elseif ($target -eq "PWD") {
    $tbPwd.Focus() | Out-Null
  } elseif ($target -eq "A_SELECT_ALL") {
    $tbA.Focus() | Out-Null
    $tbA.SelectAll()
  } elseif ($target -eq "A_CARET_MID") {
    $tbA.Focus() | Out-Null
    $tbA.Select(1, 0)
  } else {
    $tbA.Focus() | Out-Null
    $tbA.Select($tbA.Text.Length, 0)
  }
}

$win.Add_ContentRendered({
  $wih = New-Object System.Windows.Interop.WindowInteropHelper($win)
  [EdgeWin32]::ForceForeground($wih.Handle) | Out-Null
  $win.Activate() | Out-Null
  $tbA.Focus() | Out-Null
  Write-Ack 0 ("READY:" + $PID + ":" + $wih.Handle.ToInt64())
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(25)
$timer.Add_Tick({
  $curFile = Join-Path $script:cmdDir ("cmd." + $script:nextSeq + ".txt")
  if (-not (Test-Path -LiteralPath $curFile)) { return }
  try {
    $line = [System.IO.File]::ReadAllText($curFile, [System.Text.Encoding]::UTF8)
  } catch {
    return
  }
  $seq = $script:nextSeq
  $script:nextSeq++
  if ($line -eq "QUIT") {
    $timer.Stop()
    try { $occ.Close() } catch {}
    try { $appr.Close() } catch {}
    Write-Ack $seq "OK:QUIT"
    $win.Close()
    return
  }
  $parts = $line.Split("|", 4)
  $cmd = $parts[0]
  $extra = ""
  if ($cmd -eq "SET_A") {
    $tbA.Focus() | Out-Null
    $tbA.Text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[1]))
    $tbA.Select($tbA.Text.Length, 0)
  } elseif ($cmd -eq "FOCUS") {
    Focus-Control $parts[1]
  } elseif ($cmd -eq "SHOW_APPROVAL") {
    $appr.Show()
    $aih = New-Object System.Windows.Interop.WindowInteropHelper($appr)
    [EdgeWin32]::ForceForeground($aih.Handle) | Out-Null
    $appr.Activate() | Out-Null
    $apprBtn.Focus() | Out-Null
    $extra = ":" + $aih.Handle.ToInt64() + ":" + [EdgeWin32]::GetForegroundWindow().ToInt64()
  } elseif ($cmd -eq "HIDE_APPROVAL") {
    $appr.Hide()
    Focus-Control $parts[1]
    $wih = New-Object System.Windows.Interop.WindowInteropHelper($win)
    $extra = ":" + $wih.Handle.ToInt64() + ":" + [EdgeWin32]::GetForegroundWindow().ToInt64()
  } elseif ($cmd -eq "SHOW_OCCLUDER") {
    $pt = $tbA.PointToScreen([System.Windows.Point]::new(10, 10))
    $occ.Show()
    $oih = New-Object System.Windows.Interop.WindowInteropHelper($occ)
    $HWND_TOPMOST = [IntPtr](-1)
    $SWP_NOACTIVATE = 0x0010
    $SWP_SHOWWINDOW = 0x0040
    [EdgeWin32]::SetWindowPos($oih.Handle, $HWND_TOPMOST, [int]$pt.X, [int]$pt.Y, 200, 60, ($SWP_NOACTIVATE -bor $SWP_SHOWWINDOW)) | Out-Null
    $extra = ":" + $oih.Handle.ToInt64() + ":" + [EdgeWin32]::GetForegroundWindow().ToInt64()
  } elseif ($cmd -eq "HIDE_OCCLUDER") {
    $occ.Hide()
    $extra = ":" + [EdgeWin32]::GetForegroundWindow().ToInt64()
  }
  Write-Ack $seq "OK:$cmd$extra"
})
$timer.Start()
$app = New-Object System.Windows.Application
$app.ShutdownMode = [System.Windows.ShutdownMode]::OnMainWindowClose
$app.Run($win) | Out-Null
`
  writeFileSync(psPath, '\ufeff' + psScript, 'utf8')
  const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', psPath], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
  let seq = 0
  const waitAck = async (expectedSeq, ms = 12000) => {
    const target = `${ackFile}.${expectedSeq}.txt`
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      if (existsSync(target)) {
        try {
          return readFileSync(target, 'utf8').trim()
        } catch {}
      }
      await sleep(20)
    }
    throw Error(`edge probe timeout waiting for ack ${expectedSeq}; stderr=${stderr.slice(0, 500)}`)
  }
  const send = async (cmd) => {
    seq++
    const target = `${cmdFile}.${seq}.txt`
    writeFileSync(target, cmd, 'utf8')
    const ack = await waitAck(seq)
    await sleep(80)
    return ack
  }
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')

  const rawApi = winAxApi()
  const spyApi = wrapApiWithReadCounter(rawApi)
  const verifier = createWindowsInputVerifier({ api: spyApi })
  const display = dpiInfo.display
  const scopeDip = {
    shared: true,
    area: display ? { ...display.bounds } : { x: 0, y: 0, width: 1536, height: 960 },
    ...(display ? { display, displays: [display] } : {}),
  }

  const runCheck = async (label, token, req) => {
    const beforeReads = spyApi.textReads
    const res = await verifier.check({ token, ...req })
    return { label, result: res, textReadsDelta: spyApi.textReads - beforeReads }
  }

  const results = { dpiInfo, checks: [] }
  try {
    const ready = await waitAck(0, 15000)
    const [, pidStr, hwndStr] = ready.split(':')
    const windowId = `${pidStr}:${hwndStr}`
    await sleep(200)
    await send('FOCUS|A')

    const meta = inspectFocusedRaw(rawApi)
    const elemRef = rawApi.getFocusedElement()
    let elemRectPhys = null
    if (elemRef?.ref) {
      elemRectPhys = rawApi.getElementInfo(elemRef.ref)?.rect ?? null
      rawApi.release(elemRef.ref)
    }
    const dipElemRect = elemRectPhys && display ? physicalRectToDip(elemRectPhys, { display }) : null
    results.targetWindow = windowId
    results.initialMeta = { ...meta, elemRectPhys, dipElemRect }

    // 1. Initial capture with numeric approvalId + 125% DIP scope
    const auth = { granted: true, taskId: 'edge-wpf', approvalId: 101 }
    const cap = await verifier.capture({
      authorization: auth,
      window: { windowId },
      scope: scopeDip,
      expectedText: '项目计划',
    })
    results.initialCapture = cap
    if (cap.status !== 'captured') {
      throw Error(`initial capture failed: ${JSON.stringify({ cap, fgHwnd: rawApi.getForegroundWindow(), windowId, initialMeta: results.initialMeta })}`)
    }

    // 2. Partial Chinese prefix
    await send(`SET_A|${b64('项目')}`)
    results.checks.push(
      await runCheck('partial_zh_prefix', cap.token, {
        authorization: { granted: true, taskId: 'edge-wpf', approvalId: '101' },
        window: { windowId },
        scope: scopeDip,
      }),
    )

    // 3. Approval-period focus changes
    const apprAck = await send('SHOW_APPROVAL')
    const [, , apprHwnd, fgOnAppr] = apprAck.split(':')
    results.approvalForeground = { approvalHwnd: apprHwnd, fgBeforeCheck: fgOnAppr }
    results.checks.push(
      await runCheck('approval_steals_focus', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )
    results.approvalForeground.fgAfterCheck = rawApi.getForegroundWindow()

    await send('HIDE_APPROVAL|A')
    results.checks.push(
      await runCheck('approval_returns_to_fieldA', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )

    await send('SHOW_APPROVAL')
    await send('HIDE_APPROVAL|B')
    results.checks.push(
      await runCheck('approval_returns_to_fieldB', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )

    await send('SHOW_APPROVAL')
    await send('HIDE_APPROVAL|BTN')
    results.checks.push(
      await runCheck('approval_returns_to_button', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )

    await send('SHOW_APPROVAL')
    await send('HIDE_APPROVAL|PWD')
    results.checks.push(
      await runCheck('approval_returns_to_password', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )

    await send('SHOW_APPROVAL')
    await send('HIDE_APPROVAL|A_SELECT_ALL')
    results.checks.push(
      await runCheck('approval_returns_with_selection', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )

    await send('SHOW_APPROVAL')
    await send('HIDE_APPROVAL|A_CARET_MID')
    results.checks.push(
      await runCheck('approval_returns_with_caret_moved', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )

    // 4. Target switching
    await send('FOCUS|A')
    results.checks.push(
      await runCheck('restored_fieldA_ok', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )
    await send('FOCUS|B')
    results.checks.push(
      await runCheck('switch_to_fieldB_same_window', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )
    await send('SHOW_APPROVAL')
    results.checks.push(
      await runCheck('switch_to_second_window_same_pid', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )
    await send('HIDE_APPROVAL|A')

    // 5. Sharing revocation & occlusion
    results.checks.push(
      await runCheck('scope_shared_false', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: { shared: false },
      }),
    )
    results.checks.push(
      await runCheck('scope_omitted', cap.token, {
        authorization: auth,
        window: { windowId },
      }),
    )
    results.checks.push(
      await runCheck('scope_display_changed', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: { ...scopeDip, display: { ...display, id: 2 }, displays: [{ ...display, id: 2 }] },
      }),
    )
    results.checks.push(
      await runCheck('scope_area_shrunk', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: { ...scopeDip, area: { x: 0, y: 0, width: 50, height: 50 } },
      }),
    )

    const occAck = await send('SHOW_OCCLUDER')
    const [, , occHwnd, fgWithOcc] = occAck.split(':')
    results.occluderForeground = { occluderHwnd: occHwnd, targetHwnd: hwndStr, fgWithOccluder: fgWithOcc }
    results.checks.push(
      await runCheck('occluder_non_activating_topmost', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )
    await send('HIDE_OCCLUDER')
    results.checks.push(
      await runCheck('occluder_removed_ok', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )

    // Complete text
    await send(`SET_A|${b64('项目计划')}`)
    results.checks.push(
      await runCheck('complete_zh', cap.token, {
        authorization: auth,
        window: { windowId },
        scope: scopeDip,
      }),
    )

    // 6. HiDPI mismatch observation (DIP area tightly enclosing dipElemRect vs omitting display)
    if (dipElemRect) {
      const tightDipArea = {
        x: Math.floor(dipElemRect.x - 10),
        y: Math.floor(dipElemRect.y - 10),
        width: Math.ceil(dipElemRect.width + 20),
        height: Math.ceil(dipElemRect.height + 20),
      }
      const capWithDisplay = await verifier.capture({
        authorization: { granted: true, taskId: 'hidpi-with', approvalId: 'h1' },
        window: { windowId },
        scope: { shared: true, area: tightDipArea, display, displays: [display] },
        expectedText: '测试',
      })
      // Reset to empty first for accurate comparison
      await send(`SET_A|${b64('')}`)
      const withDispEmpty = await verifier.capture({
        authorization: { granted: true, taskId: 'hidpi-with2', approvalId: 'h2' },
        window: { windowId },
        scope: { shared: true, area: tightDipArea, display, displays: [display] },
        expectedText: '测试',
      })
      const withoutDisp = await verifier.capture({
        authorization: { granted: true, taskId: 'hidpi-without', approvalId: 'h3' },
        window: { windowId },
        scope: { shared: true, area: tightDipArea },
        expectedText: '测试',
      })
      if (capWithDisplay.status === 'captured') verifier.release(capWithDisplay.token)
      if (withDispEmpty.status === 'captured') verifier.release(withDispEmpty.token)
      if (withoutDisp.status === 'captured') verifier.release(withoutDisp.token)
      results.hidpiMismatchDemo = {
        tightDipArea,
        elemRectPhys,
        dipElemRect,
        withDisplay: { status: withDispEmpty.status, reason: withDispEmpty.reason ?? null },
        withoutDisplay: { status: withoutDisp.status, reason: withoutDisp.reason ?? null },
      }
    }

    // 7. Resource release & 20-cycle stress loop
    const relFirst = verifier.release(cap.token)
    const relSecond = verifier.release(cap.token)
    const postRelCheck = await verifier.check({
      token: cap.token,
      authorization: auth,
      window: { windowId },
      scope: scopeDip,
    })

    await send(`SET_A|${b64('')}`)
    const timings = []
    let cyclesPassed = 0
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now()
      const cAuth = { granted: true, taskId: `cycle-${i}`, approvalId: i + 1 }
      const c = await verifier.capture({
        authorization: cAuth,
        window: { windowId },
        scope: scopeDip,
        expectedText: 'abc',
      })
      if (c.status !== 'captured') throw Error(`cycle ${i} capture failed: ${JSON.stringify(c)}`)
      const ch = await verifier.check({
        token: c.token,
        authorization: cAuth,
        window: { windowId },
        scope: scopeDip,
      })
      if (ch.status !== 'unknown' || ch.reason !== 'field_empty') {
        throw Error(`cycle ${i} check unexpected: ${JSON.stringify(ch)}`)
      }
      verifier.release(c.token)
      timings.push(performance.now() - t0)
      cyclesPassed++
    }
    const totalMs = timings.reduce((a, b) => a + b, 0)
    verifier.dispose()
    verifier.dispose()
    const postDisposeCap = await verifier.capture({
      authorization: auth,
      window: { windowId },
      scope: scopeDip,
      expectedText: 'abc',
    })
    const postDisposeCheck = await verifier.check({
      token: cap.token,
      authorization: auth,
      window: { windowId },
      scope: scopeDip,
    })
    results.release = {
      relFirst,
      relSecond,
      postRelCheck,
      cyclesPassed,
      totalMs: Number(totalMs.toFixed(1)),
      avgMs: Number((totalMs / cyclesPassed).toFixed(1)),
      maxMs: Number(Math.max(...timings).toFixed(1)),
      postDisposeCap,
      postDisposeCheck,
    }

    console.log(JSON.stringify({ mode: 'edge-cases', ok: true, results }, null, 2))
  } finally {
    try {
      seq++
      writeFileSync(`${cmdFile}.${seq}.txt`, 'QUIT', 'utf8')
    } catch {}
    verifier.dispose()
    await sleep(250)
    try {
      child.kill()
    } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
}

async function runNotepadEdgesProbe() {
  const dpiInfo = enablePerMonitorDpi()
  const preCleaned = closeScratchNotepadByTitle()
  if (preCleaned.length > 0) await sleep(300)
  const beforePids = new Set(listNotepadProcesses().map((p) => Number(p.Id)).filter(Boolean))

  const dir = mkdtempSync(join(tmpdir(), 'skydive-178-npedge-'))
  const f1 = join(dir, 'tab1-blank.txt')
  const f2 = join(dir, 'tab2-blank.txt')
  writeFileSync(f1, '', 'utf8')
  writeFileSync(f2, '', 'utf8')

  const popupPs = join(dir, 'np-approval.ps1')
  const popupCmd = join(dir, 'np-cmd.txt')
  const popupAck = join(dir, 'np-ack.txt')
  writeFileSync(
    popupPs,
    '\ufeff' +
      `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NpWin32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public static void ForceForeground(IntPtr hWnd) {
    ShowWindow(hWnd, 5);
    IntPtr fg = GetForegroundWindow();
    if (fg == hWnd) return;
    uint dummy;
    uint fgTid = GetWindowThreadProcessId(fg, out dummy);
    uint curTid = GetCurrentThreadId();
    if (fgTid != 0 && fgTid != curTid) AttachThreadInput(fgTid, curTid, true);
    SetForegroundWindow(hWnd);
    if (fgTid != 0 && fgTid != curTid) AttachThreadInput(fgTid, curTid, false);
  }
}
"@
Add-Type -AssemblyName PresentationFramework
$win = New-Object System.Windows.Window
$win.Title = "OpenSkydive178NotepadApproval"
$win.Width = 360; $win.Height = 140
$win.Left = 600; $win.Top = 200
$win.Topmost = $true
$btn = New-Object System.Windows.Controls.Button
$btn.Content = "Approve"; $btn.Width = 100; $btn.Height = 32
$win.Content = $btn
$cmdPath = '${popupCmd.replaceAll("'", "''")}'
$ackPath = '${popupAck.replaceAll("'", "''")}'
$win.Add_ContentRendered({
  $h = (New-Object System.Windows.Interop.WindowInteropHelper($win)).Handle
  [NpWin32]::ForceForeground($h)
  $win.Activate() | Out-Null
  $btn.Focus() | Out-Null
  [System.IO.File]::WriteAllText($ackPath, "READY:" + $h.ToInt64() + ":" + [NpWin32]::GetForegroundWindow().ToInt64(), [System.Text.Encoding]::UTF8)
})
$t = New-Object System.Windows.Threading.DispatcherTimer
$t.Interval = [TimeSpan]::FromMilliseconds(25)
$t.Add_Tick({
  if (-not (Test-Path $cmdPath)) { return }
  $raw = [System.IO.File]::ReadAllText($cmdPath, [System.Text.Encoding]::UTF8).Trim()
  if ($raw -eq "CLOSE") {
    $t.Stop()
    [System.IO.File]::WriteAllText($ackPath, "CLOSED", [System.Text.Encoding]::UTF8)
    $win.Close()
  }
})
$t.Start()
$app = New-Object System.Windows.Application
$app.ShutdownMode = [System.Windows.ShutdownMode]::OnMainWindowClose
$app.Run($win) | Out-Null
`,
    'utf8',
  )

  const rawApi = winAxApi()
  const spyApi = wrapApiWithReadCounter(rawApi)
  const verifier = createWindowsInputVerifier({ api: spyApi })
  const display = dpiInfo.display
  const scopeDip = {
    shared: true,
    area: display ? { ...display.bounds } : { x: 0, y: 0, width: 1536, height: 960 },
    ...(display ? { display, displays: [display] } : {}),
  }

  let c1 = null
  let c2 = null
  let popup = null
  const snapNotepad = () => {
    const fg = rawApi.getForegroundWindow()
    const wins = rawApi.onScreenWindows()
    const w = wins.find((x) => x.hwnd === fg)
    if (!w || !/^notepad$/i.test(getProcName(w.pid))) return null
    const f = rawApi.getFocusedElement()
    if (!f?.ref) return null
    try {
      const info = rawApi.getElementInfo(f.ref)
      if (!info || ![50030, 50004].includes(info.controlType)) return null
      const rid = rawApi.getRuntimeId(f.ref)
      const ts = rawApi.readTextState(f.ref, { authorized: true })
      return {
        windowId: `${w.pid}:${w.hwnd}`,
        pid: w.pid,
        hwnd: w.hwnd,
        fgWinRectPhys: w.rect,
        elemRectPhys: info.rect,
        dipElemRect: info.rect && display ? physicalRectToDip(info.rect, { display }) : null,
        controlType: info.controlType,
        className: info.className,
        controlHwnd: info.nativeWindowHandle,
        runtimeId: rid,
        hasFocus: info.hasKeyboardFocus,
        textState: ts.ok
          ? {
              ok: true,
              len: ts.text.length,
              selCount: ts.selectionCount,
              selEmpty: ts.selectionEmpty,
              caretActive: ts.caretActive,
              caretDegenerate: ts.caretDegenerate,
              caretMatchesSelection: ts.caretMatchesSelection,
              caretAtEnd: ts.caretAtEnd,
              patterns: ts.patterns,
            }
          : ts,
      }
    } finally {
      rawApi.release(f.ref)
    }
  }

  try {
    c1 = spawn('notepad.exe', [f1], { stdio: 'ignore' })
    let tab1 = null
    for (let i = 0; i < 30; i++) {
      await sleep(250)
      tab1 = snapNotepad()
      if (tab1) break
      if (i % 4 === 2) {
        const np = listNotepadProcesses().find((p) => SCRATCH_NOTEPAD_TITLE_RE.test(String(p?.MainWindowTitle || '')))
        const npWin = np ? rawApi.onScreenWindows().find((w) => w.pid === Number(np.Id)) : null
        if (npWin) {
          try {
            restoreWindowForeground(npWin.hwnd)
          } catch {}
        }
      }
    }
    if (!tab1) {
      throw Error(
        `notepad tab1 did not reach foreground (Windows foreground lock may have blocked background activation while another app held focus; run interactively without competing foreground focus); procs=${JSON.stringify(listNotepadProcesses())}; fg=${rawApi.getForegroundWindow()}`,
      )
    }

    const auth1 = { granted: true, taskId: 'np-tab1', approvalId: 1 }
    const capTab1 = await verifier.capture({
      authorization: auth1,
      window: { windowId: tab1.windowId },
      scope: scopeDip,
      expectedText: '项目计划',
    })

    // Open tab2 in the same Notepad window
    c2 = spawn('notepad.exe', [f2], { stdio: 'ignore' })
    let tab2 = null
    for (let i = 0; i < 30; i++) {
      await sleep(250)
      const s = snapNotepad()
      if (s && (s.runtimeId !== tab1.runtimeId || i >= 14)) {
        tab2 = s
        break
      }
      if (i % 4 === 2) {
        try {
          restoreWindowForeground(tab1.hwnd)
        } catch {}
      }
    }
    if (!tab2) throw Error('notepad tab2 did not reach foreground')

    const readsBeforeTabSwitch = spyApi.textReads
    const tabSwitchCheck =
      capTab1.status === 'captured'
        ? await verifier.check({
            token: capTab1.token,
            authorization: auth1,
            window: { windowId: tab1.windowId },
            scope: scopeDip,
          })
        : null
    const tabSwitchTextReadsDelta = spyApi.textReads - readsBeforeTabSwitch
    if (capTab1.status === 'captured') verifier.release(capTab1.token)

    // Now test ApprovalDialog focus round-trip against tab2
    const auth2 = { granted: true, taskId: 'np-tab2', approvalId: 2 }
    const capTab2 = await verifier.capture({
      authorization: auth2,
      window: { windowId: tab2.windowId },
      scope: scopeDip,
      expectedText: '项目计划',
    })

    popup = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', popupPs], {
      stdio: 'ignore',
    })
    let popupReady = null
    for (let i = 0; i < 80; i++) {
      if (existsSync(popupAck)) {
        const text = readFileSync(popupAck, 'utf8').trim()
        if (text.startsWith('READY:')) {
          popupReady = text
          break
        }
      }
      await sleep(100)
    }
    if (!popupReady) throw Error('notepad approval popup did not signal READY')
    const [, popupHwnd, fgDuringPopup] = popupReady.split(':')

    const readsBeforePopup = spyApi.textReads
    const duringPopupCheck =
      capTab2.status === 'captured'
        ? await verifier.check({
            token: capTab2.token,
            authorization: auth2,
            window: { windowId: tab2.windowId },
            scope: scopeDip,
          })
        : null
    const duringPopupTextReadsDelta = spyApi.textReads - readsBeforePopup
    const fgAfterPopupCheck = rawApi.getForegroundWindow()

    writeFileSync(popupCmd, 'CLOSE', 'utf8')
    for (let i = 0; i < 40; i++) {
      if (existsSync(popupAck) && readFileSync(popupAck, 'utf8').trim() === 'CLOSED') break
      await sleep(50)
    }
    await sleep(200)
    restoreWindowForeground(tab2.hwnd)
    await sleep(250)
    const tab2AfterRestore = snapNotepad()
    const afterRestoreCheck =
      capTab2.status === 'captured'
        ? await verifier.check({
            token: capTab2.token,
            authorization: auth2,
            window: { windowId: tab2.windowId },
            scope: scopeDip,
          })
        : null
    if (capTab2.status === 'captured') verifier.release(capTab2.token)

    console.log(
      JSON.stringify(
        {
          mode: 'notepad-edges',
          ok: true,
          dpiInfo,
          preCleaned,
          tab1,
          captureTab1: capTab1,
          tab2,
          sameTopHwnd: tab1.hwnd === tab2.hwnd,
          sameRuntimeId: tab1.runtimeId === tab2.runtimeId,
          sameControlHwnd: tab1.controlHwnd === tab2.controlHwnd,
          tabSwitchCheck,
          tabSwitchTextReadsDelta,
          captureTab2: capTab2,
          approvalPopup: { popupHwnd, fgDuringPopup, fgAfterPopupCheck },
          duringPopupCheck,
          duringPopupTextReadsDelta,
          tab2AfterRestore,
          runtimeIdStableAfterApproval: tab2.runtimeId === tab2AfterRestore?.runtimeId,
          afterRestoreCheck,
        },
        null,
        2,
      ),
    )
  } finally {
    verifier.dispose()
    try {
      popup?.kill()
    } catch {}
    try {
      c1?.kill()
    } catch {}
    try {
      c2?.kill()
    } catch {}
    await sleep(300)
    // Close only newly spawned scratch Notepad processes matching our temp filenames.
    for (const proc of listNotepadProcesses()) {
      const id = Number(proc?.Id)
      const title = String(proc?.MainWindowTitle || '')
      if (id && !beforePids.has(id) && SCRATCH_NOTEPAD_TITLE_RE.test(title)) {
        try {
          execFileSync('powershell.exe', ['-NoProfile', '-Command', `Stop-Process -Id ${id} -Force -ErrorAction SilentlyContinue`], {
            timeout: 3000,
          })
        } catch {}
      }
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

if (args.has('--observe')) {
  await runObserve()
} else if (args.has('--probe-winforms')) {
  await runWinFormsProbe({ richEdit: false })
} else if (args.has('--probe-richedit')) {
  await runWinFormsProbe({ richEdit: true })
} else if (args.has('--probe-notepad')) {
  await runNotepadProbe()
} else if (args.has('--probe-edge-cases')) {
  await runEdgeCasesProbe()
} else if (args.has('--probe-notepad-edges')) {
  await runNotepadEdgesProbe()
} else {
  console.log('Usage: node tools/check-windows-input-verifier.mjs --observe | --probe-winforms | --probe-richedit | --probe-notepad | --probe-edge-cases | --probe-notepad-edges')
}
