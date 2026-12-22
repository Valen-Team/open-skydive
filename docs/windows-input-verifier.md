# Windows Read-Only Input Target Verifier & Recovery Editor Fixture (#178)

## Baseline & Worktree Isolation

- **Baseline Upstream SHA**: `c026bbb09c38da9d01f240e2e7a848dfa2f9f27c` (`origin/main`: `feat(probe): test custom Responses endpoints with the built-in vision fixture (#202)`)
- **Independent Worktree**: `C:\Users\20314\Documents\Codex\2026-12-16\codex-deepseekharness-github-github-stars\work\open-skydive-178-gemini`
- **Branch**: `feat/178-windows-verifier-and-fixture`
- **Protected Directories (untouched)**: `work/open-skydive` (`feat/background-fixtures`) and `work/open-skydive-178-codex` (`fix/178-safe-resume`)
- **No git commit, push, PR, or issue comments performed.**

## Delivered Files

### Part 1 — Local Controllable Editor Fixture & Scenarios
- `tests/helpers/recovery-editor.mjs` (new): Pure in-memory controllable virtual editor (`createRecoveryEditor`, `createDeferred`, `codePointLength`, `isValidUtf16Boundary`, `utf16OffsetToCodePointOffset`, `codePointOffsetToUtf16Offset`). Zero real desktop calls, zero production input APIs, zero DLL loading, zero timed sleeps.
- `tests/fixtures/recovery-scenarios.mjs` (new): 18-scenario catalog (`RECOVERY_SCENARIOS`, `RECOVERY_SCENARIO_BY_ID`, `getRecoveryScenario`) covering Chinese partial input, delayed full-text acknowledgement, diverged manual edit, coincidental manual prefix rewrite (explicitly flagging the snapshot-only evidence limitation), manual clear, moved caret, non-empty selection, same-window field switch, sharing revocation, masked/password field (initial and post-capture), unknown paste, possibly sent message, emoji surrogate pair prefix, surrogate-split caret, CRLF vs LF strict mismatch, exact CRLF prefix, and split CRLF boundary.
- `tests/recovery-editor.test.mjs` (new): Self-tests verifying the fixture reproduces every scenario, independent effect vs. ack control, late callbacks after abort, same-window field isolation, and fail-closed token/mode rules.

### Part 2 — Windows Read-Only Input Target Verifier
- `desktop/ax-windows.mjs` (modified): Exported `UIA_PATTERN_ID`, `projectWindowsToDip`, and `resolveForegroundWindow`; added dedicated read-only methods `getFocusedElement()`, `getRuntimeId(elem)`, `getFrameworkId(elem)`, and `readTextState(elem, { authorized })` to `winAxApi()`. Existing `snapshot()` and `hitTest()` paths never invoke these methods and never read `ValuePattern`/`TextPattern`. `IUIAutomationValuePattern::SetValue` (slot 3) and `get_CurrentValue` (slot 4) are never bound or called.
- `desktop/windows-input-verifier.mjs` (new): Exported `createWindowsInputVerifier`, `normalizeWindowTarget`, `compareVerifiedText`, and `VERIFIER_FAILURE_REASONS`.
- `tests/ax-windows.test.mjs` (modified): Added regression tests confirming `snapshot()`/`hitTest()` never touch input-verification/text-pattern methods, `readTextState({ authorized: false })` performs zero COM pattern queries, and mocked COM vtable calls release every COM interface exactly once.
- `tests/windows-input-verifier.test.mjs` (new): Mocked unit tests covering non-Windows lazy-loading safety, authorization gating, `focusToken`/`windowId` normalization, initially non-empty/password/read-only/ValuePattern-only/unsupported rejections, complete/prefix/Chinese/emoji/CRLF/caret/selection/edit/clear/control/window/focus/scope checks, abort/token lifecycle/platform errors, zero text leakage, and zero write calls.
- `tools/check-windows-input-verifier.mjs` (new): Real-Windows capability probe CLI (`--observe`, `--probe-winforms`, `--probe-richedit`, `--probe-notepad`, `--probe-edge-cases`, `--probe-notepad-edges`).

