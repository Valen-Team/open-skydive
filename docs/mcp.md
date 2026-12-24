# Use Open Skydive from other agents (MCP)

The Open Skydive source tree includes a zero-dependency stdio [Model Context Protocol](https://modelcontextprotocol.io/) server (`desktop/mcp.mjs`) so coding agents such as **Claude Code**, **Codex**, **Cursor** and **OpenCode** can observe the screen, locate any UI element or icon via **Valen-Decision** (free API, no key required), ask structured screen questions, draw live annotations, and trigger desktop actions through Open Skydive's approval gate.

For agent-guided setup that reviews configuration and permissions before writing files, see [`skills/open-skydive/SKILL.md`](../skills/open-skydive/SKILL.md).

## Source checkout vs packaged desktop app

- **Source checkout (`desktop/mcp.mjs`)**: Requires **Node.js 22.12+**. Provides the stdio MCP server plus `--status` and `--print-config <claude|codex|cursor|opencode>`. Running the desktop app from the current source tree (`npm start`) also includes the opt-in Settings auto-discovery toggle (`bridge.json`).
- **Packaged installers (v0.6.5+)** include a bridge-only stdio server. Launch the installed executable with `--skydive-mcp`. No checkout or separate Node installation is required. Older installers through v0.6.4 need the source CLI above.

### Connect a client from the installed app

1. In Single, type `/mcp` and select [Codex](https://developers.openai.com/codex/mcp/) or [Cursor](https://cursor.com/docs/context/mcp). Preview the file path and the exact Open Skydive entry. Confirm **Register** to update `$CODEX_HOME/config.toml` (default `~/.codex/config.toml`) or `~/.cursor/mcp.json`. Restart the client.
2. Separately enable local MCP auto-discovery in Settings and share an area. Screen requests fail while disconnected, including the first connection. Visual tools can send images to the configured endpoint. Desktop approvals still apply.
3. Run `/mcp` again for the same client, preview **Remove**, confirm and restart the client. Disable discovery to stop sharing immediately. Modified entries, unsupported TOML and nonstandard JSON may require manual edits. Other servers stay in place.

## Check status & generate client config

Inspect local readiness without capturing the screen, uploading images, or printing any tokens or API keys:

```sh
node /path/to/open-skydive/desktop/mcp.mjs --status
```

Print a ready-to-use configuration snippet or command for your client:

```sh
node /path/to/open-skydive/desktop/mcp.mjs --print-config claude
node /path/to/open-skydive/desktop/mcp.mjs --print-config codex
node /path/to/open-skydive/desktop/mcp.mjs --print-config cursor
node /path/to/open-skydive/desktop/mcp.mjs --print-config opencode
```

## Quick setup (standalone, zero API key)

Use a checkout containing `desktop/mcp.mjs` and Node.js 22.12+. On Linux, standalone capture uses X11 with ImageMagick's `import` or `scrot`. For OCR, install Tesseract and the language data you need.

**Permission & capture boundaries.** MCP distinguishes four capabilities separately:

1. **Observation scope**:
   - **Standalone mode** (no desktop bridge configured or connected): screen-reading tools can capture the **entire primary display** (`captureScope: "full-screen"`).
   - **Desktop bridge mode**: screen-reading tools capture **only the desktop area currently shared in Open Skydive** (`captureScope: "desktop-shared"`, whether cropped region or full primary screen) and **never expand it**. Once connected to a desktop bridge—or when a discovery file is stale, insecure, or unreachable—MCP **refuses to silently fall back** to standalone full-screen capture.
   - **Supplied images**: passing `image_path` or `image_url` skips desktop capture (`captureScope: "supplied-image"`).
2. **Remote visual verification (`skydive_locate`, `skydive_decide`, `skydive_verify`)**: Sends the observed or supplied image and prompt to the configured Valen endpoint, which defaults to a hosted service. For a text-only decision, provide `text` and omit image inputs and screen capture. Set `include_screen: true` to attach the screen to a text prompt. With `include_ocr: true`, Tesseract runs locally and up to 80 text/coordinate labels are included with `skydive_verify`. Set `VALEN_API_URL` to a local service for private material.
3. **Click-through annotations (`skydive_annotate`, `skydive_locate` with `annotate: true`)**: Draws visual markers on the overlay without clicking or typing. Uses dry-run validation when standalone.
4. **Desktop execution (`skydive_act`)**: Runs in **dry-run (`live: false`)** by default. Live execution requires `live: true` with an active desktop bridge and strictly obeys desktop **Guide-only** mode, action approval gates, and pointer takeover.

### Claude Code

```sh
claude mcp add open-skydive -- node /path/to/open-skydive/desktop/mcp.mjs
```

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.open-skydive]
command = "node"
args = ["/path/to/open-skydive/desktop/mcp.mjs"]
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "open-skydive": {
      "command": "node",
      "args": ["/path/to/open-skydive/desktop/mcp.mjs"]
    }
  }
}
```

### OpenCode

Check your version with `opencode --version` before choosing a setup method.

- **OpenCode 2** saves the server in the current project by default. To enable Open Skydive across all projects, insert `--global` before `--`.
- **OpenCode 1.19.6** writes to your user configuration. To limit access to one project, use the manual setup below.

Run the command from the project where you want to use Open Skydive. In both examples, replace `/path/to/open-skydive` with the absolute path to your checkout.

```sh
opencode mcp add open-skydive -- node /path/to/open-skydive/desktop/mcp.mjs
```

For manual setup, merge this entry into the project's `opencode.json` or `opencode.jsonc`.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "open-skydive": {
        "type": "local",
        "command": ["node", "/path/to/open-skydive/desktop/mcp.mjs"]
      }
    }
  }
}
```

