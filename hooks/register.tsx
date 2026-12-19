import type { Register } from 'claude-code'

import type { IndexEffort } from '../types'
import { readConfig } from './lib/format'
import { EFFORTS } from './lib/panels'
import { isUserPrompt, type DETAIL_PANE as PANE_ID } from './lib/detail'
import { isTaskElement, type TASKS_PANE as TASKS_PANE_ID } from './lib/taskpane'
import { renderBand } from './band'
import { attachClient, detachClient, loadHarnesses, notePromptTitle, refreshHost, refreshHostAfterClear, refreshLinkUntilLinked } from './host'
import { isLocalModel } from './lib/local'
import { syncLocal } from './local'
import { countPrompt, detailClosed, onPaneMessage, renderDetail } from './pane'
import { forgetPrs, pollRepo, refreshDevice, refreshGit, refreshGitSoon, refreshWorktrees, refreshWorktreesSoon, resolveGitDirs, stampRepo } from './repo'
import { refreshTasks } from './tasks'
import { onTaskPaneMessage, refreshTaskPane, renderTaskPane, taskPaneClosed } from './taskpane'
import { chooseStep, clearUltracode, followModel, onBandMessage, placeSlot, setMainEffort, setPinned, settleStep, syncUltracode } from './rows'
import {
  countCompaction,
  flushLedger,
  endCall,
  recordCall,
  recordEdit,
  recordTurn,
  recordUsage,
  refreshAccountLimits,
  refreshCompactThreshold,
  scheduleTick,
  seedLedgerCost,
  setCacheTtl,
  startCall,
  startSessionShare,
  syncShared,
} from './usage'

const GIT_STAT_EVERY_MS = 10_000
const TASKS_EVERY_MS = 5_000
const GIT_LOCAL_EVERY_MS = 60_000
const GIT_FULL_EVERY_MS = 300_000
const HOST_MIN_GAP_MS = 300_000
const FAULT_REDRAW_MS = 3000
const FAULT_REDRAWS_MAX = 5
const FAULT_QUIET_MS = 60_000
const CLEAR_SETTLE_MS = 1000
const PR_COMMAND = /\b(gh\s+pr|git\s+push)\b/
// The validator reads a matcher's value only from a const in this file, so the pane id is repeated here.
const DETAIL_PANE: typeof PANE_ID = 'the-index-detail'
const TASKS_PANE: typeof TASKS_PANE_ID = 'the-index-tasks'

let hostAt = 0
let faultRedraws = 0
let faultAt = 0

