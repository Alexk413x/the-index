import type { IndexTask, IndexTaskSummary } from '../../types'
import { isRecord, parseJson } from './git'

const STATUSES: readonly IndexTask['status'][] = ['pending', 'in_progress', 'completed']

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

export function parseTask(source: string): IndexTask | null {
  const data = parseJson(source)
  if (!isRecord(data)) return null
  const id = typeof data['id'] === 'number' ? String(data['id']) : text(data['id'])
  const subject = text(data['subject'])
  const status = STATUSES.find(s => s === data['status'])
  if (!id || !subject || !status) return null
  const blockedBy = Array.isArray(data['blockedBy']) ? data['blockedBy'].filter((b): b is string => typeof b === 'string') : []
  return { id, subject, activeForm: text(data['activeForm']), status, owner: text(data['owner']), blockedBy }
}

export function idOrder(a: IndexTask, b: IndexTask): number {
  const x = Number(a.id)
  const y = Number(b.id)
  if (Number.isNaN(x) || Number.isNaN(y)) return a.id.localeCompare(b.id)
  return x - y
}

export function summarizeTasks(tasks: readonly IndexTask[]): IndexTaskSummary {
  const sorted = [...tasks].sort(idOrder)
  const count = (status: IndexTask['status']) => sorted.filter(t => t.status === status).length
  return {
    open: count('pending'),
    inProgress: count('in_progress'),
    active: sorted.find(t => t.status === 'in_progress') ?? null,
    done: count('completed'),
    total: sorted.length,
  }
}

export function taskLine(task: IndexTask | null): string {
  return task?.activeForm ?? task?.subject ?? 'no task in progress'
}
