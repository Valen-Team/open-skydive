---
name: open-skydive
description: Set up, inspect, and safely use Open Skydive's local MCP server for screen observation, visual verification, click-through overlay annotations, and approval-gated desktop actions.
---

# Open Skydive MCP Skill

Use this skill when a user wants to connect a coding agent (Claude Code, Codex, Cursor, or OpenCode) to Open Skydive, inspect MCP bridge readiness, visually verify UI changes, draw click-through screen annotations, or submit approval-gated desktop actions.

## Source CLI vs Packaged Desktop App

Always distinguish these two artifacts before giving commands:

- **Source checkout (`desktop/mcp.mjs`)**: Zero-dependency stdio MCP server requiring **Node.js 22.12+**. Provides the stdio server plus `--status` and `--print-config <claude|codex|cursor|opencode>`. Running the desktop app from the current source tree (`npm start`) also includes the opt-in Settings auto-discovery toggle (`bridge.json`).
- **Packaged desktop installer (`Open Skydive.app`, Windows `.exe`, Linux `.deb`/`.tar.gz`)**: **Does not bundle `desktop/mcp.mjs` or `skills/`**. Published **v0.6.0–v0.6.1** installers support the loopback bridge via **explicit `SKYDIVE_MCP_PORT` and `SKYDIVE_MCP_TOKEN` environment variables only**; Settings auto-discovery (`bridge.json`) is in the current source tree (`main`) and upcoming desktop releases. To connect a coding agent to a packaged desktop app, run `node /path/to/open-skydive/desktop/mcp.mjs` from a source checkout using matching environment variables (or Settings auto-discovery on source / upcoming releases).

## 1. Check Status First (Read-Only)

Before modifying any client config or capturing the screen, inspect the environment:

```sh
node /path/to/open-skydive/desktop/mcp.mjs --status
```

`--status` reports JSON covering bridge availability (`env`, `discovery`, or `none`), desktop sharing scope (`region`, `screen`, or `none`), Guide-only state, permission summary, Valen endpoint origin, and local Tesseract OCR availability. It never captures the screen, uploads images, or prints tokens or API keys.

## 2. Show Config and Permissions Before Writing Anything

Generate the exact client snippet or command for the user's client:

```sh
node /path/to/open-skydive/desktop/mcp.mjs --print-config claude
node /path/to/open-skydive/desktop/mcp.mjs --print-config codex
node /path/to/open-skydive/desktop/mcp.mjs --print-config cursor
node /path/to/open-skydive/desktop/mcp.mjs --print-config opencode
```

**Do not edit client config files or run `mcp add` until the user has reviewed and chosen.** Present all four items explicitly:

1. **Exact change to write**: the file path or CLI command from `--print-config`.
2. **Observation scope**:
   - **Desktop bridge mode**: captures only the desktop area currently shared by the user (cropped region or selected screen) and never expands it. If the bridge is turned off, exits, or fails permission checks, MCP refuses to fall back to standalone full-screen capture.
   - **Standalone CLI mode** (no bridge configured or connected): `skydive_observe`, `skydive_locate`, `skydive_decide`, and `skydive_verify` can capture the **entire primary display** unless `image_path` or `image_url` is supplied.
3. **Separate capability permissions**:
   - **Observe (`skydive_observe`)**: returns an image block to this MCP client; optional `include_ocr: true` runs local offline Tesseract.
   - **Remote visual check (`skydive_locate`, `skydive_decide`, `skydive_verify`)**: sends the observed or supplied image and prompt to `VALEN_API_URL` (hosted endpoint by default; set `VALEN_API_URL` to a local service for private screens).
   - **Annotate (`skydive_annotate`, `skydive_locate` with `annotate: true`)**: draws click-through visual overlays without clicking or typing.
   - **Act (`skydive_act`)**: defaults to **`live: false` (dry-run)**. Live execution requires `live: true`, an active desktop bridge, active desktop sharing, Guide-only disabled, and still passes through Open Skydive's action approval gate and pointer takeover monitor.
4. **Local discovery trust boundary**:
   - Auto-discovery in Open Skydive Desktop (**Settings -> Speech and action options -> Allow local MCP auto-discovery**, available in current source builds and upcoming releases) is **off by default**.
   - Published **v0.6.0–v0.6.1** installers use explicit `SKYDIVE_MCP_PORT` and `SKYDIVE_MCP_TOKEN` environment variables only.
   - Enabling it writes `{ pid, port, token, startedAt }` to `bridge.json` in the current user's private directory (`0700`/`0600` on POSIX, current-user ACL on Windows). Other local processes running under the **same OS user account** can read that discovery file.
   - Turning the switch off or quitting Open Skydive revokes the token immediately, cancels in-flight bridge requests, and removes only that instance's `bridge.json`.
   - If private permissions cannot be verified—or if the user prefers no discovery file—use explicit `SKYDIVE_MCP_PORT` and `SKYDIVE_MCP_TOKEN` environment variables (which always take priority over `bridge.json`).

Ask the user which client and mode (standalone CLI vs desktop bridge) they want before applying any configuration.

## 3. Safe Demo Verification (Synthetic Image + Dry-Run)

After configuration, verify connectivity **without capturing the live desktop or sending OS input**:

1. Run `node /path/to/open-skydive/desktop/mcp.mjs --status` and confirm the reported `permissions` and `bridge` fields match the user's choice.
2. Call `skydive_observe` with a synthetic local image (`image_path` pointing to a test fixture or a tiny base64 PNG `image_url`) to confirm image handling (`source: "input"`, `captureScope: "supplied-image"`).
3. Call `skydive_act` in dry-run mode:
   ```json
   { "command": "scroll down", "live": false }
   ```
   Confirm it returns `"mode": "dry-run"` with the planned action and sends no desktop input.
4. Call `skydive_annotate` with a sample mark in dry-run mode (or live only after the user has explicitly started desktop sharing and enabled the bridge).

## 4. Safe Operating Rules

- Prefer `image_path` or `image_url` when verifying static mockups or saved screenshots.
- Keep `skydive_act` in dry-run (`live: false`) unless the user explicitly asks to execute on the live desktop.
- Never instruct the user to bypass approvals or disable Guide-only mode without explaining why; if `skydive_act` fails because Guide-only is enabled or desktop sharing is off, report that state clearly.
- Call `skydive_stop` promptly to cancel in-flight MCP work or clear desktop annotations when requested.
