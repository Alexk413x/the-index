import { expect, mock, test, type MockClock, type TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

const START = 1_800_000_000_000
const DAY = 86_400_000
const CONFIG = '/nobody/.claude'

function json(over: Record<string, unknown>): string {
  return JSON.stringify({ description: '', blocks: [], blockedBy: [], ...over })
}

type Harness = { clock: MockClock; files: Map<string, string>; mtimes: Map<string, number>; runs: (readonly string[])[]; writes: string[]; opened: string[] }

function harness(on: On): Harness {
  const fake: Harness = { clock: mock.clock(on, { now: START }), files: new Map(), mtimes: new Map(), runs: [], writes: [], opened: [] }
  const slash = (e: unknown) => String((e as { path?: string }).path).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('ui.open', (_$, e) => {
    fake.opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('session.usage', () => ({ value: { startedAt: START, context: { window: 200_000, percent: 12, tokens: 24_000 }, rateLimits: [], cost: { usd: 0.25 } } as never }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('settings.read', () => ({ value: {} }))
  on('session.start', () => ({ cwd: '/work/app' }))
  on('command.register', () => ({ value: {} }) as never)
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.root', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 'abc' }))
  on('session.version', () => ({ value: { version: '2.1.288' } }) as never)
  on('session.measure', () => ({ changed: [] }))
  on('classic.UserPromptSubmit', () => ({}))
  on('process.run', (_$, e) => {
    fake.runs.push((e as { argv: readonly string[] }).argv)
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  mock.env(on, { USERPROFILE: '/nobody' })
  on('fs.list', (_$, e) => {
    const dir = slash(e)
    const children = new Map<string, boolean>()
    for (const path of fake.files.keys()) {
      if (!path.startsWith(`${dir}/`)) continue
      const rest = path.slice(dir.length + 1)
      const name = rest.split('/')[0] ?? ''
      children.set(name, rest.includes('/') || children.get(name) === true)
    }
    return {
      value: [...children].map(([name, isDir]) => ({
        name,
        kind: isDir ? 'dir' : 'file',
        size: fake.files.get(`${dir}/${name}`)?.length ?? 0,
        mtimeMs: fake.mtimes.get(`${dir}/${name}`) ?? START,
        isLink: false,
      })),
    } as never
  })
  on('fs.stat', (_$, e) => {
    throw new Error(`ENOENT ${slash(e)}`)
  })
  on('fs.read', (_$, e) => {
    const path = slash(e)
    const text = fake.files.get(path)
    if (text === undefined) throw new Error(`ENOENT ${path}`)
    return { value: text }
  })
  on('fs.write', (_$, e) => {
    fake.writes.push(slash(e))
    return { value: undefined } as never
  })
  return fake
}

function seed(state: Harness): void {
  state.files.set(`${CONFIG}/sessions/1.json`, JSON.stringify({ sessionId: 'abc', name: 'main', cwd: '/work/app', status: 'busy', pid: 1 }))
  state.files.set(`${CONFIG}/tasks/abc/1.json`, json({ id: '1', subject: 'Wire the pane', activeForm: 'Wiring the pane', status: 'in_progress' }))
  state.files.set(`${CONFIG}/tasks/abc/2.json`, json({ id: '2', subject: 'Test the pane', status: 'pending', blockedBy: ['1'], owner: 'explore-1' }))
  state.files.set(`${CONFIG}/tasks/abc/3.json`, json({ id: '3', subject: 'Write the docs', status: 'completed' }))
  state.files.set(`${CONFIG}/tasks/finished/1.json`, json({ id: '1', subject: 'Ship it', status: 'completed' }))
}

type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown[] } | string

function visible(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (Array.isArray(node)) return node.flatMap(visible)
  const n = node as Exclude<Drawn, string> | null
  if (!n || typeof n !== 'object') return []
  if (n.type === 'Client') return [String((n.props?.['props'] as { text?: string; parts?: { text: string }[] } | undefined)?.parts?.map(p => p.text).join('') ?? (n.props?.['props'] as { text?: string } | undefined)?.text ?? '')]
  const own = n.type === 'Text' ? [(n.children ?? []).flatMap(visible).join('')] : (n.children ?? []).flatMap(visible)
  return own
}

async function lines(mounted: { drawn: () => Promise<unknown> }): Promise<string[]> {
  return visible(await mounted.drawn())
}

const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 200, scroll: { offset: 0, bodyRows: 10 }, view: {} } as const
const PANE = { title: 'Task List', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } as const

async function openFromBand($: Parameters<TestBody>[0]): Promise<void> {
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true } as never)
  const band = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  await band.post({ press: true }, { in: 'session-chip' })
  const rowProps = (await band.find({ key: 'session-row' }))?.props['props'] as { gap: number; lines: { text: string; pick?: string; tight?: boolean; pad?: number }[][] } | undefined
  const rows = rowProps?.lines ?? []
  const y = rows.findIndex(line => line.some(item => item.pick === 'tasks:open'))
  expect(y).toBeGreaterThanOrEqual(0)
  const line = rows[y] ?? []
  const index = line.findIndex(item => item.pick === 'tasks:open')
  const x = line.slice(0, index + 1).reduce((sum, item, i) => sum + (i > 0 && !item.tight ? (rowProps?.gap ?? 0) : 0) + (i < index ? item.text.length + (item.pad ?? 0) : 0), 0)
  await band.pointer({ type: 'up', x, y, button: 'left', in: 'session-row' })
  await band.unmount()
}

test('Open Task List opens the pane on the Active tab with the session card expanded', async ($, on) => {
  const state = harness(on)
  seed(state)
  await openFromBand($)
  expect(state.opened).toEqual(['the-index-tasks'])

  const pane = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'Pane', requestId: 'the-index-tasks', props: PANE })
  const active = await lines(pane)
  expect(active).toContain(' Active (1) ')
  expect(active).toContain(' Completed (1) ')
  expect(active).toContain('▾ main  ● 1 ○ 1  Wiring the pane')
  expect(active).toContain('  main  ● 1 ○ 0')
  expect(active).toContain('    ● Wire the pane')
  expect(active).toContain('    ✓ Write the docs')
  expect(active).toContain('  explore-1  ● 0 ○ 1')
  expect(active).toContain('    ⊘ Test the pane')
  expect(active.join('\n')).not.toContain('finished')
  const input = await pane.find({ key: 'task-query' })
  expect(input).toBeDefined()

  await pane.input({ key: 'task-query', text: 'Added' })
  const searched = await lines(pane)
  expect(searched).toContain(' Active (0) ')
  await pane.input({ key: 'task-query', text: 'pane' })
  expect(await lines(pane)).toContain(' Active (1) ')
  await pane.input({ key: 'task-query', text: '' })

  await pane.post({ press: true }, { in: 'task-card-abc' })
  const folded = await lines(pane)
  expect(folded).toContain('▸ main  ● 1 ○ 1  Wiring the pane')
  expect(folded).not.toContain('    ● Wire the pane')

  await pane.post({ press: true }, { in: 'task-tab-completed' })
  const completed = await lines(pane)
  expect(completed).toContain('▸ finished  ● 0 ○ 0  no task in progress')
  expect(completed.join('\n')).not.toContain('▸ main')
  await pane.unmount()
})

test('the pane follows the task folder while it is open', async ($, on) => {
  const state = harness(on)
  seed(state)
  await openFromBand($)
  const pane = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'Pane', requestId: 'the-index-tasks', props: PANE })
  state.files.set(`${CONFIG}/tasks/abc/4.json`, json({ id: '4', subject: 'Added later', status: 'pending' }))
  await state.clock.advance(5_100)
  expect(await lines(pane)).toContain('    ○ Added later')
  await pane.unmount()
})