> **Integration reminder for Codex**: When wiring `desktop/windows-input-verifier.mjs` into `desktop/main.mjs`, also add `'windows-input-verifier.mjs'` to `sources.desktop` in `tools/stage-app.mjs` so Electron installer packaging includes it.

---

## `createWindowsInputVerifier` Contract

```js
const verifier = createWindowsInputVerifier({
  api,                // Optional injected adapter (defaults to lazy winAxApi() on win32 only)
  apiFactory,         // Optional factory for testing non-Windows lazy loading
  platform,           // Defaults to process.platform
  now,                // Defaults to () => performance.now()
  defaultBudgetMs,    // Defaults to 500
  excludePid,         // Defaults to process.pid
})
```

### `capture(request)`
Request:
```js
{
  authorization: { granted: true, taskId, approvalId, scopeId? }, // Required; missing/false => 'unauthorized'; accepts non-empty strings or safe integers
  window: { windowId: 'pid:hwnd' } | { focusToken: 'hwnd:pid' } | { pid, hwnd } | 'hwnd:pid',
  targetHint?: { binding?: { windowId?, nativeId? } }, // Trusted host binding only; never model claims
  scope?: { shared?: boolean, area?, panels?, maskRects?, display?, displays? }, // Invalid area or shared:false => 'scope_revoked'
  expectedText: string,
  signal?: AbortSignal,
  budgetMs?: number,
}
```
Returns:
- `{ status: 'captured', token }` — only when authorized, unoccluded, focused plain-text control (`EDIT` or `DOCUMENT`), non-sensitive (checked before reading any pattern/text), writable, has `TextPattern`/`TextPattern2` (ValuePattern alone is rejected), has stable `runtimeId`, single empty selection at UTF-16 offset `0`, raw text length `0`, and passes post-`readTextState()` stability recheck (foreground window, geometry/occlusion, focused control, parent chain, and identity including `frameworkId` and `api.equal`).
- `{ status: 'unknown', reason }` otherwise.

### `check(request)`
Request:
```js
{
  token: string,
  authorization: { granted: true, taskId?, approvalId?, scopeId? }, // Strictly requires granted === true and matching normalized IDs
  window: { windowId } | { focusToken } | { pid, hwnd } | 'hwnd:pid',
  targetHint?: { binding?: { windowId?, nativeId? } },
  scope?: { shared?: boolean, area?, panels?, maskRects?, display?, displays? }, // Must preserve captured shared/area/display.id invariants
  signal?: AbortSignal,
  budgetMs?: number,
}
```
Returns:
- `{ status: 'complete' }` — strict raw match (`fieldText === expectedText`), single empty selection at end, valid UTF-16 boundary, matching window/control/focus/authorization, and post-`readTextState()` stability recheck passes.
- `{ status: 'prefix', prefixLength }` — strict non-empty prefix (`expectedText.startsWith(fieldText)`), `prefixLength` counted in Unicode code points (`Array.from(expectedText)`), caret at end, no selection, no split UTF-16 surrogate pair, no split `\r\n`, and post-`readTextState()` stability recheck passes.
- `{ status: 'unknown', reason }` otherwise. Actual and expected text never appear in return values, exceptions, or logs.

### `release(token)` and `dispose()`
- `release(token)` scrubs stored `expectedText`, `identity`, `auth`, and `scope` references for that single operation token and removes it from the in-memory `Map`.
- `dispose()` scrubs and clears all tokens, calls `api.close()`, and clears `api = null`.

