import type { IndexHardware, IndexPriceTier, IndexTotals } from '../../types'
import { isRecord, parseJson } from './git'

export type LocalServer = { kind: 'loopback' | 'private'; host: string }

const URL_HOST = /^\s*(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^/@?#]*@)?(\[[^\]]*\]|[^:/?#\s]*)/i
const LOOPBACK = /^(localhost|.+\.localhost|::1|0\.0\.0\.0|127(\.\d{1,3}){3})$/
const PRIVATE = /^(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|169\.254(\.\d{1,3}){2}|.+\.local|f[cd][0-9a-f]{2}:.*|fe80:.*)$/

export function localServerOf(baseUrl: string): LocalServer | null {
  const host = (URL_HOST.exec(baseUrl)?.[1] ?? '').replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (LOOPBACK.test(host)) return { kind: 'loopback', host }
  return PRIVATE.test(host) ? { kind: 'private', host } : null
}

export function isLocalModel(model: string | undefined): boolean {
  return !!model && !/claude/i.test(model)
}

// A cost saved before calls were marked is read by its model's name. Only an open-weight family counts as an
// estimate, so a gateway alias, a Bedrock ARN or a vendor-dotted Bedrock id stays money spent.
const OPEN_WEIGHT = /qwen|llama|mistral|mixtral|devstral|codestral|magistral|ministral|gemma|phi-?\d|deepseek|gpt-oss|glm|granite|nemotron|smollm|starcoder|olmo|kimi|minimax/i
const BILLED = /claude|anthropic|^arn:|^[a-z-]+\.[a-z]/i

export function isLegacyLocalModel(model: string | undefined): boolean {
  return !!model && OPEN_WEIGHT.test(model) && !BILLED.test(model)
}

type Price = { input: number; write: number; read: number; output: number }

const PRICES: Readonly<Record<'opus' | 'sonnet', Price>> = {
  opus: { input: 4, write: 5, read: 0.2, output: 20 },
  sonnet: { input: 2, write: 2.5, read: 0.1, output: 10 },
}
const HAIKU_SHORT: Price = { input: 0.1, write: 0.125, read: 0.01, output: 0.5 }
const HAIKU_LONG: Price = { input: 0.5, write: 0.625, read: 0.05, output: 2.5 }
const HAIKU_LONG_ABOVE = 100_000

type CallTokens = {
  input_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
  output_tokens: number
}

export function equivalentCost(tier: IndexPriceTier, u: CallTokens): number {
  const prompt = u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens
  const price = tier === 'haiku' ? (prompt > HAIKU_LONG_ABOVE ? HAIKU_LONG : HAIKU_SHORT) : PRICES[tier]
  return (
    (u.input_tokens * price.input +
      u.cache_creation_input_tokens * price.write +
      u.cache_read_input_tokens * price.read +
      u.output_tokens * price.output) /
    1_000_000
  )
}

export function sessionCostOf(totals: IndexTotals, engineUsd: number | null | undefined, isLocal: boolean): number | null {
  if (isLocal) return totals.localUsd ?? null
  if (engineUsd === null || engineUsd === undefined) return null
  return totals.localRiseUsd ? Math.max(0, engineUsd - totals.localRiseUsd) : engineUsd
}

export const NO_HARDWARE: IndexHardware = {
  gpu: null,
  cpu: null,
  memUsed: null,
  memTotal: null,
  vramUsed: null,
  vramTotal: null,
  gpuTemp: null,
  cpuTemp: null,
  gpuThrottled: false,
  cpuThrottled: false,
}

const clampPercent = (value: number): number => Math.min(100, Math.max(0, value))

function firstNumber(text: string, pattern: RegExp): number | null {
  const found = pattern.exec(text)?.[1]
  return found === undefined ? null : Number(found)
}

export function parseIoregGpu(text: string): number | null {
  const all = [...text.matchAll(/"Device Utilization %"\s*=\s*(\d+)/g)].map(m => Number(m[1]))
  return all.length ? clampPercent(Math.max(...all)) : null
}

// top's first sample covers the time since boot, so the last one is read.
export function parseTopCpu(text: string): number | null {
  const last = text.split('\n').filter(line => line.startsWith('CPU usage:')).at(-1)
  const idle = last ? firstNumber(last, /([\d.]+)% idle/) : null
  return idle === null ? null : clampPercent(100 - idle)
}

// Activity Monitor's "Memory Used": app memory (anonymous less purgeable), wired and compressed.
export function parseVmStat(text: string): number | null {
  const page = firstNumber(text, /page size of (\d+) bytes/)
  const anonymous = firstNumber(text, /^Anonymous pages:\s+(\d+)/m)
  const purgeable = firstNumber(text, /^Pages purgeable:\s+(\d+)/m)
  const wired = firstNumber(text, /^Pages wired down:\s+(\d+)/m)
  const compressed = firstNumber(text, /^Pages occupied by compressor:\s+(\d+)/m)
  if (page === null || anonymous === null || purgeable === null || wired === null || compressed === null) return null
  return (anonymous - purgeable + wired + compressed) * page
}

export function parseByteCount(text: string): number | null {
  const bytes = Number(text.trim())
  return Number.isFinite(bytes) && bytes > 0 ? bytes : null
}

const MIB = 1024 * 1024

type Gpu = Pick<IndexHardware, 'gpu' | 'vramUsed' | 'vramTotal'>

export function parseNvidiaSmi(text: string): Gpu {
  const rows = text
    .split('\n')
    .map(line => line.split(',').map(cell => (/^\s*\d+(\.\d+)?\s*$/.test(cell) ? Number(cell) : null)))
    .filter(cells => cells.length === 3)
  const column = (at: number): number[] =>
    rows.flatMap(cells => {
      const value = cells[at]
      return typeof value === 'number' ? [value] : []
    })
  const total = (values: number[]) => (rows.length > 0 && values.length === rows.length ? values.reduce((a, b) => a + b, 0) * MIB : null)
  const busy = column(0)
  return { gpu: busy.length ? clampPercent(Math.max(...busy)) : null, vramUsed: total(column(1)), vramTotal: total(column(2)) }
}

export type CpuTimes = { busy: number; total: number }

export function parseProcStat(text: string): CpuTimes | null {
  const line = /^cpu\s+(.*)$/m.exec(text)?.[1]
  const times = line?.trim().split(/\s+/).map(Number) ?? []
  if (times.length < 5 || !times.every(Number.isFinite)) return null
  // Columns 9 and 10 are guest time, which user time already holds.
  const total = times.slice(0, 8).reduce((a, b) => a + b, 0)
  return { busy: total - (times[3] ?? 0) - (times[4] ?? 0), total }
}

export function cpuBetween(before: CpuTimes | null, after: CpuTimes | null): number | null {
  if (!before || !after || after.total <= before.total) return null
  return clampPercent(((after.busy - before.busy) / (after.total - before.total)) * 100)
}

export function parseMeminfo(text: string): Pick<IndexHardware, 'memUsed' | 'memTotal'> {
  const total = firstNumber(text, /^MemTotal:\s+(\d+) kB/m)
  const available = firstNumber(text, /^MemAvailable:\s+(\d+) kB/m)
  return {
    memUsed: total === null || available === null ? null : (total - available) * 1024,
    memTotal: total === null ? null : total * 1024,
  }
}

export const WINDOWS_QUERY =
  '$os = Get-CimInstance Win32_OperatingSystem; ' +
  '$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average; ' +
  'ConvertTo-Json -Compress @{ cpu = $cpu; totalKb = $os.TotalVisibleMemorySize; freeKb = $os.FreePhysicalMemory }'

export function parseWindows(text: string): Pick<IndexHardware, 'cpu' | 'memUsed' | 'memTotal'> {
  const data = parseJson(text.trim())
  const num = (key: string) => {
    const value = isRecord(data) ? data[key] : undefined
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }
  const [cpu, total, free] = [num('cpu'), num('totalKb'), num('freeKb')]
  return {
    cpu: cpu === null ? null : clampPercent(cpu),
    memUsed: total === null || free === null ? null : (total - free) * 1024,
    memTotal: total === null ? null : total * 1024,
  }
}

// macOS has no public temperature API, so this reads the SMC: Tp, Te and Ts keys are CPU, Tg keys are GPU, as in
// macmon. Arguments are the keys found by an earlier run; with none it scans every key.
export const MAC_SENSOR_SCRIPT = `
ObjC.import('Foundation')
ObjC.bindFunction('IOServiceMatching', ['id', ['char *']])
ObjC.bindFunction('IOServiceGetMatchingService', ['unsigned int', ['unsigned int', 'id']])
ObjC.bindFunction('task_self_trap', ['unsigned int', []])
ObjC.bindFunction('IOServiceOpen', ['int', ['unsigned int', 'unsigned int', 'unsigned int', 'void *']])
ObjC.bindFunction('IOConnectCallStructMethod', ['int', ['unsigned int', 'unsigned int', 'void *', 'unsigned long', 'void *', 'void *']])
const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function bytes(data) {
  const s = ObjC.unwrap(data.base64EncodedStringWithOptions(0)).replace(/=+$/, '')
  const out = []
  let acc = 0, bits = 0
  for (const ch of s) {
    acc = ((acc << 6) | B.indexOf(ch)) & 0xffffff
    bits += 6
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255) }
  }
  return out
}
function buffer(a) {
  let s = ''
  for (let i = 0; i < a.length; i += 3) {
    const n = (a[i] << 16) | ((a[i + 1] || 0) << 8) | (a[i + 2] || 0)
    s += B[n >> 18] + B[(n >> 12) & 63] + (i + 1 < a.length ? B[(n >> 6) & 63] : '=') + (i + 2 < a.length ? B[n & 63] : '=')
  }
  return $.NSMutableData.alloc.initWithBase64EncodedStringOptions($(s), 0)
}
const le = (b, at) => b[at] + b[at + 1] * 256 + b[at + 2] * 65536 + b[at + 3] * 16777216
const code = s => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0
const text = v => String.fromCharCode(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255)
function run(argv) {
  const link = $.NSMutableData.dataWithLength(4)
  const service = $.IOServiceGetMatchingService(0, $.IOServiceMatching('AppleSMC'))
  if ($.IOServiceOpen(service, $.task_self_trap(), 0, link.mutableBytes) !== 0) return ''
  const conn = le(bytes(link), 0)
  function call(key, command, size, index) {
    const request = new Array(80).fill(0)
    const put = (at, v) => { for (let i = 0; i < 4; i++) request[at + i] = (v >>> (8 * i)) & 255 }
    put(0, key)
    put(28, size)
    request[42] = command
    put(44, index)
    const input = buffer(request)
    const output = $.NSMutableData.dataWithLength(80)
    const length = buffer([80, 0, 0, 0, 0, 0, 0, 0])
    const status = $.IOConnectCallStructMethod(conn, 2, input.mutableBytes, 80, output.mutableBytes, length.mutableBytes)
    const reply = bytes(output)
    return status === 0 && reply[40] === 0 ? reply : null
  }
  function scan() {
    const count = call(code('#KEY'), 5, 4, 0)
    const total = count ? count[48] * 16777216 + count[49] * 65536 + count[50] * 256 + count[51] : 0
    const found = []
    for (let i = 0; i < total; i++) {
      const reply = call(0, 8, 0, i)
      if (!reply) continue
      const key = le(reply, 0), name = text(key)
      if (!/^T[peg]|^Ts.[^P]$/.test(name)) continue
      const info = call(key, 9, 0, 0)
      if (info && text(le(info, 32)) === 'flt ') found.push(name)
    }
    return found
  }
  const keys = argv.length ? argv : scan()
  const values = { cpu: [], gpu: [] }
  for (const name of keys) {
    const reply = call(code(name), 5, 4, 0)
    if (!reply) continue
    const u = le(reply, 48), exponent = (u >>> 23) & 255
    const value = exponent ? (u >>> 31 ? -1 : 1) * Math.pow(2, exponent - 127) * (1 + (u & 0x7fffff) / 8388608) : 0
    if (value > 10 && value < 130) values[name.startsWith('Tg') ? 'gpu' : 'cpu'].push(value)
  }
  const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null)
  return JSON.stringify({ keys, cpu: mean(values.cpu), gpu: mean(values.gpu) })
}
`

export type MacSensors = { keys: readonly string[] | null; cpuTemp: number | null; gpuTemp: number | null }

const degrees = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null)

