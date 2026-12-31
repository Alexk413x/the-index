import { describe, expect, test } from 'claude-code/testing'

import { barChart, bucketReadings, lineChart } from '../hooks/lib/charts'
import { HISTORY_MS, mergeTurns, otherSessionAverages, parseTurns, serializeTurns, turnAverages, turnToRecord, turnWeekOf } from '../hooks/lib/turns'
import type { IndexTurnRecord } from '../types'
import { dayKey, summarize, type Ledger } from '../hooks/lib/ledger'
import { ledgerOf, monthKey, monthTotal, monthsBack, parseMonthTotal, parseSessionFile, previousMonth, serializeMonthTotal, serializeSessionFile, splitByMonth, usageLogOf } from '../hooks/lib/share'
import { isFix, parseCommitLog, parseMergedPrs } from '../hooks/lib/git'
import { fmtUntil, readConfig } from '../hooks/lib/format'
import {
  CHART_HEIGHT,
  MIDDLE_WIDTH,
  ROW_GAP,
  TITLE_WIDTH,
  GIT_LINES_HALF,
  panelLines,
  rowsThatFit,
  type PanelView,
  type RowItem,
} from '../hooks/lib/panels'

const text = (line: readonly RowItem[]) => line.map(i => i.text).join('')
const BLANK = '#808080'

describe('line chart', () => {
  test('a rising line runs from the bottom left dot to the top right dot', () => {
    const lines = lineChart([{ values: [0, 10], color: '#ff0000' }], 2, 2, BLANK)
    expect(text(lines[1] ?? []).charCodeAt(0) & 0x40).toBe(0x40)
    expect(text(lines[0] ?? []).charCodeAt(1) & 0x08).toBe(0x08)
  })

  test('every row is exactly the chart width, and later cells sit flush', () => {
    const lines = lineChart([{ values: [1, 5, 2, 8, 3], color: '#ff0000' }], 30, 4, BLANK)
    expect(lines).toHaveLength(4)
    for (const line of lines) {
      expect(text(line)).toHaveLength(30)
      expect(line[0]?.tight).toBeUndefined()
      expect(line.slice(1).every(i => i.tight)).toBe(true)
    }
  })

  test('no values draw a blank chart', () => {
    expect(lineChart([{ values: [], color: '#ff0000' }], 5, 2, BLANK).map(text)).toEqual(['     ', '     '])
  })

  test('the first series colours a cell both series cross', () => {
    const lines = lineChart(
      [
        { values: [3, 3], color: '#ff0000' },
        { values: [3, 3], color: '#0000ff' },
      ],
      3,
      1,
      BLANK,
    )
    expect(lines[0]?.every(i => i.color === '#ff0000')).toBe(true)
  })
})

describe('fixed scale and markers', () => {
  test('a ceiling scales a series to it instead of its own peak', () => {
    const half = lineChart([{ values: [20, 20], color: '#ff0000', max: 100 }], 2, 2, BLANK)
    expect(text(half[0] ?? []).trim()).toBe('')
    expect(text(half[1] ?? []).trim()).not.toBe('')
  })
})

