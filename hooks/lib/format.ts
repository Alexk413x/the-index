import type { PluginOptions } from 'claude-code'

import type {
  IndexAgentStep,
  IndexTurn,
  IndexEffort,
  IndexGit,
  IndexHost,
  IndexLocal,
  IndexPanel,
  IndexPriceTier,
  IndexRateLimit,
  IndexTaskSummary,
  IndexTotals,
  IndexUsage,
} from '../../types'
import { isRecord } from './git'
import { NO_HARDWARE, sessionCostOf } from './local'

export const MAIN = 'main'

export const MODEL_FAMILIES = ['fable', 'opus', 'sonnet', 'haiku'] as const

const MODEL_ID = /^claude-([a-z]+)-(\d+)-(\d+)(?:-\d{8})?(\[1m\])?$/i

const SHADE = '░'
const SYM_IN = '↑'
const SYM_OUT = '↓'
const SYM_CC = '⤒'
const SYM_CR = '⤓'
const SYM_TPS = '↯'
const SYM_CALL = 'Δ'
const SYM_TOT = 'Σ'
const SYM_CALLS = '»'
const SYM_TURNS = '◦'
const SYM_7D = '⧈'
const SYM_5H = ['◷', '◶', '◵', '◴'] as const
const FIVE_HOURS_MS = 5 * 3_600_000
const MODEL_WINDOW = /^seven_day_(.+)$/
const SYM_FABLE = '◈'
// Fable has a weekly limit of its own, so its week draws beside the 7-day window.
export const OWN_WEEK_FAMILY = 'fable'
const SYM_CTX = ['○', '◔', '◑', '◕', '●'] as const
export const SYM_BR = '⎇'
export const SYM_LINES = '≡'
const SYM_HIT = '⊙'
export const SYM_FILES = '◻'
const SYM_AT = '◷ '
const SYM_AHEAD = '↑'
const SYM_BEHIND = '↓'
const SYM_BOOM = '💥'
const SYM_CACHE = ['☀', '☼', '❅'] as const
const SYM_COLD = '❄'
const SYM_FOLDER = '□'
export const SYM_WT = '⑂'
const SYM_REMOTE_ON = '●'
const SYM_REMOTE_OFF = '○'
const SYM_AGENT = '⤷'
const SYM_GPU = '▦'
const SYM_CPU = '▣'
const SYM_MEM = '▥'
export const HARDWARE_LEGEND = `${SYM_GPU} GPU · ${SYM_CPU} CPU · ${SYM_MEM} memory`

const SEGMENTS = [
  'remote',
  'session',
  'model',
  'ide',
  'cache',
  'context',
  'uptime',
  'rate_limits',
  'calls',
  'totals',
  'project',
  'worktrees',
  'commit_diff',
  'pr_diff',
  'agent_view',
] as const

type Segment = (typeof SEGMENTS)[number]

const COLOR_DEFAULTS = {
  session: '#d75f00',
  model: '#d75f00',
  ide: '#d75f00',
  uptime: '#d75f00',
  resets: '#d75f00',
  calls: '#d75f00',
  totals: '#d75f00',
  project: '#d75f00',
  branch: '#d75f00',
  icons: '#808080',
  good: '#008700',
  warn: '#d7d700',
  high: '#d75f00',
  bad: '#c80000',
  cold: '#00afd7',
  rules: 'promptBorder',
} as const

export const PRIMARY_DEFAULT = '#d75f00'
const PRIMARY: readonly ColorName[] = ['session', 'model', 'ide', 'uptime', 'resets', 'calls', 'totals', 'project', 'branch']

type ColorName = keyof typeof COLOR_DEFAULTS

export type Config = {
  dim: number
  cacheTtlMs: number
  accountLimits: boolean
  localMode: 'auto' | 'off'
  priceTier: IndexPriceTier
  show: Readonly<Record<Segment, boolean>>
  colors: Readonly<Record<ColorName, string>>
  tinted: readonly ColorName[]
}

const HEX = /^#?([0-9a-f]{6})$/i

export function dimHex(hex: string, dim: number): string {
  const m = HEX.exec(hex.trim())
  if (!m?.[1]) return hex
  const n = parseInt(m[1], 16)
  const channel = (shift: number) =>
    Math.round(((n >> shift) & 0xff) * dim)
      .toString(16)
      .padStart(2, '0')
  return `#${channel(16)}${channel(8)}${channel(0)}`
}

