import { expect, mock, test, type MockClock } from 'claude-code/testing'
import { monthKey } from '../hooks/lib/share'
import type { On } from 'claude-code'

import { readConfig } from '../hooks/lib/format'
import { ROW_GAP, TITLE_WIDTH } from '../hooks/lib/panels'

const SURFACES = ['terminal', 'desktop'] as const
const START = 1_800_000_000_000

const seenEfforts: (string | number | undefined)[] = []
const seenModels: string[] = []
const commands: string[] = []
const toasts: string[] = []
let stepsFail = false
let sessionModel = 'claude-opus-5-5'
let extraSettings: Record<string, unknown> = {}
let sessionCost = 0.25
let sessionId: string | undefined
let clock: MockClock

let extraCategory = ''

function engine(on: On) {
  seenEfforts.length = 0
  seenModels.length = 0
  commands.length = 0
  toasts.length = 0
  stepsFail = false
  sessionModel = 'claude-opus-5-5'
  extraSettings = {}
  extraCategory = ''
  sessionCost = 0.25
  sessionId = undefined
  on('command.run', ($, e) => {
    commands.push(`${e.command} ${e.args}`)
    if (e.command === 'model') {
      const ids: Record<string, string> = { sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5', default: 'claude-opus-5-5' }
      sessionModel = ids[e.args] ?? sessionModel
      const names: Record<string, string> = { sonnet: 'Sonnet 5.5', haiku: 'Haiku 5.5', default: 'Opus 5.5 (default)' }
      return { text: `Set model to \`${names[e.args] ?? e.args}\` for this session only` }
    }
    return { text: `Set effort level to ${e.args} (this session only): details` }
  })
  on('session.model', () => ({ value: sessionModel }))
  on('settings.read', () => ({
    value: {
      modelSettings: { 'claude-fable-5-1': { effortLevel: 'medium' }, 'claude-sonnet-5-5': { effortLevel: 'xhigh' } },
      ...extraSettings,
    },
  }))
  on('ui.toast', ($, e) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  clock = mock.clock(on, { now: START + 60_000 })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('session.usage', ($, e) => ({
    value: {
      startedAt: START,
      context: {
        window: 200_000,
        percent: 12,
        tokens: 24_000,
        ...((e as { breakdown?: string }).breakdown
          ? {
              breakdown: {
                isAutoCompactEnabled: true,
                autoCompactThreshold: 160_000,
                totalTokens: 24_000,
                maxTokens: 200_000,
                categories: [
                  { name: 'Messages', tokens: 20_000, isDeferred: false, kind: 'used' },
                  ...(extraCategory ? [{ name: extraCategory, tokens: 100, isDeferred: false, kind: 'used' }] : []),
                ],
                memoryFiles: [{ path: '/work/app/CLAUDE.md', type: 'Project', tokens: 700 }],
                mcpTools: [],
                agents: [],
              },
            }
          : {}),
      },
      rateLimits: [],
      cost: { usd: sessionCost },
    } as never,
  }))
  on('session.compact', ($, e) => ({ messages: e.messages }))
  on('session.measure', () => ({ changed: [] }))
  on('agent.list', () => ({
    value: [{ id: 'a1', description: 'Scan the repo', type: 'Explore', status: 'running' }] as never,
  }))
  on('turn.step', async function* ($, e) {
    seenEfforts.push(e.effort)
    seenModels.push(e.model)
    sessionCost += e.agentId ? 0.5 : 0.1
    if (stepsFail) return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: {
        model: e.model,
        input_tokens: 10,
        output_tokens: 200,
        cache_read_input_tokens: 9000,
        cache_creation_input_tokens: 990,
      },
    }
  })
}

type Run = { exitCode?: number; stdout?: string }

type StartOptions = {
  cwd?: string
  id?: string
  env?: Record<string, string>
  run?: (argv: readonly string[], env: unknown) => Run
  sessionFile?: unknown
  files?: Record<string, string>
  store?: Map<string, string>
  paths?: Record<string, string>
  dirs?: Record<string, string[]>
}

async function startSession($: { session: { start: (e: never) => Promise<unknown> } }, on: On, opts: StartOptions = {}) {
  const cwd = opts.cwd ?? '/work/app'
  on('session.start', () => ({ cwd }))
  on('command.register', () => ({ value: {} }) as never)
  on('session.cwd', () => ({ value: cwd }))
  on('session.id', () => ({ value: sessionId ?? opts.id ?? 'abc' }))
  on('session.version', () => ({ value: { version: '2.1.288' } }) as never)
  on('process.run', ($, e) => {
    const { argv, init } = e as { argv: readonly string[]; init?: { env?: unknown } }
    const r = opts.run?.(argv, init?.env) ?? {}
    return {
      value: { exitCode: r.exitCode ?? 1, stdout: r.stdout ?? '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    }
  })
  mock.env(on, opts.env ?? { USERPROFILE: '/nobody' })
  const entry = (name: string) => ({ name, kind: 'file', size: 0, mtimeMs: 0, isLink: false })
  on('fs.list', ($, e) => {
    const path = String((e as { path?: string }).path).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
    if (opts.sessionFile !== undefined && /sessions$/.test(path)) return { value: [entry('1.json')] } as never
    if (path === '/nobody/.claude/agents') return { value: Object.keys(opts.files ?? {}).filter(n => n.endsWith('.md')).map(entry) } as never
    const under = Object.keys(opts.paths ?? {}).filter(p => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
    if (under.length) return { value: under.map(p => ({ ...entry(p.slice(path.length + 1)), size: opts.paths?.[p]?.length ?? 0 })) } as never
    const dir = opts.dirs?.[path]
    if (dir) return { value: dir.map(name => ({ ...entry(name), kind: 'dir' })) } as never
    return { value: [] }
  })
  on('fs.stat', ($, e) => {
    const path = String((e as { path?: string }).path).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
    if (opts.paths?.[path] !== undefined) return { value: { kind: 'file', size: 0, mtimeMs: 0, isLink: false } } as never
    if (opts.dirs?.[path]) return { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false } } as never
    throw new Error(`ENOENT ${path}`)
  })
  on('fs.read', ($, e) => {
    const path = String((e as { path?: string }).path).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
    const exact = opts.paths?.[path]
    if (exact !== undefined) return { value: exact }
    const file = Object.entries(opts.files ?? {}).find(([name]) => path.endsWith(`/${name}`))
    if (file) return { value: file[1] }
    const stored = opts.store?.get(path.split('/').pop() ?? '')
    if (stored !== undefined) return { value: stored }
    if (opts.sessionFile !== undefined && /sessions/.test(path)) return { value: JSON.stringify(opts.sessionFile) }
    throw new Error(`ENOENT ${path}`)
  })
  await $.session.start({ cwd, surface: 'terminal', isInteractive: true } as never)
}

async function step(
  $: { turn: { step: (e: never) => AsyncGenerator<unknown, unknown> } },
  model: string,
  effort: string,
  agentId?: string,
  turnId = 't',
) {
  const e = { turnId, index: 0, model, effort, messageCount: 1, ...(agentId ? { agentId } : {}) }
  for await (const _ of $.turn.step(e as never)) void _
}

function props(agentId?: string) {
  return {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 200,
    scroll: { offset: 0, bodyRows: 10 },
    view: agentId ? { agentId } : {},
  }
}

type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown[] } | string

function visible(node: unknown): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(visible).join('')
  const n = node as Exclude<Drawn, string> | null
  if (!n || typeof n !== 'object') return ''
  if (n.props?.['display'] === 'none') return ''
  if (n.type === 'Button') return String(n.props?.['label'] ?? '')
  if (n.type === 'Client') return String((n.props?.['props'] as { text?: string } | undefined)?.text ?? '')
  return (n.children ?? []).map(visible).join('')
}

async function pinnedOf(band: { find: (q: { key: string }) => Promise<{ props: Record<string, unknown> } | undefined> }, panel: string) {
  const pin = await band.find({ key: `${panel}-pin` })
  return (pin?.props['props'] as { text?: string } | undefined)?.text === '■'
}

async function bandText(mounted: { drawn: () => Promise<unknown> }) {
  return visible(await mounted.drawn())
}

async function blockOrder(band: { drawn: () => Promise<unknown> }) {
  const keys: string[] = []
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    const n = node as { props?: { key?: string }; children?: unknown[] }
    if (n.props?.key?.endsWith('-block')) keys.push(n.props.key.replace('-block', ''))
    ;(n.children ?? []).forEach(walk)
  }
  walk(await band.drawn())
  return keys
}