export const register: Register = (on, options) => {
  const cfg = readConfig(options)
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({ name: 'index-effort', description: "Open the band's effort row" })
    // Ahead of the reads below, so the first band already knows a local session.
    await syncLocal($, cfg)
    await resolveGitDirs($, await $.session.cwd())
    await Promise.allSettled([
      refreshHost($),
      refreshGit($),
      refreshWorktrees($),
      loadHarnesses($),
      seedLedgerCost($),
      refreshCompactThreshold($),
      $.session.usage().then(u => recordUsage($, u, false)),
      refreshTasks($),
    ])
    hostAt = await $.clock.now()
    await stampRepo($)
    // Not awaited: the first pass reads every session's file of two months.
    void syncShared($)
    if (cfg.accountLimits) void refreshAccountLimits($, cfg)
    scheduleTick($, cfg)
    $.clock.every(GIT_STAT_EVERY_MS, () => {
      pollRepo($)
    })
    $.clock.every(TASKS_EVERY_MS, () => {
      void refreshTasks($)
      void refreshTaskPane($)
    })
    // Edits made outside the session (an IDE, another terminal) touch no file in .git.
    $.clock.every(GIT_LOCAL_EVERY_MS, () => {
      refreshGitSoon($)
      void refreshDevice($)
      void refreshLinkUntilLinked($)
    })
    $.clock.every(GIT_FULL_EVERY_MS, () => {
      refreshWorktreesSoon($)
      void syncShared($)
      void refreshCompactThreshold($)
    })
    return result
  })

  on('ui.message', { component: 'AbovePrompt' }, async ($, e) => onBandMessage($, e))

  on('ui.message', { component: 'Pane' }, async ($, e) => (isTaskElement(e.element) ? onTaskPaneMessage($, e) : onPaneMessage($, e)))

  // After a Client fails twice the engine draws nothing at its site until a plugin asks for a redraw.
  on('ui.fault', async ($, e, next) => {
    const result = await next(e)
    $.ui.log(`the-index: ${e.module} failed while ${e.phase}: ${e.reason}`, { to: 'debug' })
    const now = await $.clock.now()
    if (now - faultAt >= FAULT_QUIET_MS) faultRedraws = 0
    faultAt = now
    if (faultRedraws < FAULT_REDRAWS_MAX) {
      faultRedraws += 1
      $.clock.after(FAULT_REDRAW_MS, () => {
        $.ui.invalidate('ui.render')
      })
    }
    return result
  })

  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    if (e.id === DETAIL_PANE) await detailClosed($)
    if (e.id === TASKS_PANE) await taskPaneClosed($)
    return result
  })

  on('ui.render', { component: 'Pane', requestId: DETAIL_PANE }, async ($, e, next) => (await renderDetail($, e, cfg)) ?? next(e))

  on('ui.render', { component: 'Pane', requestId: TASKS_PANE }, async ($, e, next) => (await renderTaskPane($, e, cfg)) ?? next(e))

  on('command.run', { command: 'index-effort' }, async $ => {
    await setPinned($, 'effort', true)
    await placeSlot($, 'effort')
    return { text: 'The effort row is open above the band. To set a level directly, run /effort.' }
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') await flushLedger($)
    const result = await next(e)
    if (e.reason === 'clear') {
      await startSessionShare($)
      // Not awaited: session.end has a short time bound, and the new session id may not stand yet.
      $.clock.after(CLEAR_SETTLE_MS, () => {
        void refreshHostAfterClear($).catch(() => undefined)
        void syncLocal($, cfg)
      })
    }
    return result
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && result.messages !== undefined) await countCompaction($, e.trigger)
    return result
  })

  on('classic.PostModelSwitch', async ($, e, next) => {
    const result = await next(e)
    void refreshCompactThreshold($)
    void syncLocal($, cfg)
    const ttlMs = e.cache_ttl === '5m' ? 300_000 : 3_600_000
    await followModel($, e.to_model)
    await setCacheTtl($, ttlMs)
    return result
  })

  on('command.run', { command: 'effort' }, async ($, e, next) => {
    const result = await next(e)
    const arg = e.args.trim().toLowerCase()
    const level: IndexEffort | undefined = arg === 'auto' ? 'auto' : EFFORTS.find(l => l === arg)
    if (level) await setMainEffort($, level)
    return result
  })

  on('prompt.edit', async ($, e, next) => {
    const result = await next(e)
    await syncUltracode($, result.text)
    return result
  })

  on('classic.UserPromptSubmit', async ($, e, next) => {
    const result = await next(e)
    await notePromptTitle($, e.session_title)
    return result
  })

  on('prompt.submit', async ($, e, next) => {
    const result = await next(e)
    await clearUltracode($)
    if (!result.drop && isUserPrompt(e.origin.kind, e.isMeta)) await countPrompt($)
    return result
  })

  on('session.attach', async ($, e, next) => {
    const result = await next(e)
    if (e.surface !== 'terminal') await attachClient($, e.clientId, e.surface)
    return result
  })

  on('session.detach', async ($, e, next) => {
    const result = await next(e)
    await detachClient($, e.clientId)
    return result
  })

  on('session.measure', async ($, e, next) => {
    await recordUsage($, e, true)
    if (cfg.accountLimits) void refreshAccountLimits($, cfg)
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const step = await chooseStep($, e)
    const start = await startCall($, cfg, step.sent)
    if (e.agentId === undefined && isLocalModel(step.sent.model)) void syncLocal($, cfg)
    try {
      const result = yield* next(step.sent)
      await settleStep($, e, step, result)
      await recordCall($, cfg, e, result, start)
      return result
    } finally {
      endCall(step.sent)
    }
  })

  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    if (r.deny !== undefined) return r
    if ((e.tool === 'Edit' || e.tool === 'Write') && !r.isError) {
      const path: unknown = e.file_path
      await recordEdit($, r.result, e.agentId === undefined, typeof path === 'string' ? path : undefined)
    }
    if ((e.tool === 'TaskCreate' || e.tool === 'TaskUpdate') && !r.isError) {
      void refreshTasks($)
      void refreshTaskPane($)
    }
    if (e.tool === 'Bash' && typeof e.command === 'string' && PR_COMMAND.test(e.command)) forgetPrs()
    if (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'Bash') refreshGitSoon($)
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) return result
    await recordTurn($, e.turnId)
    refreshGitSoon($)
    const now = await $.clock.now()
    if (now - hostAt >= HOST_MIN_GAP_MS) {
      hostAt = now
      void refreshHost($)
    }
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => (await renderBand($, e, cfg)) ?? next(e))
}
