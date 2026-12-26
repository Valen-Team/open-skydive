<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/wordmark-dark.svg">
    <img src="docs/media/wordmark.svg" width="288" alt="Open Skydive">
  </picture>
</p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <b>Open Skydive is an open-source AI desktop assistant</b> that follows spoken or typed instructions to find information, click buttons and fill out forms across apps.
</p>

<p align="center">
  <a href="#download"><b>Download app</b></a>　·　<a href="https://valen-team.github.io/open-skydive/demo/?lang=en"><b>Try posters &amp; seats online</b></a><br>
  <sub>macOS, Windows and Linux　·　Press Esc to take over</sub>
</p>

## What can Open Skydive do?

- **Voice control** — Say “Scroll down a little.”
- **Screen understanding** — Ask it to circle the departure time on a timetable.
- **Cross-app tasks** — Copy a date from an email into a form.
- **Automation** — Smart mode can run verified low-risk steps automatically.
- **Manual control** — Approve each step or press **Esc** to stop.
- **Local processing** — Transcribe speech offline and [run a vision model locally](#privacy).

<a id="product-demo"></a>

## Real desktop demo

[![Open Skydive compares quotes on the left and fills in the supplier, total and reason on the right. The user approves saving a draft.](docs/media/quote-to-draft-en.gif)](docs/media/quote-to-draft-en.mp4?raw=true)

Open Skydive reads the quotes on the left, adds shipping and fills in the supplier, total and reason on the right. **You approve saving a draft. No order is placed.**

[64-second demo with captions](docs/media/quote-to-draft-en.mp4?raw=true) · [Try a desktop task](#workflow)

Recorded on macOS from [source `96e2dae`](https://github.com/Valen-Team/open-skydive/tree/96e2dae8996cb273b390736597a993f429371a70) (included in v0.6.5). The GIF and video use close-ups and skip some waiting time.

<details>
<summary>Quote comparison and supplier selection</summary>

The team needs 8 field kits in two business days. The assistant has to find the cheapest offer within $400 including shipping, which each supplier charges once. **Cedar is the only supplier that meets both constraints.**

| Supplier | 8 kits with shipping | Business days | Result |
| --- | --- | --- | --- |
| Oak | 8 × $38 + $12 = $316 | 3 | Too late |
| Juniper | 8 × $43 + $90 = $434 | 1 | Over budget |
| **Cedar** | **8 × $45 + $27 = $387** | **2** | **On time and under budget** |
| Pine | 8 × $48 + $40 = $424 | 2 | Over budget |

[View the quotes](tools/fixtures/quotes.html) · [How the sample saves draft PO-142 locally](tools/fixtures/decision.js)

</details>

<details>
<summary>Sample files and reproduction steps</summary>

In this recording, Codex (`gpt-6.2-sol`, Single) received the selected sample area and task context. A person approved all seven actions. The video includes both pauses and resumptions.

[Run from source](#build) at the linked commit. Open [quotes.html](tools/fixtures/quotes.html) and [decision.html](tools/fixtures/decision.html) in separate windows from the checkout. Keep `decision.js` next to the form. Select just the two windows, choose **Ask always**, then enter the recorded instruction.

> Compare quotes for 8 kits. Pick the cheapest within $400 shipped and 2 business days. Fill Decision Log. Include delivery in the reason (max 45 chars). Save draft.

Check the math and the active field before each approval. The sample stores its draft in browser local storage.

</details>

<a id="download"></a>

## Download and installation

**Desktop release [v0.6.5](https://github.com/Valen-Team/open-skydive/releases/tag/v0.6.5)** includes local English and Mandarin speech recognition. Practice and local commands need no API key. To compare quotes on screen, [connect a vision model](#connections).

- **macOS · Apple silicon**　[DMG](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/Open-Skydive-0.6.5-mac-arm64.dmg) · [PKG](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/Open-Skydive-0.6.5-mac-arm64.pkg) — Both are signed and notarized. Allow [Screen Recording and Accessibility](docs/packaging.md#macos-first-launch) for desktop control.
- **Windows · x64**　[EXE](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/Open-Skydive-0.6.5-windows-x64.exe) — **Unsigned.** Windows may warn or block it. Check the [SHA-256 digest](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/SHA256SUMS.txt) before opening. Use non-elevated target windows.
- **Linux · x64**　[DEB](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/open-skydive_0.6.5_amd64.deb) · [Portable archive](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/open-skydive-linux-x64.tar.gz) — Use X11 with `libX11` and `libXtst` for full control. [Wayland](docs/getting-started.md#linux) defaults to annotations only.

[Checksums](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/SHA256SUMS.txt) · [Signing and troubleshooting](docs/packaging.md) · [Release notes and other versions](https://github.com/Valen-Team/open-skydive/releases)

<details>
<summary>Install from a terminal or with Homebrew</summary>

The shell and PowerShell installers fetch the latest release and verify its SHA-256 checksum. Homebrew uses the version pinned in the repository and may lag behind. Use the links above for v0.6.5.

```sh
# macOS (Apple silicon) or Linux (x64)
curl -fsSL https://raw.githubusercontent.com/Valen-Team/open-skydive/main/scripts/install.sh | sh

# macOS with Homebrew
brew tap valen-team/skydive https://github.com/Valen-Team/open-skydive
brew install --cask valen-team/skydive/open-skydive
```

```powershell
# Windows (64-bit PowerShell)
irm https://raw.githubusercontent.com/Valen-Team/open-skydive/main/scripts/install.ps1 | iex
```

</details>

<a id="workflow"></a>

## Getting started

1. [Install Open Skydive](#download) and [connect a vision model](docs/getting-started.md#model-setup). Pick **Single** and **Ask always** for your first task.
2. Open the source and destination side by side. Use **Select area** to share just those windows. Keep notifications and private details outside the selection.
3. Give the assistant a goal and a limit. Try “Copy the delivery date from this quote into my notes. Leave the note open for me.” Check the blue pointer and the focused field before approving each step.
4. Press **Esc** to interrupt. Press **Esc twice within one second** to leave desktop control. [Review how approvals work](docs/getting-started.md#approval).

[Practice without an account](#first-run) · [Keep tasks local](#privacy) · [Connect a coding agent](#mcp) · [Run from source](#build)

<a id="local"></a>

### Local commands in the desktop app

1. Download the [field guide](docs/field-guide.html?raw=true) and open it in a browser. In Open Skydive, choose **Control desktop → Select area** and drag around the page.
2. Choose **Local commands**, turn off **Guide only** and click **Enable desktop**.
3. Focus the browser window, enter `find then type "Sunset Ridge"` in the floating bar, press Enter and approve each step. Look for the departure time **17:40**.

<a id="first-run"></a>

## Browser demo (no install or API key)

[Open the practice canvas](https://valen-team.github.io/open-skydive/demo/?lang=en) or [download the offline HTML](https://github.com/Valen-Team/open-skydive/releases/latest/download/open-skydive.html). These rule-based exercises need no account, API key or desktop permissions. Use the desktop app for quote comparison.

1. **Poster.** Open **♫ Moon Beat → Poster**, paste the line below and press **Enter**:

   ```text
   Make the poster butter yellow, change the date to August 24 and put the sticker on the record
   ```

   Check for the yellow background, **08.24** and the sticker on the record. **Export** saves an editable `.excalidraw` poster.
2. **Seats.** Open **Seats**, enter `Two seats near the front`, then `Three seats in row C` and check that the selection moves from **A4–A5** to **C4–C6**.

<a id="connections"></a>
<a id="privacy"></a>

## Models and privacy

- **No model or account.** Start with the [practice canvas](#first-run) or [local commands](#local). The desktop app can recognize speech on device. Its optional multilingual pack adds Bengali, Hindi, Polish and other supported languages.
- **Local vision.** Run a vision model locally in Ollama or LM Studio, choose **Single**, and keep cloud features off. Check that the endpoint runs on your machine before sharing a screen.
- **Hosted vision.** Sign in with ChatGPT through Codex or use a provider API key. Your provider can receive selected screenshots, instructions, recent actions and transcript excerpts. Account limits or API charges may apply. **Dual** also sends unmarked screenshots and transcripts to hosted Valen 4B by default.
- **Live voice.** Gemini Live, OpenAI Realtime and [Qwen Live](#qwen-live) can send mic audio to Google, OpenAI and Alibaba Cloud respectively. Sharing the screen needs separate consent.

**Check focus before approving text.** A crop limits screenshots and pointer targets. A click can move keyboard focus to another window. In **Smart**, verified low-risk steps can run automatically. [Turbo can also send some messages](docs/getting-started.md#approval).

[Set up a provider](docs/getting-started.md#model-setup) · [Dual verification](docs/performance.md#decision-providers) · [Privacy policy](https://valen-team.github.io/open-skydive/start/models-and-privacy/#privacy-policy) · [Environment variables](.env.example)

<a id="qwen-live"></a>

<details>
<summary>Set up Qwen Live with DashScope</summary>

The default model is `qwen3.8-omni-flash-realtime`. The [DashScope WebSocket guide](https://help.aliyun.com/zh/model-studio/omni-realtime-websocket-access) specifies `wss://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime` for Beijing. Only if your console explicitly provides `wss://cn-beijing.maas.qianwenaiapi.com/api-ws/v1/realtime`, set `QWEN_REALTIME_URL` to that exact address and omit the workspace ID. The app never switches hosts automatically.

1. In **Settings → Live Voice**, select **Qwen Live** and enter your DashScope API key and Beijing workspace ID. **Test connection** checks the WebSocket handshake without saving, opening the microphone, capturing the screen or enabling control. Select **Remember with system encryption** to keep the pair after quitting, then click **Use connection**.
2. For desktop actions, choose Desktop, select a display or region, select **Qwen Live** and apply. This mode asks before each interaction and works without a separate vision model.
3. Open **Connect Live**, choose text, microphone or simulated voice, and connect. Text and simulated voice use the command box without opening the microphone. The optional Windows production feature uses PowerShell and System.Speech to synthesize up to 300 characters locally.
4. Enable screen sharing separately, then close settings without applying again. Press Esc to end the session or use Interrupt to stop the current request.

Sharing samples at one frame per second by default and skips unchanged frames. Typed commands request a fresh frame with silent audio. The reference frame stays fixed during generation and review. After successful execution the app observes again, up to 12 tool calls per command. Stale or mismatched frames cannot authorize input. After a disconnect, reconnect and opt into sharing again.

**Changing credentials.** Leave both fields blank to test the current connection. To replace a saved pair, enter both values again and enable encryption. **Clear** ends a temporary override. **Delete** removes the saved pair. On macOS, unlock the saved connection in this panel after restarting.

**Environment setup.** Set `DASHSCOPE_API_KEY` and `DASHSCOPE_WORKSPACE_ID` in the environment or a private project-root `.env` and restart. A temporary Settings connection takes priority over a saved one, then the environment (process variables override `.env`). Settings uses its own pair and the default Live options. Clear or delete it to use the environment again.

For environment setup, set `LIVE_INPUT_MODE` to `text`, `microphone` or `synthetic`, and `LIVE_AUDIO_OUTPUT=false` to disable speech output. `LIVE_VIDEO_FPS` accepts 1 or 2. Width and height cap the uploaded dimensions. See [.env.example](.env.example) for other settings.

</details>

## For developers

<a id="build"></a>

### Run from source

Requires a graphical desktop, **Node.js 22.12+** and npm.

```sh
git clone https://github.com/Valen-Team/open-skydive.git
cd open-skydive
npm ci
npx install-electron
npm start
```

Check speech, TTS and display support without capturing the screen or printing secrets. On macOS, use **System & permission check** in the desktop app to inspect permissions.

```sh
node tools/doctor.mjs --json
```

<a id="mcp"></a>

### MCP and coding agents

Connect **Claude Code**, **Codex**, **Cursor** or **OpenCode** via the zero-dependency stdio MCP server (`desktop/mcp.mjs`, requires Node.js 22.12+ from a source checkout).

```sh
# Read-only status check (never captures the screen or prints tokens)
node desktop/mcp.mjs --status

# Print client setup snippet or command
node desktop/mcp.mjs --print-config claude
node desktop/mcp.mjs --print-config codex
node desktop/mcp.mjs --print-config cursor
node desktop/mcp.mjs --print-config opencode
```

- With **v0.6.2 or later**, you can instead enable **Settings → Speech and action options → Allow local MCP auto-discovery**. Other processes running as your OS user can read the token in `bridge.json`. See the [agent setup skill](skills/open-skydive/SKILL.md).
- **Check `permissions.observe` before granting access.** A new server without a bridge can capture the entire primary display. Set `SKYDIVE_MCP_BRIDGE_ONLY=1` on the server to require the app’s shared region. The default dry run for `skydive_act` protects against input only. Live actions require a bridge and follow Guide-only mode, approvals and takeover rules.

- [MCP setup & permissions guide](docs/mcp.md) · [Testing](docs/testing.md) · [Performance](docs/performance.md) · [Build installers](docs/packaging.md#build-from-source)
- [Documentation](https://valen-team.github.io/open-skydive/) · [Hugging Face](https://huggingface.co/spaces/Valen-Team/Open-Skydive) · [Valen-Decision](https://github.com/Valen-Team/Valen) · [Roller](https://github.com/Valen-Team/Roller)

## Community and contributions

**What task would you hand over next?** [Open an issue](https://github.com/Valen-Team/open-skydive/issues/new) with your OS, version, a redacted prompt and the step where you got stuck. [Pull requests](https://github.com/Valen-Team/open-skydive/pulls) with examples, translations and fixes are welcome. If Open Skydive saved you a round of copying and pasting, give the project a star.

### Discord and WeChat

Join the [Valen Team Discord](https://discord.gg/TcVX8ks7bw) or scan the code below to join the **Open Skydive WeChat group 2**. Share a desktop task you completed by voice, trade tips or tell us what you’d like to see next.

<p align="center">
  <a href="docs/media/wechat-group.png"><img src="docs/media/wechat-group-compact.svg" width="172" height="172" alt="Scan with WeChat to join Open Skydive group 2"></a>
  <br><sub>Scan before December 27, 2026. If the code has expired, please let us know in <a href="https://github.com/Valen-Team/open-skydive/issues">Issues</a>.</sub>
</p>

Open Skydive is an independent, open-source alternative to [OpenAI Skydive](https://openai.com/index/meet-skydive/) by [Valen Team](https://github.com/Valen-Team). It has no affiliation with OpenAI. [Technical observations](docs/observations.md) · [Apache 2.0 license](LICENSE)

<p align="center">
  <a href="https://github.com/Valen-Team/open-skydive/releases/latest"><img src="https://img.shields.io/github/v/release/Valen-Team/open-skydive?style=flat&amp;color=3964FE&amp;labelColor=1E232C" alt="Latest release"></a>
  <a href="#download"><img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Linux-3964FE?style=flat&amp;labelColor=1E232C" alt="macOS, Windows and Linux"></a>
  <a href="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml"><img src="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://discord.gg/TcVX8ks7bw"><img src="https://img.shields.io/badge/Discord-Join_the_chat-3964FE?style=flat&amp;logo=discord&amp;logoColor=white&amp;labelColor=1E232C" alt="Discord: join the chat"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-555555?style=flat&amp;labelColor=1E232C" alt="Apache 2.0"></a>
</p>

### Contributors

Thanks to everyone who writes code, improves the docs and tests desktop workflows. [View all contributors](https://github.com/Valen-Team/open-skydive/graphs/contributors)

<details>
<summary>Show contributor portraits</summary>

<table>
  <tr>
    <td align="center"><a href="https://github.com/Liuziyu77"><img src="https://github.com/Liuziyu77.png?size=128" width="64" height="64" alt="Liuziyu77"><br><sub><b>Liuziyu77</b></sub></a></td>
    <td align="center"><a href="https://github.com/SYuan03"><img src="https://github.com/SYuan03.png?size=128" width="64" height="64" alt="SYuan03"><br><sub><b>SYuan03</b></sub></a></td>
    <td align="center"><a href="https://github.com/yuhangzang"><img src="https://github.com/yuhangzang.png?size=128" width="64" height="64" alt="yuhangzang"><br><sub><b>yuhangzang</b></sub></a></td>
    <td align="center"><a href="https://github.com/qiaowoo"><img src="https://github.com/qiaowoo.png?size=128" width="64" height="64" alt="qiaowoo"><br><sub><b>qiaowoo</b></sub></a></td>
    <td align="center"><a href="https://github.com/caseclose"><img src="https://github.com/caseclose.png?size=128" width="64" height="64" alt="caseclose"><br><sub><b>caseclose</b></sub></a></td>
    <td align="center"><a href="https://github.com/FreeCodeBaby"><img src="https://github.com/FreeCodeBaby.png?size=128" width="64" height="64" alt="FreeCodeBaby"><br><sub><b>FreeCodeBaby</b></sub></a></td>
    <td align="center"><a href="https://github.com/nickhuuu"><img src="https://github.com/nickhuuu.png?size=128" width="64" height="64" alt="nickhuuu"><br><sub><b>nickhuuu</b></sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/wenkangwei"><img src="https://github.com/wenkangwei.png?size=128" width="64" height="64" alt="wenkangwei"><br><sub><b>wenkangwei</b></sub></a></td>
    <td align="center"><a href="https://github.com/yumestk"><img src="https://github.com/yumestk.png?size=128" width="64" height="64" alt="yumestk"><br><sub><b>yumestk</b></sub></a></td>
    <td align="center"><a href="https://github.com/brixtonpham"><img src="https://github.com/brixtonpham.png?size=128" width="64" height="64" alt="brixtonpham"><br><sub><b>brixtonpham</b></sub></a></td>
    <td align="center"><a href="https://github.com/Yihao-Xu-777"><img src="https://github.com/Yihao-Xu-777.png?size=128" width="64" height="64" alt="Yihao-Xu-777"><br><sub><b>Yihao-Xu-777</b></sub></a></td>
    <td align="center"><a href="https://github.com/o0stinger0o"><img src="https://github.com/o0stinger0o.png?size=128" width="64" height="64" alt="o0stinger0o"><br><sub><b>o0stinger0o</b></sub></a></td>
    <td align="center"><a href="https://github.com/cbbtoagi"><img src="https://github.com/cbbtoagi.png?size=128" width="64" height="64" alt="cbbtoagi"><br><sub><b>cbbtoagi</b></sub></a></td>
    <td align="center"><a href="https://github.com/Aaryanxvi"><img src="https://github.com/Aaryanxvi.png?size=128" width="64" height="64" alt="Aaryanxvi"><br><sub><b>Aaryanxvi</b></sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/hailong-oki"><img src="https://github.com/hailong-oki.png?size=128" width="64" height="64" alt="hailong-oki"><br><sub><b>hailong-oki</b></sub></a></td>
    <td align="center"><a href="https://github.com/jigs1188"><img src="https://github.com/jigs1188.png?size=128" width="64" height="64" alt="jigs1188"><br><sub><b>jigs1188</b></sub></a></td>
    <td align="center"><a href="https://github.com/ARG-NILLS"><img src="https://github.com/ARG-NILLS.png?size=128" width="64" height="64" alt="ARG-NILLS"><br><sub><b>ARG-NILLS</b></sub></a></td>
    <td align="center"><a href="https://github.com/bartoopl"><img src="https://github.com/bartoopl.png?size=128" width="64" height="64" alt="bartoopl"><br><sub><b>bartoopl</b></sub></a></td>
    <td align="center"><a href="https://github.com/xjackzenvey"><img src="https://github.com/xjackzenvey.png?size=128" width="64" height="64" alt="xjackzenvey"><br><sub><b>xjackzenvey</b></sub></a></td>
    <td align="center"><a href="https://github.com/AmeyaP25"><img src="https://github.com/AmeyaP25.png?size=128" width="64" height="64" alt="AmeyaP25"><br><sub><b>AmeyaP25</b></sub></a></td>
    <td align="center"><a href="https://github.com/lliooly"><img src="https://github.com/lliooly.png?size=128" width="64" height="64" alt="lliooly"><br><sub><b>lliooly</b></sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/CHiSwsz"><img src="https://github.com/CHiSwsz.png?size=128" width="64" height="64" alt="CHiSwsz"><br><sub><b>CHiSwsz</b></sub></a></td>
    <td align="center"><a href="https://github.com/raysun0501"><img src="https://github.com/raysun0501.png?size=128" width="64" height="64" alt="raysun0501"><br><sub><b>raysun0501</b></sub></a></td>
    <td align="center"><a href="https://github.com/jusbenny0"><img src="https://github.com/jusbenny0.png?size=128" width="64" height="64" alt="jusbenny0"><br><sub><b>jusbenny0</b></sub></a></td>
    <td align="center"><a href="https://github.com/abddba1313-art"><img src="https://github.com/abddba1313-art.png?size=128" width="64" height="64" alt="abddba1313-art"><br><sub><b>abddba1313-art</b></sub></a></td>
    <td align="center"><a href="https://github.com/fazal-bhinder"><img src="https://github.com/fazal-bhinder.png?size=128" width="64" height="64" alt="fazal-bhinder"><br><sub><b>fazal-bhinder</b></sub></a></td>
    <td align="center"><a href="https://github.com/jay23606"><img src="https://github.com/jay23606.png?size=128" width="64" height="64" alt="jay23606"><br><sub><b>jay23606</b></sub></a></td>
    <td align="center"><a href="https://github.com/AbhijitK20"><img src="https://github.com/AbhijitK20.png?size=128" width="64" height="64" alt="AbhijitK20"><br><sub><b>AbhijitK20</b></sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/Abdullah-5603"><img src="https://github.com/Abdullah-5603.png?size=128" width="64" height="64" alt="Abdullah-5603"><br><sub><b>Abdullah-5603</b></sub></a></td>
    <td align="center"><a href="https://github.com/Torch4084"><img src="https://github.com/Torch4084.png?size=128" width="64" height="64" alt="Torch4084"><br><sub><b>Torch4084</b></sub></a></td>
    <td align="center"><a href="https://github.com/layneyu"><img src="https://github.com/layneyu.png?size=128" width="64" height="64" alt="layneyu"><br><sub><b>layneyu</b></sub></a></td>
    <td align="center"><a href="https://github.com/Gamedirection"><img src="https://github.com/Gamedirection.png?size=128" width="64" height="64" alt="Gamedirection"><br><sub><b>Gamedirection</b></sub></a></td>
    <td align="center"><a href="https://github.com/SVolsa"><img src="https://github.com/SVolsa.png?size=128" width="64" height="64" alt="SVolsa"><br><sub><b>SVolsa</b></sub></a></td>
    <td align="center"><a href="https://github.com/nabeelbaghoor"><img src="https://github.com/nabeelbaghoor.png?size=128" width="64" height="64" alt="nabeelbaghoor"><br><sub><b>nabeelbaghoor</b></sub></a></td>
    <td align="center"><a href="https://github.com/JayChauhan2"><img src="https://github.com/JayChauhan2.png?size=128" width="64" height="64" alt="JayChauhan2"><br><sub><b>JayChauhan2</b></sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/pabbl"><img src="https://github.com/pabbl.png?size=128" width="64" height="64" alt="pabbl"><br><sub><b>pabbl</b></sub></a></td>
  </tr>
</table>

</details>
