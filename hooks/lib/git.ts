import type { IndexCommit, IndexDeviceRepo, IndexGit, IndexAccountLimit, IndexAccountUsage, IndexMergedPr, IndexNamedLimit, IndexPullRequest, IndexRateLimit } from '../../types'
import { repoWebFromRemote } from './format'

export const BASE_REFS = [
  'refs/remotes/origin/HEAD',
  'refs/remotes/origin/main',
  'refs/remotes/origin/master',
  'refs/heads/main',
  'refs/heads/master',
] as const

export function numstatTotals(text: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const row of text.split('\n')) {
    const cols = row.split('\t')
    if (cols.length >= 3 && !row.startsWith(':')) {
      added += parseInt(cols[0] ?? '', 10) || 0
      removed += parseInt(cols[1] ?? '', 10) || 0
    }
  }
  return { added, removed }
}

export function parsePullRequests(data: unknown): IndexPullRequest[] {
  if (!Array.isArray(data)) return []
  return data.flatMap(pr =>
    isRecord(pr) && typeof pr['number'] === 'number' && typeof pr['url'] === 'string'
      ? [
          {
            number: pr['number'],
            title: typeof pr['title'] === 'string' ? pr['title'] : '',
            url: pr['url'],
            branch: typeof pr['headRefName'] === 'string' ? pr['headRefName'] : '',
          },
        ]
      : [],
  )
}

const FIX_SUBJECT = /^\s*(fix|fixes|fixed|bug|bugfix|hotfix|revert)\b/i

export function isFix(subject: string): boolean {
  return FIX_SUBJECT.test(subject)
}

export function parseMergedPrs(data: unknown): IndexMergedPr[] {
  if (!Array.isArray(data)) return []
  return data.flatMap(pr => {
    if (!isRecord(pr) || typeof pr['number'] !== 'number' || typeof pr['url'] !== 'string') return []
    const openedAt = Date.parse(String(pr['createdAt'] ?? ''))
    const mergedAt = Date.parse(String(pr['mergedAt'] ?? ''))
    if (!Number.isFinite(openedAt) || !Number.isFinite(mergedAt)) return []
    const num = (key: string) => (typeof pr[key] === 'number' ? (pr[key] as number) : 0)
    return [
      {
        number: pr['number'],
        title: typeof pr['title'] === 'string' ? pr['title'] : '',
        url: pr['url'],
        added: num('additions'),
        removed: num('deletions'),
        files: num('changedFiles'),
        commits: Array.isArray(pr['commits']) ? pr['commits'].length : num('commits'),
        openedAt,
        mergedAt,
      },
    ]
  })
}

export const COMMIT_FORMAT = '@%H%x09%ct%x09%s'

export function parseCommitLog(text: string): IndexCommit[] {
  const commits: IndexCommit[] = []
  for (const row of text.split('\n')) {
    if (row.startsWith('@')) {
      const [sha = '', at = '', ...subject] = row.slice(1).split('\t')
      commits.push({
        sha,
        at: (parseInt(at, 10) || 0) * 1000,
        subject: subject.join('\t'),
        added: 0,
        removed: 0,
        files: 0,
        filesAdded: 0,
        filesDeleted: 0,
      })
      continue
    }
    const current = commits[commits.length - 1]
    if (current && row.startsWith(' create mode ')) {
      current.filesAdded = (current.filesAdded ?? 0) + 1
      continue
    }
    if (current && row.startsWith(' delete mode ')) {
      current.filesDeleted = (current.filesDeleted ?? 0) + 1
      continue
    }
    const cols = row.split('\t')
    if (!current || cols.length < 3) continue
    current.added += parseInt(cols[0] ?? '', 10) || 0
    current.removed += parseInt(cols[1] ?? '', 10) || 0
    current.files += 1
  }
  return commits
}

export function emptyGit(remote: string): IndexGit {
  return {
    branch: '',
    branchPushed: false,
    repoWeb: repoWebFromRemote(remote),
    filesAdded: 0,
    filesModified: 0,
    filesDeleted: 0,
    linesAdded: 0,
    linesRemoved: 0,
    prBaseRef: '',
    prBaseName: '',
    prFilesAdded: 0,
    prFilesModified: 0,
    prFilesDeleted: 0,
    prLinesAdded: 0,
    prLinesRemoved: 0,
    prAhead: 0,
    prBehind: 0,
  }
}

export const UNTRACKED_LIST_ARGS = ['ls-files', '--others', '--exclude-standard', '--full-name', '-z', '--', ':/'] as const