export function parseMacSensors(text: string): MacSensors {
  const data = parseJson(text.trim())
  if (!isRecord(data)) return { keys: null, cpuTemp: null, gpuTemp: null }
  const keys = Array.isArray(data['keys']) ? data['keys'].filter((key): key is string => typeof key === 'string') : null
  return { keys, cpuTemp: degrees(data['cpu']), gpuTemp: degrees(data['gpu']) }
}

// notify(3) levels: 0 nominal, 1 moderate, 2 heavy, 3 trapping, 4 sleeping.
const HEAVY_PRESSURE = 2

export function isThermalPressureHigh(text: string): boolean {
  return (firstNumber(text, /thermalpressurelevel\s+(\d+)/) ?? 0) >= HEAVY_PRESSURE
}

export function parseNvidiaThermal(text: string): Pick<IndexHardware, 'gpuTemp' | 'gpuThrottled'> {
  const rows = text
    .split('\n')
    .map(line => line.split(',').map(cell => cell.trim()))
    .filter(cells => cells.length === 3)
  const temps = rows.flatMap(([temp = '']) => (/^\d+(\.\d+)?$/.test(temp) ? [Number(temp)] : []))
  return {
    gpuTemp: temps.length ? Math.round(Math.max(...temps)) : null,
    gpuThrottled: rows.some(cells => cells.slice(1).includes('Active')),
  }
}

export function remoteDeviceId(ps: unknown, model: string): string | null {
  const loaded = Array.isArray(ps) ? ps.filter(isRecord) : []
  const found = loaded.find(m => m['identifier'] === model) ?? loaded.find(m => m['modelKey'] === model)
  const id = found?.['deviceIdentifier']
  return typeof id === 'string' && id !== '' ? id : null
}

export function peerName(link: unknown, deviceId: string): string {
  const peers = isRecord(link) && Array.isArray(link['peers']) ? link['peers'].filter(isRecord) : []
  const name = peers.find(p => p['deviceIdentifier'] === deviceId)?.['deviceName']
  return typeof name === 'string' && name !== '' ? name : 'LM Link'
}
