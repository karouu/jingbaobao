export function createPageTaskDispatcher({ window, handlers }) {
  const startedTasks = new Map()
  function triggerTask(task) {
    if (window.top !== window) return { result: 'ignored' }
    const taskId = String(task?.id || '')
    const runToken = task?.runToken ?? null
    if (startedTasks.has(taskId)) return startedTasks.get(taskId) === runToken
      ? { result: 'already-started', taskId, runToken }
      : { result: 'failed', message: '页面仍在处理另一轮任务，请重新打开任务页面' }
    const handler = handlers[taskId]
    if (!handler) return { result: 'ignored' }
    startedTasks.set(taskId, runToken)
    try { handler(task) }
    catch (error) {
      startedTasks.delete(taskId)
      return { result: 'failed', message: error?.message || String(error) }
    }
    return { result: 'started', taskId, runToken }
  }
  return { triggerTask }
}