test('once an hour the pane deletes only all-completed lists older than 30 days', async ($, on) => {
  const state = harness(on)
  seed(state)
  state.files.set(`${CONFIG}/tasks/old-done/1.json`, json({ id: '1', subject: 'Old', status: 'completed' }))
  state.mtimes.set(`${CONFIG}/tasks/old-done/1.json`, START - 40 * DAY)
  state.files.set(`${CONFIG}/tasks/old-open/1.json`, json({ id: '1', subject: 'Old', status: 'pending' }))
  state.mtimes.set(`${CONFIG}/tasks/old-open/1.json`, START - 400 * DAY)
  state.files.set(`${CONFIG}/tasks/recent/1.json`, json({ id: '1', subject: 'Recent', status: 'completed' }))
  state.mtimes.set(`${CONFIG}/tasks/recent/1.json`, START - 29 * DAY)
  state.files.set(`${CONFIG}/tasks/broken/1.json`, json({ id: '1', subject: 'Old', status: 'completed' }))
  state.files.set(`${CONFIG}/tasks/broken/2.json`, '{')
  state.mtimes.set(`${CONFIG}/tasks/broken/1.json`, START - 90 * DAY)
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true } as never)
  await state.clock.advance(3_599_000)
  expect(state.runs.filter(argv => argv[0] === 'rm')).toEqual([])
  await state.clock.advance(2_000)
  expect(state.runs.filter(argv => argv[0] === 'rm')).toEqual([['rm', '-rf', '--', `${CONFIG}/tasks/old-done`]])
  expect(state.writes).toEqual([])
})

