import { createTaskRuns } from './task-runs.js'
import { TASK_IDS } from '../shared/policy.js'
import { WORKER_REQUESTS } from '../shared/protocol.js'

export function createTaskRunner({ getTask, settings, worker, recordBeanCheckin, publishOrders, notify, pages, timers = globalThis, now = Date.now }) {
  const running = new Map()
  const runs = createTaskRuns({ settings, now })

  function recordBeanResult(payload, runToken) {
    return runs.complete(TASK_IDS.BEAN, runToken, () => recordBeanCheckin({ ...payload, runToken }, notify))
  }

  async function recordProtectionResult(message, runToken = null) {
    const id = TASK_IDS.ORDERS
    const status = message.status === 'success' ? 'success' : 'failed'
    const content = message.message || ''
    const save = () => {
      settings.set(`job${id}_lasttime`, now())
      return { status, content }
    }
    // A normal (non-scheduled) visit has no run and cannot acknowledge one.
    if (runToken === null) {
      runs.recordVisit(id, save())
    } else {
      const result = await runs.complete(id, runToken, save)
      if (result.ignored) return { result: 'ignored' }
      if (!result.status) return result
    }
    await publishOrders()
    if (status === 'failed') await notify({
      id: `price-run-failed_${now()}`, title: '价格保护检查未完成',
      message: content || '价保页面未返回检查结果'
    })
    return { status }
  }

  function failTask(task, message, runToken) {
    return task.id === TASK_IDS.BEAN
      ? recordBeanResult({ status: 'failed', content: message }, runToken)
      : recordProtectionResult({ status: 'failed', message }, runToken)
  }

  async function execute(task, manual) {
    const runToken = runs.begin(task.id, manual)
    if (runToken === null) return { result: 'skipped', message: '今日固定任务已运行' }
    const completed = { result: 'success', taskId: task.id, runToken }
    try {
      const response = await worker(WORKER_REQUESTS.OPEN_TASK, { task, runToken })
      return response?.resultConfirmed === true ? { ...completed, resultConfirmed: true } : completed
    } catch (error) {
      const pending = runs.pending(task.id)
      if (pending) await pending.promise
      if (runs.hasResult(task.id, runToken)) return { ...completed, resultConfirmed: true }
      // A worker can suspend while its page is still active. A durable page
      // registration proves startup; the verification alarm owns completion.
      if (pages?.active(task.id, token => token === runToken)) return { ...completed, inProgress: true }
      const prefix = error.taskStarted ? `${task.title}未完成` : '未能启动任务页面'
      await failTask(task, `${prefix}：${error.message || error}`, runToken)
      return { result: 'failed', message: error.message || String(error) }
    }
  }
  function runTask(taskId, manual = false) {
    const task = getTask(taskId)
    if (task.unavailable) return Promise.resolve({ result: 'failed', message: '未找到 Lite 任务' })
    if (running.has(task.id)) return running.get(task.id)
    const active = runs.pending(task.id) || pages?.active(task.id, token => runs.isCurrent(task.id, token))
    if (active && !runs.hasResult(task.id, active.runToken)) return Promise.resolve({
      result: 'success', taskId: task.id, runToken: active.runToken, inProgress: true
    })
    const operation = execute(task, manual).finally(() => {
      if (running.get(task.id) === operation) running.delete(task.id)
    })
    running.set(task.id, operation)
    return operation
  }
  async function verifyTask(taskId, runToken) {
    const task = getTask(taskId)
    if (task.unavailable) return
    // An older alarm must never create a failure for a newer manual run.
    const current = () => runs.isCurrent(task.id, runToken)
    if (!current() || runs.hasResult(task.id, runToken)) return
    await new Promise(resolve => timers.setTimeout(resolve, 3000))
    if (!current() || runs.hasResult(task.id, runToken)) return
    await failTask(task, task.id === TASK_IDS.BEAN
      ? '任务页面未返回签到结果，请检查京东登录状态后重新运行'
      : '价保页面未返回检查结果，请检查京东登录状态后重新运行', Number(runToken))
  }
  return { runTask, verifyTask, recordBeanResult, recordProtectionResult,
    isCurrentRun: runs.isCurrent, hasTaskResult: runs.hasResult }
}
