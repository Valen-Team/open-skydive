#!/usr/bin/env node
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '../desktop/config.mjs'
import { runDoctor } from '../desktop/doctor.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const config = loadConfig(join(root, '.env'))
const report = await runDoctor({ config })

if (process.argv.includes('--json')) {
  const checks = report.checks.map(({ id, status }) => ({ id, status }))
  console.log(JSON.stringify({ platform: report.platform, ok: report.ok, checks }, null, 2))
} else {
  const badges = { ok: '[OK]     ', warn: '[WARN]   ', missing: '[MISSING]' }
  console.log(`Open Skydive Doctor (${report.platform})\n`)
  for (const item of report.checks) {
    console.log(`${badges[item.status]} ${item.label}: ${item.detail}`)
    if (item.fix) console.log(`          -> ${item.fix}`)
  }
}
if (!report.ok) process.exitCode = 1