test('the band follows the transcript on screen', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  await step($, 'claude-sonnet-5-5', 'low', 'a1')

  for (const surface of SURFACES) {
    const main = await $.ui.mount({ plugin: 'the-index', surface, component: 'AbovePrompt', props: props() })
    const mainText = await bandText(main)
    expect(mainText).toContain('Opus 5.5 high')
    expect(mainText).not.toContain('Sonnet')
    expect(mainText).toContain('↓200')
    await main.unmount()

    const sub = await $.ui.mount({ plugin: 'the-index', surface, component: 'AbovePrompt', props: props('a1') })
    const subText = await bandText(sub)
    expect(subText).toContain('⤷ Explore Scan the repo Sonnet 5.5 low running')
    expect(subText).not.toContain('Opus')
    await sub.unmount()
  }
})

test('an agent the band never saw step shows placeholders', async ($, on) => {
  engine(on)
  const sub = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props('a1') })
  expect(await bandText(sub)).toContain('⤷ Explore Scan the repo ░░ ░░ running')
  await sub.unmount()
})

test('subagent steps leave the main telemetry alone', async ($, on) => {
  engine(on)
  await step($, 'claude-sonnet-5-5', 'low', 'a1')
  const main = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(main)).toContain('Δ »░ ↑░░')
  await main.unmount()
})

test('agent view off keeps the main model', { options: { show_agent_view: false } }, async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const sub = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props('a1') })
  const text = await bandText(sub)
  expect(text).toContain('Opus 5.5 high')
  expect(text).not.toContain('Explore')
  await sub.unmount()
})

test('a survey takes the band', async ($, on) => {
  engine(on)
  const band = await $.ui.mount({
    plugin: 'the-index',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { ...props(), hasSurvey: true },
  })
  expect(await band.find({ type: 'Text', text: /Δ/ })).toBeUndefined()
  await band.unmount()
})

test('the effort picker runs /effort for the main session and overrides a subagent', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')

  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await band.find({ key: 'effort-row' })).toBeUndefined()
  await band.post({ press: true }, { in: 'effort-chip' })
  expect(await pinnedOf(band, 'effort')).toBe(true)
  await band.post({ pick: 'low', target: 'main' }, { in: 'effort-row' })
  expect(await pinnedOf(band, 'effort')).toBe(false)
  expect(await bandText(band)).toContain('Opus 5.5 low')
  await band.post({ press: true }, { in: 'effort-chip' })
  await band.post({ pick: 'default', target: 'main' }, { in: 'effort-row' })
  await band.unmount()
  expect(commands).toEqual(['effort low', 'effort auto'])

  const sub = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props('a1') })
  await sub.post({ press: true }, { in: 'effort-chip' })
  expect((await sub.find({ key: 'effort-row' }))?.props['props']).toMatchObject({ target: 'a1' })
  await sub.post({ pick: 'max', target: 'a1' }, { in: 'effort-row' })
  await sub.unmount()
  await step($, 'claude-sonnet-5-5', 'medium', 'a1')
  expect(seenEfforts[seenEfforts.length - 1]).toBe('max')
  expect(commands).toEqual(['effort low', 'effort auto'])
})

test('/index-effort opens the effort row', async ($, on) => {
  engine(on)
  const result = await $.command.run({ command: 'index-effort', args: '' } as never)
  expect(JSON.stringify(result)).toContain('effort row is open')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await pinnedOf(band, 'effort')).toBe(true)
  await band.unmount()
})

test('hovering a name opens its row after a pause, and leaving closes it after a grace period', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })

  await band.post({ hover: true }, { in: 'model-chip' })
  await clock.advance(250)
  expect(await band.find({ key: 'model-row' })).toBeUndefined()
  await clock.advance(60)
  const row = await band.find({ key: 'model-row' })
  expect(row).toBeDefined()
  const items = (row?.props['props'] as { lines: { text: string; pick?: string }[][] }).lines[0] ?? []
  expect(items.filter(i => i.pick).map(i => i.pick)).toEqual(['fable', 'sonnet', 'haiku'])

  await band.post({ hover: false }, { in: 'model-chip' })
  await clock.advance(900)
  expect(await band.find({ key: 'model-row' })).toBeDefined()
  await band.post({ hover: true }, { in: 'model-row' })
  await clock.advance(1100)
  expect(await band.find({ key: 'model-row' })).toBeDefined()

  await band.post({ hover: false }, { in: 'model-row' })
  await clock.advance(900)
  expect(await band.find({ key: 'model-row' })).toBeDefined()
  await clock.advance(110)
  expect(await band.find({ key: 'model-row' })).toBeUndefined()
  await band.unmount()
})

test('a pick in the hovered model row runs /model and closes the row', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'model-chip' })
  await clock.advance(310)
  await band.post({ pick: 'sonnet', target: 'main' }, { in: 'model-row' })
  expect(await bandText(band)).toContain('Sonnet 5.5 xhigh')
  expect(await band.find({ key: 'model-row' })).toBeUndefined()
  await band.unmount()
  expect(commands).toEqual(['model sonnet'])
})

