import { TASK_DEFINITIONS, getTask } from '../tasks.js'
import { nextOccurrence } from '../shared/schedule.js'

export const ALARM_PREFIXES = Object.freeze({ DAILY: 'lite:daily:', VERIFY: 'lite:verify:', CLOSE_TAB: 'lite:close-tab:' })

export function createScheduler({ alarms, now = Date.now }) {
  let queue = Promise.resolve()
  async function scheduleTask(taskId) {
    const task = getTask(taskId)
    if (task.unavailable) return
    await alarms.create(`${ALARM_PREFIXES.DAILY}${task.id}`, {
      when: nextOccurrence(task.schedule.hour, task.schedule.minute, now())
    })
  }
  function ensureDailyTasks() {
    const operation = queue.then(async () => {
      for (const task of TASK_DEFINITIONS) {
        // Cold starts must preserve a due alarm instead of moving it tomorrow.
        if (!(await alarms.get(`${ALARM_PREFIXES.DAILY}${task.id}`))) await scheduleTask(task.id)
      }
    })
    queue = operation.catch(() => undefined)
    return operation
  }
  return { scheduleTask, ensureDailyTasks }
}
