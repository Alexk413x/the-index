export type IndexEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'auto' | number

export type IndexAgentStep = {
  model: string
  effort?: IndexEffort
}

export type IndexTurn = {
  turnId: string
  calls: number
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
  apiMs: number
  costStartUsd: number | null
  costUsd: number | null
  linesAdded: number
  linesRemoved: number
  files: readonly string[]
  start: number
  end: number
  model?: string
  effort?: string
  estimated?: boolean
}

export type IndexTotals = {
  requests: number
  turns?: number
  input: number
  output?: number
  tpsSum?: number
  tpsCalls?: number
  cacheWrite: number
  cacheRead: number
  apiMs: number
  ewmaHit: number | null
  linesAdded: number
  linesRemoved: number
  lastResponseAt: number | null
  cacheTtlMs?: number
  localUsd?: number
  localRiseUsd?: number
}

export type IndexPriceTier = 'opus' | 'sonnet' | 'haiku'

export type IndexHardware = {
  gpu: number | null
  cpu: number | null
  memUsed: number | null
  memTotal: number | null
  vramUsed: number | null
  vramTotal: number | null
  gpuTemp: number | null
  cpuTemp: number | null
  gpuThrottled: boolean
  cpuThrottled: boolean
}

export type IndexLocal = { host: string; device: string; unified: boolean; hardware: IndexHardware | null }

export type IndexRateLimit = {
  usedPercentage: number
  resetsAt: number
  resets?: number
}

export type IndexNamedLimit = IndexRateLimit & { kind: string }

export type IndexUsage = {
  startedAt: number
  contextPercent: number | null
  contextTokens: number | null
  costUsd: number | null
  fiveHour?: IndexRateLimit | null
  sevenDay: IndexRateLimit | null
  otherLimits?: readonly IndexNamedLimit[]
  compactions: number
}

export type IndexGit = {
  branch: string
  branchPushed: boolean
  prNumber?: number
  prLink?: string
  repoWeb: string
  filesAdded: number
  filesModified: number
  filesDeleted: number
  linesAdded: number
  linesRemoved: number
  prBaseRef: string
  prBaseName: string
  prFilesAdded: number
  prFilesModified: number
  prFilesDeleted: number
  prLinesAdded: number
  prLinesRemoved: number
  prAhead: number
  prBehind: number
}

export type IndexWorktree = { path: string; name: string; current: boolean; git: IndexGit | null }

export type IndexDeviceTree = { path: string; name: string; branch: string }

export type IndexDeviceRepo = { key: string; name: string; path: string; current: boolean; trees: readonly IndexDeviceTree[] }

export type IndexHost = {
  sessionName: string
  sessionId?: string
  bridgeId?: string
  cwd?: string
  version?: string
  bridged: boolean
  ide: string
  agent: string
  project: string
  messages?: boolean
  title?: string
}

export type IndexPanel =
  | 'harness'
  | 'effort'
  | 'model'
  | 'session'
  | 'context'
  | 'calls'
  | 'callLines'
  | 'totals'
  | 'totalLines'
  | 'usage'
  | 'branch'
  | 'base'
  | 'worktrees'

export type IndexTask = {
  id: string
  subject: string
  activeForm: string | null
  status: 'pending' | 'in_progress' | 'completed'
  owner: string | null
  blockedBy: string[]
}

export type IndexTaskSummary = { open: number; inProgress: number; active: IndexTask | null; done: number; total: number }

export type IndexTaskList = { listId: string; summary: IndexTaskSummary }

export type IndexTaskGroup = { owner: string; tasks: IndexTask[]; open: number; inProgress: number }

export type IndexTaskCard = {
  listId: string
  name: string
  live: boolean
  open: number
  inProgress: number
  done: number
  active: IndexTask | null
  groups: IndexTaskGroup[]
}

export type IndexTaskTab = 'active' | 'completed'

export type IndexHarness = { name: string; label: string }

export type IndexCallPoint = {
  at: number
  turnId: string
  tokens: number
  input: number
  cacheRead: number
  output: number
  apiMs: number
  costUsd: number | null
  cacheWrite?: number
  linesAdded?: number
  linesRemoved?: number
  files?: readonly string[]
  kind?: string
  model?: string
  effort?: string
  estimated?: boolean
}

export type IndexTurnRecord = {
  id: string
  session: string
  at: number
  tokens: number
  input: number
  cacheRead: number
  output: number
  apiMs: number
  spanMs: number
  costUsd: number | null
  linesAdded: number
  linesRemoved: number
  files: number
  calls?: number
  sessionCostUsd?: number | null
  model?: string
  effort?: string
  estimated?: boolean
}

export type IndexContextPoint = {
  at: number
  percent: number
  tokens: number | null
  parts?: Readonly<Record<string, number>>
  compaction?: 'manual' | 'auto' | 'plugin'
}

export type IndexContextLimit = { window: number; threshold: number | null }

export type IndexDetailTab = 'context' | 'turns' | 'usage'

export type IndexAccountLimit = IndexNamedLimit & { label: string; severity: string }

export type IndexAccountUsage = {
  fetchedAt: number
  limits: readonly IndexAccountLimit[]
  surfaces: readonly { name: string; percent: number }[]
  shares: readonly { label: string; usedPercent: number; allowancePercent: number }[]
  extraUsage: boolean | null
}

