import type { PanelView, RowItem } from '../panels'
import { taskLine } from '../tasks'
import { MIDDLE_WIDTH, TASKS_PICK } from './constants'
import type { Kit } from './kit'

export function taskLines(view: PanelView, kit: Kit): RowItem[][] {
  const { cfg } = view
  const { colored, note, title, middle } = kit
  if (!view.tasks) return []
  const { summary } = view.tasks
  const count = colored(String(summary.open + summary.inProgress), cfg.colors.session)
  const room = MIDDLE_WIDTH - count.text.length - 1
  const line = taskLine(summary.active)
  const shown = line.length > room ? `${line.slice(0, room - 1)}…` : line
  const open: RowItem = { text: 'Open Task List', color: cfg.colors.branch, pick: TASKS_PICK }
  return [[title('Tasks'), ...middle([count, { ...(summary.active ? colored(` ${shown}`, cfg.colors.session) : note(` ${shown}`)), tight: true }]), open]]
}
