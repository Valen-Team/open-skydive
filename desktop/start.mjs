// Select the stdio transport before any desktop imports or single-instance lock.
if (process.argv.includes('--skydive-mcp')) {
  const { app } = (await import('electron')).default
  app.dock?.hide()
  const { createMcpServer } = await import('./mcp.mjs')
  const server = createMcpServer({
    env: { ...process.env, SKYDIVE_MCP_BRIDGE_ONLY: '1' },
    capture: async () => { throw Error('A shared desktop bridge is required') },
  })
  server.startStdio(process.stdin, process.stdout, () => app.exit(0))
} else {
  await import('./main.mjs')
}
