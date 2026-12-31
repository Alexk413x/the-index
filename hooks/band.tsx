import { atom, read } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { IndexAgentStep, IndexPanel } from '../types'
import { EMPTY_TOTALS, MAIN, buildLines, cacheLeftMs, gitLinks, tint, type Config, type Seg, type ViewedAgent } from './lib/format'
import { PANELS, ROW_GAP, currentChoices, knownModels, mainStep, ROW_PROPS_MAX, panelLines, rowOrder, rowsThatFit } from './lib/panels'
import { deviceTotal } from './lib/git'
import { isLocalModel, sessionCostOf } from './lib/local'
import { agentColorKey } from './lib/agents'

// The validator reads an atom only in the file that declares it, so each file declares the atoms it uses.
const agents = atom({ plugin: 'the-index', key: 'agents' } as const, {})
const turn = atom({ plugin: 'the-index', key: 'turn' } as const, null)
const totals = atom({ plugin: 'the-index', key: 'totals' } as const, EMPTY_TOTALS)
const usage = atom({ plugin: 'the-index', key: 'usage' } as const, null)
const git = atom({ plugin: 'the-index', key: 'git' } as const, null)
const host = atom({ plugin: 'the-index', key: 'host' } as const, null)
const tick = atom({ plugin: 'the-index', key: 'tick' } as const, 0)
const clients = atom({ plugin: 'the-index', key: 'clients' } as const, {})
const agentEfforts = atom({ plugin: 'the-index', key: 'agentEfforts' } as const, {})
const agentModels = atom({ plugin: 'the-index', key: 'agentModels' } as const, {})
const seenModels = atom({ plugin: 'the-index', key: 'seenModels' } as const, {})
const pinned = atom({ plugin: 'the-index', key: 'pinned' } as const, [])
const slots = atom({ plugin: 'the-index', key: 'slots' } as const, [])
const hover = atom({ plugin: 'the-index', key: 'hover' } as const, null)
const harnesses = atom({ plugin: 'the-index', key: 'harnesses' } as const, null)
const ultracode = atom({ plugin: 'the-index', key: 'ultracode' } as const, false)
const agentColors = atom({ plugin: 'the-index', key: 'agentColors' } as const, {})
const usageSummary = atom({ plugin: 'the-index', key: 'usageSummary' } as const, null)
const contextLog = atom({ plugin: 'the-index', key: 'contextLog' } as const, [])
const contextLimit = atom({ plugin: 'the-index', key: 'contextLimit' } as const, null)
const contextSeries = atom({ plugin: 'the-index', key: 'contextSeries' } as const, null)
const baseCommits = atom({ plugin: 'the-index', key: 'baseCommits' } as const, [])
const branchCommits = atom({ plugin: 'the-index', key: 'branchCommits' } as const, [])
const mergedPrs = atom({ plugin: 'the-index', key: 'mergedPrs' } as const, [])
const turnHistory = atom({ plugin: 'the-index', key: 'turnHistory' } as const, [])
const turnWeek = atom({ plugin: 'the-index', key: 'turnWeek' } as const, null)
const basePrs = atom({ plugin: 'the-index', key: 'basePrs' } as const, [])
const worktrees = atom({ plugin: 'the-index', key: 'worktrees' } as const, [])
const deviceRepos = atom({ plugin: 'the-index', key: 'deviceRepos' } as const, [])
const tasks = atom({ plugin: 'the-index', key: 'tasks' } as const, null)
const local = atom({ plugin: 'the-index', key: 'local' } as const, null)

const PIN_ON = '■'
const PIN_OFF = '□'
const PIN_SPACE = ' '
const CARD_PANELS: readonly IndexPanel[] = ['calls', 'callLines', 'totals', 'totalLines']

type OpenRow = {
  panel: IndexPanel
  rows: ReturnType<typeof panelLines>
  rowProps: { lines: ReturnType<typeof panelLines>; gap: number; target: string }
  size: number
}