describe('commit log', () => {
  test('numstat rows add up per commit, binary files count as files with no lines', () => {
    const text = [
      '@aaa\t1700000000\tAdd charts',
      '10\t2\ta.ts',
      '-\t-\timg.png',
      ' create mode 100644 img.png',
      '',
      '@bbb\t1690000000\tFix\ttabs',
      '1\t1\tb.ts',
      '0\t9\told.ts',
      ' delete mode 100644 old.ts',
    ].join('\n')
    expect(parseCommitLog(text)).toEqual([
      { sha: 'aaa', at: 1_700_000_000_000, subject: 'Add charts', added: 10, removed: 2, files: 2, filesAdded: 1, filesDeleted: 0 },
      { sha: 'bbb', at: 1_690_000_000_000, subject: 'Fix\ttabs', added: 1, removed: 10, files: 2, filesAdded: 0, filesDeleted: 1 },
    ])
    expect(parseCommitLog('')).toEqual([])
  })

  test('the commits row plots oldest to newest and names the base branch', () => {
    const baseCommits = parseCommitLog(['@b\t2\tSecond', '30\t5\ta.ts', '1\t0\tb.ts', '@a\t1\tFirst', '4\t1\ta.ts'].join('\n'))
    const lines = panelLines('base', view({ baseCommits }))
    const labelled = (title: string) => lines.findIndex(l => l[0]?.text.trim() === title)
    expect(lines.flat().some(i => i.text.startsWith('last '))).toBe(false)
    expect(labelled('Lines')).toBe(0)
    expect(labelled('Files')).toBe(GIT_LINES_HALF * 2 + 1 + 1)
    expect(lines[labelled('Files') - 1]?.map(i => i.text.trim()).join('')).toBe('')
    const notes = lines.map(l => l.at(-1)?.text)
    expect(notes).toContain('+35 lines added')
    expect(notes).toContain('-6 lines removed')
    expect(notes).toContain('~3 files modified')
    expect(lines.at(-1)?.at(-1)).toMatchObject({ text: 'hover a bar for its commit', footer: true })
    expect(lines.flat().find(i => i.hoverId === 'commit-b')?.detail).toBe('Second · +31 -5 · files +0 ~2 -0')
    const cfg = readConfig({})
    expect(lines.flat().some(i => i.hoverId === 'commit-b' && i.color === cfg.colors.bad && i.text.trim())).toBe(true)
    expect(lines.flat().some(i => i.hoverId === 'commit-b' && i.color === cfg.colors.warn)).toBe(true)
  })

  test('the commits row marks fixes on the base branch', () => {
    const baseCommits = parseCommitLog(['@b\t2\tFix overlap', '3\t1\ta.ts', '@a\t1\tFirst', '4\t1\ta.ts'].join('\n'))
    const lines = panelLines('base', view({ baseCommits }))
    const fixRow = lines.find(l => l[0]?.text.trim() === 'Fix?') ?? []
    expect(fixRow.filter(i => i.text.includes('×')).map(i => i.hoverId)).toEqual(['commit-b'])
    expect(fixRow.at(-1)?.text).toBe('1 of 2 commits are fixes (50%)')
    expect(lines.at(-1)?.at(-1)).toMatchObject({ footer: true })
  })

  test('the commits row puts the repo, base link and PR list first, then each other open PR after a dot', () => {
    const basePrs = [
      { number: 42, title: 'Add charts', url: 'https://github.com/acme/app/pull/42', branch: 'feat/x' },
      { number: 43, title: 'A very long pull request title that runs on', url: 'https://github.com/acme/app/pull/43', branch: 'feat/y' },
    ]
    const links = {
      repo: 'https://github.com/acme/app/tree/main',
      pulls: 'https://github.com/acme/app/pulls',
      base: { label: 'View PR #42', url: 'https://github.com/acme/app/pull/42' },
    }
    const first = panelLines('base', view({ basePrs, links }))[0] ?? []
    expect(first.slice(1).map(i => i.text)).toEqual(['Open Repo ↗', 'View PR #42 ↗', 'View PRs ↗', '·', 'PR #43 ↗'])
    expect(first.at(-1)).toMatchObject({ pick: 'https://github.com/acme/app/pull/43', detail: '#43 A very long pull request title that runs on' })
    const many = Array.from({ length: 8 }, (_, i) => ({ number: i, title: 'Fix the thing', url: `https://github.com/acme/app/pull/${i}`, branch: `b${i}` }))
    const lines = panelLines('base', view({ basePrs: many }))
    expect(lines.length).toBeGreaterThan(CHART_HEIGHT + 1)
    expect(lines.slice(0, lines.length - CHART_HEIGHT).flat().filter(i => i.pick)).toHaveLength(8)
  })

  test('fix subjects read as fixes, other subjects do not', () => {
    for (const subject of ['Fix the tooltip', 'fix: overlap', 'Hotfix login', 'Revert "Add x"', 'bugfix(ui): y']) expect(isFix(subject)).toBe(true)
    for (const subject of ['Add charts', 'Prefix names', 'Refactor fixtures']) expect(isFix(subject)).toBe(false)
  })

  test('the branch row bars each commit ahead of the base, marks fixes, and gives the pace', () => {
    const branchCommits = parseCommitLog(
      ['@c3\t10800\tFix overlap', '2\t30\ta.ts', '@c2\t3600\tAdd hover', '40\t5\ta.ts', '1\t0\tb.ts', '@c1\t0\tStart charts', '100\t0\tc.ts'].join('\n'),
    )
    const lines = panelLines('branch', view({ branchCommits, links: { branch: 'https://github.com/a/b/tree/x' } }))
    expect(lines[0]?.map(i => i.text.trim())).toEqual(['Branch', 'View Branch ↗'])
    const notes = lines.map(l => l.at(-1)?.text)
    expect(notes).toContain('+143 lines added')
    expect(notes).toContain('-35 lines removed')
    expect(notes).toContain('avg 1h30m between commits')
    expect(notes).toContain('1 of 3 commits are fixes (33%)')
    const fixRow = lines.find(l => l[0]?.text.trim() === 'Fix?') ?? []
    expect(fixRow.filter(i => i.text.includes('×')).map(i => i.hoverId)).toEqual(['commit-c3'])
    expect(lines.flat().find(i => i.hoverId === 'commit-c2')?.detail).toBe('Add hover · +41 -5 · 2 files · 1h0m after the previous')
    expect(panelLines('branch', view({})).flat().some(i => i.text === 'no commits ahead of origin/main')).toBe(true)
  })

  test('the branch row adds uncommitted changes as a last column, with or without commits', () => {
    const uncommitted = { added: 12, removed: 3, filesAdded: 1, filesModified: 1, filesDeleted: 0 }
    const alone = panelLines('branch', view({ uncommitted }))
    expect(alone.flat().some(i => i.text.startsWith('no commits ahead'))).toBe(false)
    expect(alone.flat().find(i => i.hoverId === 'uncommitted')?.detail).toBe('uncommitted changes · +12 -3 · 2 files')
    expect(alone.map(l => l.at(-1)?.text)).toContain('no commits yet')
    expect(alone.map(l => l.at(-1)?.text)).toContain('+12 lines added')

    const branchCommits = parseCommitLog(['@c1\t0\tStart charts', '100\t0\tc.ts'].join('\n'))
    const lines = panelLines('branch', view({ branchCommits, uncommitted }))
    const fixRow = lines.find(l => l[0]?.text.trim() === 'Fix?') ?? []
    expect([...new Set(fixRow.filter(i => i.hoverId).map(i => i.hoverId))]).toEqual(['commit-c1', 'uncommitted'])
    expect(fixRow.at(-1)?.text).toBe('0 of 1 commit is a fix (0%)')
    expect(lines.map(l => l.at(-1)?.text)).toContain('+112 lines added')
    expect(lines.findIndex(l => l[0]?.text.trim() === 'Files')).toBeGreaterThan(lines.findIndex(l => l[0]?.text.trim() === 'Lines'))
    expect(lines.map(l => l.at(-1)?.text)).toEqual(expect.arrayContaining(['+1 files added', '~2 files modified', '-0 files deleted']))
  })

  test('merged PRs read from gh JSON with their size, commits and time open', () => {
    const prs = parseMergedPrs([
      {
        number: 8,
        title: 'Hover rows',
        url: 'https://github.com/a/b/pull/8',
        additions: 310,
        deletions: 45,
        changedFiles: 6,
        createdAt: '2026-10-01T10:00:00Z',
        mergedAt: '2026-10-01T15:06:00Z',
        commits: [{}, {}, {}],
      },
      { number: 9, url: 'u', createdAt: 'nope', mergedAt: 'nope' },
    ])
    expect(prs).toEqual([
      { number: 8, title: 'Hover rows', url: 'https://github.com/a/b/pull/8', added: 310, removed: 45, files: 6, commits: 3, openedAt: Date.parse('2026-10-01T10:00:00Z'), mergedAt: Date.parse('2026-10-01T15:06:00Z') },
    ])
  })

  test('the PRs row bars size and time to merge per merged PR, marks fixes, and gives medians', () => {
    const pr = (number: number, title: string, added: number, removed: number, hours: number) => ({
      number,
      title,
      url: `https://github.com/a/b/pull/${number}`,
      added,
      removed,
      files: 2,
      commits: 2,
      openedAt: 0,
      mergedAt: hours * 3_600_000,
    })
    const mergedPrs = [pr(3, 'Fix crash', 10, 4, 1), pr(2, 'Add band', 300, 50, 6), pr(1, 'Start', 100, 0, 2)]
    const lines = panelLines('base', view({ mergedPrs, links: { base: { label: 'Create PR', url: 'https://github.com/a/b/compare/x' } } }))
    expect(lines.map(l => l[0]?.text.trim())).toEqual(['PRs', 'Size', 'Merge', 'Fix?', ''])
    const notes = lines.map(l => l.at(-1)?.text)
    expect(notes).toContain('median +100 -4 per PR')
    expect(notes).toContain('median 2h0m to merge')
    expect(notes).toContain('1 of 3 PRs are fixes (33%)')
    expect(lines.flat().find(i => i.hoverId === 'pr-2')?.detail).toBe('#2 Add band · +300 -50 · 2 commits · 6h0m open')
    expect(lines[0]?.filter(i => i.pick).map(i => i.text)).toEqual(['Create PR ↗'])
  })
})