### Hardened Edge-Case Guarantees
- **Authorization normalization & strict `check()` gate**: `taskId`, `approvalId`, and `scopeId` accept non-empty strings or safe integers (`Number.isSafeInteger`), normalized to strings; `check()` requires `authorization.granted === true` (closing `granted: undefined` bypass) and exact match against capture before any native call.
- **Persisted sharing scope**: `capture()` records `{ requiredShared, hadArea, displayId }`; `check()` rejects omitted `scope`, `shared !== true` (when captured with `shared: true`), missing/invalid `area` (when captured with `area`), or changed `display.id` with `scope_revoked` and zero native calls.
- **Fail-closed control geometry**: when `scope.area` or any occluder/panel mask is present and `info.rect` cannot be read or projected to a valid DIP rectangle, verification fails closed (`target_out_of_area` or `target_occluded`) with zero text reads.
- **Strict parent chain & identity**: `validateParentChain` checks `AbortSignal`/budget before and after every hop and never treats an inner `WINDOW` ancestor with `nativeWindowHandle === null` as confirming `expectedHwnd`. `identitiesMatch` includes `frameworkId` alongside `windowId`, `pid`, `hwnd`, `runtimeId`, `controlType`, `automationId`, `className`, and `nativeWindowHandle`.
- **Post-read TOCTOU stability recheck**: both `capture()` and `check()` run `verifyPostReadStability()` immediately after `readTextState()`, re-checking foreground window, occlusion/area geometry, focused control, parent chain, identity, and `api.equal(targetRef, recheckRef)` (releasing the recheck COM ref in `finally`).
- **COM / resource cleanup**: `inspectFocusedControl` guards the returned `focusedRes.ref` immediately inside `try/finally`; lazy `apiFactory()` immediately closes handles whose `isSupported()`/`isAvailable()` fails or throws; `desktop/ax-windows.mjs` defensively frees `BSTR` (`SysFreeString`) and `SAFEARRAY` (`SafeArrayDestroy`) if an error `HRESULT` unexpectedly populated `out[0]`.

### Token Lifecycle & Failure Reasons
Tokens are opaque UUIDs bound to `{ taskId, approvalId, scopeId, windowId, runtimeId, controlType, automationId, className, frameworkId, nativeWindowHandle, scope: { requiredShared, hadArea, displayId } }`. They cannot be reused across tasks or after `release()`/`dispose()`.

Failure reasons (`VERIFIER_FAILURE_REASONS`):
`unsupported_platform`, `disposed`, `aborted`, `timeout`, `unauthorized`, `authorization_mismatch`, `invalid_token`, `invalid_window`, `invalid_expected_text`, `scope_revoked`, `uia_unavailable`, `access_denied`, `window_changed`, `window_unconfirmed`, `no_focused_window`, `focus_not_confirmed`, `target_occluded`, `target_out_of_area`, `sensitive_target`, `read_only_control`, `unsupported_control_type`, `control_identity_unavailable`, `control_changed`, `target_hint_mismatch`, `text_pattern_unsupported`, `caret_unsupported_value_only`, `selection_unsupported`, `selection_non_empty`, `caret_unconfirmed`, `caret_moved`, `initial_not_empty`, `field_empty`, `text_mismatch`, `invalid_utf16_boundary`, `crlf_boundary_split`, `platform_error`.

### Resource & `AbortSignal` / Timeout Boundary
- Every COM pointer (`IUIAutomationElement`, `IUIAutomationTextPattern`, `IUIAutomationTextPattern2`, `IUIAutomationValuePattern`, `IUIAutomationTextRange`, `IUIAutomationTextRangeArray`, cloned/caret ranges) is released in `finally`. `GetRuntimeId` `SAFEARRAY` is always unaccessed and destroyed in `finally`.
- `AbortSignal` and `budgetMs` are checked before and after every discrete UIA call. **`AbortSignal` cannot preempt a synchronous native COM call that is already blocked inside the target process.** For hard preemption across hung target apps, Codex should run the verifier inside a dedicated worker thread with termination fallback if needed.

---

## Minimal Wiring Examples for Codex

### 1. Driving `createRecoveryEditor` from `tests/session.test.mjs`
```js
import { createRecoveryEditor } from './helpers/recovery-editor.mjs'
import { getRecoveryScenario } from './fixtures/recovery-scenarios.mjs'

const scenario = getRecoveryScenario('full_text_landed_ack_lost')
const editor = createRecoveryEditor(scenario.initialOptions ?? {})
const verifier = editor.createVerifier()
let pending

const host = {
  focusToken: () => editor.getFocusToken(),
  perform: editor.createPerformHandler((handle) => {
    pending = handle
  }),
  inputVerifier: verifier,
}
// During test:
// - pending.applyPrefix(2)         // lands prefix without resolving perform()
// - pending.applyAll()             // lands full text without resolving perform()
// - pending.triggerLateCallback({ dispatched: 2, uncertain: true })
// - Assert editor.getText(), editor.getRecord().typePerformCount, editor.getRecord().sendCount === 0
```