test('a model the session switched to keeps its version in the model row after switching away', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  const modelTexts = async () => {
    await band.post({ hover: false }, { in: 'model-chip' })
    await clock.advance(400)
    await band.post({ hover: true }, { in: 'model-chip' })
    await clock.advance(310)
    const row = (await band.find({ key: 'model-row' }))?.props['props'] as { lines: { text: string }[][] } | undefined
    return (row?.lines[0] ?? []).map(i => i.text.trim())
  }
  expect(await modelTexts()).toContain('Haiku')
  await band.post({ pick: 'haiku', target: 'main' }, { in: 'model-row' })
  expect(await bandText(band)).toContain('Haiku 5.5')
  await modelTexts()
  await band.post({ pick: 'sonnet', target: 'main' }, { in: 'model-row' })
  expect(await modelTexts()).toContain('Haiku 5.5')
  await band.unmount()
  expect(commands).toEqual(['model haiku', 'model sonnet'])
})

test('a subagent model that does not answer falls back to its own model', async ($, on) => {
  engine(on)
  await step($, 'claude-sonnet-5-5', 'low', 'a1')
  stepsFail = true
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props('a1') })
  await band.post({ press: true }, { in: 'model-chip' })
  await band.post({ pick: 'fable', target: 'a1' }, { in: 'model-row' })
  await band.unmount()
  await step($, 'claude-sonnet-5-5', 'low', 'a1')
  expect(seenModels[seenModels.length - 1]).toBe('claude-fable-5-1')
  const after = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props('a1') })
  expect(await bandText(after)).not.toContain('Fable')
  await after.unmount()
  expect(commands).toEqual([])
})

test('the main view shows the session model live, whatever answered last', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  sessionModel = 'claude-haiku-4-5-20251001'
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('Haiku 4.5')
  await band.unmount()
})

test('a model switch from anywhere moves the band, and its cache TTL is used', async ($, on) => {
  engine(on)
  on('classic.PostModelSwitch', () => ({}))
  await step($, 'claude-opus-5-5', 'high')
  sessionModel = 'claude-haiku-4-5-20251001'
  await $.classic.PostModelSwitch({
    from_model: 'claude-opus-5-5',
    to_model: 'claude-haiku-4-5-20251001',
    requested_model: 'haiku',
    source: 'picker',
    context_tokens: 0,
    prompt_cache_warm: false,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0,
    pricing: 'catalog',
  } as never)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  const text = await bandText(band)
  expect(text).toContain('Haiku 4.5')
  expect(text).toContain('☀ 05m')
  await band.unmount()
})

test('a typed /effort moves the band', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  await $.command.run({ command: 'effort', args: 'low' } as never)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('Opus 5.5 low')
  await band.unmount()
})

test('clicking the folder name opens it in the file manager', async ($, on) => {
  engine(on)
  const runs: (readonly string[])[] = []
  const envs: unknown[] = []
  await startSession($, on, {
    env: { OS: 'Windows_NT' },
    run: (argv, env) => {
      runs.push(argv)
      envs.push(env)
      return { exitCode: 0 }
    },
  })
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  const chip = await band.find({ key: 'project-chip' })
  if (chip) await band.post({ press: true }, { in: 'project-chip' })
  await band.unmount()
  expect(chip).toBeDefined()
  expect(runs).toContainEqual([
    'powershell',
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    '(New-Object -ComObject Shell.Application).Open($env:THE_INDEX_OPEN)',
  ])
  expect(envs).toContainEqual({ THE_INDEX_OPEN: '\\work\\app' })
})

test('rows keep their place: a new pin goes to the bottom, an unpinned row stays put until it hides', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ press: true }, { in: 'effort-chip' })
  await band.post({ press: true }, { in: 'model-chip' })
  expect(await blockOrder(band)).toEqual(['effort', 'model'])
  expect((await band.find({ key: 'model-chip' }))?.props['props']).toMatchObject({ isActive: true })

  await band.post({ hover: true }, { in: 'effort-pin' })
  await band.post({ press: true }, { in: 'effort-pin' })
  expect(await blockOrder(band)).toEqual(['effort', 'model'])
  expect(await pinnedOf(band, 'effort')).toBe(false)

  await band.post({ hover: false }, { in: 'effort-pin' })
  await clock.advance(1310)
  expect(await blockOrder(band)).toEqual(['model'])

  await band.post({ press: true }, { in: 'effort-chip' })
  expect(await blockOrder(band)).toEqual(['model', 'effort'])
  await band.post({ press: true }, { in: 'model-pin' })
  expect(await blockOrder(band)).toEqual(['effort'])
  await band.unmount()
})

test('the effort shows before the first request, from the saved setting for the model', async ($, on) => {
  engine(on)
  sessionModel = 'claude-sonnet-5-5'
  await startSession($, on)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('Sonnet 5.5 xhigh')
  await band.unmount()
})

test('moving from the name onto its row keeps the row, whichever message arrives first', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'effort-chip' })
  await clock.advance(310)
  await band.post({ hover: true }, { in: 'effort-row' })
  await band.post({ hover: false }, { in: 'effort-chip' })
  await clock.advance(1100)
  expect(await band.find({ key: 'effort-row' })).toBeDefined()
  await band.post({ hover: false }, { in: 'effort-row' })
  await clock.advance(1310)
  expect(await band.find({ key: 'effort-row' })).toBeUndefined()
  await band.unmount()
})

test('the harness name lists agent-tabs harnesses and a pick opens one in a new tab', async ($, on) => {
  engine(on)
  const calls: unknown[] = []
  on('mcp.call', ($, e) => {
    calls.push(e)
    const text = JSON.stringify({
      default: 'claude',
      agents: [
        { name: 'claude', label: 'Claude Code', installed: true },
        { name: 'codex', label: 'Codex', installed: true },
        { name: 'agy', label: 'Antigravity CLI', installed: false },
      ],
    })
    return { value: { content: [{ type: 'text', text }], isError: false } } as never
  })
  await startSession($, on)
  await step($, 'claude-opus-5-5', 'high')

  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('Claude Opus 5.5 high')
  await band.post({ hover: true }, { in: 'harness-chip' })
  await clock.advance(310)
  const row = await band.find({ key: 'harness-row' })
  const items = (row?.props['props'] as { lines: { text: string; pick?: string }[][] }).lines[0] ?? []
  expect(items.filter(i => i.pick).map(i => i.text)).toEqual(['Claude Code', 'Codex'])
  await band.post({ pick: 'codex', target: 'main' }, { in: 'harness-row' })
  await band.unmount()
  expect(calls).toContainEqual(expect.objectContaining({ tool: 'open_tab', args: { agent: 'codex', path: '/work/app' } }))
})

test('default has its own column, is orange when in use, and a pick runs the default', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'model-chip' })
  await clock.advance(310)
  const items = ((await band.find({ key: 'model-row' }))?.props['props'] as { lines: { text: string; pick?: string }[][] })
    .lines[0] ?? []
  const texts = items.map(i => i.text)
  expect(texts[texts.indexOf('Haiku') + 1]).toBe('default')
  expect(items.find(i => i.text === 'default')?.pick).toBeUndefined()

  await band.post({ hover: true }, { in: 'effort-chip' })
  await clock.advance(310)
  const effortItems = ((await band.find({ key: 'effort-row' }))?.props['props'] as { lines: { text: string; pick?: string }[][] })
    .lines[0] ?? []
  expect(effortItems.find(i => i.text === 'default')?.pick).toBeUndefined()
  await band.post({ pick: 'default', target: 'main' }, { in: 'effort-row' })
  await band.unmount()
  expect(commands).toEqual(['effort auto'])
})

