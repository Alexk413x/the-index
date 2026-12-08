import { describe, expect, test } from 'claude-code/testing'

import type { IndexTask } from '../types'
import { blockedIds, buildCards, cardHeadParts, filterCards, groupSwarm, labelSwarm, splitTabs, staleLists, taskMark } from '../hooks/lib/taskpane'

const DAY = 86_400_000
const NOW = 1_800_000_000_000

function task(id: string, status: IndexTask['status'], over: Partial<IndexTask> = {}): IndexTask {
  return { id, subject: `task ${id}`, activeForm: null, status, owner: null, blockedBy: [], ...over }
}

const SESSIONS = [{ sessionId: 'sess-1', name: 'main-agent' }]

function parentList() {
  return {
    listId: 'sess-1',
    mtimeMs: NOW,
    tasks: [
      task('1', 'completed'),
      task('2', 'in_progress', { owner: 'main-agent', activeForm: 'Doing two' }),
      task('3', 'pending', { owner: 'explore-1', subject: 'Scan the tree' }),
      task('4', 'pending', { owner: 'explore-1' }),
      task('5', 'in_progress', { owner: 'explore-1' }),
    ],
  }
}

describe('buildCards', () => {
  test('groups a parent list by owner, sums the card totals and names the first group after the session', () => {
    const [card] = buildCards([parentList()], SESSIONS)
    expect(card?.name).toBe('main-agent')
    expect(card?.live).toBe(true)
    expect(card?.groups.map(g => g.owner)).toEqual(['main-agent', 'explore-1'])
    expect(card?.groups.map(g => g.tasks.map(t => t.id))).toEqual([['1', '2'], ['3', '4', '5']])
    expect(card?.groups.map(g => [g.inProgress, g.open])).toEqual([[1, 0], [1, 2]])
    expect(card).toMatchObject({ inProgress: 2, open: 2, done: 1 })
    expect(card?.active?.id).toBe('2')
  })

  test('names an unknown list by its list ID and a matched session by its name', () => {
    const cards = buildCards(
      [
        { listId: 'shared-list', mtimeMs: 1, tasks: [task('1', 'pending')] },
        { listId: 'sess-1', mtimeMs: 2, tasks: [task('1', 'pending')] },
      ],
      SESSIONS,
    )
    expect(cards.find(c => c.listId === 'shared-list')).toMatchObject({ name: 'shared-list', live: false })
    expect(cards.find(c => c.listId === 'sess-1')).toMatchObject({ name: 'main-agent', live: true })
  })

  test('falls back to the first 8 characters of the list ID for a session without a name', () => {
    const [card] = buildCards([{ listId: '0123456789abcdef', mtimeMs: 1, tasks: [task('1', 'pending')] }], [{ sessionId: '0123456789abcdef', name: '' }])
    expect(card?.name).toBe('01234567')
  })

  test('draws no group for a list with no tasks of its own and orders ids numerically', () => {
    const [card] = buildCards([{ listId: 'x', mtimeMs: 1, tasks: [task('10', 'pending', { owner: 'sub' }), task('9', 'pending', { owner: 'sub' })] }], [])
    expect(card?.groups.map(g => g.owner)).toEqual(['sub'])
    expect(card?.groups[0]?.tasks.map(t => t.id)).toEqual(['9', '10'])
  })

  test('sorts in-progress cards first, then by the newest mtime', () => {
    const cards = buildCards(
      [
        { listId: 'old-idle', mtimeMs: 1, tasks: [task('1', 'pending')] },
        { listId: 'new-idle', mtimeMs: 9, tasks: [task('1', 'pending')] },
        { listId: 'old-busy', mtimeMs: 0, tasks: [task('1', 'in_progress')] },
      ],
      [],
    )
    expect(cards.map(c => c.listId)).toEqual(['old-busy', 'new-idle', 'old-idle'])
  })
})

describe('splitTabs', () => {
  test('puts an all-completed list in completed and a list with a pending task in active', () => {
    const cards = buildCards(
      [
        { listId: 'done', mtimeMs: 1, tasks: [task('1', 'completed'), task('2', 'completed')] },
        { listId: 'open', mtimeMs: 1, tasks: [task('1', 'completed'), task('2', 'pending')] },
      ],
      [],
    )
    const tabs = splitTabs(cards)
    expect(tabs.completed.map(c => c.listId)).toEqual(['done'])
    expect(tabs.active.map(c => c.listId)).toEqual(['open'])
  })
})

describe('filterCards', () => {
  const cards = buildCards([parentList(), { listId: 'other', mtimeMs: 1, tasks: [task('1', 'pending', { subject: 'Write the Docs' })] }], SESSIONS)

  test('an empty query returns every card', () => {
    expect(filterCards(cards, '')).toHaveLength(2)
    expect(filterCards(cards, '   ')).toHaveLength(2)
  })

  test('matches the agent name, case-insensitively, and keeps the whole card', () => {
    const found = filterCards(cards, 'MAIN-agent')
    expect(found.map(c => c.listId)).toEqual(['sess-1'])
    expect(found[0]?.groups.flatMap(g => g.tasks)).toHaveLength(5)
  })

  test('matches a subagent owner and keeps that group, dropping groups that do not match', () => {
    const [card] = filterCards(cards, 'Explore-1')
    expect(card?.groups.map(g => g.owner)).toEqual(['explore-1'])
    expect(card?.groups[0]?.tasks).toHaveLength(3)
  })

  test('matches task text and trims the non-matching tasks', () => {
    const [card] = filterCards(cards, 'scan THE')
    expect(card?.listId).toBe('sess-1')
    expect(card?.groups.map(g => g.owner)).toEqual(['explore-1'])
    expect(card?.groups[0]?.tasks.map(t => t.id)).toEqual(['3'])
  })

  test('matches an active form and drops cards with no match', () => {
    expect(filterCards(cards, 'doing two')[0]?.groups.flatMap(g => g.tasks).map(t => t.id)).toEqual(['2'])
    expect(filterCards(cards, 'no such text')).toEqual([])
  })
})

