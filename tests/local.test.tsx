import { expect, mock, test, type MockClock, type TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { entrySplit, summarize } from '../hooks/lib/ledger'
import {
  cpuBetween,
  equivalentCost,
  isLocalModel,
  localServerOf,
  parseIoregGpu,
  isThermalPressureHigh,
  parseMacSensors,
  parseNvidiaThermal,
  parseMeminfo,
  parseNvidiaSmi,
  parseProcStat,
  parseTopCpu,
  parseVmStat,
  parseWindows,
  peerName,
  remoteDeviceId,
  sessionCostOf,
} from '../hooks/lib/local'
import { EMPTY_TOTALS } from '../hooks/lib/format'
import { sessionTotals, turnAverages, turnWeekOf } from '../hooks/lib/turns'
import { monthKey, monthTotal, parseMonthTotal, serializeMonthTotal, usageLogOf } from '../hooks/lib/share'
import { detailRows } from '../hooks/lib/detail'

const START = 1_800_000_000_000
const QWEN = 'qwen/qwen4-35b-a3b'
const OPUS = 'claude-opus-5-5'
const LOOPBACK = 'http://127.0.0.1:1234'
const SHARE_FILE = `/nobody/.claude/the-index/usage/${monthKey(START)}/abc.json`

const IOREG = `+-o AGXAcceleratorG17X  <class AGXAcceleratorG17X, id 0x100000526, registered, matched, active, busy 0 (91 ms), retain 65>
      "PerformanceStatistics" = {"In use system memory (driver)"=0,"Alloc system memory"=53690859520,"Tiler Utilization %"=0,"Renderer Utilization %"=25,"Device Utilization %"=94,"In use system memory"=50316787712}
`
const TOP = `CPU usage: 3.66% user, 7.72% sys, 88.61% idle
CPU usage: 3.6% user, 3.42% sys, 93.51% idle
`
const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    59150.
Pages wired down:                            3257497.
Pages purgeable:                               14208.
File-backed pages:                            180822.
Anonymous pages:                              438022.
Pages stored in compressor:                   432949.
Pages occupied by compressor:                 198142.
`
const PROC_STAT = 'cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 100 0 100 700 100 0 0 0 0 0\n'
const PROC_STAT_LATER = 'cpu  200 0 200 1300 300 0 0 0 0 0\n'
const MEMINFO = 'MemTotal:       65963012 kB\nMemFree:         1000000 kB\nMemAvailable:   34505924 kB\n'

const SENSORS = JSON.stringify({ keys: ['Tp01', 'Tg05'], cpu: 64.6, gpu: 71.2 })

const LOCAL_PS = JSON.stringify([{ type: 'llm', modelKey: QWEN, identifier: QWEN, deviceIdentifier: null }])
const REMOTE_PS = JSON.stringify([{ type: 'llm', modelKey: QWEN, identifier: QWEN, deviceIdentifier: 'ada4' }])
const LINK = JSON.stringify({ status: 'online', peers: [{ deviceIdentifier: 'ada4', deviceName: 'Marbles-PC', status: 'connected', loadedModels: [] }] })

type World = {
  clock: MockClock
  model: string
  cost: number
  agentCost: number
  platform: string
  baseUrl: string | undefined
  ps: string | null
  nvidia: string | null
  nvidiaHeat: string | null
  sensors: string | null
  pressure: number
  procStat: string
  tokens: { input: number; output: number }
  runs: (readonly string[])[]
  files: Map<string, string>
  asked: { authorize: number }
  answered: string | undefined
  held: Map<string, Promise<void>>
  unread: Map<string, Promise<void>>
}

function world(on: On, over: Partial<World> = {}): World {
  const w: World = {
    clock: mock.clock(on, { now: START }),
    model: QWEN,
    cost: 0.25,
    agentCost: 0,
    platform: 'macos',
    baseUrl: LOOPBACK,
    ps: LOCAL_PS,
    nvidia: null,
    nvidiaHeat: null,
    sensors: SENSORS,
    pressure: 0,
    procStat: PROC_STAT,
    tokens: { input: 100_000, output: 10_000 },
    runs: [],
    files: new Map(),
    asked: { authorize: 0 },
    answered: undefined,
    held: new Map(),
    unread: new Map(),
    ...over,
  }
  const slash = (e: unknown) => String((e as { path?: string }).path).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('session.model', () => ({ value: w.model }))
  on('session.info', () => ({ value: { platform: w.platform } as never }))
  on('session.usage', () => ({
    value: { startedAt: START, context: { window: 200_000, percent: 45, tokens: 90_000 }, rateLimits: [], cost: { usd: w.cost } } as never,
  }))
  on('session.authorize', () => {
    w.asked.authorize += 1
    return { value: undefined } as never
  })
  on('settings.read', () => ({ value: {} }))
  on('session.start', () => ({ cwd: '/work/app' }))
  on('command.register', () => ({ value: {} }) as never)
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.root', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 'abc' }))
  on('session.version', () => ({ value: { version: '2.1.353' } }) as never)
  on('session.measure', () => ({ changed: [] }))
  on('classic.PostModelSwitch', () => ({}))
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'Scan', type: 'Explore', status: 'running', cost: { usd: w.agentCost } }] as never }))
  on('process.run', ($, e) => {
    const { argv } = e as { argv: readonly string[] }
    w.runs.push(argv)
    const [name = '', first = ''] = argv
    const out: string | null = name.endsWith('/lms')
      ? first === 'ps'
        ? w.ps
        : LINK
      : name === 'ioreg'
        ? IOREG
        : name === 'top'
          ? TOP
          : name === 'vm_stat'
            ? VM_STAT
            : name === 'sysctl'
              ? '68719476736\n'
              : name === 'nvidia-smi'
                ? first.includes('temperature')
                  ? w.nvidiaHeat
                  : w.nvidia
                : name === 'osascript'
                  ? w.sensors
                  : name === 'notifyutil'
                    ? `com.apple.system.thermalpressurelevel ${w.pressure}\n`
                    : null
    return { value: { exitCode: out === null ? 1 : 0, stdout: out ?? '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('turn.step', async function* ($, e) {
    await w.held.get(e.turnId)
    w.cost += 3
    if (e.agentId !== undefined) w.agentCost += 3
    await w.unread.get(e.turnId)
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: { model: w.answered ?? e.model, input_tokens: w.tokens.input, output_tokens: w.tokens.output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    }
  })
  mock.env(on, { USERPROFILE: '/nobody', ...(w.baseUrl === undefined ? {} : { ANTHROPIC_BASE_URL: w.baseUrl }) })
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', ($, e) => {
    throw new Error(`ENOENT ${slash(e)}`)
  })
  on('fs.read', ($, e) => {
    const path = slash(e)
    if (path === '/proc/stat') return { value: w.procStat }
    if (path === '/proc/meminfo') return { value: MEMINFO }
    const text = w.files.get(path)
    if (text === undefined) throw new Error(`ENOENT ${path}`)
    return { value: text }
  })
  on('fs.write', ($, e) => {
    const write = e as { path: string; text: string }
    w.files.set(write.path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, ''), write.text)
    return { value: undefined } as never
  })
  return w
}

type Engine = Parameters<TestBody>[0]

const props = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 220, scroll: { offset: 0, bodyRows: 10 }, view: {} }

function visible(node: unknown): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(visible).join('')
  const n = node as { type?: string; props?: Record<string, unknown>; children?: unknown[] } | null
  if (!n || typeof n !== 'object') return ''
  if (n.type === 'Client') return String((n.props?.['props'] as { text?: string } | undefined)?.text ?? '')
  return (n.children ?? []).map(visible).join('')
}

async function band($: Engine): Promise<string> {
  const mounted = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props })
  const text = visible(await mounted.drawn())
  await mounted.unmount()
  return text
}

async function hoverRow($: Engine, w: World, panel: string): Promise<string> {
  const mounted = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props })
  await mounted.post({ hover: true }, { in: `${panel}-chip` })
  await w.clock.advance(310)
  const lines = ((await mounted.find({ key: `${panel}-row` }))?.props['props'] as { lines: { text: string }[][] } | undefined)?.lines ?? []
  await mounted.unmount()
  return lines.map(line => line.map(item => item.text).join(' ')).join('\n')
}

async function start($: Engine, w: World): Promise<void> {
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true } as never)
  await w.clock.advance(1)
}

async function step($: Engine, model: string, turnId = 't', agentId?: string) {
  const e = { turnId, index: 0, model, effort: 'high', messageCount: 1, ...(agentId ? { agentId } : {}) }
  for await (const _ of $.turn.step(e as never)) void _
}

async function measure($: Engine, w: World) {
  await $.session.measure({ context: { window: 200_000, percent: 45, tokens: 90_000 }, rateLimits: [], cost: { usd: w.cost } } as never)
  await w.clock.advance(1)
}

async function switchModel($: Engine, w: World, to: string) {
  const from = w.model
  w.model = to
  await $.classic.PostModelSwitch({ from_model: from, to_model: to, cache_ttl: '5m' } as never)
  await w.clock.advance(1)
}

async function complete($: Engine, turnId: string) {
  await $.turn.complete({ turnId, answer: '', durationMs: 1, isAborted: false, reason: 'answer' } as never)
}

function hold(w: World, turnId: string, held = w.held): () => void {
  let release = () => {}
  held.set(turnId, new Promise<void>(done => (release = done)))
  return release
}

type SavedParts = Record<string, { costUsd: number; estimated?: boolean }>

async function savedParts($: Engine, w: World): Promise<[string, string, number, boolean | undefined][]> {
  await w.clock.advance(5100)
  const file = JSON.parse(w.files.get(SHARE_FILE) ?? '{}') as { days: Record<string, { parts: SavedParts }> }
  return Object.entries(Object.values(file.days)[0]?.parts ?? {}).map(([key, part]) => {
    const [agent = '', model = ''] = key.split('\t')
    return [agent, model, Math.round(part.costUsd * 100) / 100, part.estimated]
  })
}

const ran = (w: World, name: string) => w.runs.filter(argv => argv[0] === name).length

test('a local session shows the hardware in place of the cache timer and the limits', async ($, on) => {
  const w = world(on)
  await start($, w)
  const text = await band($)
  expect(text).toContain('qwen4-35b-a3b')
  expect(text).not.toContain(QWEN)
  expect(text).toContain('◑ 45% 0s | ▦ 94% 71° · ▣ 6% 65° · ▥ 59/64G')
  for (const gone of ['⧈', '◈', '☀', '❄', '░d░░h']) expect(text).not.toContain(gone)
  expect(text).toContain('≈$░.░░')
})

test('a config that still holds the removed glyphs setting loads', { options: { glyphs: 'nerd' } }, async ($, on) => {
  const w = world(on)
  await start($, w)
  expect(await band($)).toContain('◑ 45% 0s | ▦ 94% 71° · ▣ 6% 65° · ▥ 59/64G')
})

test('the hardware is sampled every 15 seconds and only while the model is local', async ($, on) => {
  const w = world(on)
  await start($, w)
  expect(ran(w, 'ioreg')).toBe(1)
  await w.clock.advance(14_000)
  expect(ran(w, 'ioreg')).toBe(1)
  await w.clock.advance(1_000)
  expect(ran(w, 'ioreg')).toBe(2)
  expect(ran(w, 'sysctl')).toBe(1)
  expect(ran(w, 'nvidia-smi')).toBe(0)
  await switchModel($, w, OPUS)
  await w.clock.advance(60_000)
  expect(ran(w, 'ioreg')).toBe(2)
  expect(await band($)).not.toContain('▦')
  await switchModel($, w, QWEN)
  expect(ran(w, 'ioreg')).toBe(3)
  expect(await band($)).toContain('▦ 94%')
})

test('local calls cost what Claude would charge, subagents included, and never what the engine priced', async ($, on) => {
  const w = world(on)
  await start($, w)
  await step($, QWEN)
  await measure($, w)
  expect((await band($)).match(/≈\$0\.60/g)).toHaveLength(2)
  expect(await band($)).not.toContain('3.25')
  await step($, QWEN, 't', 'a1')
  await step($, QWEN)
  const text = await band($)
  expect(text).toContain('≈$1.80')
  expect((text.match(/≈\$1\.80/g) ?? []).length).toBe(2)
  const card = await hoverRow($, w, 'totals')
  expect(card).toContain('≈$1.80')
  expect(card).not.toContain(' $')
})

test('the price tier setting sets the estimate', { options: { local_price_tier: 'sonnet' } }, async ($, on) => {
  const w = world(on)
  await start($, w)
  await step($, QWEN)
  expect(await band($)).toContain('≈$0.30')
})

test("a local call's late cost is never counted as a later Claude call's", async ($, on) => {
  const w = world(on)
  await start($, w)
  await step($, QWEN, 'one')
  w.cost += 2
  await switchModel($, w, OPUS)
  await step($, OPUS, 'two')
  await measure($, w)
  const text = await band($)
  expect(text).toContain('◷ 0ms $3.00')
  expect(text).toContain('$3.25')
  expect(text).not.toContain('≈')
  await w.clock.advance(5100)
  const saved = JSON.parse(w.files.get(SHARE_FILE) ?? '{}') as { days: Record<string, { parts: Record<string, { costUsd: number }> }> }
  const parts = Object.entries(Object.values(saved.days)[0]?.parts ?? {})
  expect(parts.map(([key, part]) => [key.split('\t')[1], Math.round(part.costUsd * 100) / 100])).toEqual([
    [QWEN, 0.6],
    [OPUS, 3],
  ])
})

test('a /clear starts the local estimate and the Claude total over', async ($, on) => {
  const w = world(on)
  on('session.end', ($, e) => ({ sessionId: e.sessionId }))
  await start($, w)
  await step($, QWEN, 'one')
  expect(await band($)).toContain('≈$0.60')
  w.cost = 0
  await $.session.end({ reason: 'clear', sessionId: 'abc' } as never)
  await step($, QWEN, 'two')
  expect((await band($)).match(/≈\$0\.60/g)).toHaveLength(2)
  w.cost = 0
  await $.session.end({ reason: 'clear', sessionId: 'abc' } as never)
  await switchModel($, w, OPUS)
  await step($, OPUS, 'three')
  await measure($, w)
  expect(await band($)).toContain('◷ 0ms $3.00 | ')
  expect((await band($)).match(/\$3\.00/g)).toHaveLength(2)
})

test('a saved day holds the tier price, and the usage hover reports it as saved', async ($, on) => {
  const w = world(on)
  await start($, w)
  await step($, QWEN)
  await w.clock.advance(5100)
  const file = JSON.parse(w.files.get(SHARE_FILE) ?? '{}') as { version: number; turns: { costUsd: number; sessionCostUsd: number }[]; days: Record<string, { parts: Record<string, { costUsd: number }> }> }
  expect(file.version).toBe(1)
  expect(Object.values(Object.values(file.days)[0]?.parts ?? {}).map(p => p.costUsd)).toEqual([0.6])
  const row = await hoverRow($, w, 'usage')
  expect(row).toContain('$0.00 · ≈$0.60 saved')
  expect(row).toContain('▦ GPU · ▣ CPU · ▥ memory')
  expect(row).not.toContain('Limits')
})

test('a Claude model on a local server leaves the band as it was', async ($, on) => {
  const w = world(on, { model: OPUS })
  await start($, w)
  await step($, OPUS)
  await measure($, w)
  const text = await band($)
  expect(text).toContain('Opus 5.5')
  expect(text).toContain('⧈')
  expect(text).toContain('$3.25')
  expect(text).not.toContain('≈')
  expect(text).not.toContain('▦')
  await w.clock.advance(60_000)
  expect(w.runs.filter(argv => argv[0] === 'ioreg' || argv[0]?.endsWith('/lms'))).toHaveLength(0)
  expect(w.asked.authorize).toBeGreaterThan(0)
})

test('local_mode off leaves a local session as it was', { options: { local_mode: 'off' } }, async ($, on) => {
  const w = world(on)
  await start($, w)
  await step($, QWEN)
  await measure($, w)
  const text = await band($)
  expect(text).toContain('⧈')
  expect(text).toContain('$3.25')
  expect(text).not.toContain('▦')
  expect(ran(w, 'ioreg')).toBe(0)
})

test('a local session asks the account for nothing', async ($, on) => {
  const w = world(on)
  await start($, w)
  await w.clock.advance(120_000)
  await $.session.measure({ context: { window: 200_000, percent: 45, tokens: 90_000 }, rateLimits: [] } as never)
  await w.clock.advance(1)
  expect(w.asked.authorize).toBe(0)
  expect([...w.files.keys()].filter(path => path.endsWith('account-limits.json'))).toHaveLength(0)
})

test("a model on another device shows its name and none of this machine's figures", async ($, on) => {
  const w = world(on, { ps: REMOTE_PS })
  await start($, w)
  const text = await band($)
  expect(text).toContain('Marbles-PC ▦ ░░% ░░° · ▣ ░░% ░░° · ▥ ░░/░░G')
  expect(ran(w, 'ioreg')).toBe(0)
  expect(ran(w, 'top')).toBe(0)
})

test('a server on another host shows its name and samples nothing', async ($, on) => {
  const w = world(on, { baseUrl: 'http://192.168.1.20:1234' })
  await start($, w)
  expect(await band($)).toContain('192.168.1.20 ▦ ░░% ░░° · ▣ ░░% ░░° · ▥ ░░/░░G')
  await w.clock.advance(60_000)
  expect(w.runs.filter(argv => argv[0] === 'ioreg' || argv[0]?.endsWith('/lms'))).toHaveLength(0)
})

test('without lms a loopback model is this machine', async ($, on) => {
  const w = world(on, { ps: null })
  await start($, w)
  expect(await band($)).toContain('▦ 94%')
})

test('a Linux machine with an NVIDIA card shows its memory, and CPU from the second sample', async ($, on) => {
  const w = world(on, { platform: 'linux', nvidia: '80, 14336, 16384\n' })
  await start($, w)
  expect(await band($)).toContain('▦ 80% ░░° 14/16G · ▣ ░░% ░░° · ▥ 30/63G')
  w.procStat = PROC_STAT_LATER
  await w.clock.advance(15_000)
  expect(await band($)).toContain('▦ 80% ░░° 14/16G · ▣ 20% ░░° · ▥ 30/63G')
})

async function degreeColors($: Engine): Promise<(string | undefined)[]> {
  const mounted = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props })
  const colors: (string | undefined)[] = []
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    const n = node as { type?: string; props?: { props?: { parts?: { text: string; color: string }[] } }; children?: unknown[] } | null
    if (!n || typeof n !== 'object') return
    if (n.type !== 'Client') return (n.children ?? []).forEach(walk)
    for (const part of n.props?.props?.parts ?? []) if (part.text.endsWith('°')) colors.push(part.color)
  }
  walk(await mounted.drawn())
  await mounted.unmount()
  return colors
}

const plain = { options: { dim: 1 } }

test('a temperature is grey, then yellow from 60 and orange from 80', plain, async ($, on) => {
  const w = world(on, { sensors: JSON.stringify({ keys: ['Tp01'], cpu: 59, gpu: 60 }) })
  await start($, w)
  expect(await degreeColors($)).toEqual(['#d7d700', '#808080'])
  w.sensors = JSON.stringify({ keys: ['Tp01'], cpu: 80, gpu: 79 })
  await w.clock.advance(15_000)
  expect(await degreeColors($)).toEqual(['#d7d700', '#d75f00'])
})

test('both temperatures are red while macOS reports heavy thermal pressure', plain, async ($, on) => {
  const w = world(on, { pressure: 1 })
  await start($, w)
  expect(await degreeColors($)).toEqual(['#d7d700', '#d7d700'])
  w.pressure = 2
  await w.clock.advance(15_000)
  expect(await degreeColors($)).toEqual(['#c80000', '#c80000'])
})

test('the sensor keys found by the first read are passed to later reads', async ($, on) => {
  const w = world(on)
  await start($, w)
  await w.clock.advance(15_000)
  const reads = w.runs.filter(argv => argv[0] === 'osascript')
  expect(reads[0]).toHaveLength(5)
  expect(reads[1]?.slice(5)).toEqual(['Tp01', 'Tg05'])
})

test('a sensor read that fails leaves the usage figures', async ($, on) => {
  const w = world(on, { sensors: null })
  await start($, w)
  expect(await band($)).toContain('▦ 94% ░░° · ▣ 6% ░░° · ▥ 59/64G')
})

test('an NVIDIA card turns only its own temperature red when it slows for heat', plain, async ($, on) => {
  const w = world(on, { platform: 'linux', nvidia: '80, 14336, 16384\n', nvidiaHeat: '72, Not Active, Active\n' })
  await start($, w)
  expect(await band($)).toContain('▦ 80% 72° 14/16G')
  expect(await degreeColors($)).toEqual(['#c80000', '#808080'])
})

test('the sensor, pressure and NVIDIA heat parsers read their output', () => {
  expect(parseMacSensors(SENSORS)).toEqual({ keys: ['Tp01', 'Tg05'], cpuTemp: 65, gpuTemp: 71 })
  expect(parseMacSensors('')).toEqual({ keys: null, cpuTemp: null, gpuTemp: null })
  expect(parseMacSensors('{"keys":[],"cpu":null,"gpu":null}')).toEqual({ keys: [], cpuTemp: null, gpuTemp: null })
  expect([0, 1, 2, 3].map(level => isThermalPressureHigh(`com.apple.system.thermalpressurelevel ${level}`))).toEqual([false, false, true, true])
  expect(isThermalPressureHigh('')).toBe(false)
  expect(parseNvidiaThermal('34, 25.44, Not Active')).toEqual({ gpuTemp: 34, gpuThrottled: false })
  expect(parseNvidiaThermal('60, Not Active, Not Active\n83, Active, Not Active\n')).toEqual({ gpuTemp: 83, gpuThrottled: true })
  expect(parseNvidiaThermal('[N/A], [N/A], [N/A]')).toEqual({ gpuTemp: null, gpuThrottled: false })
  expect(parseNvidiaThermal('')).toEqual({ gpuTemp: null, gpuThrottled: false })
})

test('a local server is a loopback or private address', () => {
  for (const url of ['http://127.0.0.1:1234', 'http://localhost:1234/v1', '127.0.0.1:1234', 'http://[::1]:1234', 'https://user@LOCALHOST/']) {
    expect(localServerOf(url)?.kind).toBe('loopback')
  }
  for (const url of ['http://10.0.0.4:1234', 'http://192.168.1.20:1234', 'http://172.31.0.2', 'http://marbles-pc.local:1234', 'http://[fd12::1]:80']) {
    expect(localServerOf(url)?.kind).toBe('private')
  }
  for (const url of ['https://api.anthropic.com', 'https://gateway.example.com/v1', 'http://172.32.0.1', 'http://127.0.0.1.example.com', '']) {
    expect(localServerOf(url)).toBeNull()
  }
})

test('a model is local when its id does not name Claude', () => {
  expect(isLocalModel(QWEN)).toBe(true)
  for (const id of [OPUS, 'us.anthropic.claude-opus-5-5', 'openrouter/Claude-x', '', undefined]) expect(isLocalModel(id)).toBe(false)
})

const round = (value: number | null) => (value === null ? null : Math.round(value * 1e6) / 1e6)

test('a call is priced by tier, and Haiku by the size of its prompt', () => {
  const u = { input_tokens: 1_000_000, cache_creation_input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000, output_tokens: 1_000_000 }
  expect(round(equivalentCost('opus', u))).toBe(29.2)
  expect(round(equivalentCost('sonnet', u))).toBe(14.6)
  expect(round(equivalentCost('haiku', u))).toBe(3.675)
  const short = { input_tokens: 40_000, cache_creation_input_tokens: 30_000, cache_read_input_tokens: 30_000, output_tokens: 1_000_000 }
  expect(round(equivalentCost('haiku', short))).toBe(0.50805)
  expect(round(equivalentCost('haiku', { ...short, input_tokens: 40_001 }))).toBe(2.540251)
})

test('a Claude session total leaves out what the engine charged for local calls', () => {
  expect(sessionCostOf(EMPTY_TOTALS, 1.5, false)).toBe(1.5)
  expect(sessionCostOf({ ...EMPTY_TOTALS, localUsd: 0.6, localRiseUsd: 1 }, 1.5, false)).toBe(0.5)
  expect(sessionCostOf({ ...EMPTY_TOTALS, localUsd: 0.6, localRiseUsd: 1 }, 1.5, true)).toBe(0.6)
  expect(sessionCostOf(EMPTY_TOTALS, undefined, false)).toBeNull()
})

test('the macOS parsers read GPU, CPU and memory', () => {
  expect(parseIoregGpu(IOREG)).toBe(94)
  expect(parseIoregGpu('')).toBeNull()
  expect(round(parseTopCpu(TOP))).toBe(6.49)
  expect(parseTopCpu('Processes: 1')).toBeNull()
  expect(parseVmStat(VM_STAT)).toBe((438022 - 14208 + 3257497 + 198142) * 16384)
  expect(parseVmStat(VM_STAT.replace('Anonymous pages', 'Other pages'))).toBeNull()
})

test('the NVIDIA, Linux and Windows parsers read their output', () => {
  expect(parseNvidiaSmi('10, 1000, 8192\n90, 2000, 8192\n')).toEqual({ gpu: 90, vramUsed: 3000 * 1024 * 1024, vramTotal: 16384 * 1024 * 1024 })
  expect(parseNvidiaSmi('[N/A], [N/A], 8192')).toEqual({ gpu: null, vramUsed: null, vramTotal: 8192 * 1024 * 1024 })
  expect(parseNvidiaSmi('')).toEqual({ gpu: null, vramUsed: null, vramTotal: null })
  expect(round(cpuBetween(parseProcStat(PROC_STAT), parseProcStat(PROC_STAT_LATER)))).toBe(20)
  expect(cpuBetween(null, parseProcStat(PROC_STAT))).toBeNull()
  expect(parseProcStat('')).toBeNull()
  expect(parseMeminfo(MEMINFO)).toEqual({ memUsed: (65963012 - 34505924) * 1024, memTotal: 65963012 * 1024 })
  expect(parseWindows('{"cpu":12,"totalKb":1000,"freeKb":400}\r\n')).toEqual({ cpu: 12, memUsed: 600 * 1024, memTotal: 1000 * 1024 })
  expect(parseWindows('not json')).toEqual({ cpu: null, memUsed: null, memTotal: null })
})

test('the lms output names the device that holds the model', () => {
  expect(remoteDeviceId(JSON.parse(LOCAL_PS), QWEN)).toBeNull()
  expect(remoteDeviceId(JSON.parse(REMOTE_PS), QWEN)).toBe('ada4')
  expect(remoteDeviceId([], QWEN)).toBeNull()
  expect(peerName(JSON.parse(LINK), 'ada4')).toBe('Marbles-PC')
  expect(peerName(undefined, 'ada4')).toBe('LM Link')
})

const DAY = `${monthKey(START)}-05`
const part = (costUsd: number) => ({ tokens: 100, costUsd })
const oldLocal = { tokens: 100, costStart: 0, costEnd: 4, models: { [`${QWEN}\thigh`]: 100 }, parts: { [`main\t${QWEN}\thigh`]: part(4) } }
const mixed = { tokens: 200, costStart: 0, costEnd: 9, models: { [QWEN]: 100, [OPUS]: 100 }, parts: { [`main\t${QWEN}\t`]: part(4), [`main\t${OPUS}\t`]: part(2) } }
const claude = { tokens: 100, costStart: 1, costEnd: 3, models: { [OPUS]: 100 }, parts: { [`main\t${OPUS}\t`]: part(1.5) } }

test('a saved entry splits by model into money spent and money saved', () => {
  expect(entrySplit(oldLocal)).toEqual({ costUsd: 0, savedUsd: 4 })
  expect(entrySplit(mixed)).toEqual({ costUsd: 2, savedUsd: 4 })
  expect(entrySplit(claude)).toEqual({ costUsd: 2, savedUsd: 0 })
  expect(entrySplit({ tokens: 1, costStart: 0, costEnd: 5, models: { [QWEN]: 1 } })).toEqual({ costUsd: 0, savedUsd: 5 })
  expect(entrySplit({ tokens: 1, costStart: 0, costEnd: 5 })).toEqual({ costUsd: 5, savedUsd: 0 })
})

test('totals, month files and the Usage tab count local costs as saved', () => {
  const files = [{ session: 's', name: 'peer', days: { [DAY]: mixed }, turns: [] }]
  const summary = summarize({ [DAY]: { s: mixed, t: claude } }, DAY, 30)
  expect([summary.allCostUsd, summary.allSavedUsd, summary.week?.costUsd, summary.week?.savedUsd]).toEqual([4, 4, 4, 4])
  expect(summarize({ [DAY]: { t: claude } }, DAY, 30).allSavedUsd).toBeUndefined()
  const total = monthTotal(files)
  expect(total).toEqual([{ date: DAY, tokens: 200, costUsd: 2, savedUsd: 4 }])
  expect(parseMonthTotal(JSON.parse(serializeMonthTotal(total)))).toEqual(total)
  const logs = usageLogOf(files, {})
  const collapsed = detailRows('usage', { contextDetail: null, callLog: [], turnHistory: [], usage: summary, session: 's', logs })
  const text = collapsed.map(row => `${row.label} ${row.value}`).join('\n')
  expect(text).toContain('$4.00 · ≈$4.00 saved')
  expect(text).toContain('$2.00 · ≈$4.00 saved')
  expect(text).toContain('100 · ≈$4.00 saved')
})

test('the Prompts tab marks a local turn and its calls as estimates', () => {
  const turn = { id: 't', session: 's', at: START, tokens: 110, input: 100, cacheRead: 0, output: 10, apiMs: 1000, spanMs: 1000, costUsd: 0.5, linesAdded: 0, linesRemoved: 0, files: 0, calls: 1, model: QWEN }
  const call = { at: START, turnId: 't', tokens: 110, input: 100, cacheRead: 0, output: 10, apiMs: 1000, costUsd: 0.5, model: QWEN }
  const rows = detailRows('turns', { contextDetail: null, callLog: [call], turnHistory: [turn], usage: null, session: 's' })
  const costs = rows.flatMap(row => (row.cells ? [row.cells.at(-1)] : []))
  expect(costs.length).toBeGreaterThan(2)
  expect(costs.every(cost => cost === '≈$0.50')).toBe(true)
})

const ARN = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/a1b2c3'

test('a model id without Claude in it that the engine priced is money spent', async ($, on) => {
  const w = world(on, { model: ARN, baseUrl: undefined })
  await start($, w)
  await step($, ARN)
  expect(await savedParts($, w)).toEqual([['main', ARN, 3.25 - 0.25, false]])
  const row = await hoverRow($, w, 'usage')
  expect(row).toContain('$3.00')
  expect(row).not.toContain('saved')
})

test('with local mode off a local run is money spent', { options: { local_mode: 'off' } }, async ($, on) => {
  const w = world(on)
  await start($, w)
  await step($, QWEN)
  expect(await savedParts($, w)).toEqual([['main', QWEN, 3, false]])
  expect(await hoverRow($, w, 'usage')).not.toContain('saved')
})

test('a saved call without a mark is an estimate only when its model is open-weight', () => {
  const entry = (model: string, estimated?: boolean) => ({ tokens: 1, costStart: 0, costEnd: 4, models: { [model]: 1 }, parts: { [`main\t${model}\t`]: { tokens: 1, costUsd: 4, ...(estimated === undefined ? {} : { estimated }) } } })
  for (const model of [QWEN, 'llama3:8b', 'openai/gpt-oss-20b']) expect(entrySplit(entry(model))).toEqual({ costUsd: 0, savedUsd: 4 })
  for (const model of [ARN, 'my-gateway-alias', 'us.meta.llama3-70b-instruct-v1:0', 'qwen.qwen3-coder-30b-v1:0', OPUS]) {
    expect(entrySplit(entry(model))).toEqual({ costUsd: 4, savedUsd: 0 })
  }
  expect(entrySplit(entry(QWEN, false))).toEqual({ costUsd: 4, savedUsd: 0 })
  expect(entrySplit(entry(ARN, true))).toEqual({ costUsd: 0, savedUsd: 4 })
})

const turnOf = (id: string, costUsd: number, estimated: boolean) => ({ id, session: 's', at: START, tokens: 100, input: 100, cacheRead: 0, output: 10, apiMs: 1000, spanMs: 1000, costUsd, linesAdded: 1, linesRemoved: 0, files: 0, calls: 1, model: estimated ? QWEN : OPUS, estimated, sessionCostUsd: costUsd })

test('the Prompts tab shows billed and estimated costs apart', () => {
  const rows = detailRows('turns', { contextDetail: null, callLog: [], turnHistory: [turnOf('a', 0.5, false), turnOf('b', 0.6, true)], usage: null, session: 's' })
  expect(rows[0]?.cells?.at(-1)).toBe('$0.50 · ≈$0.60')
})

test('a card average takes its cost from one kind of turn', () => {
  const history = [turnOf('a', 0.5, false), turnOf('b', 2, true)]
  const week = turnWeekOf(history, 'me')
  expect([turnAverages(history).cost, turnAverages(history, true).cost]).toEqual([0.5, 2])
  expect([week.averages.cost, week.local?.averages.cost]).toEqual([0.5, 2])
  expect([week.others?.costPerTurn, week.local?.others?.costPerTurn]).toEqual([0.5, 2])
  expect([sessionTotals(history).costPerTurn, sessionTotals(history, null, true).costPerTurn]).toEqual([0.5, 2])
})

test('after a switch to Claude the cards leave the estimate out', async ($, on) => {
  const w = world(on)
  await start($, w)
  await step($, QWEN, 'one')
  await complete($, 'one')
  await switchModel($, w, OPUS)
  await step($, OPUS, 'two')
  await complete($, 'two')
  await measure($, w)
  const card = await hoverRow($, w, 'totals')
  expect(card).not.toContain('≈')
  expect(card).toMatch(/Cost per turn\s+\$3\.25/)
})

test("a Claude call's late cost stays with that call when the next one is local", async ($, on) => {
  const w = world(on, { model: OPUS })
  await start($, w)
  await step($, OPUS, 'one')
  w.cost += 2
  await switchModel($, w, QWEN)
  await step($, QWEN, 'two')
  expect(await savedParts($, w)).toEqual([
    ['main', OPUS, 5, false],
    ['main', QWEN, 0.6, true],
  ])
})

test('a call is priced by the model it was sent to, whatever the server names in its answer', async ($, on) => {
  const w = world(on, { answered: 'claude-compatible' })
  await start($, w)
  await step($, QWEN)
  expect(await savedParts($, w)).toEqual([['main', 'claude-compatible', 0.6, true]])
})

test('a local subagent running beside the main loop takes no Claude cost', async ($, on) => {
  const w = world(on, { model: OPUS })
  await start($, w)
  await step($, OPUS, 'a')
  const releaseLocal = hold(w, 'b')
  const local = step($, QWEN, 'b', 'a1')
  await w.clock.advance(1)
  w.cost += 2
  const releaseMain = hold(w, 'c')
  const main = step($, OPUS, 'c')
  await w.clock.advance(1)
  releaseMain()
  await main
  releaseLocal()
  await local
  await measure($, w)
  expect((await savedParts($, w)).map(([agent, , cost, estimated]) => [agent, cost, estimated])).toEqual([
    ['main', 8, false],
    ['Explore', 0.6, true],
  ])
  expect(await band($)).toContain('$8.25')
})

test('a call started after a local call was priced but not yet read takes none of its cost', async ($, on) => {
  const w = world(on, { model: OPUS })
  await start($, w)
  await step($, OPUS, 'a')
  const release = hold(w, 'b', w.unread)
  const local = step($, QWEN, 'b', 'a1')
  await w.clock.advance(1)
  await step($, OPUS, 'c')
  release()
  await local
  await measure($, w)
  expect((await savedParts($, w)).map(([agent, , cost, estimated]) => [agent, cost, estimated])).toEqual([
    ['main', 6, false],
    ['Explore', 0.6, true],
  ])
  expect(await band($)).toContain('$6.25')
})

test("a Claude turn's cost leaves out what the engine charged its local subagent", async ($, on) => {
  const w = world(on, { model: OPUS })
  await start($, w)
  await step($, OPUS, 't')
  await step($, QWEN, 't', 'a1')
  await step($, OPUS, 't')
  await measure($, w)
  expect(await band($)).toContain('◷ 0ms $6.00')
})