const COUNT_ARGS = ['grep', '--untracked', '-I', '-c', '--no-color', '-z', '-e', '', '--'] as const

// Windows rejects a command line over 32767 characters.
const ARGV_PATH_CHARS = 24_000

export function untrackedCountArgs(list: string): string[][] {
  const batches: string[][] = []
  let size = ARGV_PATH_CHARS
  for (const path of list.split('\0')) {
    if (!path) continue
    const spec = `:(top,literal)${path}`
    if (size + spec.length >= ARGV_PATH_CHARS) {
      batches.push([...COUNT_ARGS])
      size = 0
    }
    batches[batches.length - 1]?.push(spec)
    size += spec.length + 1
  }
  return batches
}

export function grepCountTotal(out: string): number {
  return out.split('\n').reduce((sum, row) => sum + (parseInt(row.slice(row.lastIndexOf('\0') + 1), 10) || 0), 0)
}

export function applyStatus(snap: IndexGit, status: string): void {
  let oid = ''
  for (const line of status.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length)
      if (head !== '(detached)') snap.branch = head
    } else if (line.startsWith('# branch.oid ')) {
      oid = line.slice('# branch.oid '.length)
    } else if (line.startsWith('? ')) {
      snap.filesAdded += 1
    } else if (['1 ', '2 ', 'u '].includes(line.slice(0, 2)) && line.length >= 4) {
      const x = line[2]
      const y = line[3]
      if (x === 'A') snap.filesAdded += 1
      else if (x === 'D' || y === 'D') snap.filesDeleted += 1
      else snap.filesModified += 1
    }
  }
  if (!snap.branch && oid && oid !== '(initial)') snap.branch = oid.slice(0, 7)
}

export function applyBase(snap: IndexGit, refsOut: string): void {
  const refs = new Map<string, string>()
  for (const row of refsOut.split('\n')) {
    const [name, target = ''] = row.split('\t')
    if (name) refs.set(name, target)
  }
  const originHead = refs.get('refs/remotes/origin/HEAD') ?? ''
  if (originHead) {
    snap.prBaseRef = originHead.replace('refs/remotes/', '')
    snap.prBaseName = snap.prBaseRef.replace('origin/', '')
  } else {
    for (const cand of ['main', 'master']) {
      if (refs.has(`refs/remotes/origin/${cand}`)) {
        snap.prBaseRef = `origin/${cand}`
        snap.prBaseName = cand
        break
      }
      if (refs.has(`refs/heads/${cand}`)) {
        snap.prBaseRef = cand
        snap.prBaseName = cand
        break
      }
    }
  }
  const onBase = snap.branch === snap.prBaseName
  if (!snap.prBaseRef || (onBase && !snap.prBaseRef.startsWith('origin/'))) snap.prBaseRef = ''
}

export function applyPr(snap: IndexGit, raw: string, leftRight: string): void {
  const lines = numstatTotals(raw)
  snap.prLinesAdded = lines.added
  snap.prLinesRemoved = lines.removed
  for (const row of raw.split('\n')) {
    if (!row.startsWith(':')) continue
    const meta = (row.split('\t')[0] ?? '').split(/\s+/)
    const st = meta[meta.length - 1] ?? ''
    if (st.startsWith('A')) snap.prFilesAdded += 1
    else if (st.startsWith('D')) snap.prFilesDeleted += 1
    else if (st) snap.prFilesModified += 1
  }
  const parts = leftRight.split(/\s+/)
  if (parts.length >= 2) {
    snap.prBehind = parseInt(parts[0] ?? '', 10) || 0
    snap.prAhead = parseInt(parts[1] ?? '', 10) || 0
  }
}

type WorktreeEntry = { path: string; branch: string }

export function parseWorktrees(porcelain: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = []
  for (const block of porcelain.split(/\r?\n\s*\r?\n/)) {
    let path = ''
    let branch = ''
    let skip = false
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length).trim().replace(/\\/g, '/')
      else if (line.startsWith('branch ')) branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '')
      else if (line === 'bare' || line.startsWith('prunable')) skip = true
    }
    if (path && !skip) entries.push({ path, branch })
  }
  return entries
}

export function worktreeName(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() ?? path
}

function slashPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/(.)\/+$/, '$1')
}

export function folderKey(path: string): string {
  const slashed = slashPath(path)
  return /^[a-z]:/i.test(slashed) ? slashed.toLowerCase() : slashed
}

export function samePath(a: string, b: string): boolean {
  return folderKey(a) === folderKey(b)
}

