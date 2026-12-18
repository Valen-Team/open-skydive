<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/wordmark-dark.svg">
    <img src="docs/media/wordmark.svg" width="390" alt="Open Skydive">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Valen-Team/open-skydive/releases/latest"><img src="https://img.shields.io/github/v/release/Valen-Team/open-skydive?style=flat&amp;color=3964FE&amp;labelColor=1E232C" alt="Latest release"></a>
  <a href="#download"><img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Linux-3964FE?style=flat&amp;labelColor=1E232C" alt="macOS, Windows and Linux"></a>
  <a href="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml"><img src="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://discord.gg/TcVX8ks7bw"><img src="https://img.shields.io/badge/Discord-Join_the_chat-3964FE?style=flat&amp;logo=discord&amp;logoColor=white&amp;labelColor=1E232C" alt="Discord: join the chat"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-555555?style=flat&amp;labelColor=1E232C" alt="Apache 2.0"></a>
</p>

<p align="center"><b>Control your desktop as you speak.</b><br>Speak in English or Mandarin, or type a request. Speech recognition runs locally and you review each click.</p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a>　<a href="#news">News</a> · <a href="#download">Download</a> · <a href="#first-run">Try it</a> · <a href="#build">Run from source</a> · <a href="docs/getting-started.md">Setup guide</a> · <a href="#mcp">MCP</a></p>

<a id="product-demo"></a>
<p align="center">
  <img src="docs/media/open-skydive-demo-en.gif" width="840" alt="Navigate Chrome settings, turn on Rave mode, change two seats to three and move the mouse to take over">
  <br><a href="docs/media/open-skydive-demo-en.gif?raw=true">Open the 32-second GIF</a> · <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/open-skydive-demo-en.mp4"><b>Download the 80-second demo with sound</b></a> (MP4, 12 MB)
  <br><sub>Edited desktop footage with synthetic speech, automated approvals and a scripted poster edit.</sub>
</p>

## News