test('the effort and model rows line up their sections', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ press: true }, { in: 'effort-chip' })
  await band.post({ press: true }, { in: 'model-chip' })
  const columns = async (key: string) => {
    const items = ((await band.find({ key }))?.props['props'] as { lines: { text: string; pad?: number }[][] }).lines[0] ?? []
    const starts: number[] = []
    let col = 0
    for (const item of items) {
      if (item.text === 'default' || item.text.startsWith('may re-cache')) starts.push(col)
      col += item.text.length + (item.pad ?? 0) + 2
    }
    return starts
  }
  const rows = (await band.findAll({ type: 'Client' })).filter(c => String(c.props['module']).includes('row'))
  expect(rows).toHaveLength(2)
  const [effortCols, modelCols] = await Promise.all([columns('effort-row'), columns('model-row')])
  expect(effortCols).toEqual(modelCols)
  expect(modelCols).toEqual([10 + 2 + 60 - 'default'.length, 10 + 2 + 60 + 2])
  await band.unmount()
})

test('the ultracode button toggles the keyword in the draft and lights while it is there', async ($, on) => {
  engine(on)
  let draft = 'fix the tests'
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', ($, e) => {
    draft = (e as { text: string }).text
    return { isFilled: true, text: draft, cursor: draft.length } as never
  })
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ press: true }, { in: 'effort-chip' })
  await band.post({ pick: 'ultracode', target: 'main' }, { in: 'effort-row' })
  expect(draft).toBe('fix the tests ultracode')
  const lit = ((await band.find({ key: 'effort-row' }))?.props['props'] as { lines: { text: string; color: string }[][] }).lines[0]
  expect(lit?.find(i => i.text === 'ultracode')?.color).not.toBe(lit?.find(i => i.text === '|')?.color)
  await band.post({ pick: 'ultracode', target: 'main' }, { in: 'effort-row' })
  expect(draft).toBe('fix the tests')
  await band.unmount()
  expect(commands).toEqual([])
})

test('the session row is a three-column table with no separators', async ($, on) => {
  engine(on)
  await startSession($, on, { id: 'abc-123', sessionFile: { sessionId: 'abc-123', name: 'peer' } })
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('peer')
  await band.post({ press: true }, { in: 'session-chip' })
  const row = await band.find({ key: 'session-row' })
  const lines = (row?.props['props'] as { lines: { text: string; pad?: number }[][] } | undefined)?.lines ?? []
  expect(lines.flat().some(i => i.text === '|')).toBe(false)
  const thirdColumn = (line: { text: string; pad?: number }[]) =>
    line.slice(0, -1).reduce((col, item) => col + item.text.length + (item.pad ?? 0) + 2, 0)
  const withNote = lines.filter(l => !['Agent', 'Name'].includes(l[0]?.text.trim() ?? ''))
  expect(withNote.map(l => l[l.length - 1]?.text)).toEqual([expect.stringMatching(/^started /), 'Claude Code 2.1.288'])
  expect(new Set(withNote.map(thirdColumn)).size).toBe(1)
  await band.unmount()
})

test('a row opened again after moving straight to another name goes back in at the bottom', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'effort-chip' })
  await clock.advance(310)
  await band.post({ hover: false }, { in: 'effort-chip' })
  await band.post({ hover: true }, { in: 'model-chip' })
  await clock.advance(310)
  expect(await blockOrder(band)).toEqual(['model'])
  await band.post({ press: true }, { in: 'model-chip' })
  await band.post({ hover: false }, { in: 'model-chip' })
  await band.post({ hover: true }, { in: 'effort-chip' })
  await clock.advance(310)
  expect(await blockOrder(band)).toEqual(['model', 'effort'])
  await band.unmount()
})

test('a click in a row picks the choice under the pointer, and Left, Right and Enter pick from the keyboard', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ press: true }, { in: 'effort-chip' })
  await band.advance(400)
  await band.pointer({ type: 'move', x: TITLE_WIDTH + ROW_GAP, y: 0, in: 'effort-row' })
  const low = await band.find({ in: 'effort-row', type: 'Text', text: /low/ })
  expect(low?.props['inverse']).toBe(true)
  await band.pointer({ type: 'up', x: TITLE_WIDTH + ROW_GAP, y: 0, button: 'left', in: 'effort-row' })
  expect(commands).toEqual(['effort low'])

  await band.post({ press: true }, { in: 'effort-chip' })
  await band.key({ key: 'right', in: 'effort-row' })
  await band.key({ key: 'return', in: 'effort-row' })
  expect(commands).toEqual(['effort low', 'effort high'])
  await band.unmount()
})

test('the name chip opens its row on pointer enter and pins it on click', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.pointer({ type: 'enter', x: 0, y: 0, in: 'model-chip' })
  await clock.advance(310)
  expect(await band.find({ key: 'model-row' })).toBeDefined()
  expect(await pinnedOf(band, 'model')).toBe(false)
  await band.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: 'model-chip' })
  expect(await pinnedOf(band, 'model')).toBe(true)
  await band.unmount()
})

test('a pointer that crosses a name without resting opens no row', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'effort-chip' })
  await clock.advance(200)
  await band.post({ hover: false }, { in: 'effort-chip' })
  await band.post({ hover: true }, { in: 'model-chip' })
  await clock.advance(200)
  await band.post({ hover: false }, { in: 'model-chip' })
  await clock.advance(1500)
  expect(await blockOrder(band)).toEqual([])
  await band.unmount()
})

test('a row taken off the band by another hover does not hold its panel open later', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'effort-chip' })
  await clock.advance(310)
  await band.post({ hover: true }, { in: 'effort-row' })
  await band.post({ hover: false }, { in: 'effort-chip' })
  await band.post({ hover: true }, { in: 'model-chip' })
  await clock.advance(310)
  expect(await blockOrder(band)).toEqual(['model'])
  await band.post({ hover: false }, { in: 'model-chip' })
  await band.post({ hover: true }, { in: 'effort-chip' })
  await clock.advance(310)
  await band.post({ hover: false }, { in: 'effort-chip' })
  await clock.advance(1310)
  expect(await band.find({ key: 'effort-row' })).toBeUndefined()
  await band.unmount()
})

test('a pinned row stays open when the pointer leaves it', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ press: true }, { in: 'effort-chip' })
  await band.post({ hover: true }, { in: 'effort-row' })
  await band.post({ hover: false }, { in: 'effort-row' })
  await clock.advance(1100)
  expect(await blockOrder(band)).toEqual(['effort'])
  await band.unmount()
})