function isUnder(path: string, root: string): boolean {
  const p = folderKey(dropDots(path))
  const r = folderKey(dropDots(root))
  return r !== '' && (p === r || p.startsWith(`${r}/`))
}

export function belongsToRepo(gitDir: string, commonDir: string): boolean {
  return isUnder(gitDir, commonDir)
}

function dropDots(path: string): string {
  const out: string[] = []
  for (const part of slashPath(path).split('/')) {
    if (part === '.') continue
    if (part === '..' && out.length > 1) out.pop()
    else out.push(part)
  }
  return out.join('/')
}

// These flags turn off fsmonitor, the untracked cache and optional locks, and skip the
// system config file. Repo-local config still loads: run git only in repos the session trusts.
export const GIT_SAFE_ENV: Readonly<Record<string, string>> = { GIT_CONFIG_NOSYSTEM: '1' }

export function gitArgv(cwd: string, args: readonly string[]): string[] {
  return [
    'git',
    '-C',
    cwd,
    '-c',
    'gc.auto=0',
    '-c',
    'core.fsmonitor=false',
    '-c',
    'core.untrackedCache=false',
    '-c',
    'core.pager=cat',
    '--no-optional-locks',
    ...args,
  ]
}

export type GitFs = {
  read: (path: string) => Promise<string | null>
  kind: (path: string) => Promise<'file' | 'dir' | 'other' | null>
  dirs: (path: string) => Promise<string[]>
}

export function resolveGitPath(base: string, target: string): string {
  const t = slashPath(target.trim())
  return dropDots(/^([a-z]:)?\//i.test(t) ? t : `${slashPath(base)}/${t}`)
}

export function headBranch(head: string | null): string {
  return /^ref:\s*refs\/heads\/(.+)$/m.exec(head ?? '')?.[1]?.trim() ?? ''
}

type RepoRead = { commonDir: string; main: string; trees: WorktreeEntry[] }

export async function readRepo(fs: GitFs, commonDir: string): Promise<RepoRead> {
  const common = slashPath(commonDir)
  const names = await fs.dirs(`${common}/worktrees`)
  const trees = await Promise.all(
    names.map(async (name): Promise<WorktreeEntry[]> => {
      const admin = `${common}/worktrees/${name}`
      const target = (await fs.read(`${admin}/gitdir`))?.trim()
      if (!target) return []
      const dotGit = resolveGitPath(admin, target)
      if (!(await fs.kind(dotGit))) return []
      return [{ path: dotGit.replace(/\/\.git$/i, ''), branch: headBranch(await fs.read(`${admin}/HEAD`)) }]
    }),
  )
  return {
    commonDir: common,
    main: common.replace(/\/\.git$/i, ''),
    trees: trees.flat().sort((a, b) => a.path.localeCompare(b.path)),
  }
}

function deviceRepo(read: RepoRead, current: boolean): IndexDeviceRepo {
  return {
    key: folderKey(read.commonDir),
    name: worktreeName(read.main).replace(/\.git$/i, ''),
    path: read.main,
    current,
    trees: read.trees.map(t => ({ ...t, name: worktreeName(t.path) })),
  }
}

export function assembleRepos(reads: readonly RepoRead[], sessionCommonDir: string): IndexDeviceRepo[] {
  const here = sessionCommonDir ? folderKey(dropDots(sessionCommonDir)) : ''
  return reads
    .map(r => deviceRepo(r, here !== '' && folderKey(r.commonDir) === here))
    .filter(r => r.trees.length > 0)
    .sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name))
}

export function deviceTotal(repos: readonly IndexDeviceRepo[]): number {
  return repos.reduce((sum, r) => sum + r.trees.length + 1, 0)
}