export type IndexUsageLogSession = {
  id: string
  name: string
  tokens: number
  costUsd: number | null
  agents: readonly IndexAgentTotal[]
  models: readonly IndexAgentTotal[]
  parts: readonly IndexUsagePart[]
  turns: number
  savedUsd?: number
}

export type IndexUsageLogDay = IndexDayTotal & { sessions: readonly IndexUsageLogSession[] }

export type IndexUsageLogMonth = { month: string; days: readonly IndexUsageLogDay[] }

export type IndexSessionLog = { month: string; id: string; name: string; turns: readonly IndexTurnRecord[] }

export type IndexContextDetail = {
  window: number
  total: number
  categories: readonly { name: string; tokens: number; deferred: boolean }[]
  memoryFiles: readonly { path: string; type: string; tokens: number }[]
  mcpTools: readonly { name: string; server: string; tokens: number; loaded: boolean }[]
  mcpInstructionsText?: string | null
  mcpInstructionsNote?: string
  systemPromptSections?: readonly { id: string; text: string }[]
  systemTools?: readonly { name: string; description: string }[]
  skills: readonly { name: string; source: string; tokens: number }[]
  agents: readonly { type: string; source: string; tokens: number }[]
}

export type IndexCommit = {
  sha: string
  at: number
  subject: string
  added: number
  removed: number
  files: number
  filesAdded?: number
  filesDeleted?: number
}

export type IndexPullRequest = { number: number; title: string; url: string; branch: string }

export type IndexMergedPr = {
  number: number
  title: string
  url: string
  added: number
  removed: number
  files: number
  commits: number
  openedAt: number
  mergedAt: number
}

export type IndexDayTotal = { date: string; tokens: number; costUsd: number | null; savedUsd?: number }

export type IndexAgentTotal = { name: string; tokens: number }

export type IndexUsagePart = { agent: string; model: string; effort: string; tokens: number; costUsd: number | null; turns: number | null; estimated?: boolean }

export type IndexWeekUsage = {
  days: number
  tokens: number
  costUsd: number | null
  savedUsd?: number
  models: readonly IndexAgentTotal[]
}

export type IndexUsageSummary = {
  days: readonly IndexDayTotal[]
  allTokens: number
  allCostUsd: number | null
  allSavedUsd?: number
  since: string | null
  week?: IndexWeekUsage
}

export type IndexTurnWeek = {
  turns: number
  sessions: number
  averages: IndexAverages
  others: IndexSessionTotals | null
  local?: { averages: IndexAverages; others: IndexSessionTotals | null }
}

export type IndexAverages = {
  calls: number | null
  cost: number | null
  costPerMTok: number | null
  cacheHit: number | null
  tps: number | null
  output: number | null
  linesAdded: number | null
  linesRemoved: number | null
  linesPerMin: number | null
  costPerLine: number | null
  files: number | null
}

export type IndexSessionTotals = {
  turns: number
  calls: number | null
  tokens: number
  cacheHit: number | null
  tps: number | null
  cost: number | null
  costPerTurn: number | null
  linesAdded: number
  linesRemoved: number
  linesPerMin: number | null
  costPerLine: number | null
}

export type IndexHover = { panel: IndexPanel }

declare module 'claude-code' {
  interface PluginState {
    'the-index': {
      agents: Readonly<Record<string, IndexAgentStep>>
      turn: IndexTurn | null
      totals: IndexTotals
      local: IndexLocal | null
      usage: IndexUsage | null
      git: IndexGit | null
      host: IndexHost | null
      tick: number
      clients: Readonly<Record<string, string>>
      agentEfforts: Readonly<Record<string, Exclude<IndexEffort, 'auto'>>>
      agentModels: Readonly<Record<string, string>>
      seenModels: Readonly<Record<string, string>>
      pinned: readonly IndexPanel[]
      slots: readonly IndexPanel[]
      hover: IndexHover | null
      harnesses: readonly IndexHarness[] | null
      ultracode: boolean
      agentColors: Readonly<Record<string, string>>
      callLog: readonly IndexCallPoint[]
      contextLog: readonly IndexContextPoint[]
      contextLimit: IndexContextLimit | null
      contextSeries: string | null
      contextDetail: IndexContextDetail | null
      promptCounts: Readonly<Record<string, number>>
      detailOpen: boolean
      detailTab: IndexDetailTab
      contextPage: number
      detailCollapsed: readonly string[]
      baseCommits: readonly IndexCommit[]
      branchCommits: readonly IndexCommit[]
      turnHistory: readonly IndexTurnRecord[]
      turnWeek: IndexTurnWeek | null
      mergedPrs: readonly IndexMergedPr[]
      basePrs: readonly IndexPullRequest[]
      worktrees: readonly IndexWorktree[]
      deviceRepos: readonly IndexDeviceRepo[]
      tasks: IndexTaskList | null
      taskPaneOpen: boolean
      taskPaneTab: IndexTaskTab
      taskPaneExpanded: readonly string[]
      taskPaneQuery: string
      taskCards: readonly IndexTaskCard[]
      usageSummary: IndexUsageSummary | null
      accountUsage: IndexAccountUsage | null
      usageLogs: readonly IndexUsageLogMonth[]
      sessionLog: IndexSessionLog | null
    }
  }
}
