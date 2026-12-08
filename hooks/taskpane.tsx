import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput, UiMessageArgument, UiMessageResult } from 'claude-code'

import type { IndexTask, IndexTaskCard, IndexTaskTab } from '../types'
import type { Config } from './lib/format'
import { isRecord } from './lib/git'
import { same } from './lib/serial'
import { parseTask } from './lib/tasks'
import {
  TASKS_PANE,
  TASK_CARD_ELEMENT,
  TASK_TABS,
  TASK_TAB_ELEMENT,
  blockedIds,
  buildCards,
  cardHeadParts,
  cutLine,
  filterCards,
  groupSwarm,
  isCompleted,
  labelSwarm,
  splitTabs,
  staleLists,
  taskMark,
  type TaskListInput,
  type TaskSessionInput,
} from './lib/taskpane'
import { configDir, listNames, readJson, removeFolder } from './host'

// The validator reads an atom only in the file that declares it, so each file declares the atoms it uses.
const taskPaneOpen = atom({ plugin: 'the-index', key: 'taskPaneOpen' } as const, false)
const taskPaneTab = atom({ plugin: 'the-index', key: 'taskPaneTab' } as const, 'active')
const taskPaneExpanded = atom({ plugin: 'the-index', key: 'taskPaneExpanded' } as const, [])
const taskPaneQuery = atom({ plugin: 'the-index', key: 'taskPaneQuery' } as const, '')
const taskCards = atom({ plugin: 'the-index', key: 'taskCards' } as const, [])
const swarm = atom({ plugin: 'the-index', key: 'swarm' } as const, null)

const PANE_COLUMNS = 64
const PANE_ROWS = 24
const PANE_PADDING = 2
const MIN_WIDTH = 20
const FOLDER_NAME = /^[A-Za-z0-9][\w.-]*$/

type ListRead = { lists: TaskListInput[]; unparsed: Set<string> }
type FileEntry = { mtimeMs: number; size: number; task: IndexTask | null }

const fileCache = new Map<string, FileEntry>()

async function entriesOf($: EngineInterface, dir: string) {
  try {
    return await $.fs.list(dir)
  } catch {
    return []
  }
}

async function readLists($: EngineInterface, dir: string): Promise<ListRead> {
  const root = `${dir}/tasks`
  const folders = (await entriesOf($, root)).filter(entry => entry.kind === 'dir')
  const seen = new Set<string>()
  const unparsed = new Set<string>()
  const lists = await Promise.all(
    folders.map(async folder => {
      const files = (await entriesOf($, `${root}/${folder.name}`)).filter(entry => entry.name.endsWith('.json'))
      const tasks: IndexTask[] = []
      let mtimeMs = 0
      for (const file of files) {
        const key = `${folder.name}/${file.name}`
        seen.add(key)
        mtimeMs = Math.max(mtimeMs, file.mtimeMs)
        let cached = fileCache.get(key)
        if (cached?.mtimeMs !== file.mtimeMs || cached.size !== file.size) {
          let task: IndexTask | null = null
          try {
            task = parseTask(await $.fs.read(`${root}/${key}`))
          } catch {
            task = null
          }
          cached = { mtimeMs: file.mtimeMs, size: file.size, task }
          fileCache.set(key, cached)
        }
        if (cached.task) tasks.push(cached.task)
        else unparsed.add(folder.name)
      }
      return { listId: folder.name, tasks, mtimeMs }
    }),
  )
  for (const key of fileCache.keys()) if (!seen.has(key)) fileCache.delete(key)
  return { lists, unparsed }
}

async function readSessions($: EngineInterface, dir: string): Promise<TaskSessionInput[]> {
  const names = (await listNames($, `${dir}/sessions`)).filter(name => name.endsWith('.json'))
  const found = await Promise.all(
    names.map(async (name): Promise<TaskSessionInput | null> => {
      const entry = await readJson($, `${dir}/sessions/${name}`)
      if (!isRecord(entry) || typeof entry['sessionId'] !== 'string') return null
      return { sessionId: entry['sessionId'], name: typeof entry['name'] === 'string' ? entry['name'] : '', ...(typeof entry['status'] === 'string' ? { status: entry['status'] } : {}) }
    }),
  )
  return found.filter((s): s is TaskSessionInput => s !== null)
}

async function loadCards($: EngineInterface): Promise<void> {
  const dir = await configDir($)
  const [{ lists }, sessions] = await Promise.all([readLists($, dir), readSessions($, dir)])
  const next = buildCards(lists, sessions)
  if (!same(next, await read($, taskCards))) await update($, taskCards, () => next)
}

export async function refreshTaskPane($: EngineInterface): Promise<void> {
  if (await read($, taskPaneOpen)) await loadCards($)
}

export async function openTaskPane($: EngineInterface, listId: string): Promise<void> {
  const wasOpen = await read($, taskPaneOpen)
  await update($, taskPaneQuery, () => '')
  await update($, taskPaneExpanded, prev => (prev.includes(listId) ? prev : [...prev, listId]))
  await loadCards($)
  const card = (await read($, taskCards)).find(c => c.listId === listId)
  await update($, taskPaneTab, () => (card && isCompleted(card) ? 'completed' : 'active'))
  if (wasOpen) return
  await update($, taskPaneOpen, () => true)
  const opened = await $.ui.open({ id: TASKS_PANE, title: 'Task List', columns: PANE_COLUMNS, rows: PANE_ROWS })
  if (!opened.isPlaced) {
    await update($, taskPaneOpen, () => false)
    await $.ui.close({ id: TASKS_PANE })
    $.ui.toast(`Could not open the task list pane: ${opened.reason}`)
  }
}

