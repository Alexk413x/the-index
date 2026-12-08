import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { IndexTask, IndexTaskList } from '../types'
import { configDir, listNames } from './host'
import { same } from './lib/serial'
import { parseTask, summarizeTasks } from './lib/tasks'

// The validator reads an atom only in the file that declares it, so each file declares the atoms it uses.
const tasks = atom({ plugin: 'the-index', key: 'tasks' } as const, null)

async function listId($: EngineInterface): Promise<string> {
  return (await $.env.get('CLAUDE_CODE_TASK_LIST_ID')) || (await $.session.id())
}

async function readList($: EngineInterface): Promise<IndexTaskList | null> {
  const [dir, id] = await Promise.all([configDir($), listId($)])
  const folder = `${dir}/tasks/${id}`
  const names = (await listNames($, folder)).filter(name => name.endsWith('.json'))
  const found = await Promise.all(
    names.map(async name => {
      try {
        return parseTask(await $.fs.read(`${folder}/${name}`))
      } catch {
        return null
      }
    }),
  )
  const parsed = found.filter((task): task is IndexTask => task !== null)
  return parsed.length === 0 ? null : { listId: id, summary: summarizeTasks(parsed) }
}

export async function refreshTasks($: EngineInterface): Promise<void> {
  const next = await readList($)
  if (!same(next, await read($, tasks))) await update($, tasks, () => next)
}

export function openTaskList($: EngineInterface, id: string): void {
  $.ui.log(`the-index: opening task list ${id}`, { to: 'debug' })
  $.ui.toast('Task List pane: next phase')
}