### 2. Minimal `desktop/main.mjs` Wiring Sketch
```js
import { createWindowsInputVerifier } from './windows-input-verifier.mjs'

const inputVerifier = createWindowsInputVerifier()
// On approved ordinary typing with user opt-in verifyInput === true:
//   capture({ authorization: { granted: true, taskId, approvalId, scopeId }, window: { focusToken: origin }, scope, expectedText, signal })
// On explicit resume / pre-suffix recheck:
//   check({ token, authorization: { granted: true, taskId, approvalId, scopeId }, window: { focusToken: current }, scope, signal })
// On task finish, stop, reset, or scope change:
//   inputVerifier.release(token)
// On app quit:
//   inputVerifier.dispose()
```

---

## Real Windows Capability Verification Evidence

Environment: **Windows NT 10.0.26300.0 (x64)**, **Node v24.14.0**, **koffi** loaded read-only from `work/open-skydive/node_modules`.
All unit tests in `tests/ax-windows.test.mjs` and `tests/windows-input-verifier.test.mjs` use mocks; the table below records **real Windows UIA probes** only.

| Target Editor / Control | Version / Framework | UIA Class / ControlType | Patterns (`TP2` / `TP` / `VP`) | Result |
|---|---|---|---|---|
| **Windows 11 Notepad** (`open-skydive-178-blank.txt`) | `Microsoft.WindowsNotepad 11.2609.11.0`, `Win32` | `RichEditD2DPT`, `50030` (`DOCUMENT`), `runtimeId: 42.198152` | `true` / `true` / `true` | Empty doc: `textLen=0`, `selectionEmpty=true`, `caretActive=true`, `caretAtEnd=true`, `isReadOnly=false`; **`capture()` -> `captured`** |
| **WinForms `TextBox`** (`.NET` temp window) | `WinForm` | `WindowsForms10.EDIT...`, `50004` (`EDIT`) | `false` / `false` / `true` | **`capture()` -> `unknown` (`caret_unsupported_value_only`)**; password rejected (`sensitive_target`); wrong window rejected (`window_changed`) |
| **WinForms `RichTextBox`** (`.NET` temp window) | `WinForm` | `WindowsForms10.RichEdit20W...`, `50004` (`EDIT`) | `false` / `false` / `true` | **`capture()` -> `unknown` (`caret_unsupported_value_only`)** (legacy `RichEdit20W` lacks UIA `TextPattern`) |
| **WPF `TextBox` + `PasswordBox`** (`.NET` temp window) | `WPF` | `TextBox`, `50004` (`EDIT`), `runtimeId: 7.<pid>.<n>` | `false` / `true` / `true` | **14/14 checks verified live**: empty capture (`captured`), Chinese prefix `'项目'` (`prefixLength: 2`), complete `'项目计划'` (`complete`), manual edit `'新项目'` (`text_mismatch`), clear `''` (`field_empty`), moved caret (`caret_moved`), non-empty selection (`selection_non_empty`), same-window field switch (`control_changed`), `PasswordBox` (`sensitive_target`), emoji `'发布🚀'` (`prefixLength: 3`), complete emoji (`complete`), CRLF prefix `'Line1\r\n'` (`prefixLength: 7`), CRLF complete (`complete`). Note: WPF snapped programmatic `Select(3, 0)` out of the surrogate pair to offset `4`. |
| **Chromium / Electron `ProseMirror`** (observed passively while focused) | `Chrome` | `ProseMirror ProseMirror-focused`, `50004` (`EDIT`), `nativeWindowHandle: null` | `false` / `true` / `true` | Empty editor reported `\n` (`textUtf16Len=1`, char code `10`), and parent chain exceeded `MAX_PARENT_HOPS=12` -> safely returned **`unknown` (`window_unconfirmed`)**. |

---

## Host Wiring Notes for Codex

Observed read-only in `work/open-skydive-178-codex/desktop/main.mjs` (not modified by this worktree):

