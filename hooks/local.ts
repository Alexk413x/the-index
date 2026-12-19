import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'

import type { IndexHardware, IndexLocal } from '../types'
import type { Config } from './lib/format'
import { parseJson } from './lib/git'
import { same } from './lib/serial'
import {
  NO_HARDWARE,
  WINDOWS_QUERY,
  cpuBetween,
  isLocalModel,
  localServerOf,
  parseByteCount,
  parseIoregGpu,
  parseMeminfo,
  parseNvidiaSmi,
  parseProcStat,
  parseTopCpu,
  parseVmStat,
  parseWindows,
  peerName,
  remoteDeviceId,
  type CpuTimes,
  type LocalServer,
} from './lib/local'

// The validator reads an atom only in the file that declares it, so each file declares the atoms it uses.
const local = atom({ plugin: 'the-index', key: 'local' } as const, null)

const SAMPLE_MS = 15_000
const COMMAND_TIMEOUT_MS = 10_000

let sampler: Timer | undefined
let isSampling = false
let macMemTotal: number | null = null
let procStat: CpuTimes | null = null

export async function localServer($: EngineInterface, cfg: Config): Promise<LocalServer | null> {
  if (cfg.localMode === 'off') return null
  const url = await $.env.get('ANTHROPIC_BASE_URL').catch(() => undefined)
  return url ? localServerOf(url) : null
}

export async function isLocalSession($: EngineInterface, cfg: Config): Promise<boolean> {
  if (!(await localServer($, cfg))) return false
  return isLocalModel(await $.session.model().catch(() => ''))
}

async function platformOf($: EngineInterface): Promise<string> {
  return (await $.session.info().catch(() => undefined))?.platform ?? 'unknown'
}

// Keeps the server the session talks to in state, and returns the session's model while it is a local one.
async function detectLocal($: EngineInterface, cfg: Config): Promise<string> {
  const server = await localServer($, cfg)
  const held = await read($, local)
  if (!server) {
    if (held) await update($, local, () => null)
    return ''
  }
  if (held?.host !== server.host) {
    const isElsewhere = server.kind === 'private'
    const unified = isElsewhere || (await platformOf($)) === 'macos'
    const next: IndexLocal = { host: server.host, device: isElsewhere ? server.host : '', unified, hardware: null }
    await update($, local, () => next)
  }
  const model = await $.session.model().catch(() => '')
  return isLocalModel(model) ? model : ''
}

function stopSampling(): void {
  sampler?.cancel()
  sampler = undefined
}

export async function syncLocal($: EngineInterface, cfg: Config): Promise<void> {
  if (!(await detectLocal($, cfg))) {
    stopSampling()
    return
  }
  if (sampler) return
  sampler = $.clock.every(SAMPLE_MS, () => {
    void sampleLocal($, cfg)
  })
  void sampleLocal($, cfg)
}

async function run($: EngineInterface, argv: readonly string[]): Promise<string> {
  try {
    const r = await $.process.run(argv, { timeoutMs: COMMAND_TIMEOUT_MS })
    return r.exitCode === 0 ? r.stdout : ''
  } catch {
    return ''
  }
}

async function readText($: EngineInterface, path: string): Promise<string> {
  try {
    return String(await $.fs.read(path))
  } catch {
    return ''
  }
}

// LM Link runs a model on another machine while the server stays on this one. Without lms, a loopback model is here.
async function deviceOf($: EngineInterface, model: string): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  const lms = `${home.replace(/[\\/]+$/, '')}/.lmstudio/bin/lms`
  const id = remoteDeviceId(parseJson(await run($, [lms, 'ps', '--json'])), model)
  return id === null ? '' : peerName(parseJson(await run($, [lms, 'link', 'status', '--json'])), id)
}

async function readMac($: EngineInterface): Promise<IndexHardware> {
  const [ioreg, top, vmStat, size] = await Promise.all([
    run($, ['ioreg', '-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']),
    run($, ['top', '-l', '2', '-n', '0', '-s', '1']),
    run($, ['vm_stat']),
    macMemTotal === null ? run($, ['sysctl', '-n', 'hw.memsize']) : '',
  ])
  macMemTotal ??= parseByteCount(size)
  return { ...NO_HARDWARE, gpu: parseIoregGpu(ioreg), cpu: parseTopCpu(top), memUsed: parseVmStat(vmStat), memTotal: macMemTotal }
}

async function readNvidia($: EngineInterface) {
  return parseNvidiaSmi(await run($, ['nvidia-smi', '--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits']))
}

async function readLinux($: EngineInterface): Promise<IndexHardware> {
  const [gpu, stat, meminfo] = await Promise.all([readNvidia($), readText($, '/proc/stat'), readText($, '/proc/meminfo')])
  const times = parseProcStat(stat)
  const cpu = cpuBetween(procStat, times)
  procStat = times
  return { ...gpu, cpu, ...parseMeminfo(meminfo) }
}

async function readWindows($: EngineInterface): Promise<IndexHardware> {
  const [gpu, system] = await Promise.all([readNvidia($), run($, ['powershell', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_QUERY])])
  return { ...gpu, ...parseWindows(system) }
}

async function readHardware($: EngineInterface, platform: string): Promise<IndexHardware> {
  if (platform === 'macos') return readMac($)
  if (platform === 'linux' || platform === 'wsl') return readLinux($)
  if (platform === 'windows') return readWindows($)
  return NO_HARDWARE
}

// A sample due while one is still running is skipped, so two never overlap.
async function sampleLocal($: EngineInterface, cfg: Config): Promise<void> {
  if (isSampling) return
  isSampling = true
  try {
    const model = await detectLocal($, cfg)
    if (!model) {
      stopSampling()
      return
    }
    const server = await localServer($, cfg)
    if (server?.kind !== 'loopback') return
    const [device, platform] = await Promise.all([deviceOf($, model), platformOf($)])
    // This machine's figures are never shown for a model that runs on another one.
    const hardware = device ? null : await readHardware($, platform)
    const unified = device !== '' || platform === 'macos'
    const held = await read($, local)
    if (held && !same(held, { ...held, device, unified, hardware })) {
      await update($, local, prev => (prev ? { ...prev, device, unified, hardware } : prev))
    }
  } finally {
    isSampling = false
  }
}