test('a hovered chip draws inverse and a pinned chip draws underlined', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  const chipText = async () => band.find({ in: 'effort-chip', type: 'Text' })
  expect((await chipText())?.props).toMatchObject({ inverse: false, underline: false })
  await band.pointer({ type: 'enter', x: 0, y: 0, in: 'effort-chip' })
  expect((await chipText())?.props).toMatchObject({ inverse: true, underline: false })
  await band.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: 'effort-chip' })
  await band.pointer({ type: 'leave', x: 0, y: 0, in: 'effort-chip' })
  expect((await chipText())?.props).toMatchObject({ inverse: false, underline: true })
  await band.unmount()
})

test('off Windows the folder opens with open, then xdg-open, and a failure says so', async ($, on) => {
  engine(on)
  const runs: string[] = []
  let opens = true
  await startSession($, on, {
    env: { HOME: '/home/me' },
    run: argv => {
      if (argv[0] === 'open' || argv[0] === 'xdg-open') runs.push(argv.join(' '))
      return { exitCode: opens && argv[0] === 'xdg-open' ? 0 : 1 }
    },
  })
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ press: true }, { in: 'project-chip' })
  expect(runs).toEqual(['open /work/app', 'xdg-open /work/app'])
  expect(toasts.join('')).not.toContain('Could not open')
  opens = false
  await band.post({ press: true }, { in: 'project-chip' })
  expect(toasts.join('')).toContain('Could not open /work/app')
  await band.unmount()
})

test('the git rows hold the GitHub links as buttons, which open over https only', async ($, on) => {
  engine(on)
  const opened: unknown[] = []
  await startSession($, on, {
    env: { OS: 'Windows_NT' },
    run: (argv, env) => {
      if (argv[0] === 'powershell') {
        opened.push(env)
        return { exitCode: 0 }
      }
      if (argv.includes('status')) return { exitCode: 0, stdout: '# branch.oid abc\n# branch.head feat/x' }
      if (argv.includes('config')) return { exitCode: 0, stdout: 'git@github.com:acme/app.git' }
      if (argv.includes('for-each-ref')) return { exitCode: 0, stdout: 'refs/remotes/origin/main\t' }
      if (argv.includes('--verify')) return { exitCode: 0, stdout: 'abc' }
      if (argv.includes('rev-list')) return { exitCode: 0, stdout: '0\t3' }
      return { exitCode: argv[0] === 'git' ? 0 : 1 }
    },
  })
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await band.findAll({ type: 'Client' })).not.toContainEqual(expect.objectContaining({ props: expect.objectContaining({ key: expect.stringMatching(/link/) }) }))
  await band.post({ press: true }, { in: 'branch-chip' })
  await band.post({ press: true }, { in: 'base-chip' })
  const firstLine = async (key: string) =>
    ((await band.find({ key }))?.props['props'] as { lines: { text: string; pick?: string }[][] }).lines[0] ?? []
  const view = (await firstLine('branch-row')).find(i => i.pick)
  expect(view).toMatchObject({ text: 'View Branch ↗', pick: 'https://github.com/acme/app/tree/feat%2Fx' })
  expect((await firstLine('base-row')).filter(i => i.pick).map(i => [i.text, i.pick])).toEqual([
    ['Open Repo ↗', 'https://github.com/acme/app/tree/main'],
    ['Create PR ↗', 'https://github.com/acme/app/compare/main...feat%2Fx?expand=1'],
    ['View PRs ↗', 'https://github.com/acme/app/pulls'],
  ])
  await band.pointer({ type: 'move', x: TITLE_WIDTH + ROW_GAP, y: 0, in: 'branch-row' })
  const hovered = await band.find({ in: 'branch-row', type: 'Text', text: /View Branch/ })
  expect(hovered?.props['inverse']).toBe(true)
  await band.post({ pick: 'http://example.com/x', target: 'main' }, { in: 'branch-row' })
  await band.post({ pick: 'file:///C:/Windows', target: 'main' }, { in: 'branch-row' })
  expect(opened).toEqual([])
  await band.post({ pick: view?.pick ?? '', target: 'main' }, { in: 'branch-row' })
  expect(opened).toEqual([{ THE_INDEX_OPEN: view?.pick }])
  expect(await pinnedOf(band, 'branch')).toBe(true)
  await band.unmount()
})

test('the lines above and below open rows follow the prompt border', async ($, on) => {
  engine(on)
  await startSession($, on)
  const plain = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await plain.post({ press: true }, { in: 'effort-chip' })
  expect((await plain.findAll({ type: 'Text', text: /^─+$/ })).map(r => r.props['color'])).toEqual(['promptBorder', 'promptBorder'])
  await plain.unmount()
})

test('the agent setting names the agent after the harness and its file colour tints the band', async ($, on) => {
  engine(on)
  extraSettings = { agent: 'reviewer' }
  await startSession($, on, { sessionFile: { sessionId: 'abc', name: 'peer' }, files: { 'reviewer.md': '---\nname: reviewer\ncolor: blue\n---\nReview.' } })
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('Claude reviewer Opus 5.5 high')
  expect((await band.find({ key: 'model-chip' }))?.props['props']).toMatchObject({ color: 'blue_FOR_SUBAGENTS_ONLY' })
  await band.post({ press: true }, { in: 'session-chip' })
  expect((await band.findAll({ type: 'Text', text: /^─+$/ }))[0]?.props['color']).toBe('blue_FOR_SUBAGENTS_ONLY')
  const rows = ((await band.find({ key: 'session-row' }))?.props['props'] as { lines: { text: string }[][] }).lines
  expect(rows.find(l => l[0]?.text.trim() === 'Agent')?.map(i => i.text.trim())).toEqual(['Agent', 'reviewer', 'colour blue'])
  await band.unmount()
})

test('a collapsed band draws the engine row and reads no state', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: { ...props(), isCollapsed: true } })
  expect(await band.find({ key: 'model-chip' })).toBeUndefined()
  await band.unmount()
})

test('a subagent transcript takes the colour its agent file gives its type', async ($, on) => {
  engine(on)
  await startSession($, on, { files: { 'explore.md': '---\nname: Explore\ncolor: green\n---\n' } })
  await step($, 'claude-sonnet-5-5', 'low', 'a1')
  const sub = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props('a1') })
  expect((await sub.find({ key: 'model-chip' }))?.props['props']).toMatchObject({ color: 'green_FOR_SUBAGENTS_ONLY' })
  await sub.unmount()
})