1. **HiDPI display mapping in `inputRecoveryScope()`**: Currently `desktop/main.mjs` passes `{ shared: Boolean(...), area: control?.area }` without `display` or `displays`. On HiDPI Windows displays (125% on this test machine), omitting `display`/`displays` compares physical UIA `info.rect` directly against logical DIP `control.area`, producing false `target_out_of_area` rejections (confirmed live in `hidpiMismatchDemo` below). Add `display: axDisplayMeta(control?.display)` and `displays: axDisplaysMeta()`. Note: if `panels` is also passed to enforce panel occlusion, Notepad's full-client `RichEditD2DPT` rect will intersect AlwaysOnTop panels unless the panel is dodged before `checkInputRecovery`.
2. **Shutdown cleanup**: Call `inputVerifier?.dispose()` in `app.on('will-quit')` / `dispose()` so COM resources are always released on exit.
3. **Packaging**: Ensure `'windows-input-verifier.mjs'` is included in `sources.desktop` in `tools/stage-app.mjs`.

---

## Real-Windows Edge-Case Audit Evidence

Environment: **Windows NT 10.0.26300.0 (x64)**, **Node v24.14.0**, **120 DPI (`scaleFactor: 1.25`, `1920x1200` physical / `1536x960` DIP)**, **koffi** loaded read-only from `work/open-skydive/node_modules`.
Mocked unit tests (`tests/ax-windows.test.mjs`, `tests/windows-input-verifier.test.mjs`, `tests/recovery-editor.test.mjs`: **31/31 passed**) are strictly separated from the live Windows UIA results below.

### Reproducible Commands
```powershell
$env:NODE_PATH='<repo>\node_modules'
node --test tests/ax-windows.test.mjs tests/windows-input-verifier.test.mjs tests/recovery-editor.test.mjs
node tools/check-windows-input-verifier.mjs --probe-edge-cases
node tools/check-windows-input-verifier.mjs --probe-notepad-edges
```

### Live WPF Edge-Case Probe (`--probe-edge-cases`, exit `0`)
Uses Per-Monitor DPI v2 (`SetProcessDpiAwarenessContext(-4)`), real WPF target window (`4596:8195238`, `fieldA`/`fieldB`/`btnOk`/`fieldPwd`), real topmost `ApprovalDialog` (`3279996`), and real non-activating topmost `OccluderWin` (`2952334`):

| Category | Check | Result | `textReadsDelta` |
|---|---|---|---|
| Capture / Auth | Empty `fieldA`, numeric `approvalId: 101`, 125% DIP `scope` | `captured` | — |
| Prefix | Partial Chinese `'项目'` (checked with stringified `approvalId: '101'`) | `prefix` (`prefixLength: 2`) | `1` |
| Approval Focus | `ApprovalDialog` steals foreground (`fgBeforeCheck = fgAfterCheck = 3279996`) | `unknown` (`window_changed`) — did not steal focus back | `0` |
| Approval Focus | Focus returns to `fieldA` | `prefix` (`prefixLength: 2`) | `1` |
| Approval Focus | Focus returns to `fieldB` | `unknown` (`control_changed`) | `0` |
| Approval Focus | Focus returns to `btnOk` (`Button`) | `unknown` (`unsupported_control_type`) | `0` |
| Approval Focus | Focus returns to `fieldPwd` (`PasswordBox`) | `unknown` (`sensitive_target`) | `0` |
| Approval Focus | Focus returns to `fieldA` with text selected | `unknown` (`selection_non_empty`) | `1` |
| Approval Focus | Focus returns to `fieldA` with caret at offset `1` | `unknown` (`caret_moved`) | `1` |
| Target Switch | Restored `fieldA` | `prefix` (`prefixLength: 2`) | `1` |
| Target Switch | Same-window switch to `fieldB` | `unknown` (`control_changed`) | `0` |
| Target Switch | Second top-level window of same PID (`ApprovalDialog`) | `unknown` (`window_changed`) | `0` |
| Sharing Revoked | `scope: { shared: false }` | `unknown` (`scope_revoked`) | `0` |
| Sharing Revoked | `scope` omitted | `unknown` (`scope_revoked`) | `0` |
| Sharing Revoked | `display.id` changed (`1 -> 2`) | `unknown` (`scope_revoked`) | `0` |
| Sharing Revoked | Shrunk DIP `scope.area` (`50x50`) | `unknown` (`target_out_of_area`) | `0` |
| Occlusion | Non-activating TopMost `OccluderWin` over `fieldA` while target stays foreground (`8195238`) | `unknown` (`target_occluded`) | `0` |
| Occlusion | `OccluderWin` hidden | `prefix` (`prefixLength: 2`) | `1` |
| Complete | Full Chinese `'项目计划'` | `complete` | `1` |