describe('staleLists', () => {
  const done = [task('1', 'completed')]

  test('returns an all-completed list older than 30 days', () => {
    expect(staleLists([{ listId: 'old', mtimeMs: NOW - 31 * DAY, tasks: done }], NOW)).toEqual(['old'])
  })

  test('never returns a list with a pending or in-progress task, however old', () => {
    const lists = [
      { listId: 'pending', mtimeMs: 0, tasks: [task('1', 'completed'), task('2', 'pending')] },
      { listId: 'busy', mtimeMs: 0, tasks: [task('1', 'in_progress')] },
    ]
    expect(staleLists(lists, NOW)).toEqual([])
  })

  test('keeps a completed list 29 days old and a list with no tasks', () => {
    expect(
      staleLists(
        [
          { listId: 'recent', mtimeMs: NOW - 29 * DAY, tasks: done },
          { listId: 'empty', mtimeMs: 0, tasks: [] },
        ],
        NOW,
      ),
    ).toEqual([])
  })

  test('takes the age limit as a parameter', () => {
    expect(staleLists([{ listId: 'a', mtimeMs: NOW - 2 * DAY, tasks: done }], NOW, DAY)).toEqual(['a'])
  })
})

describe('marks and head', () => {
  test('marks completed, in-progress, pending and blocked tasks', () => {
    const [card] = buildCards([{ listId: 'l', mtimeMs: 1, tasks: [task('1', 'completed'), task('2', 'in_progress'), task('3', 'pending'), task('4', 'pending', { blockedBy: ['2'] }), task('5', 'pending', { blockedBy: ['1'] })] }], [])
    const blocked = blockedIds(card!)
    expect([...blocked]).toEqual(['4'])
    expect(card?.groups[0]?.tasks.map(t => taskMark(t, blocked))).toEqual(['✓', '●', '○', '⊘', '○'])
  })

  test('draws the head line and cuts it with an ellipsis at the width', () => {
    const [card] = buildCards([{ listId: 'abc', mtimeMs: 1, tasks: [task('1', 'in_progress', { activeForm: 'Probing a long target' }), task('2', 'pending')] }], [])
    const text = (width: number, open = false) => cardHeadParts(card!, open, width).map(p => p.text).join('')
    expect(text(80)).toBe('▸ abc  ● 1 ○ 1  Probing a long target')
    expect(text(80, true)).toBe('▾ abc  ● 1 ○ 1  Probing a long target')
    expect(text(20)).toHaveLength(20)
    expect(text(20).endsWith('…')).toBe(true)
    expect(text(5)).toBe('▸ ab…')
  })
})

describe('swarm task lists', () => {
  const AGENTS = [
    { sessionId: 'sw-coder', name: 'coder-a', role: 'coder', runId: 3, ended: false },
    { sessionId: 'sw-lead', name: 'lead-x', role: 'lead', runId: 3, ended: true },
    { sessionId: 'sw-old', name: 'coder-z', role: 'coder', runId: 2, ended: true },
  ]

  function lists() {
    return [
      { listId: 'sw-coder', mtimeMs: 3, tasks: [task('1', 'in_progress')] },
      { listId: 'sess-1', mtimeMs: 2, tasks: [task('1', 'pending')] },
      { listId: 'sw-lead', mtimeMs: 1, tasks: [task('1', 'pending')] },
      { listId: 'sw-old', mtimeMs: 0, tasks: [task('1', 'pending')] },
    ]
  }

  const cards = () => labelSwarm(buildCards(lists(), SESSIONS), AGENTS)

  test('a card whose list ID is a swarm session ID shows the role and the name and carries its run', () => {
    const byId = new Map(cards().map(card => [card.listId, card]))
    expect(byId.get('sw-coder')).toMatchObject({ name: 'coder coder-a', runId: 3 })
    expect(byId.get('sw-lead')).toMatchObject({ name: 'lead lead-x', runId: 3 })
    expect(byId.get('sess-1')?.runId).toBeUndefined()
    expect(byId.get('sess-1')?.name).toBe('main-agent')
  })

  test('two swarm cards of one run sit under one run, and the normal card stays outside every run', () => {
    const groups = groupSwarm(splitTabs(cards()).active)
    expect(groups.plain.map(card => card.listId)).toEqual(['sess-1'])
    expect(groups.runs.map(run => [run.runId, run.cards.map(card => card.listId)])).toEqual([
      [3, ['sw-coder', 'sw-lead']],
      [2, ['sw-old']],
    ])
  })

  test('with no swarm agents every card stays plain', () => {
    const groups = groupSwarm(labelSwarm(buildCards(lists(), SESSIONS), []))
    expect(groups.runs).toEqual([])
    expect(groups.plain).toHaveLength(4)
  })

  test('search matches the role of a swarm card', () => {
    expect(filterCards(cards(), 'lead').map(card => card.listId)).toEqual(['sw-lead'])
    expect(filterCards(cards(), 'CODER').map(card => card.listId).sort()).toEqual(['sw-coder', 'sw-old'])
  })
})