After either setup method, run `opencode mcp list` from the same project. Look for `open-skydive` marked `connected`. If OpenCode 2 initially reports `No MCP servers configured`, wait a moment and run the command again.

## Tools

| Tool | What it does |
| --- | --- |
| `skydive_observe` | Captures the desktop shared area when bridged (`desktop-shared`), the primary display when standalone (`full-screen`), or reads `image_path` / `image_url` (`supplied-image`), returning an MCP image block, optional offline Tesseract OCR labels (`include_ocr: true`), and opt-in acknowledged OCR frame deltas (`frame_delta: true`, `base_frame_ids`; see [standalone-frame-delta.md](standalone-frame-delta.md)). |
| `skydive_locate` | Locates any UI element, icon or button by description via **Valen-Decision** `bbox` and returns normalized `0..1000` coordinates `(x, y, width, height)` plus confidence. Set `annotate: true` to circle it on screen when connected to the desktop bridge. |
| `skydive_decide` | Asks 1–8 typed questions (`predicate`, `choice`, `score`, `bbox`) about the current screen or text in a single forward pass via **Valen-Decision**. |
| `skydive_annotate` | Draws click-through visual overlays (`mark`, `arrow`, `draw`, `clear`) without clicking or expanding screen sharing. Dry-run when standalone; live on screen when connected to the desktop bridge. |
| `skydive_act` | Validates desktop actions (`click`, `doubleClick`, `rightClick`, `move`, `drag`, `scroll`, `type`, `key`, `wait`) or natural English/Chinese local commands (`command`). Runs in **dry-run** by default; set `live: true` with an active desktop bridge to execute through Open Skydive's Guide-only check, approval gate, and pointer takeover monitor. |
| `skydive_verify` | Read-only check without taking desktop actions. Returns `verified`, `failed`, or `uncertain` with a short explanation. The required `expected` and optional `context` each accept up to 2,000 Unicode code points. Longer inputs are rejected before capture, OCR or any Valen request. |
| `skydive_stop` | Cancels pending MCP requests. When connected, stops the active desktop task and clears overlays through the bridge. |

### Safe verification demo (synthetic image + dry-run)

Before granting live desktop access, verify your MCP wiring with a synthetic image and dry-run action:

1. Run `node /path/to/open-skydive/desktop/mcp.mjs --status` and check `bridge`, `permissions`, and `tesseract`. Older desktops may report sharing without its scope. In that case, `desktop.scope` is `unknown` and `permissions.observe` is `desktop-shared`. An unreported OCR setting appears as `null`.
2. Call `skydive_observe` with `{"image_path": "/path/to/open-skydive/tests/note.jpg"}` (or a small base64 PNG `image_url`) to confirm image loading without capturing the live screen.
3. Call `skydive_act` with:

```json
{"command":"scroll down","live":false}
```

The server returns the planned action in `result.content[0].text` without sending desktop input:

```json
{
  "mode": "dry-run",
  "actions": [
    {
      "name": "scroll",
      "dy": 380
    }
  ],
  "descriptions": [
    "向下滚动"
  ],
  "note": "Pass live: true with an active Open Skydive desktop bridge to execute with approval and pointer takeover."
}
```

## Live desktop bridge (annotations & approved control)

