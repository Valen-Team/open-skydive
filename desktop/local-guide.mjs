import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import { freemem, homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { discoverLocalModels, localModelPost, ollamaInventory, isOllamaCloudModel } from './local-discovery.mjs'

// Approximate download GB and conservative working-memory GiB at short context.
const tiers = [
  { tag: '8b', gb: 6.2, ram: 10, use: 'Dense UI · 密集界面' },
  { tag: '4b', gb: 3.3, ram: 6, use: 'General UI · 常规界面' },
  { tag: '2b', gb: 1.9, ram: 4, use: 'Simple controls · 简单控件' },
]
export async function localCapacity() {
  let disk = 0,
    vram = 0
  const unified = process.platform === 'darwin' && process.arch === 'arm64'
  try {
    const stats = await statfs(process.env.OLLAMA_MODELS || homedir())
    disk = (stats.bavail * stats.bsize) / 1e9
  } catch {}
  if (['linux', 'win32'].includes(process.platform)) {
    try {
      const bin =
        process.platform === 'win32'
          ? join(process.env.SystemRoot, 'System32', 'nvidia-smi.exe')
          : '/usr/bin/nvidia-smi'
      const { stdout } = await promisify(execFile)(bin, ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], {
        timeout: 1500,
        windowsHide: true,
      })
      vram = Math.max(0, ...stdout.trim().split(/\s+/).map(Number).filter(Number.isFinite)) / 1024
    } catch {}
  }
  return { ram: freemem() / 2 ** 30, vram, unified, disk }
}
export function fittingTiers({ ram, disk }) {
  return tiers.filter((tier) => ram >= tier.ram && disk >= tier.gb + 2)
}
export function localChoices(service, { ram, disk, vram, unified }) {
  const choices = []
  for (const tier of tiers) {
    if (ram < tier.ram) continue
    const id = 'qwen3-vl:' + tier.tag
    const installed = service.models.find((m) =>
      service.provider === 'ollama'
        ? m.id === id || (tier.tag === '8b' && m.id === 'qwen3-vl:latest')
        : new RegExp('^(?:qwen/)?qwen3-vl[-:]' + tier.tag + '(?:-instruct)?$', 'i').test(m.id),
    )
    const download = !installed
    if (download && (disk < tier.gb + 2 || service.provider !== 'ollama' || service.status === 'unavailable')) continue
    const gpu = unified || vram >= tier.ram
    choices.push({ ...tier, model: installed?.id || id, download, gpu })
  }
  return choices.sort((a, b) => Number(a.download) - Number(b.download) || Number(b.gpu) - Number(a.gpu))
}

// Synthetic desktop-like toolbar, one blue button. Never captures user pixels.
export function sampleToolbar(bitmap) {
  const width = 320,
    height = 160,
    bytes = Buffer.alloc(width * height * 4, 255)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (y < 28) bytes.fill(64, i, i + 3)
      if (y >= 92 && y < 132 && ((x >= 32 && x < 112) || (x >= 200 && x < 280))) {
        bytes.set(x < 112 ? [180, 180, 180] : [232, 100, 20], i)
      }
    }
  return bitmap.createFromBitmap(bytes, { width, height }).toDataURL()
}
// Never infer absence from the filtered, capped discovery list.
export function localTag({ models }, model) {
  if (!Array.isArray(models)) throw Error('Invalid Ollama inventory')
  let found = false
  for (const item of models) {
    const name = item?.name ?? item?.model
    if (typeof name !== 'string') throw Error('Invalid Ollama inventory')
    if (name.toLowerCase().replace(/^(?:registry\.ollama\.ai\/)?library\//, '') !== model) continue
    if (found || isOllamaCloudModel(name, item)) throw Error('Ambiguous or remote Ollama tag')
    found = true
  }
  return found
}
export async function guideLocalModel(
  provider,
  signal,
  {
    choose,
    sample,
    capacity = localCapacity,
    discover = discoverLocalModels,
    post = localModelPost,
    inventory = ollamaInventory,
  },
) {
  const service = async () => {
    const { services } = await discover({ signal })
    signal.throwIfAborted()
    const hit = services.find((s) => s.provider === provider)
    if (!hit) throw Error('Unknown local provider')
    return hit
  }
  const [resources, initial] = await Promise.all([capacity(), service()])
  const choices = localChoices(initial, resources)
  signal.throwIfAborted()
  const index = await choose(resources, choices, initial.status)
  signal.throwIfAborted()
  const choice = choices[index]
  if (!choice) return null
  const { model, download } = choice
  const current = await service()
  const installed = async () =>
    provider === 'ollama' ? localTag(await inventory(signal), model) : current.models.some((m) => m.id === model)
  if (!(await installed())) {
    if (
      !download ||
      current.status === 'unavailable' ||
      !localChoices(current, await capacity()).some((c) => c.model === model)
    )
      throw Error('Check local service or free space · 请检查本机服务或可用空间')
    const result = await post(
      provider,
      '/api/pull',
      { model, stream: false },
      AbortSignal.any([signal, AbortSignal.timeout(1800000)]),
    )
    if (result.status !== 'success' || !(await installed())) throw Error('Download unconfirmed · 下载未确认')
  }
  signal.throwIfAborted()
  const answer = await post(
    provider,
    '/v1/chat/completions',
    {
      model,
      stream: false,
      max_tokens: 100,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Find the center of the blue button. Return only JSON {"x":number,"y":number} in coordinates 0 to 1000 from top left.',
            },
            { type: 'image_url', image_url: { url: sample() } },
          ],
        },
      ],
    },
    AbortSignal.any([signal, AbortSignal.timeout(120000)]),
  )
  const raw = answer.choices?.[0]?.message?.content
  let point
  try {
    point = JSON.parse(raw)
  } catch {}
  const ok =
    Number.isFinite(point?.x) &&
    Number.isFinite(point?.y) &&
    point.x >= 625 &&
    point.x < 875 &&
    point.y >= 575 &&
    point.y < 825
  return { model, ok }
}