test('a finished turn joins the saved history, and the Δ and Σ sections open their cards', async ($, on) => {
  engine(on)
  on('turn.complete', () => ({ text: '' }))
  const writes: { path: string; text: string }[] = []
  on('fs.write', ($, e) => {
    const w = e as { path: string; text: string }
    writes.push({ path: w.path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, ''), text: w.text })
    return { value: undefined } as never
  })
  await startSession($, on)
  await step($, 'claude-opus-5-5', 'high')
  await step($, 'claude-opus-5-5', 'high')
  await $.turn.complete({ turnId: 't', answer: '', durationMs: 1, isAborted: false, reason: 'answer' } as never)
  await clock.advance(5100)
  const saved = writes.filter(w => w.path.endsWith('/abc.json')).at(-1)
  expect(saved?.path).toBe(`/nobody/.claude/the-index/usage/${monthKey(START)}/abc.json`)
  expect((JSON.parse(saved?.text ?? '{}') as { turns: { id: string; session: string; tokens: number }[] }).turns).toEqual([
    expect.objectContaining({ id: 't', session: 'abc', tokens: 20_400 }),
  ])
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  const chip = await band.find({ key: 'calls-chip' })
  expect((chip?.props['props'] as { text: string }).text).toStartWith('»2 ↑20k')
  for (const [panel, first] of [
    ['calls', 'Last turn'],
    ['callLines', 'Last turn'],
    ['totals', 'Session'],
    ['totalLines', 'Session'],
  ] as const) {
    await band.post({ hover: true }, { in: `${panel}-chip` })
    await clock.advance(310)
    const lines = ((await band.find({ key: `${panel}-row` }))?.props['props'] as { lines: { text: string }[][] }).lines
    expect(lines[0]?.[0]?.text.trim()).toBe(first)
    await band.post({ hover: false }, { in: `${panel}-chip` })
    await clock.advance(1010)
  }
  await band.unmount()
})

test('each step adds to the shared usage file, and hovering the rate limits charts it with other sessions', async ($, on) => {
  engine(on)
  const writes: { path: string; text: string }[] = []
  on('fs.write', ($, e) => {
    const w = e as { path: string; text: string }
    writes.push({ path: w.path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, ''), text: w.text })
    return { value: undefined } as never
  })
  const today = new Date(START + 60_000)
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const other = JSON.stringify({ version: 1, session: 'other', name: 'peer', days: { [day]: { tokens: 1_000_000, costStart: 0, costEnd: 2 } }, turns: [] })
  const shareDir = `/nobody/.claude/the-index/usage/${day.slice(0, 7)}`
  await startSession($, on, { paths: { [`${shareDir}/other.json`]: other } })
  await step($, 'claude-opus-5-5', 'high')
  await step($, 'claude-sonnet-5-5', 'low', 'a1')
  await clock.advance(5100)
  expect(writes.some(w => w.path.endsWith('/other.json'))).toBe(false)
  const write = writes.filter(w => w.path.endsWith('/abc.json')).at(-1)
  expect(write?.path).toBe(`${shareDir}/abc.json`)
  const saved = JSON.parse(write?.text ?? '{}') as { session: string; days: Record<string, { tokens: number; agents?: Record<string, number> }> }
  expect(saved.session).toBe('abc')
  expect(saved.days[day]?.tokens).toBe(2 * 10_200)
  expect(saved.days[day]?.agents?.['main']).toBe(10_200)

  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'usage-chip' })
  await clock.advance(310)
  const lines = ((await band.find({ key: 'usage-row' }))?.props['props'] as { lines: { text: string }[][] }).lines
  expect(lines.map(l => l.at(-1)?.text)).toContain('today 1.0M')
  expect(lines.map(l => l.at(-1)?.text)).toContain(`since ${day}`)
  expect(lines.map(l => l.at(-1)?.text)).toContain('hover a day for its tokens')
  await band.unmount()
})

test('hovering the context shows its fill over time, the compaction threshold and each compaction', async ($, on) => {
  engine(on)
  await startSession($, on)
  const measure = (percent: number) =>
    $.session.measure({ context: { window: 200_000, percent, tokens: percent * 2000 }, rateLimits: [] } as never)
  await measure(20)
  await measure(55)
  await measure(81)
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'summary', toolUses: [] }] } as never)
  await measure(9)
  await measure(30)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('💥')
  expect(((await band.find({ key: 'context-chip' }))?.props['props'] as { text: string }).text).toMatch(/^☀ ░░m 💥 /)
  await band.post({ hover: true }, { in: 'context-chip' })
  await clock.advance(310)
  const lines = ((await band.find({ key: 'context-row' }))?.props['props'] as { lines: { text: string; hoverId?: string }[][] }).lines
  const texts = lines.flat().map(i => i.text.trim())
  expect(texts).toContain('100% · 200k window')
  expect(texts).toContain('compacts at 80%')
  expect(texts).toContain('▸ Total 30% · 60k')
  expect(texts.some(t => t.startsWith('Compactions'))).toBe(false)
  expect(texts.some(t => t.startsWith('0%  '))).toBe(true)
  expect(lines.flat().some(i => i.hoverId?.startsWith('context-'))).toBe(true)
  await band.unmount()
})

test('a row past the engine limit leaves the band drawn and says so in its place', async ($, on) => {
  engine(on)
  await startSession($, on)
  extraCategory = 'x'.repeat(60_000)
  await $.session.measure({ context: { window: 200_000, percent: 20, tokens: 40_000 }, rateLimits: [] } as never)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'context-chip' })
  await clock.advance(310)
  expect(await band.find({ key: 'context-row' })).toBeUndefined()
  expect(await bandText(band)).toContain('context row is too large to draw')
  expect(await band.find({ key: 'context-chip' })).toBeDefined()
  await band.unmount()
})

test('each message adds a context reading, even when the percentage rounds the same', async ($, on) => {
  engine(on)
  await startSession($, on)
  const measure = (tokens: number) =>
    $.session.measure({ context: { window: 1_000_000, percent: 4, tokens }, rateLimits: [] } as never)
  await measure(40_000)
  await measure(41_000)
  await measure(42_500)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'context-chip' })
  await clock.advance(310)
  const lines = ((await band.find({ key: 'context-row' }))?.props['props'] as { lines: { hoverId?: string }[][] }).lines
  const ids = new Set(lines.flat().flatMap(item => (item.hoverId?.startsWith('context-') ? [item.hoverId] : [])))
  expect(ids.size).toBeGreaterThanOrEqual(3)
  await band.unmount()
})