- **[v0.6.0](https://github.com/Valen-Team/open-skydive/releases/tag/v0.6.0)** · 2026-12-17 — Connect a vision model from the start screen, open a URL directly, and opt into a single approval for consecutive keyboard input.
- **[v0.5.0](https://github.com/Valen-Team/open-skydive/releases/tag/v0.5.0)** · 2026-12-17 — You can pause or correct a target mid-command in Mandarin. Windows now handles high-DPI screenshots and input focus more reliably.
- **[v0.4.1 Preview](https://github.com/Valen-Team/open-skydive/releases/tag/v0.4.1)** · 2026-12-16 — Choose Single or Dual at startup, or open the offline practice canvas without an API key.
- **[v0.4.0](https://github.com/Valen-Team/open-skydive/releases/tag/v0.4.0)** · 2026-12-15 — Added Moon Beat, guided speech pack installation and a model connection test.

<a id="download"></a>

## Download

Install **Open Skydive 0.6.0** and choose **Open practice canvas**. Offline text exercises need no API key or desktop permissions.

| Platform | Installer | First launch |
| --- | --- | --- |
| macOS · Apple silicon | [Download DMG](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/Open-Skydive-0.6.0-mac-arm64.dmg) | Open the disk image and drag **Open Skydive** to **Applications**. This build is not notarized. See the [macOS first-launch steps](docs/packaging.md#macos-first-launch) if Gatekeeper blocks it. |
| Windows · x64 | [Download EXE](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/Open-Skydive-0.6.0-windows-x64.exe) | Run the installer and open **Open Skydive** from Start. Windows may show a SmartScreen prompt for the unsigned installer. |
| Debian / Ubuntu · x64 | [Download DEB](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/open-skydive_0.6.0_amd64.deb) | Install the package and open **Open Skydive** from the applications menu. Desktop control requires X11. |

[All 0.6.0 downloads](https://github.com/Valen-Team/open-skydive/releases/tag/v0.6.0) · [SHA-256 checksums](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/SHA256SUMS.txt) · [Code signing policy](docs/packaging.md#code-signing-policy) · [Privacy policy](#privacy) · [Installation and troubleshooting](docs/packaging.md) · [Previous versions](https://github.com/Valen-Team/open-skydive/releases)

One-line terminal install (verifies the release SHA-256 before installing):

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

<a id="first-run"></a>

## Try it in a minute

Open **♫ Moon Beat** from the installed practice canvas or [try the online canvas](https://valen-team.github.io/open-skydive/demo/). A [standalone HTML download](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/open-skydive.html) works offline.

1. **Poster.** Paste the following into **♫ Moon Beat → Poster** and press **Enter**.

   ```text
   Make the poster butter yellow, change the date to August 24 and put the sticker on the record
   ```

   Check for the yellow background, **08.24** and the sticker on the record. **Export** saves an editable poster.
2. **Seats.** Open **Seats** and enter `Two seats near the front`. Then enter `Three seats in row C` and check that the selection moves from **A4–A5** to **C4–C6**.

<a id="local"></a>

### Control your browser without an API key

1. Download the [field guide](docs/field-guide.html?raw=true) and open it in a browser. On the desktop canvas choose **Control desktop → Select area** and drag around the page.
2. Choose **Local commands**, turn off **Guide only** and click **Enable desktop**.
3. Click the page to focus it. Enter `find then type "Sunset Ridge"` in the floating bar, press Enter and approve each step. Look for the departure time **17:40**.

## Use a vision model

1. **Connect a model.** Start with the default DeepSeek Vision, choose **OpenAI**, or open **Custom endpoint** for a compatible service. [Model setup guide](docs/getting-started.md#model-setup)
2. **Choose a mode and sharing area.** Start with **Single**. By default, **Dual** also shares workspace screenshots and transcripts with Valen to check intent, click targets and results. Close private windows before sharing. **Allow screenshots and desktop control** shares the entire primary display. Use **Select area** in settings to share a smaller area.
3. **Give a command.** Type directly, or download the 134 MB speech pack and click the microphone. Focus the target window. Try `Circle the search box` first.

**Review and take over.** In Single and Dual modes, you can [group keyboard approvals](docs/getting-started.md#model-setup) for typed requests. This is off by default. When enabled, each click still needs confirmation, which can also cover the typing that follows. Move the pointer to pause. Press **Esc** once to interrupt or twice within a second to exit desktop control.

<a id="privacy"></a>

**Privacy policy, data and costs.** Open Skydive collects no telemetry and will not transfer any information to other networked systems unless specifically requested by the user. When you connect a vision provider, it receives screenshots, instructions, transcript fragments and recent actions (API usage may incur charges; with early location enabled, opening the mic sends DeepSeek a screenshot of your primary display). [Privacy policy](https://valen-team.github.io/open-skydive/start/models-and-privacy/#privacy-policy) · [Code signing policy](docs/packaging.md#code-signing-policy) · [Setup and troubleshooting](docs/getting-started.md) · [Environment variables](.env.example)

<a id="build"></a>

## Run from source

Use a graphical desktop, Node.js 22.12+ and npm. Desktop control on macOS and Windows is experimental.

```sh
git clone https://github.com/Valen-Team/open-skydive.git
cd open-skydive
npm ci
npx install-electron
npm start
```

<a id="mcp"></a>

## Development and integrations

- [Connect Claude Code, Codex, Cursor or OpenCode over MCP](docs/mcp.md) · [Testing](docs/testing.md) · [Performance](docs/performance.md) · [Build installers](docs/packaging.md#build-from-source)
- [Documentation](https://valen-team.github.io/open-skydive/) · [Hugging Face](https://huggingface.co/spaces/Valen-Team/Open-Skydive) · [Valen-Decision](https://github.com/Valen-Team/Valen) · [Roller](https://github.com/Valen-Team/Roller)

Open Skydive is an independent, open-source alternative to [OpenAI Skydive](https://openai.com/index/meet-skydive/) by [Valen Team](https://github.com/Valen-Team). It has no affiliation with OpenAI. [Technical observations](docs/observations.md) · [Apache 2.0 license](LICENSE)

## Community

### Join Discord and WeChat

Join the [Valen Team Discord](https://discord.gg/TcVX8ks7bw) or scan the code below to join the **Open Skydive WeChat group**. Share a desktop task you completed by voice, trade tips or tell us what you’d like to see next.

<p align="center">
  <a href="docs/media/wechat-group.png"><img src="docs/media/wechat-group-compact.svg" width="172" height="172" alt="Scan with WeChat to join the Open Skydive group"></a>
  <br><sub>Scan before December 22, 2026. If the code has expired, please let us know in <a href="https://github.com/Valen-Team/open-skydive/issues">Issues</a>.</sub>
</p>

### Contributors

Thanks to everyone who writes code, improves the docs and tests desktop workflows. [View all contributors](https://github.com/Valen-Team/open-skydive/graphs/contributors)

<table>
  <tr>
    <td align="center"><a href="https://github.com/Liuziyu77"><img src="https://github.com/Liuziyu77.png?size=128" width="64" height="64" alt="Liuziyu77"><br><sub><b>Liuziyu77</b></sub></a></td>
    <td align="center"><a href="https://github.com/SYuan03"><img src="https://github.com/SYuan03.png?size=128" width="64" height="64" alt="SYuan03"><br><sub><b>SYuan03</b></sub></a></td>
    <td align="center"><a href="https://github.com/yuhangzang"><img src="https://github.com/yuhangzang.png?size=128" width="64" height="64" alt="yuhangzang"><br><sub><b>yuhangzang</b></sub></a></td>
    <td align="center"><a href="https://github.com/caseclose"><img src="https://github.com/caseclose.png?size=128" width="64" height="64" alt="caseclose"><br><sub><b>caseclose</b></sub></a></td>
    <td align="center"><a href="https://github.com/qiaowoo"><img src="https://github.com/qiaowoo.png?size=128" width="64" height="64" alt="qiaowoo"><br><sub><b>qiaowoo</b></sub></a></td>
    <td align="center"><a href="https://github.com/FreeCodeBaby"><img src="https://github.com/FreeCodeBaby.png?size=128" width="64" height="64" alt="FreeCodeBaby"><br><sub><b>FreeCodeBaby</b></sub></a></td>
    <td align="center"><a href="https://github.com/o0stinger0o"><img src="https://github.com/o0stinger0o.png?size=128" width="64" height="64" alt="o0stinger0o"><br><sub><b>o0stinger0o</b></sub></a></td>
    <td align="center"><a href="https://github.com/cbbtoagi"><img src="https://github.com/cbbtoagi.png?size=128" width="64" height="64" alt="cbbtoagi"><br><sub><b>cbbtoagi</b></sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/wenkangwei"><img src="https://github.com/wenkangwei.png?size=128" width="64" height="64" alt="wenkangwei"><br><sub><b>wenkangwei</b></sub></a></td>
    <td align="center"><a href="https://github.com/brixtonpham"><img src="https://github.com/brixtonpham.png?size=128" width="64" height="64" alt="brixtonpham"><br><sub><b>brixtonpham</b></sub></a></td>
    <td align="center"><a href="https://github.com/Aaryanxvi"><img src="https://github.com/Aaryanxvi.png?size=128" width="64" height="64" alt="Aaryanxvi"><br><sub><b>Aaryanxvi</b></sub></a></td>
    <td align="center"><a href="https://github.com/yumestk"><img src="https://github.com/yumestk.png?size=128" width="64" height="64" alt="yumestk"><br><sub><b>yumestk</b></sub></a></td>
  </tr>
</table>