test('swarm lists sit under one run heading after the normal lists, and search finds a role', async ($, on) => {
  const state = harness(on)
  seed(state)
  const status = {
    running: true,
    repo: '/work/app',
    tasks: { open: 2, done: 0 },
    agents: [
      { session_id: 'sw-coder', name: 'coder-a', role: 'coder', run_id: 3, ended: false },
      { session_id: 'sw-lead', name: 'lead-x', role: 'lead', run_id: 3, ended: false },
    ],
  }
  on('tool.list', () => ({ value: [{ name: 'mcp__sentinel-swarm__swarm_status' }] }) as never)
  on('tool.call', () => ({ result: JSON.stringify(status) }) as never)
  state.files.set(`${CONFIG}/tasks/sw-coder/1.json`, json({ id: '1', subject: 'Write parser', status: 'in_progress' }))
  state.files.set(`${CONFIG}/tasks/sw-lead/1.json`, json({ id: '1', subject: 'Review parser', status: 'pending' }))
  await openFromBand($)
  const pane = await $.ui.mount({ plugin: 'the-index', surface: 'terminal', component: 'Pane', requestId: 'the-index-tasks', props: PANE })

  const drawn = await lines(pane)
  const heading = drawn.indexOf('⌬ Swarm run 3')
  expect(heading).toBeGreaterThan(-1)
  expect(drawn.filter(line => line === '⌬ Swarm run 3')).toHaveLength(1)
  const main = drawn.findIndex(line => line.startsWith('▾ main'))
  const coder = drawn.findIndex(line => line.startsWith('▸ coder coder-a'))
  const lead = drawn.findIndex(line => line.startsWith('▸ lead lead-x'))
  expect(main).toBeGreaterThan(-1)
  expect(main).toBeLessThan(heading)
  expect(heading).toBeLessThan(coder)
  expect(coder).toBeLessThan(lead)

  await pane.input({ key: 'task-query', text: 'lead' })
  const found = await lines(pane)
  expect(found).toContain('⌬ Swarm run 3')
  expect(found.some(line => line.startsWith('▸ lead lead-x'))).toBe(true)
  expect(found.some(line => line.startsWith('▸ coder coder-a'))).toBe(false)
  expect(found.some(line => line.startsWith('▾ main'))).toBe(false)
  await pane.unmount()
})
