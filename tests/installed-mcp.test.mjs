import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { PassThrough } from 'node:stream'
import { clientCommand, registration } from '../desktop/mcp-clients.mjs'
import { createMcpServer } from '../desktop/mcp.mjs'

test('a mounted AppImage registers its stable launcher', () => {
  const env = { APPDIR: '/tmp/mount', APPIMAGE: '/apps/Open Skydive.AppImage' }
  assert.equal(clientCommand('/tmp/mount/usr/bin/skydive', env), env.APPIMAGE)
  assert.equal(clientCommand('/opt/skydive', env), '/opt/skydive')
})

for (const client of ['cursor', 'codex']) {
  test(client + ' previews only its entry, rejects concurrent edits and round-trips other servers', (t) => {
    const home = mkdtempSync(join(tmpdir(), 'client-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const change = () => registration(client, 'C:\\Apps\\Open Skydive.exe', { home, codexHome: join(home, 'custom') })
    const { path } = change()
    assert.equal(existsSync(path), false)
    mkdirSync(dirname(path))
    const original =
      client === 'cursor'
        ? '{"mcpServers": {"other":{"token":"private"}},"another":9007199254740993}'
        : '[projects."/path/open-skydive"]\ntrust_level = "trusted"\n[mcp_servers.other]\ncommand = "private"'
    writeFileSync(path, original)
    const add = change()
    assert.equal(add.remove, false)
    assert.doesNotMatch(add.diff, /private/)
    assert.match(add.diff, /--skydive-mcp/)
    writeFileSync(path, original + '\n')
    assert.throws(add.apply)
    assert.equal(readFileSync(path, 'utf8'), original + '\n')
    change().apply()
    assert.ok(change().remove)
    change().apply()
    assert.equal(readFileSync(path, 'utf8'), original + '\n')
    writeFileSync(
      path,
      client === 'cursor'
        ? '{"mcpServers":{"open-skydive":{"command":"other"}}}'
        : '[mcp_servers."open-skydive"]\ncommand = "other"',
    )
    assert.throws(change)
    if (client === 'codex') {
      writeFileSync(path, '[mcp_servers]\nopen-skydive = { command = "custom" }')
      assert.throws(change)
    }
  })
  test(client + ' creates and removes a fresh registration', (t) => {
    const home = mkdtempSync(join(tmpdir(), 'client-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const change = () => registration(client, '/Volumes/Apps/Open Skydive', { home, codexHome: home })
    change().apply()
    const remove = change()
    assert.ok(remove.remove)
    remove.apply()
    assert.equal(change().remove, false)
  })
}
test('bridge-only MCP drains pending responses before exiting and cannot use native capture', async () => {
  let calls = 0
  const server = createMcpServer({
    bridgeDir: null,
    env: { SKYDIVE_MCP_BRIDGE_ONLY: '1' },
    capture: () => {
      calls++
    },
  })
  const input = new PassThrough(),
    output = new PassThrough()
  let result = ''
  output.on('data', (v) => {
    result += v
  })
  const drained = new Promise((resolve) => server.startStdio(input, output, resolve))
  input.end(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skydive_observe', arguments: {} },
    }) + '\n',
  )
  await drained
  assert.equal(calls, 0)
  assert.equal(JSON.parse(result).result.isError, true)
})