export async function taskPaneClosed($: EngineInterface): Promise<void> {
  if (await read($, taskPaneOpen)) await update($, taskPaneOpen, () => false)
}

export async function setTaskQuery($: EngineInterface, value: string): Promise<void> {
  await update($, taskPaneQuery, () => value)
}

export async function onTaskPaneMessage($: EngineInterface, e: UiMessageArgument): Promise<UiMessageResult> {
  if (!isRecord(e.data) || e.data['press'] !== true) return {}
  if (e.element.startsWith(TASK_TAB_ELEMENT)) {
    const tab = TASK_TABS.find(t => t.id === e.element.slice(TASK_TAB_ELEMENT.length))
    if (tab) await update($, taskPaneTab, () => tab.id)
  } else if (e.element.startsWith(TASK_CARD_ELEMENT)) {
    const id = e.element.slice(TASK_CARD_ELEMENT.length)
    await update($, taskPaneExpanded, prev => (prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id]))
  }
  return {}
}

export async function cleanTaskLists($: EngineInterface): Promise<void> {
  const dir = await configDir($)
  const [{ lists, unparsed }, sessions, own, shared, now] = await Promise.all([
    readLists($, dir),
    readSessions($, dir),
    $.session.id(),
    $.env.get('CLAUDE_CODE_TASK_LIST_ID'),
    $.clock.now(),
  ])
  const kept = new Set([own, shared ?? '', ...sessions.map(s => s.sessionId)])
  const stale = staleLists(
    lists.filter(list => !unparsed.has(list.listId) && !kept.has(list.listId)),
    now,
  )
  for (const id of stale) {
    if (!FOLDER_NAME.test(id)) continue
    if (await removeFolder($, `${dir}/tasks/${id}`)) fileCache.clear()
  }
}

export async function renderTaskPane($: EngineInterface, e: RenderInput<'Pane'>, cfg: Config): Promise<RenderElement | null> {
  const table = $.ui.resolve(e)
  const Client = 'Client' in table ? table.Client : undefined
  if (!Client) return null
  const { Box, Text } = table
  const Input = 'Input' in table ? table.Input : undefined
  const [tab, expanded, query, stored, swarmStatus] = await Promise.all([
    read($, taskPaneTab),
    read($, taskPaneExpanded),
    read($, taskPaneQuery),
    read($, taskCards),
    read($, swarm),
  ])
  const cards = labelSwarm(stored, swarmStatus?.agents ?? [])
  const width = Math.max(MIN_WIDTH, e.props.bodyColumns) - PANE_PADDING
  const tabs = splitTabs(filterCards(cards, query))
  const shown = groupSwarm(tabs[tab])
  const whole = new Map(cards.map(card => [card.listId, card]))
  const labelOf = (id: IndexTaskTab) => `${TASK_TABS.find(t => t.id === id)?.label ?? id} (${tabs[id].length})`
  const mark = { completed: cfg.colors.icons, in_progress: cfg.colors.session, pending: cfg.colors.model } as const

  const drawCard = (card: IndexTaskCard) => {
    const isExpanded = expanded.includes(card.listId)
    const tone = card.live ? cfg.colors.model : cfg.colors.icons
    const parts = cardHeadParts(card, isExpanded, width).map(part => ({
      text: part.text,
      color: part.kind === 'name' ? tone : part.kind === 'count' ? cfg.colors.calls : cfg.colors.session,
      ...(part.kind === 'name' ? { bold: true } : {}),
    }))
    const blocked = blockedIds(whole.get(card.listId) ?? card)
    return (
      <Box key={`card-${card.listId}`} flexDirection="column">
        <Client key={`${TASK_CARD_ELEMENT}${card.listId}`} module="./clients/chip.tsx" props={{ text: '', color: tone, parts }} />
        {isExpanded
          ? card.groups.map(group => (
              <Box key={`group-${card.listId}-${group.owner}`} flexDirection="column">
                <Text color={cfg.colors.model} bold>
                  {cutLine(`  ${group.owner}  ● ${group.inProgress} ○ ${group.open}`, width)}
                </Text>
                {group.tasks.map(task => (
                  <Text key={`task-${card.listId}-${task.id}`} color={mark[task.status]}>
                    {cutLine(`    ${taskMark(task, blocked)} ${task.subject}`, width)}
                  </Text>
                ))}
              </Box>
            ))
          : null}
      </Box>
    )
  }

  const empty = query.trim() === '' ? `No ${tab} task lists.` : `No ${tab} task list matches "${query.trim()}".`
  return (
    <Box flexDirection="column" paddingX={1}>
      <Box flexDirection="row" gap={1}>
        {TASK_TABS.map(t => (
          <Client key={`${TASK_TAB_ELEMENT}${t.id}`} module="./clients/chip.tsx" props={{ text: ` ${labelOf(t.id)} `, color: cfg.colors.model, isActive: t.id === tab }} />
        ))}
      </Box>
      {Input ? (
        <Input
          key="task-query"
          label="search: "
          placeholder="agent, subagent or task"
          submitLabel="search"
          value={query}
          onInput={value => void setTaskQuery($, value)}
          onSubmit={value => void setTaskQuery($, value)}
        />
      ) : null}
      <Text> </Text>
      {tabs[tab].length === 0 ? <Text color={cfg.colors.icons}>{empty}</Text> : shown.plain.map(drawCard)}
      {shown.runs.map(run => (
        <Box key={`run-${run.runId}`} flexDirection="column">
          <Text color={cfg.colors.icons} bold>
            {cutLine(`⌬ Swarm run ${run.runId}`, width)}
          </Text>
          {run.cards.map(drawCard)}
        </Box>
      ))}
    </Box>
  )
}
