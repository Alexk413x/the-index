import { describe, expect, test } from 'claude-code/testing'

import type { IndexSwarm } from '../types'

import {
  EMPTY_TOTALS,
  MAIN,
  buildLines,
  cacheGlyph,
  fiveHourGlyph,
  modelWindowLabel,
  contextGlyph,
  nextChangeMs,
  dimHex,
  fmtCost,
  fmtDur,
  fmtClock,
  fmtMs,
  fmtNum,
  fmtPercent,
  fmtStamp,
  fmtUntil,
  createdLines,
  gitLinks,
  lineText,
  mergeRateLimit,
  messagesNotice,
  modelLabel,
  parseLimitTracks,
  patchLineCounts,
  readConfig,
  repoWebFromRemote,
  resetsOf,
  parseSwarmStatus,
  trackLimit,
  type Snapshot,
} from '../hooks/lib/format'
import {
  applyBase,
  applyPr,
  applyStatus,
  emptyGit,
  parsePullRequests,
  accountAskedAt,
  accountModelLimits,
  accountWeekLimit,
  parseAccountCache,
  parseAccountUsage,
  parseSharedLimits,
  parseWorktrees,
  samePath,
  serializeSharedLimits,
  worktreeGitDir,
  worktreeName,
} from '../hooks/lib/git'

const NOW = 1_800_000_000_000