test('hovering the branch and base sections charts the branch commits and the merged PRs', async ($, on) => {
  engine(on)
  const merged = [
    { number: 7, title: 'Fix crash', url: 'https://github.com/acme/app/pull/7', additions: 10, deletions: 2, changedFiles: 1, createdAt: '2026-10-01T10:00:00Z', mergedAt: '2026-10-01T11:00:00Z', commits: [{}] },
  ]
  const open = [{ number: 9, title: 'Other work', url: 'https://github.com/acme/app/pull/9', headRefName: 'other' }]
  await startSession($, on, {
    run: argv => {
      if (argv.includes('status')) return { exitCode: 0, stdout: '# branch.oid abc\n# branch.head feat/x\n1 .M N... 100644 100644 100644 a a a.ts' }
      if (argv.includes('for-each-ref')) return { exitCode: 0, stdout: 'refs/remotes/origin/main\t' }
      if (argv.includes('origin/main..HEAD')) return { exitCode: 0, stdout: '@b2\t200\tFix hover\n3\t9\tx.ts\n@b1\t100\tAdd hover\n40\t0\tx.ts' }
      if (argv.includes('-10')) return { exitCode: 0, stdout: '@m2\t200\tSecond\n5\t1\tx.ts' }
      if (argv.includes('config')) return { exitCode: 0, stdout: 'git@github.com:acme/app.git' }
      if (argv[0] === 'gh' && argv.includes('merged')) return { exitCode: 0, stdout: JSON.stringify(merged) }
      if (argv[0] === 'gh' && argv.includes('list')) return { exitCode: 0, stdout: JSON.stringify(open) }
      return { exitCode: argv[0] === 'git' ? 0 : 1 }
    },
  })
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'base-chip' })
  await clock.advance(310)
  const base = ((await band.find({ key: 'base-row' }))?.props['props'] as { lines: { text: string; pick?: string }[][] }).lines
  expect(base.map(l => l[0]?.text.trim())).toEqual(['PRs', 'Size', 'Merge', 'Fix?', ''])
  expect(base[0]?.filter(i => i.pick).map(i => i.text)).toEqual(['Open Repo ↗', 'View PRs ↗', 'PR #9 ↗'])
  expect(base.map(l => l.at(-1)?.text)).toContain('1 of 1 PR is a fix (100%)')
  await band.post({ hover: false }, { in: 'base-chip' })
  await band.post({ hover: true }, { in: 'branch-chip' })
  await clock.advance(310)
  const branch = ((await band.find({ key: 'branch-row' }))?.props['props'] as { lines: { text: string }[][] }).lines
  const notes = branch.map(l => l.at(-1)?.text)
  expect(notes).toContain('+43 lines added')
  expect(notes).toContain('1 of 2 commits are fixes (50%)')

  const items = branch as { text: string; tight?: boolean; pad?: number; hoverId?: string }[][]
  const y = items.findIndex(l => l.some(i => i.hoverId === 'uncommitted'))
  let x = 0
  for (const [i, item] of (items[y] ?? []).entries()) {
    if (i > 0 && !item.tight) x += ROW_GAP
    if (item.hoverId === 'uncommitted') break
    x += item.text.length + (item.pad ?? 0)
  }
  await band.advance(400)
  await band.pointer({ type: 'move', x, y, in: 'branch-row' })
  const cfg = readConfig({})
  expect((await band.find({ in: 'branch-row', type: 'Text', text: /^uncommitted$/ }))?.props['color']).toBe(cfg.colors.warn)
  expect((await band.find({ in: 'branch-row', type: 'Text', text: /^◻ $/ }))?.props['color']).toBe(cfg.colors.icons)
  await band.unmount()
})

test('a turn adds its calls up as they land, and costs the session cost rise across it, subagents included', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  await step($, 'claude-sonnet-5-5', 'low', 'a1')
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  const text = await bandText(band)
  expect(text).toContain('Δ »2 ↑20k')
  expect(text).toContain('◷ 0ms $0.70')
  await band.unmount()
  await step($, 'claude-opus-5-5', 'high', undefined, 'next')
  const next = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(next)).toContain('Δ »1 ↑10k')
  expect(await bandText(next)).toContain('$0.10')
  await next.unmount()
})

test("a turn counts its own and its subagents' edits and files, and the next turn starts at zero", async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: { structuredPatch: [{ lines: ['+a', '+b', '-c'] }] } }) as never)
  await step($, 'claude-opus-5-5', 'high')
  await $.tool.call({ tool: 'Edit', file_path: 'a.ts', old_string: 'c', new_string: 'a\nb' } as never)
  await $.tool.call({ tool: 'Edit', file_path: 'b.ts', old_string: 'c', new_string: 'a\nb', agentId: 'a1' } as never)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('≡+4 -2 ◷')
  await band.post({ press: true }, { in: 'callLines-chip' })
  const card = ((await band.find({ key: 'callLines-row' }))?.props['props'] as { lines: { text: string }[][] }).lines
  expect(card.find(l => l[0]?.text.trim() === 'Files touched')?.[1]?.text.trim()).toBe('2.0')
  await band.unmount()
  await step($, 'claude-opus-5-5', 'high', undefined, 'next')
  const after = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  const text = await bandText(after)
  expect(text).toContain('≡+0 -0 ◷')
  expect(text).toContain('Σ')
  expect(text).toMatch(/Σ .*≡\+4 -2/)
  await after.unmount()
})

test('a file Write creates counts its lines', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: { type: 'create', filePath: 'new.ts', content: 'a\nb\nc\n', structuredPatch: [] } }) as never)
  await step($, 'claude-opus-5-5', 'high')
  await $.tool.call({ tool: 'Write', file_path: 'new.ts', content: 'a\nb\nc\n' } as never)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  expect(await bandText(band)).toContain('≡+3 -0 ◷')
  await band.unmount()
})

test('after a /clear the new session writes its own share of the files, without copying the old one', async ($, on) => {
  engine(on)
  on('turn.complete', () => ({ text: '' }))
  on('session.end', ($, e) => ({ sessionId: e.sessionId }))
  const files = new Map<string, string>()
  on('fs.write', ($, e) => {
    const w = e as { path: string; text: string }
    files.set(w.path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '').split('/').pop() ?? '', w.text)
    return { value: undefined } as never
  })
  await startSession($, on, { store: files })
  await step($, 'claude-opus-5-5', 'high', undefined, 'before')
  await $.turn.complete({ turnId: 'before', answer: '', durationMs: 1, isAborted: false, reason: 'answer' } as never)
  await $.session.end({ reason: 'clear', sessionId: 'abc' } as never)
  sessionId = 'def'
  await step($, 'claude-opus-5-5', 'high', undefined, 'after')
  await $.turn.complete({ turnId: 'after', answer: '', durationMs: 1, isAborted: false, reason: 'answer' } as never)
  await clock.advance(5100)
  type Saved = { session: string; days: Record<string, { tokens: number }>; turns: { id: string; session: string }[] }
  const saved = (name: string) => JSON.parse(files.get(name) ?? '{}') as Saved
  expect(saved('abc.json').turns.map(t => [t.id, t.session])).toEqual([['before', 'abc']])
  expect(saved('def.json').turns.map(t => [t.id, t.session])).toEqual([['after', 'def']])
  expect(Object.values(saved('abc.json').days).map(d => d.tokens)).toEqual([10_200])
  expect(Object.values(saved('def.json').days).map(d => d.tokens)).toEqual([10_200])
})

test('an open row follows new props: a pinned effort row picks for the subagent whose transcript opened', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  await step($, 'claude-sonnet-5-5', 'low', 'a1')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ press: true }, { in: 'effort-chip' })
  await band.redraw(props('a1'))
  expect((await band.find({ key: 'effort-row' }))?.props['props']).toMatchObject({ target: 'a1' })
  await band.pointer({ type: 'up', x: TITLE_WIDTH + ROW_GAP + 'low'.length + ROW_GAP, y: 0, button: 'left', in: 'effort-row' })
  await band.unmount()
  expect(commands).toEqual([])
  await step($, 'claude-sonnet-5-5', 'low', 'a1')
  expect(seenEfforts[seenEfforts.length - 1]).toBe('medium')
})

