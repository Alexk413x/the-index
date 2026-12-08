import { describe, expect, test } from 'claude-code/testing'

import type { IndexTask, IndexTaskList } from '../types'
import { EMPTY_TOTALS, buildLines, readConfig, type Snapshot } from '../hooks/lib/format'
import { MIDDLE_WIDTH, TASKS_PICK, panelLines, sectionWidth, type PanelView } from '../hooks/lib/panels'
import { parseTask, summarizeTasks, taskLine } from '../hooks/lib/tasks'

const SAMPLE =
  '{"id":"1","subject":"probe A","description":"...","activeForm":"Probing A","status":"in_progress","blocks":[],"blockedBy":["2"],"owner":"probe-agent"}'

function task(id: string, status: IndexTask['status'], over: Partial<IndexTask> = {}): IndexTask {
  return { id, subject: `task ${id}`, activeForm: null, status, owner: null, blockedBy: [], ...over }
}

function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {
    now: 1_800_000_000_000,
    agents: {},
    turn: null,
    totals: EMPTY_TOTALS,
    usage: null,
    git: null,
    host: null,
    clients: 0,
    agentEfforts: {},
    agentModels: {},
    ...over,
  }
}

function view(active: IndexTask | null): PanelView {
  const summary = { ...summarizeTasks(active ? [active] : []), active }
  return { cfg: readConfig({}), tasks: { listId: 'list', summary } } as PanelView
}

describe('parseTask', () => {
  test('returns null for malformed JSON, a missing subject or id, and an unknown status', () => {
    expect(parseTask('{')).toBeNull()
    expect(parseTask('')).toBeNull()
    expect(parseTask('{"id":"1","status":"pending"}')).toBeNull()
    expect(parseTask('{"subject":"a","status":"pending"}')).toBeNull()
    expect(parseTask('{"id":"1","subject":"a","status":"deleted"}')).toBeNull()
    expect(parseTask('[]')).toBeNull()
  })

  test('parses a task file with its owner and activeForm', () => {
    expect(parseTask(SAMPLE)).toEqual({
      id: '1',
      subject: 'probe A',
      activeForm: 'Probing A',
      status: 'in_progress',
      owner: 'probe-agent',
      blockedBy: ['2'],
    })
  })

  test('leaves the optional fields null', () => {
    expect(parseTask('{"id":"3","subject":"c","status":"pending"}')).toEqual({
      id: '3',
      subject: 'c',
      activeForm: null,
      status: 'pending',
      owner: null,
      blockedBy: [],
    })
  })
})

describe('summarizeTasks', () => {
  test('counts by status and picks the lowest numeric id in progress', () => {
    const summary = summarizeTasks([
      task('10', 'in_progress'),
      task('3', 'pending'),
      task('1', 'completed'),
      task('4', 'pending'),
      task('2', 'in_progress'),
    ])
    expect(summary.open).toBe(2)
    expect(summary.inProgress).toBe(2)
    expect(summary.done).toBe(1)
    expect(summary.total).toBe(5)
    expect(summary.active?.id).toBe('2')
  })

  test('has no active task when nothing is in progress', () => {
    expect(summarizeTasks([task('1', 'pending')]).active).toBeNull()
    expect(summarizeTasks([])).toEqual({ open: 0, inProgress: 0, active: null, done: 0, total: 0 })
  })
})

describe('taskLine', () => {
  test('prefers activeForm, then the subject, then a fixed text', () => {
    expect(taskLine(task('1', 'in_progress', { activeForm: 'Probing A' }))).toBe('Probing A')
    expect(taskLine(task('1', 'in_progress'))).toBe('task 1')
    expect(taskLine(null)).toBe('no task in progress')
  })
})

describe('the tasks row', () => {
  test('cuts a long line to the middle width with a final ellipsis and ends with the open button', () => {
    const rows = panelLines('session', view(task('1', 'in_progress', { activeForm: 'x'.repeat(200) })))
    expect(rows).toHaveLength(1)
    const [, ...rest] = rows[0] ?? []
    const button = rest[rest.length - 1]
    const middle = rest.slice(0, -1)
    expect(sectionWidth(middle)).toBe(MIDDLE_WIDTH)
    expect(middle[0]?.text).toBe('1')
    expect(middle[1]?.tight).toBe(true)
    expect(middle[1]?.text.startsWith(' x')).toBe(true)
    expect(middle[1]?.text).toHaveLength(MIDDLE_WIDTH - 1)
    expect(middle[1]?.text.endsWith('…')).toBe(true)
    expect(button?.text).toBe('Open Task List')
    expect(button?.pick).toBe(TASKS_PICK)
  })

  test('keeps a short line whole', () => {
    const rows = panelLines('session', view(task('1', 'in_progress', { activeForm: 'Probing A' })))
    expect(rows[0]?.slice(1, 3).map(item => item.text)).toEqual(['1', ' Probing A'])
  })

  test('draws no row without a list', () => {
    expect(panelLines('session', { cfg: readConfig({}), tasks: null } as PanelView)).toEqual([])
  })
})

describe('the band count', () => {
  const list = (tasks: IndexTask[]) => ({ listId: 'list', summary: summarizeTasks(tasks) })
  const named = (tasks: IndexTaskList | null) => snapshot({ tasks, host: { sessionName: 'peer' } as Snapshot['host'] })
  const sessionText = (snap: Snapshot) =>
    buildLines(snap, readConfig({}))[0]
      ?.flat()
      .filter(s => s.menu === 'session')
      .map(s => s.text)
      .join('')

  test('shows no count without a list or without open tasks', () => {
    expect(sessionText(named(null))).toBe('peer')
    expect(sessionText(named(list([task('1', 'completed')])))).toBe('peer')
  })

  test('puts the open and in-progress count in front of the session name, in the session colour and menu', () => {
    const cfg = readConfig({})
    const snap = named(list([task('1', 'in_progress'), task('2', 'pending'), task('3', 'pending')]))
    expect(sessionText(snap)).toBe('3 peer')
    const count = buildLines(snap, cfg)[0]?.flat().find(s => s.text === '3')
    expect(count?.color).toBe(cfg.colors.session)
    expect(buildLines(snap, cfg).some(line => line.some(part => part.some(s => (s.menu as string) === 'tasks')))).toBe(false)
  })
})