// A draw that throws leaves the engine's own drawing in place of the band, so a failed read costs one draw.
export async function renderBand($: EngineInterface, e: RenderInput<'AbovePrompt'>, cfg: Config): Promise<RenderElement | null> {
  try {
    return await drawBand($, e, cfg)
  } catch (error) {
    $.ui.log(`the-index: the band did not draw: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
    return null
  }
}

async function drawBand($: EngineInterface, e: RenderInput<'AbovePrompt'>, cfg: Config): Promise<RenderElement | null> {
  // A collapsed band is off screen, so it reads no state and no write redraws it.
  if (e.props.hasSurvey || e.props.isCollapsed) return null
  const table = $.ui.resolve(e)
  const Client = 'Client' in table ? table.Client : undefined
  if (!Client) return null
  const { Box, Text } = table

  const [agentSteps, liveTurn, sums, measured, repo, hostInfo, , remotes, efforts, models, seen, pinnedList, slotOrder, hovering, harnessList, ultracodeOn, colorOf, limit, commits, branchLog, merged, prs, trees, device, series, taskList, server] =
    await Promise.all([
      read($, agents),
      read($, turn),
      read($, totals),
      read($, usage),
      read($, git),
      read($, host),
      read($, tick),
      read($, clients),
      read($, agentEfforts),
      read($, agentModels),
      read($, seenModels),
      read($, pinned),
      read($, slots),
      read($, hover),
      read($, harnesses),
      read($, ultracode),
      read($, agentColors),
      read($, contextLimit),
      read($, baseCommits),
      read($, branchCommits),
      read($, mergedPrs),
      read($, basePrs),
      read($, worktrees),
      read($, deviceRepos),
      read($, contextSeries),
      read($, tasks),
      read($, local),
    ])
  // The logs and histories are large, and a draw re-runs when state it read changes, so a closed row's data is not read.
  const isOpen = (panel: IndexPanel) => pinnedList.includes(panel) || hovering?.panel === panel
  const cardsOpen = CARD_PANELS.some(isOpen)
  const [summary, contextPoints, history, week] = await Promise.all([
    isOpen('usage') ? read($, usageSummary) : null,
    isOpen('context') ? read($, contextLog) : [],
    cardsOpen ? read($, turnHistory) : [],
    cardsOpen ? read($, turnWeek) : null,
  ])
  const [now, liveModel, settings] = await Promise.all([$.clock.now(), $.session.model(), $.settings.read()])
  const steps: Readonly<Record<string, IndexAgentStep>> = { ...agentSteps, [MAIN]: mainStep(liveModel, agentSteps[MAIN], settings) }
  const onLocal = server && isLocalModel(steps[MAIN]?.model) ? server : null

  let viewed: ViewedAgent | undefined
  const agentId = e.props.view.agentId
  if (agentId !== undefined && cfg.show.agent_view) {
    const info = (await $.agent.list().catch(() => [])).find(a => a.id === agentId)
    const label = info?.name ?? info?.description ?? ''
    viewed = {
      id: agentId,
      type: info?.type ?? 'agent',
      status: info?.status ?? 'unknown',
      label: label.length > 40 ? `${label.slice(0, 39)}…` : label,
    }
  }

  const agentColor = colorOf[viewed?.type ?? ''] ?? colorOf[hostInfo?.agent ?? '']
  const look = tint(cfg, agentColorKey(agentColor))
  const attached = Object.keys(remotes).length
  const lines = buildLines(
    {
      now,
      agents: steps,
      turn: liveTurn,
      totals: sums,
      usage: measured,
      git: repo,
      host: hostInfo,
      clients: attached,
      agentEfforts: efforts,
      agentModels: models,
      worktrees: deviceTotal(device),
      tasks: taskList,
      local: onLocal,
    },
    look,
    viewed,
  )
  if (lines.length === 0) return null

  const target = viewed?.id ?? MAIN
  const view = {
    cfg: look,
    choices: currentChoices(target, steps[target], { model: models[target], effort: efforts[target] }, settings),
    harnesses: harnessList,
    modelIds: knownModels(seen, liveModel, settings),
    ultracode: ultracodeOn,
    contextTokens: measured?.contextTokens ?? null,
    host: hostInfo,
    tasks: taskList,
    agentColor,
    startedAt: measured?.startedAt ?? null,
    attached,
    turn: liveTurn,
    sessionCostUsd: sessionCostOf(sums, measured?.costUsd, !!onLocal),
    local: !!onLocal,
    usage: summary,
    limits: measured,
    contextLog: contextPoints,
    contextLimit: limit,
    contextSeries: series,
    baseCommits: commits,
    baseRef: repo?.prBaseRef ?? '',
    branchCommits: branchLog,
    uncommitted:
      repo && repo.linesAdded + repo.linesRemoved + repo.filesAdded + repo.filesModified + repo.filesDeleted > 0
        ? { added: repo.linesAdded, removed: repo.linesRemoved, filesAdded: repo.filesAdded, filesModified: repo.filesModified, filesDeleted: repo.filesDeleted }
        : null,
    mergedPrs: merged,
    turnHistory: history,
    turnWeek: week,
    links: gitLinks(repo),
    basePrs: prs,
    worktrees: trees.map(t => (t.current ? { ...t, git: repo } : t)),
    deviceRepos: device,
    cacheLeftMs: cfg.show.cache && !onLocal ? cacheLeftMs(sums, cfg, now) : null,
    now,
  }
  const isPinned = (panel: IndexPanel) => pinnedList.includes(panel)

  const panelBlock = ({ panel, rows, rowProps, size }: OpenRow, fits: boolean) => {
    const isPinnedRow = isPinned(panel)
    const hidden = size > ROW_PROPS_MAX ? `${panel} row is too large to draw` : `${panel} row is hidden: close another row to see it`
    if (!fits) $.ui.log(`the-index: ${hidden}`, { to: 'debug' })
    return (
      <Box key={`${panel}-block`} flexDirection="row" gap={1}>
        <Box flexDirection="column">
          <Client
            key={`${panel}-pin`}
            module="./clients/chip.tsx"
            props={{ text: isPinnedRow ? PIN_ON : PIN_OFF, color: look.colors.model, isActive: isPinnedRow }}
          />
          {rows.slice(1).map((_, i) => (
            <Text key={`${panel}-pin-space${i}`}>{PIN_SPACE}</Text>
          ))}
        </Box>
        {fits ? (
          <Client key={`${panel}-row`} module="./clients/row.tsx" props={rowProps} />
        ) : (
          <Text color={look.colors.warn}>{hidden}</Text>
        )}
      </Box>
    )
  }

  const shown = PANELS.filter(p => lines.flat(2).some(s => s.menu === p))
  const open: OpenRow[] = rowOrder(slotOrder, pinnedList, hovering?.panel ?? null, shown).flatMap(panel => {
    const rows = panelLines(panel, view)
    if (rows.length === 0) return []
    const rowProps = { lines: rows, gap: ROW_GAP, target }
    return [{ panel, rows, rowProps, size: JSON.stringify(rowProps).length }]
  })
  const fitting = rowsThatFit(open, hovering?.panel ?? null)
  const panelArea = open.map(row => panelBlock(row, fitting.has(row.panel)))
  const rule = (key: string) => (
    <Box key={key} width="100%" overflow="hidden">
      <Text color={look.colors.rules} wrap="truncate">
        {'─'.repeat(Math.max(1, e.props.bodyColumns))}
      </Text>
    </Box>
  )
  const sep: Seg = { text: ' | ', color: look.colors.icons }

  const bandLines = lines.map((line, index) => {
    const segs: Seg[] = []
    line.forEach((part, i) => {
      if (i > 0) segs.push(sep)
      segs.push(...part)
    })
    const runs: Seg[][] = []
    for (const s of segs) {
      const last = runs[runs.length - 1]
      const head = last?.[0]
      const joins = s.menu ? head?.menu === s.menu : !head?.menu
      if (last && joins) last.push(s)
      else runs.push([s])
    }
    return (
      <Box key={`line${index}`} flexDirection="row" flexWrap="wrap">
        {runs.map(run => {
          const first = run[0]
          if (!first) return null
          const panel = PANELS.find(p => p === first.menu)
          if (panel === 'harness' && !harnessList) return <Text color={first.color}>{first.text}</Text>
          if (panel) {
            return (
              <Client
                key={`${panel}-chip`}
                module="./clients/chip.tsx"
                props={{
                  text: run.map(s => s.text).join(''),
                  color: first.color,
                  isActive: isPinned(panel),
                  ...(run.length > 1 ? { parts: run.map(s => ({ text: s.text, color: s.color })) } : {}),
                }}
              />
            )
          }
          if (first.menu === 'project') {
            return (
              <Client
                key={`${first.menu}-chip`}
                module="./clients/chip.tsx"
                props={{
                  text: run.map(s => s.text).join(''),
                  color: first.color,
                  ...(run.length > 1 ? { parts: run.map(s => ({ text: s.text, color: s.color })) } : {}),
                }}
              />
            )
          }
          return run.map(s => <Text color={s.color}>{s.text}</Text>)
        })}
      </Box>
    )
  })
  const rows = panelArea.length > 0 ? [rule('rule-top'), ...panelArea, rule('rule-bottom')] : []
  // The desktop app grows the band downward, so rows opened above the lines would push the
  // hovered name away from the pointer; there they open below the lines instead.
  return e.surface === 'desktop' ? (
    <Box flexDirection="column">
      {bandLines}
      {rows}
    </Box>
  ) : (
    <Box flexDirection="column">
      {rows.length ? rows : <Text key="top-gap"> </Text>}
      {bandLines}
    </Box>
  )
}