describe('turns', () => {
  test('a live turn becomes a record with everything it sent, its calls and the session cost', () => {
    const live = {
      turnId: 't9',
      calls: 3,
      input: 6,
      cacheWrite: 994,
      cacheRead: 9000,
      output: 300,
      apiMs: 3000,
      costStartUsd: 1,
      costUsd: 0.25,
      linesAdded: 4,
      linesRemoved: 1,
      files: ['a.ts', 'b.ts'],
      start: 1000,
      end: 7000,
    }
    expect(turnToRecord(live, 's1', 1.25)).toEqual({
      id: 't9',
      session: 's1',
      at: 7000,
      tokens: 10_300,
      input: 10_000,
      cacheRead: 9000,
      output: 300,
      apiMs: 3000,
      spanMs: 6000,
      costUsd: 0.25,
      linesAdded: 4,
      linesRemoved: 1,
      files: 2,
      calls: 3,
      sessionCostUsd: 1.25,
    })
  })
})

const round = (v: number | null | undefined) => (v === null || v === undefined ? v : Number(v.toFixed(6)))

describe('turn history', () => {
  const record = (id: string, session: string, at: number, over: Partial<IndexTurnRecord> = {}): IndexTurnRecord => ({
    id,
    session,
    at,
    tokens: 2000,
    input: 1800,
    cacheRead: 900,
    output: 200,
    apiMs: 2000,
    spanMs: 60_000,
    costUsd: 0.1,
    linesAdded: 10,
    linesRemoved: 0,
    files: 1,
    ...over,
  })

  test('the file keeps other sessions, replaces this one, and drops turns older than 7 days', () => {
    const now = 10 * 86_400_000
    const disk = [record('o1', 'other', now - 1000), record('old', 'other', now - HISTORY_MS - 1), record('m1', 'me', now - 5000)]
    const merged = mergeTurns(disk, 'me', [record('m2', 'me', now - 100)], now)
    expect(merged.map(t => t.id)).toEqual(['o1', 'm2'])
    const cleared = mergeTurns([record('m2', 'me', now - 100)], 'new', [record('m2', 'me', now - 100), record('n1', 'new', now - 50)], now)
    expect(cleared.map(t => t.id)).toEqual(['m2', 'n1'])
    expect(parseTurns(JSON.parse(serializeTurns(merged)))).toEqual(merged)
    expect(parseTurns({ version: 1, turns: [{ id: 'x', session: 's', at: 'nope' }] })).toEqual([])
    expect(parseTurns({ version: 2, turns: [] })).toEqual([])
  })

  test('averages take cost per token and cache hit from sums, tokens per second per turn', () => {
    const a = turnAverages([record('a', 's', 0), record('b', 's', 1, { costUsd: 0.3, tokens: 6000, input: 6000, cacheRead: 6000, apiMs: 1000 })])
    expect(round(a.cost)).toBe(round(0.2))
    expect(round(a.costPerMTok)).toBe(round(50))
    expect(round(a.cacheHit)).toBe(round(((900 + 6000) / (1800 + 6000)) * 100))
    expect(round(a.tps)).toBe(round((100 + 200) / 2))
    expect(round(a.linesPerMin)).toBe(round(10))
    expect(turnAverages([]).cost).toBeNull()
  })

  test('other sessions average their totals per session', () => {
    const history = [record('a', 'one', 0), record('b', 'one', 1), record('c', 'two', 2, { costUsd: 0.4 }), record('m', 'me', 3)]
    const others = otherSessionAverages(history, 'me')
    expect(others?.turns).toBe(1.5)
    expect(round(others?.costPerTurn)).toBe(round((0.1 + 0.4) / 2))
    expect(otherSessionAverages([record('m', 'me', 0)], 'me')).toBeNull()
  })
})

describe('bar chart', () => {
  test('bars scale to the tallest day in eighths, and a day with no data shows a dot', () => {
    const lines = barChart([8, 4, null, 0], 2, 1, '#ff0000', BLANK)
    expect(text(lines[0] ?? [])).toBe('█ ▄ ·   ')
    const tall = barChart([16, 4], 1, 2, '#ff0000', BLANK)
    expect(tall.map(text)).toEqual(['█ ', '█▄'])
  })
})

