import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'

import type { IndexHardware, IndexLocal } from '../types'
import type { Config } from './lib/format'
import { parseJson } from './lib/git'
import { same } from './lib/serial'
import {
  MAC_SENSOR_SCRIPT,
  NO_HARDWARE,
  WINDOWS_QUERY,
  cpuBetween,
  isLocalModel,
  isThermalPressureHigh,
  localServerOf,
  parseByteCount,
  parseIoregGpu,
  parseMacSensors,
  parseMeminfo,
  parseNvidiaSmi,
  parseNvidiaThermal,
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
let macSensorKeys: readonly string[] | null = null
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

async function readMacSensors($: EngineInterface) {
  if (macSensorKeys?.length === 0) return { cpuTemp: null, gpuTemp: null }
  const out = await run($, ['osascript', '-l', 'JavaScript', '-e', MAC_SENSOR_SCRIPT, ...(macSensorKeys ?? [])])
  const { keys, cpuTemp, gpuTemp } = parseMacSensors(out)
  macSensorKeys ??= keys
  return { cpuTemp, gpuTemp }
}

async function readMac($: EngineInterface): Promise<IndexHardware> {
  const [ioreg, top, vmStat, size, temps, pressure] = await Promise.all([
    run($, ['ioreg', '-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']),
    run($, ['top', '-l', '2', '-n', '0', '-s', '1']),
    run($, ['vm_stat']),
    macMemTotal === null ? run($, ['sysctl', '-n', 'hw.memsize']) : '',
    readMacSensors($),
    run($, ['notifyutil', '-g', 'com.apple.system.thermalpressurelevel']),
  ])
  macMemTotal ??= parseByteCount(size)
  // macOS reports one pressure level for the whole machine, so both chips share it.
  const isThrottled = isThermalPressureHigh(pressure)
  return {
    ...NO_HARDWARE,
    ...temps,
    gpu: parseIoregGpu(ioreg),
    cpu: parseTopCpu(top),
    memUsed: parseVmStat(vmStat),
    memTotal: macMemTotal,
    gpuThrottled: isThrottled,
    cpuThrottled: isThrottled,
  }
}

const NVIDIA_USE = 'utilization.gpu,memory.used,memory.total'
const NVIDIA_HEAT = 'temperature.gpu,clocks_throttle_reasons.hw_thermal_slowdown,clocks_throttle_reasons.sw_thermal_slowdown'

// Two queries: a field an old driver rejects fails its whole query.
async function readNvidia($: EngineInterface) {
  const query = (fields: string) => run($, ['nvidia-smi', `--query-gpu=${fields}`, '--format=csv,noheader,nounits'])
  const [use, heat] = await Promise.all([query(NVIDIA_USE), query(NVIDIA_HEAT)])
  return { ...parseNvidiaSmi(use), ...parseNvidiaThermal(heat) }
}

async function readLinux($: EngineInterface): Promise<IndexHardware> {
  const [gpu, stat, meminfo] = await Promise.all([readNvidia($), readText($, '/proc/stat'), readText($, '/proc/meminfo')])
  const times = parseProcStat(stat)
  const cpu = cpuBetween(procStat, times)
  procStat = times
  return { ...NO_HARDWARE, ...gpu, cpu, ...parseMeminfo(meminfo) }
}

async function readWindows($: EngineInterface): Promise<IndexHardware> {
  const [gpu, system] = await Promise.all([readNvidia($), run($, ['powershell', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_QUERY])])
  return { ...NO_HARDWARE, ...gpu, ...parseWindows(system) }
}

async function readHardware($: EngineInterface, platform: string): Promise<IndexHardware> {
  if (platform === 'macos') return readMac($)
  if (platform === 'linux' || platform === 'wsl') return readLinux($)
  if (platform === 'windows') return readWindows($)
  return NO_HARDWARE
}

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
