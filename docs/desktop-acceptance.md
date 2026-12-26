# Desktop acceptance on disposable systems

These checks cover parts of [the v0.7.0 device checklist](https://github.com/Valen-Team/open-skydive/issues/78). The application source was [363579f](https://github.com/Valen-Team/open-skydive/tree/363579f215d4f8230b27315b9d00014f39de0a84) unless a release is named. The linked jobs used disposable GitHub-hosted VMs and fictional data. Their logs expire. The [experiment scripts](https://github.com/Valen-Team/open-skydive/tree/c0af473cd23d5decb8de0cc7c4f4ca565ca31cea/tools) are separate from the release workflow. The packaged [X11 recovery report](testing.md#packaged-x11-recovery) covers [#195](https://github.com/Valen-Team/open-skydive/issues/195).

## Released downloads and upgrades · [#224](https://github.com/Valen-Team/open-skydive/issues/224)

All four tested v0.6.5 downloads (EXE, DEB, PKG and DMG) matched their individual checksum files and the corresponding entries in [SHA256SUMS.txt](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/SHA256SUMS.txt) and [latest.json](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/latest.json).

On each OS the harness checked the downloaded files against pinned SHA-256 values, installed v0.6.3, then upgraded to v0.6.5 on the same profile. It checked the running version, saved an Alt+Shift+V shortcut and a parameterized workflow, and replayed that workflow with a different title after upgrading. All three profiles retained the shortcut and workflow, reported the offline speech pack ready and completed the Practice Canvas replay. This tested manual installation. It did not exercise the in-app updater or speech recognition.

| Runner and installer | Observed result |
| --- | --- |
| [Ubuntu 24.04 x64, DEB](https://github.com/Valen-Team/open-skydive/actions/runs/51943795640/job/160600099976) | APT upgraded the installed package. Both launches used Xvfb on Linux. |
| [Windows Server 2025 x64, NSIS](https://github.com/Valen-Team/open-skydive/actions/runs/51943795640/job/160600099994) | Both EXEs returned `NotSigned`. The v0.6.5 SHA-256 was `f7e62d4bdbe3251323bd184fa784a5b6920e1af91a9afb38a780d279016ec138`. A signed release is still needed to compare Authenticode, the signing job digest and the published manifest. |
| [macOS 15 arm64, PKG and DMG](https://github.com/Valen-Team/open-skydive/actions/runs/51945319104/job/160604848884) | The [first attempt](https://github.com/Valen-Team/open-skydive/actions/runs/51943795640/job/160600099568) stopped at the unsigned v0.6.3 PKG. The retry used that pinned package as the upgrade baseline. The v0.6.5 PKG and DMG each passed signature, stapled ticket and Gatekeeper assessment. The installed PKG app and the copy from the mounted DMG each passed code verification, Gatekeeper, launch and replay. The upgrade used PKG. Interactive first launch from a browser download was untested. |

## Windows UI Automation · [#144](https://github.com/Valen-Team/open-skydive/issues/144)

The [native reader job](https://github.com/Valen-Team/open-skydive/actions/runs/51944624350/job/160602702543) used one 1024 × 768 display at 100% on Windows Server 2025, build 26100. A disposable Electron window contained two Save buttons in separate panels and a password field. An [initial attempt](https://github.com/Valen-Team/open-skydive/actions/runs/51944404718/job/160602028356) returned `window_unconfirmed`. The retry explicitly focused the fixture.

The snapshot found both buttons and protected the password value (139.06 ms). The first target matched (49.25 ms), failed when disabled (8.04 ms), matched when re-enabled (49.43 ms) and failed after movement (`outside_window`, 0.23 ms). This was a reader probe with no input dispatch. The 33 automated cases cover simulated configurations including mixed scaling. A pending approval across two differently scaled displays on Windows 10 or 11, Settings and elevated-window checks still need a suitable desktop.

The [installed v0.6.5 run](https://github.com/Valen-Team/open-skydive/actions/runs/51946588665/job/160608837330) used a fresh profile on the same runner type with Single vision, local reading on, metadata sharing off and Ask every time. The app identified both Save buttons and one protected region (54.16 ms). After `click 1` opened review for the first Save, the fixture disabled it. On approval the app cancelled the action because the target had changed. The form recorded zero pointer-down and click events. In Guide only, the loopback model received one image, no shared control list and no plaintext password. Its fixed response produced an overlay. Marker accuracy and password handling in history were untested.

## Offline speech · [#226](https://github.com/Valen-Team/open-skydive/issues/226)

One Apple M2 running macOS 26.7.3 replayed the same 12 generated utterances through the source for each version. The offline `zh-en` Zipformer pack ran at normal speed. System voices Tingting and Samantha used `say -r 145` and `-r 175`. Each 16 kHz mono PCM file had one second of leading and three seconds of trailing silence. The harness sent 20 ms frames through `Speech`, `SpeechTurns.local` and `planLocal` with fictional theme coordinates. A pass required exactly one expected event. A cancellation required an explicit stop. No user input or approval was dispatched.

| Utterance | Expected event | [v0.6.3](https://github.com/Valen-Team/open-skydive/tree/baac9c78d7b8548471b0e924d04d9b45ebc40e1c) | [v0.6.5](https://github.com/Valen-Team/open-skydive/tree/ce9790ef7c856a74e2f2f439c101488500f8fa51) | 363579f |
| --- | --- | --- | --- | --- |
| 把配色改成日落，不对，改成森林 | Forest | 0/2 | 2/2 | 2/2 |
| Click Sunset, actually click Forest | Forest | 1/2 | 1/2 | 2/2 |
| 把配色改成日落，算了取消 | Stop | 0/2 | 2/2 | 2/2 |
| 把配色改成日落，别改了 | Stop | 0/2 | 0/2 | 2/2 |
| Click Sunset, cancel | Stop | 0/2 | 2/2 | 2/2 |
| Change the color to Sunset | Sunset | 2/2 | 2/2 | 2/2 |
| **All trials** | | **3/12** | **9/12** | **12/12** |

v0.6.3 proposed Sunset four times in error and left four cancellations unresolved. v0.6.5 proposed Sunset twice for “别改了”. Both releases split the slower English correction into an unresolved fragment followed by Forest. The current source handled the transcribed “Clicks on set actually click forest” as a single correction.

Engine construction took 1,539 / 1,714 / 2,482 ms in version order (one sample each, cache state uncontrolled). On 363579f the expected event arrived a median 1,466 ms after the end of the generated sample in the audio stream (nearest-rank p95 1,604 ms, n = 12). Frames were fed offline. These offsets cannot measure real-time proposal or execution latency.

A separate macOS fake-device attempt produced no transcript in three trials and was stopped during a fourth. None counted as a successful cancellation. All 301 local tests of follow-up, interruption, paused UI, provider event handling, editor recovery and voice guards passed with simulated inputs. The [four-turn Qwen Live case](https://github.com/Valen-Team/open-skydive/blob/363579f215d4f8230b27315b9d00014f39de0a84/tests/qwen-live.test.mjs#L325-L428) used Ask every time. One Completed proposal was cancelled, no click occurred during the answer or correction, and one approved Active click executed after Continue. The editor fixtures exercised interrupted typing and manual edits separately from this provider test.

There were no human microphone trials, optional Qwen3-ASR trials, or network sessions with Gemini Live, OpenAI Realtime or Qwen Live. Cold startup, interruption-to-stop, last input, approval delay, verified completion and real task error rates remain unmeasured.

### Installed Practice Canvas

A separate [Ubuntu 24.04 run](https://github.com/Valen-Team/open-skydive/actions/runs/51946063878/job/160607205643) fed eSpeak NG audio through Chromium's fake microphone to the installed v0.6.5 DEB. Each trial started with the Sea theme. The English positive control changed to Sunset. All four Mandarin trials ended in an error with the theme unchanged, including both rates of “算了取消”. The measurement job completed, but an unchanged theme with an error does not count as a successful cancellation.

The [diagnostic repeat](https://github.com/Valen-Team/open-skydive/actions/runs/51946391430/job/160608214867) passed the English positive control again. All six Mandarin inputs failed, including a plain request for Sunset. For “把配色改成日落，算了取消” at rate 145 the last partial transcript was “one”. At 175 it was “U four f, I'm for free, I want”. No final transcript was exposed to the test listener. These failures include recognition problems, so this run cannot isolate the cancellation logic. The synthetic results above do not establish how a human microphone trial would behave.

## Native Wayland · [#196](https://github.com/Valen-Team/open-skydive/issues/196)

The [Ubuntu 24.04 test](https://github.com/Valen-Team/open-skydive/actions/runs/51946391430/job/160608215123) used a native GTK 3 window under KWin 5.27.11 nested on an isolated Xvfb display. The GTK backend and display socket were Wayland. The source probe configured Guide only, local reading on and metadata sharing off. Three AT-SPI reads identified two Save buttons and a protected region without the password value (17.03 / 5.53 / 4.05 ms). The fixture swapped panels before the first hit test. Both the app's local access layer and the worker refused hit tests with `wayland_occlusion_unverified`. Disabling reading returned `local_ax_disabled`.

The KDE portal (5.27.11, ScreenCast v5) granted one monitor stream and zero input devices. PipeWire timed out on the first frame, [even with an actively changing form](https://github.com/Valen-Team/open-skydive/actions/runs/51946722614/job/160609254370). A [Weston-backed retry](https://github.com/Valen-Team/open-skydive/actions/runs/51946854971/job/160609656946) logged a missing DRM render node and a KWin crash during portal startup. These failures occurred before the packaged guide test. The 16 local Wayland tests passed, including simulated revocation and capture mapping. They cannot establish that the desktop received real frames.

The [first GNOME Shell 46 run](https://github.com/Valen-Team/open-skydive/actions/runs/51947207322/job/160610749038) reported `window_ambiguous` during active-window discovery. The reader declined to select a window. That run reached the screen chooser without completing authorization.

The [GNOME retry](https://github.com/Valen-Team/open-skydive/actions/runs/51947577352/job/160611902889) granted one stream with no input devices. The helper captured a nonblank 1280 × 800 BGRA frame and refused a new frame after close (`closed`). Active-window discovery still reported `window_ambiguous`. The packaged app returned a switch and a button instead of the expected pair of Save buttons. It refused a hit test with `wayland_occlusion_unverified`. The loopback model received an image. The harness could not verify an overlay and lost the panel before it could check shutdown.

The [next GNOME run](https://github.com/Valen-Team/open-skydive/actions/runs/51947876181/job/160612852682) isolated the fixture by starting only GNOME Shell with `NO_AT_BRIDGE=1`. The GTK target remained on the active accessibility bus. All three direct reads found two Save buttons and one protected region. The helper captured a frame and refused another after close. With local reading off, the packaged app sent an image to the loopback service and reached the done state. The harness did not confirm a visible mark and the process exited with `SIGTRAP` when the harness requested desktop mode off. Keep packaged Wayland guidance and clean exit open.