export function worktreeGitDir(path: string, dotGit: string | null): string {
  const m = dotGit ? /^gitdir:\s*(.+)$/m.exec(dotGit) : null
  const target = m?.[1]?.trim().replace(/\\/g, '/')
  if (!target) return `${path}/.git`
  return /^([a-z]:)?\//i.test(target) ? target : `${path}/${target}`
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export type SharedLimits = { fiveHour: IndexRateLimit | null; sevenDay: IndexRateLimit | null }

export function parseSharedLimits(raw: unknown): SharedLimits {
  const pick = (key: string): IndexRateLimit | null => {
    const w = isRecord(raw) ? raw[key] : undefined
    if (!isRecord(w) || w['used_percentage'] === undefined || w['used_percentage'] === null) return null
    return {
      usedPercentage: Number(w['used_percentage']) || 0,
      resetsAt: (Number(w['resets_at']) || 0) * 1000,
    }
  }
  return { fiveHour: pick('five_hour'), sevenDay: pick('seven_day') }
}

// The account usage reply, kept whole in the shared cache file with the time it was fetched.
export function parseAccountUsage(raw: unknown, fetchedAt: number): IndexAccountUsage | null {
  if (!isRecord(raw)) return null
  const list: unknown[] = Array.isArray(raw['limits']) ? raw['limits'] : []
  const modelOf = (entry: unknown): string => {
    const scope = isRecord(entry) ? entry['scope'] : undefined
    const model = isRecord(scope) ? scope['model'] : undefined
    const name = isRecord(model) ? model['display_name'] : undefined
    return typeof name === 'string' ? name.trim() : ''
  }
  const labelOf = (entry: Record<string, unknown>): string =>
    modelOf(entry) || (entry['kind'] === 'weekly_all' ? 'Weekly' : String(entry['kind'] ?? '').replace(/_/g, ' '))
  const limits = list.flatMap((entry): IndexAccountLimit[] => {
    if (!isRecord(entry) || typeof entry['percent'] !== 'number') return []
    const model = modelOf(entry)
    const resetsAt = Date.parse(String(entry['resets_at'] ?? ''))
    return [
      {
        kind: entry['kind'] === 'weekly_scoped' && model ? `seven_day_${model.toLowerCase()}` : entry['kind'] === 'weekly_all' ? 'seven_day' : String(entry['kind'] ?? ''),
        label: labelOf(entry),
        usedPercentage: entry['percent'],
        resetsAt: Number.isFinite(resetsAt) ? resetsAt : 0,
        severity: typeof entry['severity'] === 'string' ? entry['severity'] : '',
      },
    ]
  })
  const breakdown = raw['seven_day_breakdown']
  const rows: unknown[] = isRecord(breakdown) && Array.isArray(breakdown['rows']) ? breakdown['rows'] : []
  const surfaces = rows.flatMap((row): IndexAccountUsage['surfaces'][number][] =>
    isRecord(row) && typeof row['display_name'] === 'string' && typeof row['percent'] === 'number' ? [{ name: row['display_name'], percent: row['percent'] }] : [],
  )
  const scoped: unknown[] = Array.isArray(raw['weekly_scoped_shares']) ? raw['weekly_scoped_shares'] : []
  const shares = scoped.flatMap((row): IndexAccountUsage['shares'][number][] => {
    if (!isRecord(row) || typeof row['used_percent_of_weekly'] !== 'number' || typeof row['allowance_percent_of_weekly'] !== 'number') return []
    const entry = typeof row['limit_index'] === 'number' ? list[row['limit_index']] : undefined
    return isRecord(entry) ? [{ label: labelOf(entry), usedPercent: row['used_percent_of_weekly'], allowancePercent: row['allowance_percent_of_weekly'] }] : []
  })
  const extra = raw['extra_usage']
  return { fetchedAt, limits, surfaces, shares, extraUsage: isRecord(extra) && typeof extra['is_enabled'] === 'boolean' ? extra['is_enabled'] : null }
}

export function parseAccountCache(raw: unknown): IndexAccountUsage | null {
  return isRecord(raw) && typeof raw['fetchedAt'] === 'number' ? parseAccountUsage(raw['reply'], raw['fetchedAt']) : null
}

export function accountAskedAt(raw: unknown): number {
  if (!isRecord(raw)) return 0
  return Math.max(Number(raw['askedAt']) || 0, Number(raw['fetchedAt']) || 0)
}

export function accountModelLimits(account: IndexAccountUsage | null): IndexNamedLimit[] {
  return (account?.limits ?? []).filter(l => l.kind.startsWith('seven_day_')).map(l => ({ kind: l.kind, usedPercentage: l.usedPercentage, resetsAt: l.resetsAt }))
}

export function accountWeekLimit(account: IndexAccountUsage | null): IndexRateLimit | null {
  const week = account?.limits.find(l => l.kind === 'seven_day')
  return week ? { usedPercentage: week.usedPercentage, resetsAt: week.resetsAt } : null
}

export function serializeSharedLimits(limits: SharedLimits): string {
  const out: Record<string, { used_percentage: number; resets_at: number }> = {}
  const put = (key: string, rl: IndexRateLimit | null) => {
    if (rl) out[key] = { used_percentage: rl.usedPercentage, resets_at: Math.round(rl.resetsAt / 1000) }
  }
  put('five_hour', limits.fiveHour)
  put('seven_day', limits.sevenDay)
  return JSON.stringify(out)
}