describe('usage ledger', () => {
  const day = dayKey(new Date(2026, 9, 4, 12).getTime())

  test('day keys use the local date', () => {
    expect(day).toBe('2026-10-04')
  })

  test('the summary sums sessions per day, fills the window and counts all time', () => {
    const ledger: Ledger = {
      '2026-08-01': { a: { tokens: 100, costStart: 0, costEnd: 1 } },
      '2026-10-03': { a: { tokens: 10, costStart: 1, costEnd: 1.5 }, b: { tokens: 5, costStart: null, costEnd: 2 } },
      [day]: { a: { tokens: 20, costStart: 1.5, costEnd: 2 } },
    }
    const summary = summarize(ledger, day, 3)
    expect(summary.since).toBe('2026-08-01')
    expect(summary.days).toEqual([
      { date: '2026-10-02', tokens: 0, costUsd: null },
      { date: '2026-10-03', tokens: 15, costUsd: 0.5 },
      { date: day, tokens: 20, costUsd: 0.5 },
    ])
    expect(summary.allTokens).toBe(135)
    expect(summary.allCostUsd).toBe(2)
  })

  test('an all-time cost with no known day is unknown, not zero', () => {
    const ledger: Ledger = { [day]: { a: { tokens: 20, costStart: null, costEnd: null } } }
    expect(summarize(ledger, day, 3).allCostUsd).toBeNull()
    expect(summarize({}, day, 3, [{ date: '2026-08-01', tokens: 5, costUsd: null }]).allCostUsd).toBeNull()
    expect(summarize(ledger, day, 3, [{ date: '2026-08-01', tokens: 5, costUsd: 1.5 }]).allCostUsd).toBe(1.5)
  })

  test('the week sums every session and lists its models', () => {
    const ledger: Ledger = {
      '2026-09-01': { old: { tokens: 999, costStart: 0, costEnd: 9 } },
      '2026-10-03': {
        a: { tokens: 100, costStart: 0, costEnd: 1, name: 'alpha', agents: { main: 60, Explore: 40 } },
        b: { tokens: 30, costStart: null, costEnd: null },
      },
      [day]: {
        a: { tokens: 50, costStart: 1, costEnd: 1.5, name: 'alpha', agents: { main: 50 } },
        c: { tokens: 70, costStart: 0, costEnd: 2, name: 'gamma', agents: { Explore: 70 } },
      },
    }
    const week = summarize(ledger, day, 30).week
    expect(week?.tokens).toBe(250)
    expect(week?.costUsd).toBe(3.5)
    expect(week?.days).toBe(7)
    expect(week?.models).toEqual([])
  })

  test('a session file keeps its name, days, agent split and turns', () => {
    const turn = { id: 't1', session: 'a', at: new Date(2026, 9, 4, 12).getTime(), tokens: 9, input: 8, cacheRead: 7, output: 1, apiMs: 10, spanMs: 20, linesAdded: 0, linesRemoved: 0, files: 0, costUsd: 0.1 }
    const file = { session: 'a', name: 'alpha', days: { [day]: { tokens: 9, costStart: 0, costEnd: 1, agents: { main: 5, Explore: 4 } } }, turns: [turn] }
    expect(parseSessionFile(JSON.parse(serializeSessionFile(file)))).toEqual(file)
    const loose = { ...file, days: { [day]: { agents: { Explore: 4, main: 5 }, costEnd: 1, costStart: 0, tokens: 9, name: 'dropped' } } }
    expect(serializeSessionFile(parseSessionFile(JSON.parse(JSON.stringify({ version: 1, ...loose }))) ?? file)).toBe(
      serializeSessionFile({ ...file, days: { [day]: { tokens: 9, costStart: 0, costEnd: 1, agents: { Explore: 4, main: 5 } } } }),
    )
  })

  test('a malformed or foreign session file reads as none, and another session turns are dropped', () => {
    expect(parseSessionFile(undefined)).toBeNull()
    expect(parseSessionFile({ version: 2, session: 'a', days: {} })).toBeNull()
    expect(parseSessionFile({ version: 1, days: {} })).toBeNull()
    const read = parseSessionFile({
      version: 1,
      session: 'a',
      days: { nope: { tokens: 1 }, [day]: { tokens: 'x' }, '2026-10-05': { tokens: 3, agents: { main: 'x' } } },
      turns: [{ id: 'z', session: 'b', at: 1, tokens: 1, input: 1, cacheRead: 0, output: 0, apiMs: 1, spanMs: 1, linesAdded: 0, linesRemoved: 0, files: 0 }],
    })
    expect(read).toEqual({ session: 'a', name: '', days: { '2026-10-05': { tokens: 3, costStart: null, costEnd: null } }, turns: [] })
  })

  test('days and turns go in the file of their month', () => {
    expect(monthKey(new Date(2026, 9, 4, 12).getTime())).toBe('2026-10')
    expect(previousMonth('2026-10')).toBe('2026-09')
    expect(previousMonth('2027-01')).toBe('2026-12')
    expect(monthsBack('2027-02', 3)).toBe('2026-11')
    const turn = (id: string, at: number) => ({ id, session: 'a', at, tokens: 1, input: 1, cacheRead: 0, output: 0, apiMs: 1, spanMs: 1, costUsd: null, linesAdded: 0, linesRemoved: 0, files: 0 })
    const september = turn('s', new Date(2026, 8, 30, 23).getTime())
    const october = turn('o', new Date(2026, 9, 1, 1).getTime())
    const split = splitByMonth('a', 'alpha', { '2026-09-30': { tokens: 1, costStart: 0, costEnd: 1 }, [day]: { tokens: 2, costStart: 1, costEnd: 2 } }, [september, october])
    expect(Object.keys(split).sort()).toEqual(['2026-09', '2026-10'])
    expect(split['2026-09']).toEqual({ session: 'a', name: 'alpha', days: { '2026-09-30': { tokens: 1, costStart: 0, costEnd: 1 } }, turns: [september] })
    expect(split['2026-10']?.turns).toEqual([october])
  })

  test('session files join into one ledger, and a passed month keeps its day totals', () => {
    const a = { session: 'a', name: 'alpha', days: { [day]: { tokens: 5, costStart: 0, costEnd: 1 } }, turns: [] }
    const b = { session: 'b', name: '', days: { [day]: { tokens: 7, costStart: null, costEnd: null }, '2026-10-05': { tokens: 1, costStart: 2, costEnd: 2.5 } }, turns: [] }
    expect(ledgerOf([a, b])).toEqual({
      [day]: { a: { tokens: 5, costStart: 0, costEnd: 1, name: 'alpha' }, b: { tokens: 7, costStart: null, costEnd: null } },
      '2026-10-05': { b: { tokens: 1, costStart: 2, costEnd: 2.5 } },
    })
    const total = monthTotal([a, b])
    expect(total).toEqual([
      { date: day, tokens: 12, costUsd: 1 },
      { date: '2026-10-05', tokens: 1, costUsd: 0.5 },
    ])
    expect(parseMonthTotal(JSON.parse(serializeMonthTotal(total)))).toEqual(total)
    expect(parseMonthTotal({ version: 2, days: [] })).toBeNull()
    const summary = summarize({ '2026-11-02': { c: { tokens: 10, costStart: 0, costEnd: 2 } } }, '2026-11-02', 3, total)
    expect(summary.since).toBe(day)
    expect(summary.allTokens).toBe(23)
    expect(summary.allCostUsd).toBe(3.5)
    expect(summary.days.at(-1)).toEqual({ date: '2026-11-02', tokens: 10, costUsd: 2 })
    const chart = summarize({}, '2026-11-02', 30, total).days
    expect(chart.find(d => d.date === day)).toEqual({ date: day, tokens: 12, costUsd: 1 })
  })

  test('the usage row draws a bar for each limit, Fable first, with tokens and the reset beside it', () => {
    const usage = summarize(
      { [day]: { a: { tokens: 3_000_000, costStart: 0, costEnd: 3, name: 'alpha', agents: { main: 3_000_000 }, models: { 'claude-fable-5-2': 2_000_000, 'claude-sonnet-5-5': 1_000_000 } } } },
      day,
      30,
    )
    const now = new Date(2026, 9, 4, 12).getTime()
    const sevenDay = { usedPercentage: 61.9, resetsAt: now + 2 * 86_400_000 }
    const lines = (limits: PanelView['limits']) => panelLines('usage', view({ usage, limits, now }))
    const find = (rows: ReturnType<typeof lines>, label: string) => rows.find(line => line.some(i => i.text.trim() === label)) ?? []
    const hover = (line: ReturnType<typeof lines>[number]) => line.at(-1)?.text
    const counted = lines({ sevenDay })
    const labels = counted.flatMap(line => line.map(i => i.text.trim())).filter(t => ['5-hour', 'Fable', 'Weekly'].includes(t))
    expect(labels).toEqual(['Fable', 'Weekly'])
    const weekly = find(counted, 'Weekly')
    expect(weekly.map(i => i.text).join('')).toContain(`${'━'.repeat(31)}${'─'.repeat(19)}`)
    expect(hover(weekly)).toBe(`61% · 3.0M · ${fmtUntil(sevenDay.resetsAt, now)}`)
    expect(weekly.some(i => i.hoverId || i.swaps)).toBe(false)
    const fable = find(counted, 'Fable')
    expect(fable.map(i => i.text).join('')).toContain('░'.repeat(50))
    expect(hover(fable)).toBe('░░% · 2.0M')
    const reported = lines({ fiveHour: { usedPercentage: 30, resetsAt: now + 3_600_000 }, sevenDay, otherLimits: [{ kind: 'seven_day_fable', usedPercentage: 12, resetsAt: now + 86_400_000 }] })
    expect(hover(find(reported, '5-hour'))).toBe(`30% · ${fmtUntil(now + 3_600_000, now)}`)
    expect(hover(find(reported, 'Fable'))).toBe(`12% · 2.0M · ${fmtUntil(now + 86_400_000, now)}`)
    const afterReset = find(lines({ sevenDay: { ...sevenDay, resets: 1 } }), 'Weekly')
    expect(hover(afterReset)).toBe(`161% · 1 reset · 3.0M · ${fmtUntil(sevenDay.resetsAt, now)}`)
    expect(afterReset.map(i => i.text).join('')).toContain(`${'━'.repeat(31)}${'─'.repeat(19)}`)
    expect(hover(find(lines({ sevenDay: { ...sevenDay, resets: 2 } }), 'Weekly'))).toContain('261% · 2 resets')
    expect(summarize({}, day, 30).week?.models).toEqual([])
  })

  test('a session that runs into a new month has a file in each month and counts once in the week', () => {
    const days = {
      '2026-10-30': { tokens: 100, costStart: 0, costEnd: 1, agents: { main: 100 } },
      '2026-10-31': { tokens: 200, costStart: 1, costEnd: 3, agents: { main: 150, Explore: 50 } },
      '2026-11-01': { tokens: 400, costStart: 3, costEnd: 4, agents: { main: 400 } },
    }
    const split = splitByMonth('long', 'spans', days, [])
    expect(Object.keys(split['2026-10']?.days ?? {})).toEqual(['2026-10-30', '2026-10-31'])
    expect(Object.keys(split['2026-11']?.days ?? {})).toEqual(['2026-11-01'])
    const summary = summarize(ledgerOf(Object.values(split)), '2026-11-01', 30)
    expect(summary.days.slice(-3).map(d => [d.date, d.tokens, d.costUsd])).toEqual([
      ['2026-10-30', 100, 1],
      ['2026-10-31', 200, 2],
      ['2026-11-01', 400, 1],
    ])
    expect(summary.week).toMatchObject({ tokens: 700, costUsd: 4 })
  })

  test('the usage row lists no sessions, agents or models for the week', () => {
    const usage = summarize(
      {
        [day]: {
          a: { tokens: 2_000_000, costStart: 0, costEnd: 3, name: 'alpha', agents: { main: 1_500_000, Explore: 500_000 } },
          b: { tokens: 1_000_000, costStart: 0, costEnd: 1 },
        },
      },
      day,
      30,
    )
    const text = panelLines('usage', view({ usage })).map(line => line.map(i => i.text).join(' '))
    expect(text.some(t => t.includes('alpha') || t.includes('in 2 sessions') || t.includes('by agent') || t.includes('by model'))).toBe(false)
  })
})

