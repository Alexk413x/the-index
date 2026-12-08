import type { IndexSwarmAgent, IndexTask, IndexTaskCard, IndexTaskTab } from '../../types'
import { idOrder, summarizeTasks, taskLine } from './tasks'

export type TaskCard = IndexTaskCard

export type TaskListInput = { listId: string; tasks: readonly IndexTask[]; mtimeMs: number }
export type TaskSessionInput = { sessionId: string; name: string; status?: string }

export const TASKS_PANE = 'the-index-tasks'
export const TASK_TAB_ELEMENT = 'task-tab-'
export const TASK_CARD_ELEMENT = 'task-card-'

export const TASK_TABS: readonly { id: IndexTaskTab; label: string }[] = [
  { id: 'active', label: 'Active' },
  { id: 'completed', label: 'Completed' },
]

const DAY_MS = 86_400_000
const SHORT_ID = 8

export function isTaskElement(element: string): boolean {
  return element.startsWith(TASK_TAB_ELEMENT) || element.startsWith(TASK_CARD_ELEMENT)
}

function cardOf(list: TaskListInput, session: TaskSessionInput | undefined): TaskCard {
  const name = session ? session.name || list.listId.slice(0, SHORT_ID) : list.listId
  const sorted = [...list.tasks].sort(idOrder)
  const summary = summarizeTasks(sorted)
  const own: IndexTask[] = []
  const others = new Map<string, IndexTask[]>()
  for (const task of sorted) {
    if (task.owner === null || task.owner === name) own.push(task)
    else others.set(task.owner, [...(others.get(task.owner) ?? []), task])
  }
  const group = (owner: string, tasks: IndexTask[]) => ({
    owner,
    tasks,
    open: tasks.filter(t => t.status === 'pending').length,
    inProgress: tasks.filter(t => t.status === 'in_progress').length,
  })
  return {
    listId: list.listId,
    name,
    live: session !== undefined,
    open: summary.open,
    inProgress: summary.inProgress,
    done: summary.done,
    active: summary.active,
    groups: [...(own.length > 0 ? [group(name, own)] : []), ...[...others].map(([owner, tasks]) => group(owner, tasks))],
  }
}

export function buildCards(lists: readonly TaskListInput[], sessions: readonly TaskSessionInput[]): TaskCard[] {
  const byId = new Map(sessions.map(s => [s.sessionId, s]))
  return lists
    .filter(list => list.tasks.length > 0)
    .map(list => ({ card: cardOf(list, byId.get(list.listId)), mtimeMs: list.mtimeMs }))
    .sort((a, b) => Number(b.card.inProgress > 0) - Number(a.card.inProgress > 0) || b.mtimeMs - a.mtimeMs || a.card.name.localeCompare(b.card.name))
    .map(({ card }) => card)
}

export function labelSwarm(cards: readonly TaskCard[], agents: readonly IndexSwarmAgent[]): TaskCard[] {
  const byId = new Map(agents.map(agent => [agent.sessionId, agent]))
  return cards.map(card => {
    const agent = byId.get(card.listId)
    return agent ? { ...card, name: `${agent.role} ${agent.name}`, runId: agent.runId } : card
  })
}

export type CardGroups = { plain: TaskCard[]; runs: { runId: number; cards: TaskCard[] }[] }

export function groupSwarm(cards: readonly TaskCard[]): CardGroups {
  const runs = new Map<number, TaskCard[]>()
  const plain: TaskCard[] = []
  for (const card of cards) {
    if (card.runId === undefined) plain.push(card)
    else runs.set(card.runId, [...(runs.get(card.runId) ?? []), card])
  }
  return { plain, runs: [...runs].map(([runId, grouped]) => ({ runId, cards: grouped })).sort((a, b) => b.runId - a.runId) }
}

export function isCompleted(card: TaskCard): boolean {
  return card.open === 0 && card.inProgress === 0
}

export function splitTabs(cards: readonly TaskCard[]): { active: TaskCard[]; completed: TaskCard[] } {
  return { active: cards.filter(c => !isCompleted(c)), completed: cards.filter(isCompleted) }
}

export function filterCards(cards: readonly TaskCard[], query: string): TaskCard[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return [...cards]
  const has = (text: string | null) => text !== null && text.toLowerCase().includes(needle)
  const taskHas = (task: IndexTask) => has(task.subject) || has(task.activeForm)
  return cards.flatMap(card => {
    if (has(card.name)) return [card]
    const groups = card.groups.flatMap(group => {
      if (has(group.owner)) return [group]
      const tasks = group.tasks.filter(taskHas)
      return tasks.length > 0 ? [{ ...group, tasks }] : []
    })
    return groups.length > 0 ? [{ ...card, groups }] : []
  })
}

export function staleLists(lists: readonly TaskListInput[], now: number, maxAgeMs = 30 * DAY_MS): string[] {
  return lists.filter(list => list.tasks.length > 0 && list.tasks.every(t => t.status === 'completed') && now - list.mtimeMs > maxAgeMs).map(list => list.listId)
}

export function blockedIds(card: TaskCard): Set<string> {
  const all = card.groups.flatMap(g => g.tasks)
  const unfinished = new Set(all.filter(t => t.status !== 'completed').map(t => t.id))
  return new Set(all.filter(t => t.status === 'pending' && t.blockedBy.some(id => unfinished.has(id))).map(t => t.id))
}

export function taskMark(task: IndexTask, blocked: ReadonlySet<string>): string {
  if (task.status === 'completed') return '✓'
  if (task.status === 'in_progress') return '●'
  return blocked.has(task.id) ? '⊘' : '○'
}

export type HeadPart = { text: string; kind: 'name' | 'count' | 'task' }

export function cardHeadParts(card: TaskCard, isExpanded: boolean, width: number): HeadPart[] {
  const parts: HeadPart[] = [
    { text: `${isExpanded ? '▾' : '▸'} ${card.name}`, kind: 'name' },
    { text: `  ● ${card.inProgress} ○ ${card.open}  `, kind: 'count' },
    { text: taskLine(card.active), kind: 'task' },
  ]
  const total = parts.reduce((sum, p) => sum + p.text.length, 0)
  if (total <= width) return parts
  const cut: HeadPart[] = []
  let room = Math.max(1, width - 1)
  for (const part of parts) {
    if (room <= 0) break
    cut.push({ ...part, text: part.text.slice(0, room) })
    room -= part.text.length
  }
  const last = cut[cut.length - 1]
  if (last) last.text += '…'
  return cut
}

export function cutLine(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text
}