To let MCP observe your shared desktop region, draw live annotations, or execute actions through the running Open Skydive desktop app (keeping Guide-only mode, click approval, pointer takeover and double-`Esc` exit intact), choose either **opt-in local auto-discovery** or **explicit environment variables**.

### Option A: Opt-in local auto-discovery (off by default in v0.6.2 and later)

*(Published **v0.6.0–v0.6.1** desktop installers do not include the Settings auto-discovery toggle—use Option B below with those installers.)*

1. Open **Settings → Speech and action options** in the Open Skydive desktop app and turn on **Allow local MCP auto-discovery** (off by default).
2. Open Skydive binds a loopback server on `127.0.0.1` with a random free port and a fresh 32-byte random Bearer token, then atomically writes `{ pid, port, token, startedAt }` to `bridge.json` inside your private user directory:
   - **macOS**: `~/Library/Application Support/open-skydive/mcp/bridge.json` (`0700` dir, `0600` file, symlinks rejected)
   - **Linux**: `${XDG_CONFIG_HOME:-~/.config}/open-skydive/mcp/bridge.json` (`0700` dir, `0600` file, symlinks rejected)
   - **Windows**: `%LOCALAPPDATA%\open-skydive\mcp\bridge.json` (verified current-user private NTFS ACL, symlinks rejected)
3. `desktop/mcp.mjs` checks `bridge.json` dynamically on each bridge call—so turning discovery on, restarting Open Skydive (new port & token), or turning it off and back on works within the same MCP client session without restarting the coding agent. Only a read-only observation can retry after a restart. If a live action loses its response, check the desktop before submitting it again. If the bridge changes during a lookup, run the lookup again to annotate the new screen.
4. **Trust boundary & instant revocation**: Other local processes running under the **same OS user account** can read `bridge.json` while discovery is enabled. Turning the switch off or quitting Open Skydive immediately revokes the token, aborts in-flight bridge requests, stops listening, and deletes `bridge.json` only if its `pid` and `token` match that instance. If private file permissions cannot be verified on your filesystem, Open Skydive refuses to write `bridge.json` and instructs you to use Option B below.

In the app, choose **Annotate desktop** or **Control desktop** and select a working area. Enabling MCP discovery never starts desktop sharing or widens your selected region. Keep **Guide only** enabled for annotations. To run a command that clicks a text label, enable **Find labels with local OCR** and turn off **Guide only**. Commands use the local parser even when a cloud model is selected. After taking over, submit a new command to continue.

### Option B: Explicit environment variables (highest priority)

If you prefer not to write a discovery file—or if your environment cannot guarantee private file permissions—start the desktop app with an explicit loopback port and random Bearer token:

```sh
export SKYDIVE_MCP_PORT=8766
export SKYDIVE_MCP_TOKEN="$(openssl rand -hex 32)"
npm start
```

Pass the same two environment variables (`SKYDIVE_MCP_PORT` and `SKYDIVE_MCP_TOKEN`) to the MCP server process. Explicit environment variables always take priority over `bridge.json` on both the desktop app and `desktop/mcp.mjs`. The bridge binds strictly to `127.0.0.1` and requires `Authorization: Bearer <token>` on every request.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `VALEN_API_URL` | `https://api.valen-team.workers.dev` | Valen-Decision base URL (free API, keyed API, or local ONNX / GGUF / vLLM / SGLang server). |
| `VALEN_MODEL` | `valen-2b` | Default Valen-Decision model ID (`valen-0.8b`, `valen-2b`, `valen-4b`, or local model). |
| `VALEN_API_KEY` | *(none)* | Optional Bearer token when using a keyed Valen endpoint. |
| `SKYDIVE_OCR_LANG` | `eng` | Default Tesseract language code (e.g. `eng+chi_sim`). |
| `SKYDIVE_MCP_PORT` | *(disabled)* | Explicit loopback port for the Open Skydive desktop bridge (`127.0.0.1`); overrides `bridge.json`. |
| `SKYDIVE_MCP_TOKEN` | *(disabled)* | Explicit shared Bearer secret for the desktop bridge; overrides `bridge.json`. |
| `SKYDIVE_MCP_DIR` | *(platform user dir)* | Optional private directory for `bridge.json`. Existing directories must already have private permissions. Open Skydive leaves their permissions unchanged. |
| `SKYDIVE_MCP_BRIDGE_ONLY` | *(unset)* | Set to `1` to require a desktop bridge from the first call and forbid standalone full-screen capture. |