const view = (over: Partial<PanelView>): PanelView => ({
    cfg: readConfig({}),
    choices: { model: '', effort: undefined, modelIsDefault: true, effortIsDefault: true },
    harnesses: null,
    modelIds: {},
    ultracode: false,
    contextTokens: null,
    host: null,
    startedAt: null,
    attached: 0,
    turn: null,
    sessionCostUsd: null,
    usage: null,
    contextLog: [],
    contextLimit: null,
    contextSeries: null,
    baseCommits: [],
    baseRef: 'origin/main',
    branchCommits: [],
    uncommitted: null,
    mergedPrs: [],
    turnHistory: [],
    turnWeek: null,
    links: {},
    basePrs: [],
    cacheLeftMs: null,
    now: 0,
    ...over,
  })

describe('chart rows', () => {
  const columns = (line: readonly RowItem[]) => {
    const starts: number[] = []
    let col = 0
    line.forEach((item, i) => {
      if (i > 0 && !item.tight) col += ROW_GAP
      starts.push(col)
      col += item.text.length + (item.pad ?? 0)
    })
    return starts
  }
  const calls = Array.from({ length: 12 }, (_, i) => ({
    at: i,
    turnId: `t${Math.floor(i / 2)}`,
    tokens: (i + 1) * 1000,
    input: (i + 1) * 900,
    cacheRead: (i + 1) * 450,
    output: (i + 1) * 100,
    apiMs: 1000,
    costUsd: ((i % 3) + 1) / 100,
    cacheWrite: (i + 1) * 100,
    linesAdded: (i % 4) * 10,
    linesRemoved: (i % 2) * 5,
  }))

  const history: IndexTurnRecord[] = [
    { id: 'h1', session: 'me', at: 100, tokens: 4000, input: 3600, cacheRead: 1800, output: 200, apiMs: 4000, spanMs: 4000, costUsd: 0.08, linesAdded: 20, linesRemoved: 0, files: 1 },
    { id: 'o1', session: 'other', at: 50, tokens: 2000, input: 1800, cacheRead: 1700, output: 100, apiMs: 1000, spanMs: 1000, costUsd: 0.1, linesAdded: 0, linesRemoved: 0, files: 0 },
    { id: 'o2', session: 'other', at: 60, tokens: 2000, input: 1800, cacheRead: 1700, output: 100, apiMs: 1000, spanMs: 1000, costUsd: 0.1, linesAdded: 0, linesRemoved: 0, files: 0 },
  ]
  const liveTurn = {
    turnId: 'live',
    calls: 2,
    input: 0,
    cacheWrite: 150,
    cacheRead: 1650,
    output: 200,
    apiMs: 2000,
    costStartUsd: 1,
    costUsd: 0.04,
    linesAdded: 10,
    linesRemoved: 5,
    files: ['a.ts', 'b.ts'],
    start: 0,
    end: 2000,
  }
  const card = (panel: 'calls' | 'callLines' | 'totals' | 'totalLines') =>
    panelLines(panel, view({ turn: liveTurn, turnHistory: history.filter(t => t.session === 'me'), turnWeek: turnWeekOf(history, 'me'), host: { sessionName: '', sessionId: 'me', bridged: false, ide: '', agent: '', project: '' } }))
  const cellsOf = (line: readonly RowItem[] | undefined) => (line ?? []).map(i => i.text.trim())
  const cfg = readConfig({})

  test('the last turn card compares this turn with the session and the last 7 days', () => {
    const lines = card('calls')
    expect(cellsOf(lines[0])).toEqual(['Last turn', 'this turn', 'session avg', '7-day avg'])
    expect(lines.map(l => l[0]?.text.trim())).toEqual(['Last turn', 'Calls', 'Cost', 'Cost per 1M tok', 'Cache hit', 'Tokens/s', 'Output', '7-day avg covers 3 turns in 2 sessions'])
    expect(cellsOf(lines[1])).toEqual(['Calls', '2.0', '2.0', '—'])
    expect(lines[1]?.[1]?.color).toBe(cfg.colors.icons)
    expect(cellsOf(lines[2])).toEqual(['Cost', '$0.04', '$0.06', '$0.09'])
    expect(lines[2]?.[1]?.color).toBe(cfg.colors.good)
    expect(cellsOf(lines[4])).toEqual(['Cache hit', '91%', expect.any(String), '72%'])
    expect(lines[4]?.[1]?.color).toBe(cfg.colors.good)
    expect(lines.at(-1)?.at(-1)?.text).toBe('7-day avg covers 3 turns in 2 sessions')
  })

  test("the turn's code card gives lines, pace, cost per line and files", () => {
    const lines = card('callLines')
    expect(cellsOf(lines[1])).toEqual(['Lines changed', '15', '18', '7'])
    expect(cellsOf(lines[2])).toEqual(['Lines/min', '450', expect.any(String), expect.any(String)])
    expect(cellsOf(lines[3])).toEqual(['Cost per line', '$0.0027', expect.any(String), expect.any(String)])
    expect(cellsOf(lines[4])).toEqual(['Files touched', '2.0', '1.5', '0.3'])
  })

  test('the session cards compare this session with the average other session', () => {
    const lines = card('totals')
    expect(cellsOf(lines[0])).toEqual(['Session', 'this session', '7-day avg/session'])
    expect(cellsOf(lines[1])).toEqual(['Turns', '2', '2'])
    expect(cellsOf(lines[2])).toEqual(['Calls', '2', '—'])
    expect(cellsOf(lines[7])).toEqual(['Cost per turn', '$0.06', '$0.10'])
    expect(lines[7]?.[1]?.color).toBe(cfg.colors.good)
    const withCost = panelLines('totals', view({ turn: liveTurn, turnHistory: history.filter(t => t.session === 'me'), turnWeek: turnWeekOf(history, 'me'), sessionCostUsd: 0.5, host: { sessionName: '', sessionId: 'me', bridged: false, ide: '', agent: '', project: '' } }))
    expect(cellsOf(withCost[6])).toEqual(['Cost', '$0.50', '$0.20'])
    expect(cellsOf(withCost[7])).toEqual(['Cost per turn', '$0.25', '$0.10'])
    const code = card('totalLines')
    expect(cellsOf(code[1])).toEqual(['Lines changed', '35', '0'])
    expect(cellsOf(code[2])).toEqual(['Lines/min', expect.any(String), '—'])
  })

  test('with no turns the cards say so, and without history the 7-day column waits', () => {
    expect(panelLines('calls', view({})).at(-1)?.at(-1)?.text).toBe('no turns yet')
    expect(panelLines('totals', view({})).at(-1)?.at(-1)?.text).toBe('no turns yet')
    const fresh = panelLines('calls', view({ turn: liveTurn }))
    expect(cellsOf(fresh[2])).toEqual(['Cost', '$0.04', '$0.04', '—'])
    expect(fresh.at(-1)?.at(-1)?.text).toBe('the 7-day column fills as you work')
  })

  test('the usage row says when nothing is recorded, and since when otherwise', () => {
    expect(panelLines('usage', view({})).map(l => l.at(-1)?.text)).toContain('no usage recorded yet')
    const usage = summarize({ '2026-10-04': { a: { tokens: 2_000_000, costStart: 0, costEnd: 3 } } }, '2026-10-04', 30)
    const lines = panelLines('usage', view({ usage }))
    expect(lines.map(l => l.at(-1)?.text)).toContain('all time 2.0M · $3.00')
    expect(lines.map(l => l.at(-1)?.text)).toContain('since 2026-10-04')
    expect(lines.map(l => l.at(-1)?.text)).toContain('hover a day for its tokens')
    const tagged = lines.flat().filter(item => item.hoverId === 'usage-2026-10-04')
    expect(tagged.length).toBeGreaterThan(0)
    expect(tagged[0]?.detail).toBe('2026-10-04 · 2.0M tokens · $3.00')
    expect(lines.flat().some(item => item.hoverId === 'usage-2026-10-03')).toBe(false)
  })

  test('the context row heads the chart with the window, the threshold and the compaction count', () => {
    const contextLog = [
      { at: 1, percent: 40, tokens: 80_000 },
      { at: 2, percent: 85, tokens: 170_000 },
      { at: 3, percent: 10, tokens: 20_000, compaction: 'auto' as const },
    ]
    const lines = panelLines('context', view({ contextLog, contextLimit: { window: 200_000, threshold: 167_000 } }))
    const texts = (row: RowItem[] | undefined) => row?.map(item => item.text.trim()) ?? []
    expect(texts(lines[0])).toEqual(expect.arrayContaining(['Context', '100% · 200k window', 'compacts at 84%', '💥x1']))
    expect(texts(lines[1])).toContain('▸ Total 10% · 20k')
    const bottom = lines[CHART_HEIGHT + 4]?.at(-1)?.text ?? ''
    expect(bottom.startsWith('0%  ')).toBe(true)
    expect(bottom).toHaveLength(MIDDLE_WIDTH)
    expect(lines.at(-1)?.some(item => item.footer)).toBe(true)
    const none = panelLines('context', view({ contextLimit: { window: 200_000, threshold: null } }))
    expect(texts(none[0])).toContain('💥x0')
    expect(none[CHART_HEIGHT + 4]?.at(-1)?.text.startsWith('0%  no readings yet')).toBe(true)
    expect(none.at(-1)?.some(item => item.footer)).toBe(true)
    const button = lines.map(l => l[0]).find(item => item?.pick === 'detail')
    expect(button?.text).toBe('Details')
    expect(button?.detail).toBe('click to open the detailed breakdown')
    const warm = panelLines('context', view({ contextLog, cacheLeftMs: 42 * 60_000 }))
    expect(texts(warm[0])).toContain('cache warm · 42m0s left')
    const cold = panelLines('context', view({ contextLog, cacheLeftMs: 0 }))
    expect(texts(cold[0])).toContain('cache cold · next call re-reads it')
  })

  test('the context list starts level with the top of the chart: Total, its baseline, then the categories highest to lowest', () => {
    const contextLog = [
      { at: 1, percent: 10, tokens: 20_000, parts: { 'System prompt': 6_000, 'MCP tools': 4_000, Messages: 10_000 } },
      { at: 2, percent: 20, tokens: 40_000, parts: { 'System prompt': 6_000, 'MCP tools': 5_000, Messages: 29_000 } },
    ]
    const base = { contextLog, contextLimit: { window: 200_000, threshold: null } }
    const list = (lines: RowItem[][]) => lines.slice(1, 5).map(l => l.at(-1))
    const lines = panelLines('context', view(base))
    expect(lines[0]?.at(-1)?.pick).toBeUndefined()
    expect(list(lines).map(item => item?.text.trimEnd())).toEqual([
      '▸ Total 20% · 40k',
      '  Prompts 14% · 29k',
      '  System Prompt 3.0% · 6.0k',
      '  MCP Tools 2.5% · 5.0k',
    ])
    expect(list(lines).map(item => item?.pick)).toEqual([undefined, 'context:Messages', 'context:System prompt', 'context:MCP tools'])
    const colors = list(lines).map(item => item?.color)
    expect(new Set(colors).size).toBe(colors.length)
    expect(lines.at(-1)?.at(-1)?.text.trimEnd()).toBe('Baseline 5.5% · 11k before any prompt')
    expect(lines.at(-1)?.some(item => item.footer)).toBe(true)

    const one = panelLines('context', view({ ...base, contextSeries: 'MCP tools' }))
    expect(list(one).map(item => item?.pick)).toEqual(['context:', 'context:Messages', 'context:System prompt', undefined])
    expect(list(one).map(item => item?.text[0])).toEqual([' ', ' ', ' ', '▸'])
    expect(one[0]?.map(item => item.text.trim())).toContain('100% · 200k window')
    const stale = panelLines('context', view({ ...base, contextSeries: 'Nothing' }))
    expect(list(stale)[0]?.text.trimEnd()).toBe('▸ Total 20% · 40k')
  })

  test('hovering a context column names its time and swaps the list for that reading, highest first', () => {
    const contextLog = [
      { at: 0, percent: 10, tokens: 20_000, parts: { 'System prompt': 6_000, Messages: 14_000 } },
      { at: 1, percent: 30, tokens: 60_000, parts: { 'System prompt': 6_000, Messages: 54_000 } },
      { at: 60_000, percent: 5, tokens: 10_000, parts: { 'System prompt': 6_000, Messages: 4_000 } },
    ]
    const lines = panelLines('context', view({ contextLog, contextLimit: { window: 200_000, threshold: null } }))
    const hovered = (id: string) => lines.flat().find(item => item.hoverId === id)
    expect(hovered('context-0')?.detail).toMatch(/^\d\d:\d\d$/)
    expect(hovered('context-2')?.detail).toMatch(/^\d\d:\d\d$/)
    expect(hovered('context-3')).toBeUndefined()
    const side = lines.slice(1, 4).map(l => l.at(-1))
    expect(side.map(item => item?.text.trimEnd())).toEqual(['▸ Total 5.0% · 10k', '  System Prompt 3.0% · 6.0k', '  Prompts 2.0% · 4.0k'])
    expect(side.map(item => item?.swaps?.['context-1']?.text.trimEnd())).toEqual(['▸ Total 30% · 60k', '  Prompts 27% · 54k', '  System Prompt 3.0% · 6.0k'])
    expect(side[1]?.swaps?.['context-1']?.color).not.toBe(side[1]?.color)
    for (const item of [...side, lines.at(-1)?.at(-1)]) {
      const lengths = [item?.text, ...Object.values(item?.swaps ?? {}).map(w => w.text)].map(t => t?.length)
      expect(new Set(lengths).size).toBe(1)
    }
    const baseline = lines.at(-1)?.at(-1)
    expect(baseline?.text).toBe('Baseline 3.0% · 6.0k before any prompt')
    expect(baseline?.swaps?.['context-1']?.text).toBe('Baseline 3.0% · 6.0k before any prompt')
    expect(lines.at(-1)?.some(item => item.footer)).toBe(true)
  })

  test('a long context log charts its most recent readings, says so, and stays under the row limit', () => {
    const parts = { 'System prompt': 6_100, 'System tools': 18_400, 'MCP tools': 41_300, 'Custom agents': 9_200, 'Memory files': 12_700, Skills: 15_800 }
    const contextLog = Array.from({ length: 500 }, (_, i) => ({
      at: i * 900_000,
      percent: i % 100,
      tokens: 100_000 + i * 1_000,
      parts: { ...parts, Messages: 100_000 + i * 700 },
      ...(i % 40 === 39 ? { compaction: 'auto' as const } : {}),
    }))
    const lines = panelLines('context', view({ contextLog, contextLimit: { window: 1_000_000, threshold: 967_000 } }))
    expect(JSON.stringify({ lines, gap: ROW_GAP, target: 'main' }).length).toBeLessThan(65_000)
    const items = lines.flat()
    expect(new Set(items.flatMap(item => (item.hoverId ? [item.hoverId] : []))).size).toBe(30)
    expect(items.filter(item => item.hoverId && item.detail)).toHaveLength(30)
    expect(items.some(item => item.text === 'last 30 of 500 readings · hover a column for values')).toBe(true)
    expect(items.some(item => item.text === '💥x12')).toBe(true)
    const few = panelLines('context', view({ contextLog: contextLog.slice(0, 30), contextLimit: { window: 1_000_000, threshold: null } }))
    expect(few.flat().some(item => item.text === 'hover a column for its time and values')).toBe(true)
  })

  test('readings step in from the right edge, then share columns once they overrun the width', () => {
    expect(bucketReadings([false, false, false], 120, 4)).toEqual([
      { column: 111, indexes: [0] },
      { column: 115, indexes: [1] },
      { column: 119, indexes: [2] },
    ])
    expect(bucketReadings([false], 120, 4)).toEqual([{ column: 119, indexes: [0] }])
    const crowded = bucketReadings(Array.from({ length: 240 }, () => false), 120, 4)
    expect(crowded[0]?.column).toBe(0)
    expect(crowded.at(-1)?.column).toBe(119)
    expect(crowded.every(b => b.indexes.length >= 1)).toBe(true)
    expect(crowded.reduce((sum, b) => sum + b.indexes.length, 0)).toBe(240)
    expect(bucketReadings([false, false, true], 120, 4)).toEqual([
      { column: 111, indexes: [0] },
      { column: 115, indexes: [1] },
      { column: 119, indexes: [2] },
    ])
    const squeezed = bucketReadings([false, false, true, false].concat(Array.from({ length: 200 }, () => false)), 120, 4)
    expect(squeezed.some(b => b.indexes.includes(2) && b.indexes[0] === 2)).toBe(true)
  })
})

