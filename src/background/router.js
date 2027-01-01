import { ACTIONS, INTERNAL, WORKER_REQUESTS, EVENTS } from '../shared/protocol.js'
import { TASK_IDS, STATE_KEYS, URLS } from '../shared/policy.js'

export function createBackgroundRouter({ settings, tasks, runner, repositories, snapshots, notifications, applications, prices, pages, worker, events, now = Date.now }) {
  function saveLoginState(state) {
    if (state?.type !== 'pc') return
    const data = { time: new Date(now()).toISOString(), message: state.message || state.content || '', state: state.state || 'unknown' }
    settings.set(STATE_KEYS.login, data)
    events.broadcast({ action: EVENTS.LOGIN, data })
  }
  async function route(message) {
    if (message.internal === INTERNAL.RUN_TASK) return runner.runTask(message.taskId, Boolean(message.manual))
    if (message.internal === INTERNAL.VERIFY_TASK) return runner.verifyTask(message.taskId, message.runToken)
    if (message.internal === INTERNAL.GET_RESULT) return {
      acknowledged: runner.hasTaskResult(message.taskId, message.runToken),
      current: runner.isCurrentRun(message.taskId, message.runToken)
    }
    if (message.internal === INTERNAL.REGISTER_PAGE) return pages.register(message.context)
    if (message.internal === INTERNAL.GET_PAGE) return pages.get(message.tabId)
    if (message.internal === INTERNAL.REMOVE_PAGE) return pages.remove(message.tabId, message.runToken)
    if (message.internal === INTERNAL.CLEAR_OLD_PAGES) return pages.clearOlderThan(message.timestamp)
    const token = message.originalSender?.runToken ?? null
    switch (message.action) {
      case ACTIONS.PAGE_SETTINGS: {
        const { url, taskId } = message.originalSender
        const allowed = tasks.getTasksForLocation(new URL(url)).filter(task => {
          if (!taskId) return task.id !== TASK_IDS.BEAN
          return taskId === task.id && runner.isCurrentRun(taskId, token) && !runner.hasTaskResult(taskId, token)
        })
        return { tasks: allowed.map(task => taskId ? { ...task, runToken: token } : task) }
      }
      case ACTIONS.RUN_TASK: return runner.runTask(message.taskId, true)
      case ACTIONS.RUN_STATUS: {
        const task = tasks.getTask(message.taskId)
        if (task.unavailable) return { error: '未知任务' }
        settings.set(`task-page-loaded-at:${task.id}`, now())
        return { result: 'recorded' }
      }
      case ACTIONS.BEAN_RESULT: {
        const result = await runner.recordBeanResult(message.payload, token)
        if (result.status === 'success') saveLoginState({ type: 'pc', state: 'alive', message: '京豆签到结果与余额已确认' })
        return result
      }
      case ACTIONS.LOGIN_STATE: saveLoginState(message); return { result: 'saved' }
      case ACTIONS.OPEN_LOGIN: await worker(WORKER_REQUESTS.OPEN_TAB, { url: URLS.login, active: true }); return { result: 'opened' }
      case ACTIONS.GET_PRODUCT_PRICE: return prices.requestProductPrice(message.sku, Number(message.originalSender?.tabId), message.originalSender?.documentId)
      case ACTIONS.PRODUCT_PRICE: {
        const result = await prices.saveProductPrice(message)
        if (result.sku) await snapshots.publishOrders()
        return result
      }
      case ACTIONS.FIND_ORDER:
        await repositories.upsertOrder(message.orderId, message.order)
        if (message.order?.goods?.length) await snapshots.publishOrders()
        return { result: 'saved' }
      case ACTIONS.FIND_GOOD:
        await repositories.addOrderGood(message.orderId, message.good)
        await snapshots.publishOrders()
        return { result: 'saved' }
      case ACTIONS.PUBLISH_ORDERS:
      case ACTIONS.GET_ORDERS: return { orders: await snapshots.publishOrders() }
      case ACTIONS.GET_MESSAGES: return { messages: await snapshots.publishMessages() }
      case ACTIONS.DELETE_MESSAGE: {
        const result = await repositories.removeMessage({
          id: message.messageId, timestamp: message.timestamp, runToken: message.runToken
        })
        return { result, messages: await snapshots.publishMessages() }
      }
      case ACTIONS.CLEAR_UNREAD: await notifications.setUnreadCount(0, true); return { result: 'cleared' }
      case ACTIONS.GET_APPLICATION: return applications.get(message.applyId) ?? { found: false }
      case ACTIONS.RECORD_APPLICATION: return applications.record(message.applyId, message.price)
      case ACTIONS.PROTECTION_RESULT:
        return runner.recordProtectionResult(message, token)
      case ACTIONS.PROTECTION_NOTICE:
        await notifications.notify({
          id: `price-protection_${now()}`, title: message.title || '京保保Lite价保通知',
          message: `${message.productName ? `${String(message.productName).slice(0, 22)} ` : ''}${message.message || ''}`
        })
        return { result: 'notified' }
      default: throw new Error(`未知 Lite 操作：${message.action || message.internal}`)
    }
  }
  return { route }
}