function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {
    now: NOW,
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

describe('formatters match statusline.py', () => {
  test('clock, stamp and percent text', () => {
    const at = new Date(2026, 9, 4, 7, 5, 9).getTime()
    expect(fmtClock(at)).toBe('07:05')
    expect(fmtClock(at, true)).toBe('07:05:09')
    expect(fmtStamp(at)).toBe('10-04 07:05')
    expect(fmtStamp(at, true)).toBe('10-04 07:05:09')
    expect([0, 0.04, 0.1, 9.96, 10, 54.4].map(fmtPercent)).toEqual(['0%', '<0.1%', '0.1%', '10.0%', '10%', '54%'])
  })

  test('numbers, money and durations', () => {
    expect(fmtNum(999)).toBe('999')
    expect(fmtNum(1234)).toBe('1.2k')
    expect(fmtNum(12_345)).toBe('12k')
    expect(fmtNum(2_500_000)).toBe('2.5M')
    expect(fmtCost(1.456)).toBe('1.46')
    expect(fmtCost(0.0034)).toBe('0.0034')
    expect(fmtCost(0)).toBe('0.00')
    expect(fmtDur(59)).toBe('59s')
    expect(fmtDur(61)).toBe('1m1s')
    expect(fmtDur(3700)).toBe('1h1m')
    expect(fmtDur(90_000)).toBe('1d1h')
    expect(fmtMs(250)).toBe('250ms')
    expect(fmtMs(2500)).toBe('2.5s')
    expect(fmtMs(75_000)).toBe('1m15s')
    expect(fmtUntil(NOW + 2 * 3600_000 + 5 * 60_000, NOW)).toBe('2h5m')
    expect(fmtUntil(NOW - 1, NOW)).toBe('0m')
  })

  test('model ids read as display names', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelLabel('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
    expect(modelLabel('claude-sonnet-5-5[1m]')).toBe('Sonnet 5.5 (1M context)')
    expect(modelLabel('some-gateway-model')).toBe('some-gateway-model')
  })

  test('remotes become web URLs', () => {
    expect(repoWebFromRemote('git@github.com:acme/app.git')).toBe('https://github.com/acme/app')
    expect(repoWebFromRemote('ssh://git@github.com/acme/app')).toBe('https://github.com/acme/app')
    expect(repoWebFromRemote('http://example.com/acme/app.git')).toBe('https://example.com/acme/app')
    expect(repoWebFromRemote('/srv/repo')).toBe('')
  })

  test('a created file counts each of its lines', () => {
    expect(createdLines('a\nb\nc\n')).toBe(3)
    expect(createdLines('a\nb')).toBe(2)
    expect(createdLines('')).toBe(0)
  })

  test('patch hunks count added and removed lines', () => {
    expect(patchLineCounts([{ lines: [' a', '-b', '+c', '+d'] }, { lines: ['-e'] }])).toEqual({ added: 2, removed: 2 })
  })
})

describe('config', () => {
  test('defaults draw every segment at the script dim level', () => {
    const cfg = readConfig({})
    expect(cfg.dim).toBe(0.95)
    expect(cfg.show.rate_limits).toBe(true)
    expect(cfg.colors.high).toBe(dimHex('#d75f00', 0.95))
    expect(cfg.cacheTtlMs).toBe(3_600_000)
  })

  test('toggles, colours and dim apply', () => {
    const cfg = readConfig({ dim: 0.5, show_calls: false, color_model: '#ffffff', color_bad: 'nonsense', cache_ttl: '5m' })
    expect(cfg.show.calls).toBe(false)
    expect(cfg.colors.model).toBe('#808080')
    expect(cfg.colors.bad).toBe(dimHex('#c80000', 0.5))
    expect(cfg.cacheTtlMs).toBe(300_000)
  })
})

describe('band lines', () => {
  test('before the first call every value is a placeholder', () => {
    const lines = buildLines(snapshot(), readConfig({}))
    expect(lines).toHaveLength(2)
    expect(lineText(lines[0] ?? [])).toBe('Unknown ░░ | ☀ ░░m ○ ░░% ◈ ░░% ⧈ ░░% ░d░░h')
    expect(lineText(lines[1] ?? [])).toBe(
      'Δ »░ ↑░░ ⤒░░░░ ⤓░░░░ ↓░░░░ ↯░░ ⌖░░% ≡+░░ -░░ ◷ ░░s $░.░░ | Σ ◦░ »░ ↑░░░ ⤒░░░░░ ⤓░░░░░ ↓░░░░ ↯░░ ⌖░░% ░░% ≡+░░░ -░░░ ◷ ░░m░░s $░.░░',
    )
  })

  test('the main view reads the main loop, a subagent view reads that agent', () => {
    const snap = snapshot({
      agents: {
        [MAIN]: { model: 'claude-opus-5-5', effort: 'high' },
        a1: { model: 'claude-sonnet-5-5', effort: 'low' },
      },
      host: { sessionName: 'peer', bridged: false, ide: 'VS Code', agent: '', project: 'app' },
    })
    const cfg = readConfig({})
    expect(lineText(buildLines(snap, cfg)[0] ?? [])).toStartWith('peer | Claude Opus 5.5 high | VS Code | ')
    const sub = buildLines(snap, cfg, { id: 'a1', type: 'Explore', status: 'running', label: 'scan' })
    expect(lineText(sub[0] ?? [])).toStartWith('peer | ⤷ Explore scan Sonnet 5.5 low running | VS Code | ')
    const off = buildLines(snap, readConfig({ show_agent_view: false }), {
      id: 'a1',
      type: 'Explore',
      status: 'running',
      label: '',
    })
    expect(lineText(off[0] ?? [])).toStartWith('peer | Claude Opus 5.5 high')
  })

  test('telemetry, gauges and git render like the script', () => {
    const snap = snapshot({
      turn: {
        turnId: 't',
        calls: 3,
        input: 12,
        cacheWrite: 1500,
        cacheRead: 48_000,
        output: 800,
        apiMs: 4000,
        costStartUsd: 1,
        costUsd: 0.12,
        linesAdded: 3,
        linesRemoved: 1,
        files: ['a.ts'],
        start: 0,
        end: 4000,
      },
      totals: {
        ...EMPTY_TOTALS,
        requests: 5,
        turns: 2,
        input: 100,
        output: 3000,
        tpsSum: 300,
        tpsCalls: 4,
        cacheWrite: 20_000,
        cacheRead: 80_000,
        apiMs: 65_000,
        ewmaHit: 0.9,
        linesAdded: 40,
        linesRemoved: 7,
        lastResponseAt: NOW - 10 * 60_000,
      },
      usage: {
        startedAt: NOW - 3_725_000,
        contextPercent: 45,
        contextTokens: 90_000,
        costUsd: 1.5,
        sevenDay: { usedPercentage: 61, resetsAt: NOW - 1 },
        compactions: 2,
      },
      git: {
        ...emptyGit('git@github.com:acme/app.git'),
        branch: 'feat/x',
        branchPushed: true,
        filesAdded: 1,
        filesModified: 2,
        linesAdded: 10,
        linesRemoved: 4,
        prBaseRef: 'origin/main',
        prBaseName: 'main',
        prAhead: 3,
        prFilesModified: 4,
        prLinesAdded: 50,
        prLinesRemoved: 9,
      },
      host: { sessionName: '', bridged: false, ide: '', agent: '', project: 'app' },
      agents: { [MAIN]: { model: 'claude-opus-5-5' } },
    })
    const lines = buildLines(snap, readConfig({}))
    expect(lineText(lines[0] ?? [])).toBe(
      'Claude Opus 5.5 ░░ | ☀ 50m 💥💥 ◑ 45% 1h2m ◈ ░░% ⧈ ░░% ░d░░h',
    )
    expect(lineText(lines[1] ?? [])).toBe(
      'Δ »3 ↑50k ⤒1.5k ⤓48k ↓800 ↯200 ⌖96% ≡+3 -1 ◷ 4.0s $0.12 | Σ ◦2 »5 ↑100k ⤒20k ⤓80k ↓3.0k ↯75 ⌖79% 90% ≡+40 -7 ◷ 1m5s $1.50',
    )
    expect(lineText(lines[2] ?? [])).toBe('□ app | ⎇ feat/x ◻ 1 2 0 ≡ +10 -4 | ↑3 ↓0 ⎇ origin/main ◻ 0 4 0 ≡ +50 -9')
    expect(gitLinks(snap.git)).toEqual({
      repo: 'https://github.com/acme/app/tree/main',
      pulls: 'https://github.com/acme/app/pulls',
      branch: 'https://github.com/acme/app/tree/feat%2Fx',
      base: { label: 'Create PR', url: 'https://github.com/acme/app/compare/main...feat%2Fx?expand=1' },
    })
  })

  test('totals kept from a build without an output count show placeholders, not NaN', () => {
    const totals = { ...EMPTY_TOTALS, requests: 2, input: 10, cacheRead: 90, apiMs: 2000 }
    delete (totals as { output?: number }).output
    const line = lineText(buildLines(snapshot({ totals }), readConfig({}))[1] ?? [])
    expect(line).toContain('↓░░░░ ↯░░')
    expect(line).not.toContain('NaN')
  })

  test('a 5-hour window draws before the 7-day one only when the API reports it', () => {
    const base = { startedAt: NOW, contextPercent: 10, contextTokens: 1, costUsd: null, compactions: 0 }
    const sevenDay = { usedPercentage: 61, resetsAt: NOW + 2 * 86_400_000 }
    const week = `◈ ░░% ⧈ 61% ${fmtUntil(sevenDay.resetsAt, NOW)}`
    const without = lineText(buildLines(snapshot({ usage: { ...base, sevenDay } }), readConfig({}))[0] ?? [])
    expect(without).toEndWith(week)
    expect(without).not.toContain('◶')
    expect(without).not.toContain('◷')
    const fiveHour = { usedPercentage: 30, resetsAt: NOW + 3 * 3_600_000 }
    const withFive = lineText(buildLines(snapshot({ usage: { ...base, fiveHour, sevenDay } }), readConfig({}))[0] ?? [])
    expect(withFive).toEndWith(`${fiveHourGlyph(fiveHour, NOW)} 30% ${fmtUntil(fiveHour.resetsAt, NOW)} ${week}`)
    const expired = lineText(buildLines(snapshot({ usage: { ...base, fiveHour: { usedPercentage: 30, resetsAt: NOW - 1 }, sevenDay } }), readConfig({}))[0] ?? [])
    expect(expired).toBe(without)
  })

  test('the 5-hour glyph turns a quarter for each quarter of the window used', () => {
    const left = (hours: number) => fiveHourGlyph({ usedPercentage: 1, resetsAt: NOW + hours * 3_600_000 }, NOW)
    expect([left(4.9), left(3), left(2), left(0.5)]).toEqual(['◷', '◶', '◵', '◴'])
    expect(fiveHourGlyph(null, NOW)).toBe('◷')
  })

  test('the Fable gauge draws before the 7-day one, and another model window after it, named', () => {
    const sevenDay = { usedPercentage: 61, resetsAt: NOW + 2 * 86_400_000 }
    const fable = { kind: 'seven_day_fable', usedPercentage: 12, resetsAt: NOW + 86_400_000 }
    const usage = { startedAt: NOW, contextPercent: 10, contextTokens: 1, costUsd: null, compactions: 0, sevenDay, otherLimits: [fable, { ...fable, kind: 'spend_limit' }] }
    const line = lineText(buildLines(snapshot({ usage }), readConfig({}))[0] ?? [])
    expect(line).toEndWith(`◈ 12% ${fmtUntil(fable.resetsAt, NOW)} ⧈ 61% ${fmtUntil(sevenDay.resetsAt, NOW)}`)
    const opus = { ...fable, kind: 'seven_day_opus' }
    const named = lineText(buildLines(snapshot({ usage: { ...usage, otherLimits: [opus] } }), readConfig({}))[0] ?? [])
    expect(named).toEndWith(`◈ ░░% ⧈ 61% ${fmtUntil(sevenDay.resetsAt, NOW)} ⧈ Opus 12% ${fmtUntil(opus.resetsAt, NOW)}`)
    expect(modelWindowLabel('seven_day_fable')).toBe('Fable')
    expect(modelWindowLabel('seven_day')).toBeNull()
    expect(modelWindowLabel('five_hour')).toBeNull()
  })

  test('toggled-off segments leave the band', () => {
    const cfg = readConfig({
      show_model: false,
      show_cache: false,
      show_context: false,
      show_uptime: false,
      show_rate_limits: false,
      show_calls: false,
      show_totals: false,
    })
    expect(buildLines(snapshot(), cfg)).toHaveLength(0)
  })
})

describe('git links', () => {
  const base = {
    ...emptyGit('git@github.com:acme/app.git'),
    branch: 'feat/x',
    prBaseRef: 'origin/main',
    prBaseName: 'main',
  }
  const host = { sessionName: '', bridged: false, ide: '', agent: '', project: 'app' }

  test('an unpushed branch has only the repo and PR list links', () => {
    expect(gitLinks({ ...base, branchPushed: false })).toEqual({
      repo: 'https://github.com/acme/app/tree/main',
      pulls: 'https://github.com/acme/app/pulls',
    })
  })

  test('on the base branch, the base link views its commit history', () => {
    expect(gitLinks({ ...base, branch: 'main', branchPushed: true })).toEqual({
      repo: 'https://github.com/acme/app/tree/main',
      pulls: 'https://github.com/acme/app/pulls',
      branch: 'https://github.com/acme/app/tree/main',
      base: { label: 'View Commits', url: 'https://github.com/acme/app/commits/main' },
    })
  })

  test('an open PR shows its number before the base name, and the base link views it', () => {
    const git = { ...base, branchPushed: true, prNumber: 42, prLink: 'https://github.com/acme/app/pull/42' }
    const lines = buildLines(snapshot({ git, host }), readConfig({}))
    expect(lines[2]?.[2]?.some(s => s.text === '#42 origin/main')).toBe(true)
    expect(gitLinks(git).base).toEqual({ label: 'View PR #42', url: 'https://github.com/acme/app/pull/42' })
  })

  test('a remote that is not a web host has no links', () => {
    expect(gitLinks({ ...emptyGit(''), branch: 'feat/x', branchPushed: true })).toEqual({})
  })
})

describe('pull requests', () => {
  test('gh pr list JSON reads as pull requests, skipping malformed entries', () => {
    expect(
      parsePullRequests([
        { number: 7, title: 'Fix', url: 'https://github.com/a/b/pull/7', headRefName: 'fix/x' },
        { number: 'x', url: 'u' },
        'nope',
      ]),
    ).toEqual([{ number: 7, title: 'Fix', url: 'https://github.com/a/b/pull/7', branch: 'fix/x' }])
    expect(parsePullRequests(undefined)).toEqual([])
  })
})

describe('git parsing', () => {
  test('status, base and PR diff fold into a snapshot', () => {
    const snap = emptyGit('')
    applyStatus(
      snap,
      ['# branch.oid abc', '# branch.head feat', '1 .M N... a', '1 A. N... b', '1 D. N... c', '? d'].join('\n'),
    )
    expect(snap).toMatchObject({ branch: 'feat', filesAdded: 2, filesModified: 1, filesDeleted: 1 })
    applyBase(snap, 'refs/remotes/origin/HEAD\trefs/remotes/origin/main\nrefs/remotes/origin/main\t')
    expect(snap.prBaseRef).toBe('origin/main')
    applyPr(snap, ':100644 100644 a b M\tx\n:000000 100644 0 c A\ty\n5\t2\tx\n1\t0\ty', '1\t4')
    expect(snap).toMatchObject({ prFilesModified: 1, prFilesAdded: 1, prLinesAdded: 6, prLinesRemoved: 2, prBehind: 1, prAhead: 4 })
  })

  test('local base on the base branch has no PR section', () => {
    const snap = emptyGit('')
    snap.branch = 'main'
    applyBase(snap, 'refs/heads/main\t')
    expect(snap.prBaseRef).toBe('')
  })
})

describe('shared rate limits', () => {
  test('the latest reading wins; readings of one age fall back to the newest window, then the higher reading', () => {
    const resetsAt = NOW + 3 * 86_400_000
    const full = { usedPercentage: 100, resetsAt }
    const afterReset = { usedPercentage: 26, resetsAt }
    expect(mergeRateLimit([{ limit: full, at: NOW - 3_600_000 }, { limit: afterReset, at: NOW }], NOW)).toEqual({ limit: afterReset, at: NOW })
    expect(mergeRateLimit([{ limit: afterReset, at: NOW }, { limit: full, at: NOW - 3_600_000 }], NOW)?.limit).toEqual(afterReset)
    expect(mergeRateLimit([{ limit: afterReset, at: 0 }, { limit: full, at: NOW - 3_600_000 }], NOW)?.limit).toEqual(full)
    const a = { usedPercentage: 30, resetsAt: NOW + 60_000 }
    const b = { usedPercentage: 10, resetsAt: NOW + 3_600_000 }
    expect(mergeRateLimit([{ limit: a, at: 0 }, { limit: b, at: 0 }], NOW)?.limit).toEqual(b)
    expect(mergeRateLimit([{ limit: a, at: 0 }, { limit: { usedPercentage: 35, resetsAt: NOW + 120_000 }, at: 0 }], NOW)?.limit.usedPercentage).toBe(35)
    expect(mergeRateLimit([null, undefined, { limit: null, at: NOW }], NOW)).toBeNull()
  })

  test('a reading whose window has ended is dropped, however late it was read', () => {
    const ended = { usedPercentage: 90, resetsAt: NOW - 1 }
    const open = { usedPercentage: 4, resetsAt: NOW + 86_400_000 }
    expect(mergeRateLimit([{ limit: ended, at: NOW }, { limit: open, at: NOW - 60_000 }], NOW)?.limit).toEqual(open)
    expect(mergeRateLimit([{ limit: ended, at: NOW }], NOW)).toBeNull()
    expect(mergeRateLimit([{ limit: { usedPercentage: 7, resetsAt: 0 }, at: NOW }], NOW)?.limit).toEqual({ usedPercentage: 7, resetsAt: 0 })
  })

  test('a later, lower reading of one window counts a reset, once, and a new window starts the count over', () => {
    const resetsAt = NOW + 3 * 86_400_000
    const at = (usedPercentage: number, time: number, window = resetsAt) => ({ limit: { usedPercentage, resetsAt: window }, at: time })
    const first = trackLimit(undefined, at(100, NOW))
    expect(first).toEqual({ resetsAt, last: 100, lastAt: NOW, resets: 0 })
    const reset = trackLimit(first, at(26, NOW + 1000))
    expect(reset).toEqual({ resetsAt, last: 26, lastAt: NOW + 1000, resets: 1 })
    expect(trackLimit(reset, at(26, NOW + 2000)).resets).toBe(1)
    expect(trackLimit(reset, at(40, NOW + 2000)).resets).toBe(1)
    expect(trackLimit(reset, at(100, NOW + 500))).toEqual(reset)
    expect(trackLimit(first, at(97, NOW + 1000)).resets).toBe(0)
    expect(trackLimit(trackLimit(reset, at(80, NOW + 3000)), at(3, NOW + 4000)).resets).toBe(2)
    expect(trackLimit(reset, at(2, NOW + 5000, resetsAt + 7 * 86_400_000))).toEqual({ resetsAt: resetsAt + 7 * 86_400_000, last: 2, lastAt: NOW + 5000, resets: 0 })
    expect(trackLimit(reset, at(90, NOW + 5000, resetsAt - 7 * 86_400_000))).toEqual(reset)
    expect(trackLimit({ ...first, resetsAt: 0 }, at(10, NOW + 1000, 0)).resets).toBe(0)
    expect(resetsOf(reset, { usedPercentage: 26, resetsAt: resetsAt + 1000 })).toBe(1)
    expect(resetsOf(reset, { usedPercentage: 26, resetsAt: resetsAt + 7 * 86_400_000 })).toBe(0)
    expect(resetsOf(undefined, { usedPercentage: 26, resetsAt })).toBe(0)
  })

  test('the saved reset counts keep only whole entries of windows still open', () => {
    const open = { resetsAt: NOW + 1000, last: 26, lastAt: NOW - 5, resets: 1 }
    const saved = { seven_day: open, five_hour: { ...open, resetsAt: NOW - 1 }, broken: { resetsAt: NOW + 1000, last: 'x' }, text: 'no' }
    expect(parseLimitTracks(saved, NOW)).toEqual({ seven_day: open })
    expect(parseLimitTracks(null, NOW)).toEqual({})
  })

  test('a counted reset adds 100 to the shown figure and keeps the colour of the current reading', () => {
    const sevenDay = { usedPercentage: 26, resetsAt: NOW + 2 * 86_400_000, resets: 1 }
    const fable = { kind: 'seven_day_fable', usedPercentage: 5, resetsAt: NOW + 86_400_000, resets: 2 }
    const usage = { startedAt: NOW, contextPercent: 10, contextTokens: 1, costUsd: null, compactions: 0, sevenDay, otherLimits: [fable] }
    const cfg = readConfig({})
    const line = buildLines(snapshot({ usage }), cfg)[0] ?? []
    expect(lineText(line)).toEndWith(`◈ 205% ${fmtUntil(fable.resetsAt, NOW)} ⧈ 126% ${fmtUntil(sevenDay.resetsAt, NOW)}`)
    const plain = buildLines(snapshot({ usage: { ...usage, sevenDay: { usedPercentage: 26, resetsAt: sevenDay.resetsAt } } }), cfg)[0] ?? []
    const colorOf = (parts: typeof line, text: string) => parts.flat().find(seg => seg.text === text)?.color
    expect(colorOf(line, '126%')).toBe(colorOf(plain, '26%'))
  })

  test('the file keeps statusline.py seconds-based shape', () => {
    const text = serializeSharedLimits({ fiveHour: null, sevenDay: { usedPercentage: 12, resetsAt: 1_700_000_000_000 } })
    expect(JSON.parse(text)).toEqual({ seven_day: { used_percentage: 12, resets_at: 1_700_000_000 } })
    expect(parseSharedLimits(JSON.parse(text))).toEqual({ fiveHour: null, sevenDay: { usedPercentage: 12, resetsAt: 1_700_000_000_000 } })
    const both = serializeSharedLimits({ fiveHour: { usedPercentage: 40, resetsAt: 1_700_000_100_000 }, sevenDay: null })
    expect(JSON.parse(both)).toEqual({ five_hour: { used_percentage: 40, resets_at: 1_700_000_100 } })
    expect(parseSharedLimits(JSON.parse(both)).fiveHour).toEqual({ usedPercentage: 40, resetsAt: 1_700_000_100_000 })
  })

  test('the account usage reply gives its limits, surfaces and model shares, and the band takes the per-model ones', () => {
    const resets = '2026-11-11T14:00:00.156901+00:00'
    const reply = {
      limits: [
        { kind: 'weekly_all', percent: 67, severity: 'normal', resets_at: resets, scope: null },
        { kind: 'weekly_scoped', percent: 15, severity: 'warning', resets_at: resets, scope: { model: { id: null, display_name: 'Fable' }, surface: null } },
        { kind: 'weekly_scoped', percent: null, scope: { model: { display_name: 'Opus' } } },
      ],
      seven_day_breakdown: { rows: [{ key: 'claude_code', display_name: 'Claude Code', percent: 99 }, { key: 'x' }] },
      weekly_scoped_shares: [{ limit_index: 1, used_percent_of_weekly: 8, allowance_percent_of_weekly: 50 }],
      extra_usage: { is_enabled: false },
    }
    const at = Date.parse(resets)
    const account = parseAccountUsage(reply, NOW)
    expect(account).toEqual({
      fetchedAt: NOW,
      limits: [
        { kind: 'seven_day', label: 'Weekly', usedPercentage: 67, resetsAt: at, severity: 'normal' },
        { kind: 'seven_day_fable', label: 'Fable', usedPercentage: 15, resetsAt: at, severity: 'warning' },
      ],
      surfaces: [{ name: 'Claude Code', percent: 99 }],
      shares: [{ label: 'Fable', usedPercent: 8, allowancePercent: 50 }],
      extraUsage: false,
    })
    expect(accountModelLimits(account)).toEqual([{ kind: 'seven_day_fable', usedPercentage: 15, resetsAt: at }])
    expect(accountModelLimits(null)).toEqual([])
    expect(accountWeekLimit(account)).toEqual({ usedPercentage: 67, resetsAt: at })
    expect(accountWeekLimit(null)).toBeNull()
    expect(accountAskedAt({ fetchedAt: NOW, reply })).toBe(NOW)
    expect(accountAskedAt({ fetchedAt: NOW - 600_000, askedAt: NOW, reply })).toBe(NOW)
    expect(accountAskedAt(null)).toBe(0)
    expect(parseAccountCache({ fetchedAt: NOW - 600_000, askedAt: NOW, reply })?.fetchedAt).toBe(NOW - 600_000)
    expect(parseAccountUsage('none', NOW)).toBeNull()
    expect(parseAccountUsage({}, NOW)).toEqual({ fetchedAt: NOW, limits: [], surfaces: [], shares: [], extraUsage: null })
    expect(parseAccountCache({ fetchedAt: NOW, reply })).toEqual(account)
    expect(parseAccountCache({ fetchedAt: NOW, reply: null })).toBeNull()
    expect(parseAccountCache({ reply })).toBeNull()
    expect(readConfig({}).accountLimits).toBe(true)
    expect(readConfig({ account_limits: false }).accountLimits).toBe(false)
  })
})

describe('glyphs', () => {
  test('the context circle fills in five unicode steps or nine nerd-font slices', () => {
    expect([0, 10, 40, 60, 90].map(p => contextGlyph(p, 'unicode')).join('')).toBe('○◔◑◕●')
    expect(contextGlyph(0, 'nerd').codePointAt(0)).toBe(0xf0766)
    expect(contextGlyph(13, 'nerd').codePointAt(0)).toBe(0xf0a9e)
    expect(contextGlyph(100, 'nerd').codePointAt(0)).toBe(0xf0aa5)
  })

  test('the cache glyph cools from sun to snowflake', () => {
    expect([0.9, 0.4, 0.2, 0.05, 0].map(cacheGlyph).join('')).toBe('☀☼☼❅❄')
  })

  test('a linked Remote Control session leads the session name', () => {
    const host = { sessionName: 'peer', bridged: true, ide: '', agent: '', project: '' }
    const idle = buildLines(snapshot({ host }), readConfig({}))
    expect(lineText(idle[0] ?? [])).toStartWith('○ peer | ')
    const watched = buildLines(snapshot({ host, clients: 1 }), readConfig({}))
    expect(watched[0]?.[0]?.[0]?.color).toBe(readConfig({}).colors.good)
    expect(watched[0]?.[0]?.[0]?.text).toBe('●')
    const off = buildLines(snapshot({ host }), readConfig({ show_remote: false }))
    expect(lineText(off[0] ?? [])).toStartWith('peer | ')
  })
})

describe('redraw schedule', () => {
  test('idle bands redraw once a minute', () => {
    expect(nextChangeMs(snapshot(), readConfig({}))).toBe(60_000)
  })

  test('a warm cache redraws when its minute ticks over, then every second', () => {
    const cfg = readConfig({ cache_ttl: '5m' })
    const warm = snapshot({ totals: { ...EMPTY_TOTALS, lastResponseAt: NOW - 30_500 } })
    expect(nextChangeMs(warm, cfg)).toBe(29_501)
    const last = snapshot({ totals: { ...EMPTY_TOTALS, lastResponseAt: NOW - 250_000 } })
    expect(nextChangeMs(last, cfg)).toBe(1000)
  })
})

describe('worktrees', () => {
  const repo = { ...emptyGit(''), branch: 'main' }
  const host = { sessionName: '', bridged: false, ide: '', agent: '', project: 'app' }

  test('the device-wide count of extra worktrees follows the folder', () => {
    const lines = buildLines(snapshot({ git: repo, host, worktrees: 3 }), readConfig({}))
    expect(lineText(lines[lines.length - 1] ?? [])).toBe('□ app | ⑂ 3 | ⎇ main ◻ 0 0 0 ≡ +0 -0')
    const one = buildLines(snapshot({ git: repo, host, worktrees: 1 }), readConfig({}))
    expect(lineText(one[one.length - 1] ?? [])).toBe('□ app | ⑂ 1 | ⎇ main ◻ 0 0 0 ≡ +0 -0')
  })

  test('a folder that is not a git repo still draws its name and the count', () => {
    const lines = buildLines(snapshot({ git: null, host: { ...host, project: 'Plugins' }, worktrees: 4 }), readConfig({}))
    expect(lineText(lines[lines.length - 1] ?? [])).toBe('□ Plugins | ⑂ 4')
  })

  test('no extra worktree on the device draws no count', () => {
    for (const worktrees of [undefined, 0]) {
      const lines = buildLines(snapshot({ git: repo, host, worktrees }), readConfig({}))
      expect(lineText(lines[lines.length - 1] ?? [])).toBe('□ app | ⎇ main ◻ 0 0 0 ≡ +0 -0')
    }
  })

  test('show_worktrees off hides the count', () => {
    const lines = buildLines(snapshot({ git: repo, host, worktrees: 2 }), readConfig({ show_worktrees: false }))
    expect(lineText(lines[lines.length - 1] ?? [])).not.toContain('⑂')
  })

  test('the porcelain list keeps checked-out worktrees and drops bare and prunable ones', () => {
    const porcelain = [
      'worktree C:/src/app',
      'HEAD 1111111',
      'branch refs/heads/main',
      '',
      'worktree C:/src/app-feat',
      'HEAD 2222222',
      'branch refs/heads/feat/x',
      '',
      'worktree C:/src/app-detached',
      'HEAD 3333333',
      'detached',
      '',
      'worktree C:/src/app-gone',
      'HEAD 4444444',
      'branch refs/heads/old',
      'prunable gitdir file points to non-existent location',
      '',
      'worktree C:/src/bare.git',
      'bare',
    ].join('\r\n')
    expect(parseWorktrees(porcelain)).toEqual([
      { path: 'C:/src/app', branch: 'main' },
      { path: 'C:/src/app-feat', branch: 'feat/x' },
      { path: 'C:/src/app-detached', branch: '' },
    ])
  })

  test('a linked worktree reads its git dir from its .git file', () => {
    expect(worktreeGitDir('C:/src/app-feat', 'gitdir: C:\\src\\app\\.git\\worktrees\\app-feat\n')).toBe('C:/src/app/.git/worktrees/app-feat')
    expect(worktreeGitDir('/src/app-feat', 'gitdir: ../app/.git/worktrees/app-feat')).toBe('/src/app-feat/../app/.git/worktrees/app-feat')
    expect(worktreeGitDir('C:/src/app', null)).toBe('C:/src/app/.git')
  })

  test('paths compare across slash styles, and drive letters ignore case', () => {
    expect(samePath('C:\\src\\app\\', 'c:/src/app')).toBe(true)
    expect(samePath('/src/App', '/src/app')).toBe(false)
    expect(worktreeName('C:/src/app-feat/')).toBe('app-feat')
  })
})

describe('the sentinel-swarm button', () => {
  const IDLE = { state: 'idle', open: 0, agents: [] } as const

  test('an older swarm_status reply with only running and repo reads as no open tasks and no agents', () => {
    expect(parseSwarmStatus({ text: '{"running": true, "repo": "/work/app"}' })).toEqual({ state: 'running', open: 0, agents: [] })
    expect(parseSwarmStatus({ text: '{"running": false, "repo": "/work/app"}' })).toEqual(IDLE)
  })

  test('the current reply carries the open task count and the agents', () => {
    const reply = {
      running: true,
      repo: '/work/app',
      tasks: { open: 4, done: 2 },
      agents: [
        { session_id: 's-1', name: 'coder-a', role: 'coder', run_id: 3, ended: false },
        { session_id: 's-2', name: 'lead-x', role: 'lead', run_id: 3, ended: true },
      ],
    }
    expect(parseSwarmStatus({ text: JSON.stringify(reply) })).toEqual({
      state: 'running',
      open: 4,
      agents: [
        { sessionId: 's-1', name: 'coder-a', role: 'coder', runId: 3, ended: false },
        { sessionId: 's-2', name: 'lead-x', role: 'lead', runId: 3, ended: true },
      ],
    })
    expect(parseSwarmStatus({ text: JSON.stringify({ running: false, repo: '/work/app', tasks: null, agents: [] }) })).toEqual(IDLE)
  })

  test('a reply that is not a status object, or carries malformed fields, reads as idle with what is valid', () => {
    for (const text of ['{"running": "true"}', '[true]', 'not json', '']) expect(parseSwarmStatus({ text }).state).toBe('idle')
    expect(parseSwarmStatus({})).toEqual(IDLE)
    const messy = { running: true, tasks: { open: '4' }, agents: [null, 7, { session_id: 's-1' }, { session_id: 's-2', name: 'a', role: 'coder', run_id: 1 }] }
    expect(parseSwarmStatus({ text: JSON.stringify(messy) })).toEqual({ state: 'running', open: 0, agents: [{ sessionId: 's-2', name: 'a', role: 'coder', runId: 1, ended: false }] })
    expect(parseSwarmStatus({ text: JSON.stringify({ running: true, tasks: { open: -2 } }) }).open).toBe(0)
  })

  test('the Messages answer is passed on unless it only says the pane opened', () => {
    expect(messagesNotice('Agent Messages pane opened.')).toBe('')
    expect(messagesNotice("Agent Messages pane opened on peer's messages.")).toBe('')
    expect(messagesNotice('Widen Window to Display Pane')).toBe('Widen Window to Display Pane')
    expect(messagesNotice(undefined)).toBe('')
  })

  test('a reply answered by a hook with only a result string reads the same', () => {
    expect(parseSwarmStatus({ result: '{"running": true, "repo": "/work/app"}' }).state).toBe('running')
    expect(parseSwarmStatus({ result: '{"running": false, "repo": "/work/app"}' }).state).toBe('idle')
    expect(parseSwarmStatus({ result: { running: true } }).state).toBe('idle')
    expect(parseSwarmStatus({ text: '{"running": false}', result: '{"running": true}' }).state).toBe('idle')
  })

  test('line 1 shows the swarm button between the model and the IDE whenever sentinel-swarm is detected, green while a run is active', () => {
    const cfg = readConfig({})
    const host = { sessionName: '', bridged: false, ide: 'VS Code', agent: '', project: '' }
    const line1 = (swarm?: IndexSwarm) => buildLines(snapshot({ host, swarm }), cfg)[0] ?? []
    const state = (name: 'idle' | 'running', open = 0): IndexSwarm => ({ state: name, open, agents: [] })
    const model = line1(null).findIndex(part => part.some(s => s.menu === 'model'))
    const ide = (swarm: IndexSwarm) => line1(swarm).findIndex(part => part[0]?.text === 'VS Code')
    for (const name of ['idle', 'running'] as const) {
      expect(line1(state(name))[model + 1]).toEqual([
        { text: '⌬', color: cfg.colors.icons, menu: 'swarm' },
        { text: ' ', color: cfg.colors.icons, menu: 'swarm' },
        { text: 'SWARM', color: name === 'running' ? cfg.colors.good : cfg.colors.branch, menu: 'swarm' },
      ])
      expect(ide(state(name))).toBe(model + 2)
    }
    expect(lineText(line1(state('idle')))).toContain(' | ⌬ SWARM | VS Code | ')
    for (const swarm of [null, undefined]) {
      expect(line1(swarm).flat().some(s => s.menu === 'swarm')).toBe(false)
      expect(lineText(line1(swarm))).toBe(lineText(line1(state('idle'))).replace(' | ⌬ SWARM', ''))
    }
  })

  test('line 1 adds the open task count after SWARM in the same colour, and nothing when no task is open', () => {
    const cfg = readConfig({})
    const host = { sessionName: '', bridged: false, ide: 'VS Code', agent: '', project: '' }
    const line1 = (swarm: IndexSwarm) => buildLines(snapshot({ host, swarm }), cfg)[0] ?? []
    const model = line1(null).findIndex(part => part.some(s => s.menu === 'model'))
    for (const name of ['idle', 'running'] as const) {
      const tone = name === 'running' ? cfg.colors.good : cfg.colors.branch
      expect(line1({ state: name, open: 4, agents: [] })[model + 1]?.slice(2)).toEqual([
        { text: 'SWARM', color: tone, menu: 'swarm' },
        { text: ' ', color: cfg.colors.icons, menu: 'swarm' },
        { text: '4', color: tone, menu: 'swarm' },
      ])
    }
    expect(lineText(line1({ state: 'running', open: 4, agents: [] }))).toContain(' | ⌬ SWARM 4 | VS Code | ')
    expect(lineText(line1({ state: 'running', open: 0, agents: [] }))).toContain(' | ⌬ SWARM | VS Code | ')
  })
})