test('open rows share one size limit, and the hovered row takes its share first', () => {
  const rows = [
    { panel: 'context' as const, size: 80_000 },
    { panel: 'branch' as const, size: 53_000 },
    { panel: 'usage' as const, size: 5_000 },
  ]
  expect([...rowsThatFit(rows, null)]).toEqual(['context', 'usage'])
  expect([...rowsThatFit(rows, 'branch')]).toEqual(['branch', 'usage'])
  expect([...rowsThatFit([{ panel: 'context', size: 100_001 }], 'context')]).toEqual([])
})

test('the usage log lists open months by day and session, newest first, and passed months by day', () => {
  const at = new Date(2026, 10, 1, 9).getTime()
  const file = (session: string, name: string, days: Record<string, number>, turns: number[] = []) => ({
    session,
    name,
    days: Object.fromEntries(Object.entries(days).map(([date, tokens]) => [date, { tokens, costStart: 0, costEnd: 1, agents: { main: tokens }, models: { 'claude-fable-5-2': tokens }, parts: { 'main\tclaude-fable-5-2\thigh': { tokens, costUsd: 1 } } }])),
    turns: turns.map((t, n) => ({ id: `${session}${n}`, session, at: t, tokens: 1, input: 1, cacheRead: 0, output: 0, apiMs: 1, spanMs: 1, costUsd: null, linesAdded: 0, linesRemoved: 0, files: 0 })),
  })
  const logs = usageLogOf(
    [file('a', 'alpha', { '2026-11-01': 100, '2026-11-02': 300 }, [at, at + 60_000]), file('b', '', { '2026-11-01': 900 }), file('a', 'alpha', { '2026-10-31': 50 })],
    { '2026-07': [{ date: '2026-07-04', tokens: 5, costUsd: null }], '2026-10': [{ date: '2026-10-31', tokens: 50, costUsd: 1 }] },
  )
  expect(logs.map(m => m.month)).toEqual(['2026-11', '2026-10', '2026-07'])
  expect(logs[0]?.days.map(d => [d.date, d.tokens, d.costUsd])).toEqual([['2026-11-02', 300, 1], ['2026-11-01', 1000, 2]])
  expect(logs[0]?.days[1]?.sessions.map(s => [s.id, s.tokens, s.turns])).toEqual([['b', 900, 0], ['a', 100, 2]])
  expect(logs[0]?.days[1]?.sessions[1]).toMatchObject({ agents: [{ name: 'main', tokens: 100 }], models: [{ name: 'claude-fable-5-2', tokens: 100 }], parts: [{ agent: 'main', model: 'claude-fable-5-2', effort: 'high', tokens: 100, costUsd: 1, turns: null }] })
  const saved = parseSessionFile(JSON.parse(serializeSessionFile(file('a', 'alpha', { '2026-11-01': 100 }))))
  expect(saved?.days['2026-11-01']?.parts).toEqual({ 'main\tclaude-fable-5-2\thigh': { tokens: 100, costUsd: 1 } })
  expect(parseSessionFile({ version: 1, session: 'x', days: { '2026-11-01': { tokens: 5, costStart: 0, costEnd: 1, parts: { 'a\tm\t': { tokens: 5, costUsd: null, turns: 2 }, bad: 3 } } }, turns: [] })?.days['2026-11-01']?.parts).toEqual({ 'a\tm\t': { tokens: 5, costUsd: null, turns: 2 } })
  expect(logs[1]?.days[0]?.sessions.map(s => s.id)).toEqual(['a'])
  const levels = { session: 'e', name: '', turns: [], days: { '2026-11-01': { tokens: 30, costStart: 0, costEnd: 1, models: { 'claude-fable-5-2	high': 20, 'claude-fable-5-2	low': 5, 'claude-haiku-5-5': 5 } } } }
  expect(usageLogOf([levels], {})[0]?.days[0]?.sessions[0]?.models).toEqual([{ name: 'claude-fable-5-2', tokens: 25 }, { name: 'claude-haiku-5-5', tokens: 5 }])
  expect(summarize(ledgerOf([levels]), '2026-11-01', 30).week?.models).toEqual([{ name: 'claude-fable-5-2', tokens: 25 }, { name: 'claude-haiku-5-5', tokens: 5 }])
  expect(logs[2]).toEqual({ month: '2026-07', days: [{ date: '2026-07-04', tokens: 5, costUsd: null, sessions: [] }] })
})
