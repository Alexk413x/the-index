import type { PanelView, RowItem } from '../panels'
import { taskLine } from '../tasks'
import { MIDDLE_WIDTH, TASKS_PICK } from './constants'
import type { Kit } from './kit'

export function taskLines(view: PanelView, kit: Kit): RowItem[][] {
  const { cfg } = view
  const { colored, note, title, middle } = kit
  if (!view.tasks) return []
  const line = taskLine(view.tasks.summary.active)
  const shown = line.length > MIDDLE_WIDTH ? `${line.slice(0, MIDDLE_WIDTH - 1)}…` : line
  const open: RowItem = { text: 'Open Task List', color: cfg.colors.branch, pick: TASKS_PICK }
  return [[title('Tasks'), ...middle([view.tasks.summary.active ? colored(shown, cfg.colors.session) : note(shown)]), open]]
}
