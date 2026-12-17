# Use Open Skydive from other agents (MCP)

The Open Skydive source tree includes a zero-dependency stdio [Model Context Protocol](https://modelcontextprotocol.io/) server (`desktop/mcp.mjs`) so coding agents such as **Claude Code**, **Codex**, **Cursor** and **OpenCode** can observe the screen, locate any UI element or icon via **Valen-Decision** (free API, no key required), ask structured screen questions, draw live annotations, and trigger desktop actions through Open Skydive's approval gate.

## Quick setup (standalone, zero API key)

Use a checkout containing `desktop/mcp.mjs` and Node.js 22.12+. The 0.6.0 desktop app includes the optional bridge. Run the standalone MCP server from the source tree. On Linux, standalone capture uses X11 with ImageMagick's `import` or `scrot`. For OCR, install Tesseract and the language data you need.

**Screen sharing.** Standalone capture can read the entire display. Observation returns the image to the connected MCP client. Locate and visual decision requests send the image and prompts to the configured Valen endpoint, which defaults to a hosted service. For a text-only decision, provide `text` and omit image inputs and screen capture. Set `include_screen: true` to attach the screen to a text prompt. Use a local endpoint for private material.

**Outcome verification.** `skydive_verify` sends the current screenshot, `expected` and any `context` to the configured Valen endpoint. Providing `image_path` or a base64 `image_url` skips desktop capture and sends that image instead. With `include_ocr: true`, Tesseract runs locally. The server sends text and coordinates for up to 80 labels to Valen and returns the full OCR results to the MCP client. Set `VALEN_API_URL` to a local service to avoid sending these requests to the hosted endpoint.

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
| `skydive_observe` | Captures the primary display (or reads `image_path` / `image_url`), returns an MCP image block and optional local Tesseract OCR labels (`include_ocr: true`). |
| `skydive_locate` | Locates any UI element, icon or button by description via **Valen-Decision** `bbox` and returns normalized `0..1000` coordinates `(x, y, width, height)` plus confidence. Set `annotate: true` to circle it on screen when connected to the desktop bridge. |
| `skydive_decide` | Asks 1–8 typed questions (`predicate`, `choice`, `score`, `bbox`) about the current screen in a single forward pass via **Valen-Decision**. |
| `skydive_annotate` | Draws click-through visual overlays (`mark`, `arrow`, `draw`, `clear`) without clicking. Dry-run when standalone; live on screen when connected to the desktop bridge. |
| `skydive_act` | Validates desktop actions (`click`, `doubleClick`, `rightClick`, `move`, `drag`, `scroll`, `type`, `key`, `wait`) or natural English/Chinese local commands (`command`). Runs in **dry-run** by default; set `live: true` with an active desktop bridge to execute through Open Skydive's approval gate and pointer takeover monitor. |
| `skydive_verify` | Checks the visible outcome without taking desktop actions. Returns `verified`, `failed`, or `uncertain` with a short explanation. The required `expected` and optional `context` each accept up to 2,000 Unicode code points. Longer inputs are rejected before capture, OCR or any Valen request. |
| `skydive_stop` | Cancels pending MCP requests. When connected, stops the active desktop task and clears overlays through the bridge. |

### Try `skydive_act` in dry-run mode

With the desktop bridge off, pass these arguments to `skydive_act` in your MCP client.

```json
{"command":"scroll down","live":false}
```

The server returns the planned action in `result.content[0].text` without sending desktop input.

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

To let MCP draw live annotations or execute actions through the running Open Skydive desktop app (keeping Guide-only mode, click approval, pointer takeover and double-`Esc` exit intact), start the desktop app with a loopback port and random Bearer token:

```sh
export SKYDIVE_MCP_PORT=8766
export SKYDIVE_MCP_TOKEN="$(openssl rand -hex 32)"
npm start
```

In the app, choose **Annotate desktop** or **Control desktop** and select a working area. Keep **Guide only** enabled for annotations. To run a command that clicks a text label, enable **Find labels with local OCR** and turn off **Guide only**. Commands use the local parser even when a cloud model is selected. After taking over, submit a new command to continue.

Pass the same two environment variables (`SKYDIVE_MCP_PORT` and `SKYDIVE_MCP_TOKEN`) to the MCP server process. The bridge binds strictly to `127.0.0.1` and requires `Authorization: Bearer <token>` on every request.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `VALEN_API_URL` | `https://api.valen-team.workers.dev` | Valen-Decision base URL (free API, keyed API, or local ONNX / GGUF / vLLM / SGLang server). |
| `VALEN_MODEL` | `valen-2b` | Default Valen-Decision model ID (`valen-0.8b`, `valen-2b`, `valen-4b`, or local model). |
| `VALEN_API_KEY` | *(none)* | Optional Bearer token when using a keyed Valen endpoint. |
| `SKYDIVE_OCR_LANG` | `eng` | Default Tesseract language code (e.g. `eng+chi_sim`). |
| `SKYDIVE_MCP_PORT` | *(disabled)* | Loopback port for the Open Skydive desktop bridge (`127.0.0.1`). |
| `SKYDIVE_MCP_TOKEN` | *(disabled)* | Shared Bearer secret for the desktop bridge. |