- **Live HiDPI 125% mismatch proof (`hidpiMismatchDemo`)**:
  - `elemRectPhys`: `{ x: 154, y: 183, width: 592, height: 95 }` -> `dipElemRect`: `{ x: 123.2, y: 146.4, width: 473.6, height: 76 }`
  - `tightDipArea`: `{ x: 113, y: 136, width: 494, height: 96 }`
  - With `display`/`displays`: **`captured`**
  - Without `display`/`displays`: **`unknown` (`target_out_of_area`)**
- **Resource release & stress loop**:
  - `release(token)`: first `true`, second `false`, subsequent `check()` -> `invalid_token`.
  - 20 consecutive real `capture -> check (field_empty) -> release` cycles (with post-`readTextState` TOCTOU recheck active): **`cyclesPassed: 20`**, `totalMs: 676.7`, **`avgMs: 33.8`**, **`maxMs: 39.1`** (well within `defaultBudgetMs: 500`).
  - Double `dispose()` succeeded; post-`dispose()` `capture()` and `check()` both returned `disposed`.

### Live Windows 11 Notepad Evidence (`Microsoft.WindowsNotepad 11.2609.11.0`)
- **Multi-tab target identity** (two blank scratch files `tab1-blank.txt` and `tab2-blank.txt` opened in the same Notepad top-level window `45112:1183036`):
  - `sameTopHwnd`: **`true`** (`1183036`)
  - `tab1` `RichEditD2DPT`: `runtimeId: "42.4918028"`, `nativeWindowHandle: "4918028"`, empty, `TP2/TP/VP: true`
  - `tab2` `RichEditD2DPT`: `runtimeId: "42.986548"`, `nativeWindowHandle: "986548"`, empty, `TP2/TP/VP: true`
  - `sameRuntimeId`: **`false`**, `sameControlHwnd`: **`false`** — confirms `identitiesMatch` distinguishes Windows 11 Notepad tabs even inside the same top-level HWND.
- **125% Per-Monitor V2 DPI alignment**: `fgWinRectPhys` `{ x: 87, y: 80, width: 1426, height: 823 }` / `elemRectPhys` `{ x: 88, y: 173, width: 1424, height: 689 }` projected to `dipElemRect` `{ x: 70.4, y: 138.4, width: 1139.2, height: 551.2 }`; `capture()` with 125% DIP `scope` returned **`captured`**.
- **Blocked unattended case**: `--probe-notepad-edges` interactive `ApprovalDialog` focus round-trip against Notepad could not finish unattended because Windows 11 foreground lock prevented background `notepad.exe` activation while another user application (`Weixin`, `hwnd: 1182720`) actively held desktop focus. We did not force-steal focus from the user's app. Run `node tools/check-windows-input-verifier.mjs --probe-notepad-edges` interactively without competing foreground focus to verify the Notepad tab-switch + ApprovalDialog round-trip end-to-end.

---

## Known Limitations & Unsupported Scenarios

1. **Snapshot-only coincidental prefix rewrite**: UIA snapshots cannot tell apart an interrupted machine prefix vs. a user deleting and manually retyping the identical prefix string with the caret at the end. Fresh user approval of the proposed suffix is always mandatory.
2. **ValuePattern-only controls** (e.g., WinForms `TextBox`, WinForms `RichTextBox`): intentionally return `unknown` (`caret_unsupported_value_only`) because `ValuePattern` cannot verify selection or caret position.
3. **Deep DOM trees** (e.g., Chromium/Electron ProseMirror with `nativeWindowHandle: null` and >12 UIA ancestors): currently fail closed with `window_unconfirmed` (and empty ProseMirror reports `\n`).
4. **Synchronous COM calls**: `AbortSignal` prevents starting subsequent calls and discards results after return, but cannot interrupt an already-blocked cross-process COM call.
5. **No pre-filled / rich-content / cross-restart / non-Windows native verification** in v1.
