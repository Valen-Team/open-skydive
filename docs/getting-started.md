# Your first session with Open Skydive

[简体中文](getting-started.zh-CN.md) · [Download v0.6.2](../README.md#download) · [Run from source](../README.md#build) · [MCP setup](mcp.md)

> This guide covers [Open Skydive v0.6.2](../README.md#download). Practice offline first, then choose which display or region to share.

## 1. Try the offline practice canvas (no key or permissions)

Launch **Open Skydive** and click **Try the demo**. Watch the canvas change colors, rename the poster to Golden Hour and circle the favorite button. Choose **Open practice canvas** to try your own commands. For in-page exercises only, download the [latest standalone HTML](https://github.com/Valen-Team/open-skydive/releases/latest/download/open-skydive.html) and open it in your browser.

<img src="media/launch-en.png" width="560" alt="Welcome with the demo, speech setup and desktop connection options">

Open **♫ Moon Beat → Poster**, paste this command and press Enter:

```text
Make the poster butter yellow, move the date to August 24, and put the sticker on the record
```

Check the yellow background, **08.24** and the sticker. **Export** saves an editable `.excalidraw` file. Click **×** to return. This exercise uses local rules. [Watch the first-run recording](media/first-run-en.mp4?raw=true)

## 2. Control a browser page without an API key

Use macOS, Windows or Linux X11 for this keyboard exercise. [Wayland](#linux) does not support keyboard input.

1. Download the [sample field guide](field-guide.html?raw=true) and open it in a browser.
2. Click **Control desktop**. Choose **Target display** if you have several displays (**Display** on Welcome). Click **Select area** and drag around the page. If the app cannot match the display uniquely, select it again.
3. Choose **Local commands**, turn off **Guide only** and click **Enable desktop**.
4. Click the page to focus it. Enter `find then type "Sunset Ridge"` in the floating bar and press Enter.
5. Check the target window and **Approve** the Find shortcut and text separately. Look for “Sunset Ridge” highlighted beside **17:40**.

**Virtual pointer, focus and takeover**

- The selection limits screenshots and pointer targets. Real clicks can change focus. Keystrokes go to the focused window.
- A blue pointer on a transparent overlay shows the target during planning. For a click, the app briefly moves the system pointer and returns it only if you haven’t taken over.
- To interrupt by moving the mouse during planning, enable **Move mouse to take over**. Small movements are ignored by default.
- Press **Esc** once to interrupt the task and stop listening and playback. Press **Esc twice within one second** to exit desktop control. Completed actions stay in effect.

With desktop control and local shortcuts enabled, a direct request such as `Open https://example.com in Edge` sends that address to the installed browser. Model-proposed clicks and typing still follow the approval settings.

## 3. Connect a vision model and choose approval policy

<a id="model-setup"></a>

### Configure your model connection

Choose **Connect your desktop** on the welcome screen (from the practice canvas, click **Home** first). Switching providers clears the unsaved key you just entered.

- **Key detection.** Suggestions use the key prefix locally. For a shared prefix such as `sk-`, confirm the destination before sending the key.
- **OpenAI.** Choose OpenAI to use `gpt-6.1-terra`. Paste your [OpenAI API key](https://platform.openai.com/api-keys) and click **Test connection**. Use **More settings → Model connection** to choose `gpt-6-luna`, `gpt-6.2-sol` or a custom model ID supporting Responses image input and JSON output.
- **DeepSeek:** Uses DeepSeek V4.1 Flash (`deepseek-flash`). Paste your [DeepSeek API key](https://platform.deepseek.com/api_keys) and click **Test connection**.
- **Gemini Vision.** Paste a Google AI Studio key and click **Test connection**. You can also set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` (default `gemini-2.5-flash`).
- **Anthropic Claude & OpenRouter:** Dedicated provider options (`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`).
- **Local models (Ollama / LM Studio):**
  - **Manual setup.** Start Ollama or LM Studio locally, enter the installed vision model ID, use the prefilled loopback URL and leave the key blank if unauthenticated.
  - **Discovery.** Click **Local models** on Welcome to scan `127.0.0.1:11434` (Ollama) and `127.0.0.1:1234` (LM Studio). Discovery bypasses proxies and follows no redirects. Click **Rescan** to refresh, then **Verify & use** to test image input. In **More settings → Model connection**, use **Scan local models**. For on-device processing, use a locally hosted model in **Single** and leave cloud features off. Remote **Dual** verification shares screenshots with the displayed verifier.
- **Codex account.** Install the official Codex CLI, choose **Codex (local CLI)** and click **Sign in with Codex** if needed. Testing sends a built-in image and prompt to OpenAI. Planning sends screenshots and task context through `codex app-server` and uses your account quota. The read-only session disables external tools, MCP, web search and local history. Streaming previews and AX are unavailable. The platform check covered macOS with `codex-cli 0.172.0`. Windows and Linux still need verification.
- **Custom endpoint.** The setup form requires a **Base URL**, **Model ID**, **API key** and **API protocol** (Responses `/v1/responses` or Chat Completions `/v1/chat/completions`). Use HTTPS for public hosts. Unencrypted HTTP is allowed only on localhost or a private IP. For a keyless local server, choose Ollama or LM Studio.

Returning users with a configured model normally see the floating bar. Select **Home** to reopen Welcome. The optional [tray settings](#tray) control listening when you reveal the panel.

### Test the connection and choose what to share

1. Click **Test connection**. Vision probes send a built-in test image and a fixed prompt to verify image input and JSON output. API fees may apply on cloud endpoints.
2. To share the entire selected display, review the recipient and permissions, then click **Allow screenshots and desktop control**. To limit sharing, open **More settings**, apply the connection, then choose **Select area** and drag around the working window.
3. With the field guide visible, try `Circle the start time` first, then try a multi-step draft task such as opening search and typing a query.

Keys entered in the app last until you quit by default. You can save a key if system encryption is available. Applying a new connection replaces the saved one. In a source checkout, copy [`.env.example`](../.env.example) to `.env` for model settings and restart. Once loaded, a saved in-app connection takes precedence over these model settings. Set the process-only options listed at the end in the program’s launch environment.

**What the model receives.** Vision tasks can send screenshots, commands, transcript fragments and recent actions. With DeepSeek early location enabled, opening the mic sends a screenshot before speech.

On macOS, supported **Single** vision models offer **Share visible control metadata (Accessibility)** for the current session. This adds visible control names, parent context, roles, states and geometry. Filtering input values out of AX metadata does **not** hide visible text in screenshots. Crop sensitive information out before sharing. Changing scope, model or connection resets consent. Launch with `SKYDIVE_AX_TREE=0` to disable AX. Single supports streaming with AX. Dual does not support AX.

<a id="approval"></a>

### Choose Single or Dual and approval tier

Choose **Single** to plan each step with one vision model. In **Dual**, the default Valen 4B verifier independently checks intent, click location on an unmarked screenshot, risk and visible outcome. Disagreement blocks a click. Extra requests may increase latency and cost.

Choose **Approval** with a desktop vision model and **Guide only** turned off. A fresh profile starts with **Smart**. Existing preferences can carry over. Local commands and MCP actions keep their own approval rules.

| Tier | Behavior |
| --- | --- |
| **Ask every time** (`always`) | Prompts for explicit confirmation on every real click, drag, text entry and key press. Disables automatic countdown and grouped approvals. |
| **Smart (Recommended)** (`smart`) | Runs verified low-risk steps automatically. In Dual, an automatic click needs independent agreement on an unmarked screenshot and a low-risk verdict. Text entry needs its own verdict. A failed check cannot switch the click to Single. |
| **Turbo (this session only)** (`turbo`) | Single only. For typed requests, Turbo can click Send, press Enter or Shift+Enter and send ordinary single-line messages without asking. It also speeds up editing, navigation and non-sensitive drags. Changing scope, leaving desktop control or restarting clears Turbo. |

Smart and Always ask before sending messages. **All three tiers** ask before sending by voice, sending bulk messages or drafts containing secrets, deleting, paying, publishing, granting access, entering terminal commands, interacting with sensitive fields or protected regions, using dangerous shortcuts or entering multiline text.

**v0.6.1** has separate options for typed requests, including **Group keyboard approvals** and, in Single, **Auto-run routine steps**. AX clicks still require confirmation.

For custom Dual verifiers (`SKYDIVE_DUAL_DECIDER=jev` with `TYPESAFE_API_KEY`, `SKYDIVE_DUAL_DECIDER=decisions`, or `SKYDIVE_DUAL_DECIDER=planner`), see [Decision providers](performance.md#decision-providers). During a task, say “Revise: keep the title but use the evening slot” to invalidate pending actions and replan from the current screen.

<details>
<summary>Optional goal checks for DeepSeek Flash text mode</summary>

Under **Custom endpoint**, **Responses** keeps the OCR text route for `deepseek-v4.1-flash` and its four-digit suffix variants. Choose **Chat Completions** for image input with a compatible deployment.

When goal checks are enabled, the app verifies favorite, unfavorite and reset actions locally on the practice canvas, and evaluates other tasks against current OCR text or canvas state while the planner prepares the next step. Checks are off by default and use Valen unless `SKYDIVE_GOAL_DECIDER=jev` and `TYPESAFE_API_KEY` are configured.

</details>

## 4. Speech, offline TTS, Gemini Live and tray controls

### Local English and Mandarin speech

From Welcome, choose **Set up speech → Download · 134 MB**. The app verifies the SHA-256 digest before extracting. **Test mic** checks the volume for six seconds. With the pack installed, click **Start test** and read the suggested phrase to see the local transcript. The test stops after 12 seconds, keeps audio on the device and runs no commands. Skip this step if you prefer typing.

- **Speech warmup.** Once the pack is installed, **Speech and action options → Preload local speech while ready** loads the recognizer without opening the mic. Turn it off there or launch with `SKYDIVE_SPEECH_WARMUP=0`.
- **Local offline voice playback (off by default).** Enable this under **Speech and action options** for short completion, interruption and approval prompts. Speaker mode pauses mic input during playback. With headphones, enable **Headphone mode** to interrupt by speaking. **Esc** and **Stop speaking** also interrupt playback.

### Gemini Live (off by default)

1. Configure `GEMINI_API_KEY` (default `GEMINI_LIVE_MODEL=gemini-live-1`). Under **Gemini Live Voice**, review the disclosure and choose **Start Live Voice**. This continuously streams microphone audio to Google and may incur charges. Voice alone cannot send screen frames or act on the desktop.
2. To share images, enable desktop vision or Guide only, then separately approve **Share selected screen (allow verified actions)**. Check the selected display or crop first. Guide only blocks input. Actions in control mode still require session checks and follow the active approval and Dual settings.
3. Choose **Stop Live Voice** to end the connection.

<a id="tray"></a>

### Tray and push-to-talk (off by default)

- In **Tray & startup**, enable **Keep in system tray when closed**. Hiding stops active tasks, mic input, capture, Gemini Live, offline playback and desktop bridge access. Reopening requires fresh screen consent and never resumes a task. **Start listening when revealed** is a separate opt-in. **Start silently at login** is available with tray residency on macOS and Windows.
- In **Speech and action options → Voice trigger**, choose **In-panel push-to-talk (PTT)**. Hold the panel mic button or focus it and hold **Space**. Release to submit. **Esc**, losing focus or disconnecting the mic cancels the utterance. The global shortcut still toggles listening.

<a id="demos"></a>

## 5. Repeat the voice demos

[View the timestamped commands and action counts](examples/voice-commands.md). For the first two recordings, use the [current source](../README.md#build), English menus and Tesseract with English data. Select the app as in section 2. Under **Speech and action options**, enable **Find labels with local OCR** and turn off **Guide only**. Drag the bar to the bottom right and start the microphone. Check each target before approval and let each command finish.

**[Edit a PPTX](media/impress-voice.mp4?raw=true)**　Open a copy of the [original deck](examples/Studio.pptx?raw=true) in LibreOffice Impress. Focus the first slide.

1. Say `Press tab, then press enter, then select all`. With the title selected, say `Type chasing light, then page down`.
2. Use **Slide → Move → Slide Down** to put the hiker after the lake. Check the highlighted item as menu order varies by version.
3. Edit the remaining titles, save and start the slide show from the beginning. Say `Page down` to advance. Compare with the [saved presentation](examples/Chasing-light.pptx?raw=true).

**[Export a JupyterLab report](media/jupyter-voice.mp4?raw=true)**　Download [Study.ipynb](examples/Study.ipynb?raw=true) into an empty directory. Use pandas and Matplotlib. The recording uses `Stocks.csv` from Matplotlib 3.10.1.

1. The download includes the helpers in the first code cell. Expand and review it, then run it if you trust the code. Click the left margin of cell `# 01`.
2. Say `Press up then press enter then select all`, followed by `Type market review, then click run, then press down, then press enter`.
3. Say `Click Run, then click Run Selected Cell` to load the data. In the empty cell, say `Press enter, then type prices, then click run, then press down, then press enter`. Check that the variable is lowercase `prices`.
4. Run the remaining cells one at a time. Look for two charts and **Saved**. Open `Report.html` and compare it with the [recorded export](examples/Report.html?raw=true).

**[Calculate averages in LibreOffice Calc](media/calc-averages.mp4?raw=true)**　Choose DeepSeek in Single mode. Open the [workbook](examples/browser-timings.xlsx?raw=true) and select **B12**. The recording uses three Mandarin requests. In English, try `Calculate the average time for Single in the selected cell`, `Press Right once and finish the task`, then `Calculate the average time for Dual in the selected cell`. Check that **C12** is selected before the last request. Look for `=AVERAGE(B6:B11)` and `=AVERAGE(C6:C11)`. For [these 12 trials](benchmarks/native-browser.json), the averages are **5665.33** and **5650.67** ms.

## 6. Diagnostics, MCP and troubleshooting

Run this read-only check from a source checkout. On macOS, a `macos` warning means you need to check permissions in the desktop app under **System & permission check**. A `speech` warning means the optional speech pack was not found. You can still type.

```sh
node tools/doctor.mjs --json
```

For **Claude Code**, **Codex**, **Cursor** or **OpenCode**, run these commands from the checkout. Replace `claude` with the client name in lowercase as needed.

```sh
node desktop/mcp.mjs --status
node desktop/mcp.mjs --print-config claude
```

- **v0.6.0–v0.6.1 installers** require matching `SKYDIVE_MCP_PORT` and `SKYDIVE_MCP_TOKEN` in the launch environment of both the desktop app and the stdio server. Keep the token private.
- **v0.6.2 and later.** Enable **Settings → Speech and action options → Allow local MCP auto-discovery** to use `bridge.json` instead. Other processes under the same OS account can read its token. See the [agent skill](../skills/open-skydive/SKILL.md).
- Inspect `permissions.observe` in `--status`. A new server reporting `standalone-full-screen` can capture the entire primary display. To require the app’s shared area, set `SKYDIVE_MCP_BRIDGE_ONLY=1` on the stdio server. Some tools send images to the configured Valen endpoint. [MCP permissions and data flow](mcp.md)

<a id="linux"></a>

### Linux desktop and packaging

- **X11** with `libX11` and `libXtst` is the verified path for full desktop control.
- **Wayland** uses XDG Desktop Portal. Install a portal backend for your desktop, Python 3 and PyGObject. For direct PipeWire capture, install GStreamer with the PipeWire plugin. By default, only ScreenCast is requested for annotations. Pointer control also requires a verified global stop shortcut and RemoteDesktop pointer permission. Keyboard injection and cursor return are disabled. Launch with `SKYDIVE_WAYLAND_PORTAL=0` to disable the portal. There is no XWayland fallback.
- **AppImage (source only)** is a separate packaging option. On Linux x64, install `appimagetool` on `PATH` or set `APPIMAGETOOL` to its path. Run `npm run package:linux -- --appimage` from the checkout after installing dependencies. GNOME/KDE Wayland sessions and AppImage startup on a clean Linux host still need real-machine verification.

### Common issues

- **Window won’t respond.** On macOS, grant **Accessibility** and **Screen Recording** under Privacy & Security. On Windows, target a non-elevated window. On Linux, [check your display session](#linux).
- **Connection fails or local model rejected.** Check network access, API key, quota and model permissions. Local Ollama / LM Studio models must pass the built-in blue-square vision probe (text-only models are rejected).
- **Codex works in Terminal but Open Skydive can’t find it on macOS.** Quit Open Skydive with **⌘Q**. In the shell where `codex --version` works, run `open -a "Open Skydive" --env "PATH=$PATH" --env "SKYDIVE_CODEX_PATH=$(command -v codex)"`, then click **Refresh status**. This gives the app access to both Codex and Node.js for that launch.
- **Codex account unavailable.** Check that the CLI is signed in. Set `SKYDIVE_CODEX_PATH` in the app’s launch environment if needed. The app blocks planning when it cannot verify read-only isolation.
- **Wrong target.** Narrow the selected working area while keeping nearby labels visible.
- **Speech download fails.** Downloads use GitHub directly by default. If slow, set `SKYDIVE_GITHUB_MIRRORS=auto` or [install offline](packaging.md#optional-speech-pack).