test('a hovered row still closes while the pointer rests on a different pinned row', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ press: true }, { in: 'model-chip' })
  await band.post({ hover: false }, { in: 'model-chip' })
  await band.post({ hover: true }, { in: 'effort-chip' })
  await clock.advance(310)
  await band.post({ hover: false }, { in: 'effort-chip' })
  await band.post({ hover: true }, { in: 'model-row' })
  await clock.advance(1010)
  expect(await band.find({ key: 'effort-row' })).toBeUndefined()
  expect(await blockOrder(band)).toEqual(['model'])
  await band.unmount()
})

test('rows open above the lines in the terminal and below them in the desktop app, with clipped rules', async ($, on) => {
  engine(on)
  await step($, 'claude-opus-5-5', 'high')
  const order = async (surface: 'terminal' | 'desktop') => {
    const band = await $.ui.mount({ plugin: 'the-index', surface, component: 'AbovePrompt', props: props() })
    if (surface === 'terminal') await band.post({ press: true }, { in: 'effort-chip' })
    const keys: string[] = []
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) return node.forEach(walk)
      const n = node as { key?: string; props?: { key?: string }; children?: unknown[] }
      const key = n.props?.key ?? n.key
      if (key) keys.push(key)
      ;(n.children ?? []).forEach(walk)
    }
    walk(await band.drawn())
    const rule = await band.find({ key: 'rule-top' })
    await band.unmount()
    return { keys, rule }
  }
  const terminal = await order('terminal')
  expect(terminal.keys.indexOf('effort-block')).toBeLessThan(terminal.keys.indexOf('line0'))
  const desktop = await order('desktop')
  expect(desktop.keys.indexOf('line0')).toBeLessThan(desktop.keys.indexOf('effort-block'))
  expect(desktop.rule?.props).toMatchObject({ width: '100%', overflow: 'hidden' })
})

test('a folder of repos that is not a repo itself shows no worktree count and runs no git in the children', async ($, on) => {
  engine(on)
  const runs: (readonly string[])[] = []
  await startSession($, on, {
    cwd: '/work',
    run: argv => {
      runs.push(argv)
      return { exitCode: 128 }
    },
    dirs: {
      '/work': ['app', 'app-feat', 'notes'],
      '/work/app/.git': ['worktrees'],
      '/work/app/.git/worktrees': ['feat', 'fix'],
    },
    paths: {
      '/work/app-feat/.git': 'gitdir: /work/app/.git/worktrees/feat',
      '/work/app/.git/worktrees/feat/commondir': '../..',
      '/work/app/.git/worktrees/feat/gitdir': '/work/app-feat/.git',
      '/work/app/.git/worktrees/feat/HEAD': 'ref: refs/heads/feat/x',
      '/work/app/.git/worktrees/fix/gitdir': 'D:/gone/.git',
    },
  })
  await clock.advance(10)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  const text = await bandText(band)
  await band.unmount()
  expect(text).toContain('□ work')
  expect(text).not.toContain('⑂')
  expect(runs.filter(argv => argv[0] === 'git' && argv[2] !== '/work')).toEqual([])
  for (const argv of runs.filter(a => a[0] === 'git')) {
    expect(argv).toContain('core.fsmonitor=false')
    expect(argv).toContain('--no-optional-locks')
  }
})

test('the detail button in the Context title column opens a pane whose tabs list the items behind each section', async ($, on) => {
  engine(on)
  const opened: string[] = []
  on('session.id', () => ({ value: 'abc' }))
  on('ui.open', (_$, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  await step($, 'claude-opus-5-5', 'high')
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: props() })
  await band.post({ hover: true }, { in: 'context-chip' })
  await clock.advance(310)
  const rows = ((await band.find({ key: 'context-row' }))?.props['props'] as { lines: { pick?: string }[][] }).lines
  const y = rows.findIndex(line => line[0]?.pick === 'detail')
  expect(y).toBeGreaterThan(0)
  await band.pointer({ type: 'up', x: 1, y, button: 'left', in: 'context-row' })
  expect(opened).toEqual(['the-index-detail'])

  const pane = await $.ui.mount({
    plugin: 'the-index',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'the-index-detail',
    props: { title: 'Details', isFocused: false, bodyColumns: 72, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  const context = await bandText(pane)
  expect(context).toContain('Context window')
  expect(context).toContain('▸ Memory Files')
  expect(context).not.toContain('CLAUDE.md  Project')
  expect(context).toContain('Prompts (0) · 1 turn')
  expect(context).not.toContain('█')
  await pane.post({ press: true }, { in: 'detail-head-Memory Files' })
  const expanded = await bandText(pane)
  expect(expanded).toContain('CLAUDE.md  Project')
  expect(expanded).toContain('▾ Memory Files')
  expect(expanded).toContain('File')
  expect(expanded).toContain('Tokens')
  await pane.post({ press: true }, { in: 'detail-head-Memory Files' })
  const folded = await bandText(pane)
  expect(folded).not.toContain('CLAUDE.md  Project')
  expect(folded).toContain('▸ Memory Files')
  await pane.post({ press: true }, { in: 'detail-head-Memory Files' })
  expect(await bandText(pane)).toContain('CLAUDE.md  Project')
  await pane.post({ press: true }, { in: 'detail-goto-turns' })
  expect(await bandText(pane)).toContain('Prompts 0 · Turns 1 · Calls 1')
  await pane.post({ press: true }, { in: 'detail-tab-context' })
  expect(await bandText(pane)).toContain('Context window')
  await pane.post({ press: true }, { in: 'detail-tab-turns' })
  expect(await bandText(pane)).toContain('Prompts 0 · Turns 1 · Calls 1')
  await pane.unmount()
  await band.unmount()
})

test('the pane pages through every context reading', async ($, on) => {
  engine(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await startSession($, on)
  for (let n = 1; n <= 40; n += 1) {
    await $.session.measure({ context: { window: 200_000, percent: n, tokens: n * 2000 }, rateLimits: [] } as never)
  }
  const pane = await $.ui.mount({
    plugin: 'the-index',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'the-index-detail',
    props: { title: 'Details', isFocused: false, bodyColumns: 72, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  await pane.post({ press: true }, { in: 'detail-tab-context' })
  await pane.post({ press: true }, { in: 'detail-head-Context Readings' })
  expect(await bandText(pane)).not.toContain('Newer readings')
  await pane.post({ press: true }, { in: 'detail-page-1' })
  const older = await bandText(pane)
  expect(older).toContain('Readings 1 to ')
  expect(older).toContain('Newer readings')
  await pane.post({ press: true }, { in: 'detail-page-0' })
  expect(await bandText(pane)).toContain('Older readings')
  await pane.unmount()
})