export function readConfig(options: PluginOptions): Config {
  const rawDim = Number(options['dim'])
  const dim = Number.isFinite(rawDim) ? Math.min(1, Math.max(0.1, rawDim)) : 0.95
  const show = {} as Record<Segment, boolean>
  for (const s of SEGMENTS) show[s] = options[`show_${s}`] !== false
  const hexOption = (key: string) => {
    const raw = options[key]
    return typeof raw === 'string' && HEX.test(raw.trim()) ? raw.trim().replace(/^#?/, '#').toLowerCase() : undefined
  }
  const primary = hexOption('color_primary') ?? PRIMARY_DEFAULT
  const colors = {} as Record<ColorName, string>
  const tinted: ColorName[] = []
  for (const name of Object.keys(COLOR_DEFAULTS) as ColorName[]) {
    const hex = hexOption(`color_${name}`)
    if (PRIMARY.includes(name) && (!hex || hex === PRIMARY_DEFAULT)) {
      colors[name] = dimHex(primary, dim)
      tinted.push(name)
    } else if (name === 'rules' && !hex) {
      colors[name] = COLOR_DEFAULTS.rules
      tinted.push(name)
    } else {
      colors[name] = dimHex(hex ?? COLOR_DEFAULTS[name], dim)
    }
  }
  const cacheTtlMs = options['cache_ttl'] === '5m' ? 300_000 : 3_600_000
  const localMode = options['local_mode'] === 'off' ? 'off' : 'auto'
  const tier = options['local_price_tier']
  const priceTier = tier === 'sonnet' || tier === 'haiku' ? tier : 'opus'
  return { dim, cacheTtlMs, accountLimits: options['account_limits'] !== false, localMode, priceTier, show, colors, tinted }
}

export function tint(cfg: Config, color: string | undefined): Config {
  if (!color) return cfg
  const colors = { ...cfg.colors }
  for (const name of cfg.tinted) colors[name] = color
  return { ...cfg, colors }
}

export function familyLabel(family: string): string {
  return family.charAt(0).toUpperCase() + family.slice(1).toLowerCase()
}

export function modelLabel(id: string): string {
  const m = MODEL_ID.exec(id.trim())
  if (!m?.[1]) return id
  return `${familyLabel(m[1])} ${m[2]}.${m[3]}${m[4] ? ' (1M context)' : ''}`
}

export function modelFamily(id: string): string | undefined {
  return MODEL_ID.exec(id.trim())?.[1]?.toLowerCase()
}

export function learnModels(known: Readonly<Record<string, string>>, ids: readonly unknown[]): Record<string, string> {
  const out = { ...known }
  for (const raw of ids) {
    if (typeof raw !== 'string') continue
    const id = raw.trim().replace(/\[1m\]$/i, '')
    const m = MODEL_ID.exec(id)
    if (!m?.[1]) continue
    const family = m[1].toLowerCase()
    const held = out[family] ? MODEL_ID.exec(out[family]) : null
    const isNewer = !held || Number(m[2]) > Number(held[2]) || (Number(m[2]) === Number(held[2]) && Number(m[3]) > Number(held[3]))
    if (isNewer) out[family] = id
  }
  return out
}

function effortLabel(effort: IndexEffort | undefined): string {
  return effort === undefined ? '' : String(effort)
}

export function categoryLabel(name: string): string {
  return (name === 'Messages' ? 'Prompts' : name).replace(/\b[a-z]/g, c => c.toUpperCase())
}

export function fmtNum(value: number): string {
  const n = Math.trunc(value)
  if (n >= 999_950_000) return `${Number((n / 1_000_000_000).toFixed(1))}B`
  if (n >= 999_500) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

export function fmtCost(v: number): string {
  if (v >= 0.01) return v.toFixed(2)
  if (v <= 0) return '0.00'
  const small = v.toFixed(4)
  return small === '0.0000' ? '<0.0001' : small
}

export function fmtUntil(resetsAtMs: number, nowMs: number): string {
  const secs = Math.floor((resetsAtMs - nowMs) / 1000)
  if (secs <= 0) return '0m'
  const d = Math.floor(secs / 86400)
  const h = Math.floor((secs % 86400) / 3600)
  const m = Math.floor((secs % 3600) / 60)
  if (d > 0) return `${d}d${h}h`
  if (h > 0) return `${h}h${m}m`
  if (m > 0) return `${m}m`
  return `${secs}s`
}

export function fmtDur(totalSecs: number): string {
  const secs = Math.max(0, Math.trunc(totalSecs))
  const d = Math.floor(secs / 86400)
  const h = Math.floor((secs % 86400) / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  if (d > 0) return `${d}d${h}h`
  if (h > 0) return `${h}h${m}m`
  if (m > 0) return `${m}m${s}s`
  return `${s}s`
}

const two = (n: number): string => String(n).padStart(2, '0')

export function fmtClock(ms: number, seconds = false): string {
  const d = new Date(ms)
  return `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`
}

export function fmtStamp(ms: number, seconds = false): string {
  const d = new Date(ms)
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${fmtClock(ms, seconds)}`
}

export function fmtPercent(percent: number): string {
  if (percent >= 10) return `${Math.round(percent)}%`
  if (percent >= 0.1) return `${percent.toFixed(1)}%`
  return percent > 0 ? '<0.1%' : '0%'
}

export function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 10) return `${s.toFixed(1)}s`
  return fmtDur(Math.round(s))
}

function hitPct(cacheRead: number, totalIn: number): number {
  if (totalIn <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((cacheRead / totalIn) * 100)))
}

export function contextGlyph(pct: number): string {
  if (pct >= 90) return SYM_CTX[4]
  if (pct >= 60) return SYM_CTX[3]
  if (pct >= 40) return SYM_CTX[2]
  if (pct >= 10) return SYM_CTX[1]
  return SYM_CTX[0]
}

export function fiveHourGlyph(rl: IndexRateLimit | null | undefined, nowMs: number): string {
  if (!rl?.resetsAt || rl.resetsAt <= nowMs) return SYM_5H[0]
  const elapsed = FIVE_HOURS_MS - (rl.resetsAt - nowMs)
  const quarter = Math.min(4, Math.max(1, Math.ceil(elapsed / (FIVE_HOURS_MS / 4))))
  return SYM_5H[quarter - 1] ?? SYM_5H[0]
}

export function modelWindowLabel(kind: string): string | null {
  const name = MODEL_WINDOW.exec(kind)?.[1]
  return name ? name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ') : null
}

export function cacheGlyph(frac: number): string {
  if (frac <= 0) return SYM_COLD
  if (frac > 0.5) return SYM_CACHE[0]
  if (frac > 0.1) return SYM_CACHE[1]
  return SYM_CACHE[2]
}

export function nextChangeMs(snap: Snapshot, cfg: Config): number {
  const untilStep = (remainingMs: number) => {
    if (remainingMs <= 0) return Infinity
    if (remainingMs <= 60_000) return (remainingMs % 1000) + 1
    return (remainingMs % 60_000) + 1
  }
  const candidates = [60_000]
  const last = snap.totals.lastResponseAt
  if (cfg.show.cache && last !== null) candidates.push(untilStep(last + (snap.totals.cacheTtlMs ?? cfg.cacheTtlMs) - snap.now))
  if (cfg.show.rate_limits) {
    for (const rl of [snap.usage?.fiveHour, snap.usage?.sevenDay, ...(snap.usage?.otherLimits ?? [])]) {
      if (rl?.resetsAt) candidates.push(untilStep(rl.resetsAt - snap.now))
    }
  }
  return Math.max(1000, Math.min(...candidates))
}

type Menu = IndexPanel | 'project'
export type Seg = { text: string; color: string; menu?: Menu }
type Part = readonly Seg[]
type Line = readonly Part[]

export type Snapshot = {
  now: number
  agents: Readonly<Record<string, IndexAgentStep>>
  turn: IndexTurn | null
  totals: IndexTotals
  usage: IndexUsage | null
  git: IndexGit | null
  host: IndexHost | null
  clients: number
  agentEfforts: Readonly<Record<string, IndexEffort>>
  agentModels: Readonly<Record<string, string>>
  worktrees?: number
  tasks?: { listId: string; summary: IndexTaskSummary } | null
  local?: IndexLocal | null
}

export type ViewedAgent = {
  id: string
  type: string
  status: string
  label: string
}

export function buildLines(snap: Snapshot, cfg: Config, viewed?: ViewedAgent): Line[] {
  const c = cfg.colors
  const seg = (text: string, color: string): Seg => ({ text, color })
  const icon = (text: string) => seg(text, c.icons)
  const sp = seg(' ', c.icons)

  const halves = (head: Seg, bits: Seg[][], tokens: Menu, code: Menu): Seg[] => {
    const at = bits.findIndex(b => b[0]?.text === SYM_LINES)
    const split = at < 0 ? bits.length : at
    const front = [head, sp, ...withMenu(joinWith(bits.slice(0, split), sp), tokens)]
    const back = bits.slice(split)
    return back.length ? [...front, sp, ...withMenu(joinWith(back, sp), code)] : front
  }
  const ctxColor = (pct: number) => (pct > 80 ? c.bad : pct > 60 ? c.high : pct > 40 ? c.warn : c.good)
  const hitColor = (pct: number) => (pct >= 70 ? c.good : pct >= 40 ? c.warn : c.bad)

  const line1: Part[] = []
  const host = snap.host
  const local = snap.local ?? null
  const shownModel = (id: string) => (local ? (id.split('/').at(-1) ?? id) : modelLabel(id))

  const name: Seg[] = []
  if (cfg.show.remote && host?.bridged) {
    name.push(snap.clients > 0 ? seg(SYM_REMOTE_ON, c.good) : seg(SYM_REMOTE_OFF, c.icons))
  }
  const pending = snap.tasks ? snap.tasks.summary.open + snap.tasks.summary.inProgress : 0
  const named = cfg.show.session && !!host?.sessionName
  if (pending > 0) {
    if (name.length) name.push(sp)
    name.push({ text: String(pending), color: c.session, menu: 'session' })
    if (named) name.push({ text: ' ', color: c.session, menu: 'session' })
  }
  if (named && host?.sessionName) {
    if (name.length && pending === 0) name.push(sp)
    name.push({ text: host.sessionName, color: c.session, menu: 'session' })
  }
  if (name.length) line1.push(name)

  if (viewed && cfg.show.agent_view) {
    const step = snap.agents[viewed.id]
    const statusColor =
      viewed.status === 'running' ? c.good : viewed.status === 'completed' ? c.icons : c.bad
    const head: Seg[] = [icon(SYM_AGENT), sp, seg(viewed.type, c.model)]
    if (viewed.label) head.push(sp, seg(viewed.label, c.icons))
    const agentModel = snap.agentModels[viewed.id] ?? step?.model
    head.push(sp, { text: agentModel ? shownModel(agentModel) : SHADE.repeat(2), color: c.model, menu: 'model' })
    const effort = effortLabel(snap.agentEfforts[viewed.id] ?? step?.effort)
    head.push(sp, { text: effort || SHADE.repeat(2), color: c.model, menu: 'effort' })
    head.push(sp, seg(viewed.status, statusColor))
    line1.push(head)
  } else if (cfg.show.model) {
    const main = snap.agents[MAIN]
    const model = main?.model ? shownModel(main.model) : 'Unknown'
    const effort = effortLabel(main?.effort)
    const head: Seg[] = []
    if (host) head.push({ text: 'Claude', color: c.model, menu: 'harness' }, sp)
    if (host?.agent) head.push(seg(host.agent, c.model), sp)
    head.push({ text: model, color: c.model, menu: 'model' })
    head.push(sp, { text: effort || SHADE.repeat(2), color: c.model, menu: 'effort' })
    line1.push(head)
  }

  if (cfg.show.ide && host?.ide) line1.push([seg(host.ide, c.ide)])

  const gauges: Seg[][] = []
  const cache: Seg[] = []
  if (cfg.show.cache && !local) {
    const last = snap.totals.lastResponseAt
    if (last === null) {
      cache.push(icon(SYM_CACHE[0]), sp, seg(`${SHADE.repeat(2)}m`, c.good))
    } else {
      const ttlMs = snap.totals.cacheTtlMs ?? cfg.cacheTtlMs
      const left = Math.floor((last + ttlMs - snap.now) / 1000)
      if (left > 0) {
        const frac = left / (ttlMs / 1000)
        const col = frac > 0.5 ? c.good : frac > 0.25 ? c.warn : frac > 0.1 ? c.high : c.bad
        const txt =
          left >= 60 ? `${String(Math.floor(left / 60)).padStart(2, '0')}m` : `${String(left).padStart(2, '0')}s`
        cache.push(icon(cacheGlyph(frac)), sp, seg(txt, col))
      } else {
        cache.push(icon(SYM_COLD), sp, seg('00m', c.cold))
      }
    }
  }

  const usage = snap.usage
  const ctx: Seg[] = []
  if (cfg.show.context) {
    const known = usage?.contextPercent !== null && usage?.contextPercent !== undefined
    const pct = known ? Math.trunc(usage.contextPercent as number) : 0
    const glyph = contextGlyph(pct)
    const compactions = usage?.compactions ?? 0
    if (compactions > 0) {
      if (compactions <= 3) ctx.push(seg(SYM_BOOM.repeat(compactions), c.high))
      else ctx.push(seg(SYM_BOOM, c.high), seg(`x${compactions}`, c.high))
      ctx.push(sp)
    }
    ctx.push(icon(glyph), sp, seg(known ? `${pct}%` : `${SHADE.repeat(2)}%`, ctxColor(pct)))
  }
  if (cfg.show.uptime && usage) {
    if (ctx.length) ctx.push(sp)
    ctx.push(seg(fmtDur((snap.now - usage.startedAt) / 1000), c.uptime))
  }
  const window = cache.length && ctx.length ? [...cache, sp, ...ctx] : [...cache, ...ctx]
  if (window.length) gauges.push(withMenu(window, 'context'))

  if (cfg.show.rate_limits && !local) {
    const live = (rl: IndexRateLimit | null | undefined): rl is IndexRateLimit => !!rl && !(rl.resetsAt && rl.resetsAt <= snap.now)
    const reading = (rl: IndexRateLimit, lead: Seg[]): Seg[] => {
      const p = Math.trunc(rl.usedPercentage)
      const bits = [...lead, sp, seg(`${p + 100 * (rl.resets ?? 0)}%`, ctxColor(p))]
      if (rl.resetsAt) bits.push(sp, seg(fmtUntil(rl.resetsAt, snap.now), c.resets))
      return bits
    }
    const limits: Seg[][] = []
    // Only some plans have a 5-hour window, so it draws when the API reports one and has no placeholder.
    if (live(usage?.fiveHour)) limits.push(reading(usage.fiveHour, [icon(fiveHourGlyph(usage.fiveHour, snap.now))]))
    const ownWeek = usage?.otherLimits?.find(rl => rl.kind === `seven_day_${OWN_WEEK_FAMILY}` && live(rl))
    limits.push(ownWeek ? reading(ownWeek, [icon(SYM_FABLE)]) : [icon(SYM_FABLE), sp, seg(`${SHADE.repeat(2)}%`, c.good)])
    limits.push(
      live(usage?.sevenDay)
        ? reading(usage.sevenDay, [icon(SYM_7D)])
        : [icon(SYM_7D), sp, seg(`${SHADE.repeat(2)}%`, c.good), sp, seg(`${SHADE}d${SHADE.repeat(2)}h`, c.resets)],
    )
    for (const rl of usage?.otherLimits ?? []) {
      const label = modelWindowLabel(rl.kind)
      if (label && rl !== ownWeek && live(rl)) limits.push(reading(rl, [icon(SYM_7D), sp, seg(label, c.model)]))
    }
    gauges.push(withMenu(joinWith(limits, sp), 'usage'))
  }
  if (gauges.length) line1.push(joinWith(gauges, sp))

  if (local) {
    const hw = local.hardware ?? NO_HARDWARE
    const percent = (value: number | null) =>
      value === null ? seg(`${SHADE.repeat(2)}%`, c.icons) : seg(`${Math.round(value)}%`, ctxColor(value))
    const gib = (bytes: number | null) => (bytes === null ? SHADE.repeat(2) : String(Math.round(bytes / 1024 ** 3)))
    const memory = (used: number | null, total: number | null) =>
      seg(`${gib(used)}/${gib(total)}G`, used === null || !total ? c.icons : ctxColor((used / total) * 100))
    const heatColor = (value: number) => (value >= 80 ? c.high : value >= 60 ? c.warn : c.icons)
    const degrees = (value: number | null, isThrottled: boolean) =>
      seg(`${value ?? SHADE.repeat(2)}°`, isThrottled ? c.bad : value === null ? c.icons : heatColor(value))
    const vram = local.unified ? [] : [sp, memory(hw.vramUsed, hw.vramTotal)]
    const gpu = [icon(SYM_GPU), sp, percent(hw.gpu), sp, degrees(hw.gpuTemp, hw.gpuThrottled), ...vram]
    const cpu = [icon(SYM_CPU), sp, percent(hw.cpu), sp, degrees(hw.cpuTemp, hw.cpuThrottled)]
    const readings = [gpu, cpu, [icon(SYM_MEM), sp, memory(hw.memUsed, hw.memTotal)]]
    const stats = joinWith(readings, icon(' · '))
    line1.push(withMenu(local.device ? [seg(local.device, c.model), sp, ...stats] : stats, 'usage'))
  }

  const line2: Part[] = []
  const t = snap.totals
  const noData = t.requests === 0
  const money = (isEstimate: boolean) => icon(isEstimate ? '≈$' : '$')
  if (cfg.show.calls) {
    const v = c.calls
    const turn = snap.turn
    let bits: Seg[][]
    if (noData || !turn) {
      bits = [
        [icon(SYM_CALLS), seg(SHADE, v)],
        [icon(SYM_IN), seg(SHADE.repeat(2), v)],
        [icon(SYM_CC), seg(SHADE.repeat(4), v)],
        [icon(SYM_CR), seg(SHADE.repeat(4), v)],
        [icon(SYM_OUT), seg(SHADE.repeat(4), v)],
        [icon(SYM_TPS), seg(SHADE.repeat(2), v)],
        [icon(SYM_HIT), seg(`${SHADE.repeat(2)}%`, c.good)],
        [icon(SYM_LINES), seg(`+${SHADE.repeat(2)}`, c.good), sp, seg(`-${SHADE.repeat(2)}`, c.bad)],
        [icon(SYM_AT), seg(`${SHADE.repeat(2)}s`, v)],
        [money(!!local), seg(`${SHADE}.${SHADE.repeat(2)}`, v)],
      ]
    } else {
      const totalIn = turn.input + turn.cacheWrite + turn.cacheRead
      const hit = hitPct(turn.cacheRead, totalIn)
      bits = [
        [icon(SYM_CALLS), seg(String(turn.calls), v)],
        [icon(SYM_IN), seg(fmtNum(totalIn), v)],
        [icon(SYM_CC), seg(fmtNum(turn.cacheWrite), v)],
        [icon(SYM_CR), seg(fmtNum(turn.cacheRead), v)],
        [icon(SYM_OUT), seg(fmtNum(turn.output), v)],
      ]
      if (turn.output > 0 && turn.apiMs > 0) {
        bits.push([icon(SYM_TPS), seg((turn.output / (turn.apiMs / 1000)).toFixed(0), v)])
      }
      bits.push(
        [icon(SYM_HIT), seg(`${hit}%`, hitColor(hit))],
        [icon(SYM_LINES), seg(`+${turn.linesAdded}`, c.good), sp, seg(`-${turn.linesRemoved}`, c.bad)],
        [icon(SYM_AT), seg(fmtMs(turn.apiMs), v)],
        // A local session shows no cost the engine priced, such as a Claude turn from before the switch.
        [money(!!local || !!turn.estimated), seg(turn.costUsd === null || (local && !turn.estimated) ? `${SHADE}.${SHADE.repeat(2)}` : fmtCost(turn.costUsd), v)],
      )
    }
    line2.push(halves(icon(SYM_CALL), bits, 'calls', 'callLines'))
  }
  if (cfg.show.totals) {
    const v = c.totals
    let bits: Seg[][]
    if (noData) {
      bits = [
        [icon(SYM_TURNS), seg(SHADE, v)],
        [icon(SYM_CALLS), seg(SHADE, v)],
        [icon(SYM_IN), seg(SHADE.repeat(3), v)],
        [icon(SYM_CC), seg(SHADE.repeat(5), v)],
        [icon(SYM_CR), seg(SHADE.repeat(5), v)],
        [icon(SYM_OUT), seg(SHADE.repeat(4), v)],
        [icon(SYM_TPS), seg(SHADE.repeat(2), v)],
        [icon(SYM_HIT), seg(`${SHADE.repeat(2)}%`, c.good)],
        [seg(`${SHADE.repeat(2)}%`, c.good)],
        [icon(SYM_LINES), seg(`+${SHADE.repeat(3)}`, c.good), sp, seg(`-${SHADE.repeat(3)}`, c.bad)],
        [icon(SYM_AT), seg(`${SHADE.repeat(2)}m${SHADE.repeat(2)}s`, v)],
        [money(!!local), seg(`${SHADE}.${SHADE.repeat(2)}`, v)],
      ]
    } else {
      const over = hitPct(t.cacheRead, t.input + t.cacheWrite + t.cacheRead)
      const recent =
        t.ewmaHit === null ? over : Math.max(0, Math.min(100, Math.floor(t.ewmaHit * 100)))
      const few = t.requests < 3
      const cost = sessionCostOf(t, usage?.costUsd, !!local)
      bits = [
        [icon(SYM_TURNS), seg(t.turns === undefined ? SHADE : String(t.turns), v)],
        [icon(SYM_CALLS), seg(String(t.requests), v)],
        [icon(SYM_IN), seg(fmtNum(t.input + t.cacheWrite + t.cacheRead), v)],
        [icon(SYM_CC), seg(fmtNum(t.cacheWrite), v)],
        [icon(SYM_CR), seg(fmtNum(t.cacheRead), v)],
        [icon(SYM_OUT), seg(t.output === undefined ? SHADE.repeat(4) : fmtNum(t.output), v)],
        [icon(SYM_TPS), seg(t.tpsSum !== undefined && t.tpsCalls ? (t.tpsSum / t.tpsCalls).toFixed(0) : SHADE.repeat(2), v)],
        [icon(SYM_HIT), seg(`${over}%`, few ? c.icons : hitColor(over))],
        [seg(`${recent}%`, few ? c.icons : hitColor(recent))],
        [icon(SYM_LINES), seg(`+${t.linesAdded}`, c.good), sp, seg(`-${t.linesRemoved}`, c.bad)],
        [icon(SYM_AT), seg(fmtMs(t.apiMs), v)],
        [money(!!local), seg(cost === null ? `${SHADE}.${SHADE.repeat(2)}` : fmtCost(cost), v)],
      ]
    }
    line2.push(halves(icon(SYM_TOT), bits, 'totals', 'totalLines'))
  }

  const line3: Part[] = []
  if (cfg.show.project && host?.project) {
    line3.push([icon(SYM_FOLDER), sp, { text: host.project, color: c.project, menu: 'project' }])
  }
  if (cfg.show.worktrees && (snap.worktrees ?? 0) > 1) {
    line3.push(withMenu([icon(SYM_WT), sp, seg(String(snap.worktrees), c.branch)], 'worktrees'))
  }
  const git = snap.git
  if (git?.branch) {
    const parts = gitParts(git, cfg)
    if (cfg.show.commit_diff) line3.push(withMenu(parts.branch, 'branch'))
    if (cfg.show.pr_diff && parts.base) line3.push(withMenu(parts.base, 'base'))
  }

  return [line1, line2, line3].filter(l => l.length > 0)
}

export function gitParts(git: IndexGit, cfg: Config): { branch: Seg[]; base: Seg[] | null } {
  const c = cfg.colors
  const seg = (text: string, color: string): Seg => ({ text, color })
  const icon = (text: string) => seg(text, c.icons)
  const sp = seg(' ', c.icons)
  const diff = (added: number, modified: number, deleted: number, plus: number, minus: number): Seg[] => [
    icon(SYM_FILES),
    sp,
    seg(String(added), c.good),
    sp,
    seg(String(modified), c.warn),
    sp,
    seg(String(deleted), c.bad),
    sp,
    icon(SYM_LINES),
    sp,
    seg(`+${plus}`, c.good),
    sp,
    seg(`-${minus}`, c.bad),
  ]
  const branch = [
    icon(SYM_BR),
    sp,
    seg(git.branch, c.branch),
    sp,
    ...diff(git.filesAdded, git.filesModified, git.filesDeleted, git.linesAdded, git.linesRemoved),
  ]
  if (!git.prBaseRef) return { branch, base: null }
  const label = git.prBaseRef
  const base = [
    icon(SYM_AHEAD),
    seg(String(git.prAhead), c.good),
    sp,
    icon(SYM_BEHIND),
    seg(String(git.prBehind), c.bad),
    sp,
    icon(SYM_BR),
    sp,
    seg(git.prNumber ? `#${git.prNumber} ${label}` : label, c.branch),
    sp,
    ...diff(git.prFilesAdded, git.prFilesModified, git.prFilesDeleted, git.prLinesAdded, git.prLinesRemoved),
  ]
  return { branch, base }
}

export type GitLinks = { repo?: string; pulls?: string; branch?: string; base?: { label: string; url: string } }

export function cacheLeftMs(totals: IndexTotals, cfg: Config, now: number): number | null {
  if (totals.lastResponseAt === null) return null
  return Math.max(0, totals.lastResponseAt + (totals.cacheTtlMs ?? cfg.cacheTtlMs) - now)
}

export function gitLinks(git: IndexGit | null): GitLinks {
  if (!git?.branch || !git.repoWeb) return {}
  const branchUrl = encodeURIComponent(git.branch)
  const repo = git.prBaseName ? `${git.repoWeb}/tree/${encodeURIComponent(git.prBaseName)}` : git.repoWeb
  const shared: GitLinks = { repo, pulls: `${git.repoWeb}/pulls` }
  const links: GitLinks = git.branchPushed ? { ...shared, branch: `${git.repoWeb}/tree/${branchUrl}` } : shared
  if (!git.prBaseRef) return links
  if (git.prLink && git.prNumber) return { ...links, base: { label: `View PR #${git.prNumber}`, url: git.prLink } }
  if (git.branch === git.prBaseName) return { ...links, base: { label: 'View Commits', url: `${git.repoWeb}/commits/${branchUrl}` } }
  if (!git.branchPushed) return links
  const compare = `${git.repoWeb}/compare/${encodeURIComponent(git.prBaseName)}...${branchUrl}?expand=1`
  return { ...links, base: { label: 'Create PR', url: compare } }
}

function withMenu(segs: readonly Seg[], menu: Menu): Seg[] {
  return segs.map(s => ({ ...s, menu }))
}

function joinWith(groups: readonly Seg[][], sep: Seg): Seg[] {
  const out: Seg[] = []
  groups.forEach((g, i) => {
    if (i > 0) out.push(sep)
    out.push(...g)
  })
  return out
}

export function lineText(line: Line): string {
  return line.map(part => part.map(s => s.text).join('')).join(' | ')
}

const PANE_OPENED = /\bpane opened\b/i

// The Messages pane holds toasts while it is shown, so a toast that says it opened is never seen.
// Any other answer, such as one that asks for a wider window, is passed on.
export function messagesNotice(text: string | undefined): string {
  return !text || PANE_OPENED.test(text) ? '' : text
}

export function projectName(cwd: string): string {
  const segs = cwd.split(/[\\/]+/).filter(Boolean)
  return segs[segs.length - 1] ?? ''
}

export function repoWebFromRemote(remote: string): string {
  const r = remote.trim().replace(/\.git$/, '')
  const scp = /^git@([^:]+):(.+)$/.exec(r)
  if (scp) return `https://${scp[1]}/${scp[2]}`
  const ssh = /^ssh:\/\/git@([^/]+)\/(.+)$/.exec(r)
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`
  if (/^https?:\/\//.test(r)) return r.replace(/^http:\/\//, 'https://')
  return ''
}

export function normPath(p: string): string {
  let q = p.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')
  const m = /^\/mnt\/([a-z])(\/.*)?$/.exec(q)
  if (m) q = `${m[1]}:${m[2] ?? ''}`
  return q
}

export function createdLines(content: string): number {
  if (content === '') return 0
  return content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
}

export function patchLineCounts(
  patch: readonly { lines: readonly string[] }[] | undefined,
): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const hunk of patch ?? []) {
    for (const l of hunk.lines) {
      if (l.startsWith('+')) added += 1
      else if (l.startsWith('-')) removed += 1
    }
  }
  return { added, removed }
}

export const EMPTY_TOTALS: IndexTotals = {
  requests: 0,
  turns: 0,
  input: 0,
  output: 0,
  tpsSum: 0,
  tpsCalls: 0,
  cacheWrite: 0,
  cacheRead: 0,
  apiMs: 0,
  ewmaHit: null,
  linesAdded: 0,
  linesRemoved: 0,
  lastResponseAt: null,
}

export type TimedLimit = { limit: IndexRateLimit | null | undefined; at: number }

const RESET_JITTER_MS = 300_000

export type LimitReading = { limit: IndexRateLimit; at: number }

// The latest reading wins, not the highest: a window that is reset early reads lower than before with the same reset time.
export function mergeRateLimit(candidates: readonly (TimedLimit | null | undefined)[], now: number): LimitReading | null {
  let best: LimitReading | null = null
  for (const c of candidates) {
    const limit = c?.limit
    if (!c || !limit || (limit.resetsAt && limit.resetsAt <= now)) continue
    if (best === null || c.at > best.at) {
      best = { limit, at: c.at }
    } else if (c.at === best.at) {
      const held = best.limit
      const isLaterWindow = limit.resetsAt > held.resetsAt + RESET_JITTER_MS
      const isHigherReading = Math.abs(limit.resetsAt - held.resetsAt) <= RESET_JITTER_MS && limit.usedPercentage > held.usedPercentage
      if (isLaterWindow || isHigherReading) best = { limit, at: c.at }
    }
  }
  return best
}

export type LimitTrack = { resetsAt: number; last: number; lastAt: number; resets: number }

const RESET_DROP_MIN = 5

// The API reports no early reset. A window's use only grows, so a later reading of the same window
// that is RESET_DROP_MIN points or more lower is counted as one. The band adds 100 for each: an inferred figure.
export function trackLimit(track: LimitTrack | undefined, reading: LimitReading): LimitTrack {
  const { limit, at } = reading
  const started: LimitTrack = { resetsAt: limit.resetsAt, last: limit.usedPercentage, lastAt: at, resets: 0 }
  if (!track || !limit.resetsAt || limit.resetsAt > track.resetsAt + RESET_JITTER_MS) return started
  if (limit.resetsAt < track.resetsAt - RESET_JITTER_MS || at <= track.lastAt) return track
  const isReset = limit.usedPercentage <= track.last - RESET_DROP_MIN
  return { resetsAt: track.resetsAt, last: limit.usedPercentage, lastAt: at, resets: track.resets + (isReset ? 1 : 0) }
}

export function resetsOf(track: LimitTrack | undefined, limit: IndexRateLimit): number {
  return track && limit.resetsAt > 0 && Math.abs(track.resetsAt - limit.resetsAt) <= RESET_JITTER_MS ? track.resets : 0
}

export function parseLimitTracks(raw: unknown, now: number): Record<string, LimitTrack> {
  const tracks: Record<string, LimitTrack> = {}
  if (!isRecord(raw)) return tracks
  for (const [kind, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) continue
    const track = { resetsAt: Number(entry['resetsAt']), last: Number(entry['last']), lastAt: Number(entry['lastAt']), resets: Number(entry['resets']) }
    if (Object.values(track).every(Number.isFinite) && track.resetsAt > now) tracks[kind] = track
  }
  return tracks
}
