import { ACTIONS } from '../shared/protocol.js'
import { TASK_IDS } from '../shared/policy.js'
import { getTasksForLocation } from '../tasks.js'

// Only Chrome supplies the sender. Never borrow a current page's token for
// a result produced by an earlier document in the same tab.
export function createForwarder({ pages, sendToOffscreen }) {
  return async function forward(message, sender) {
    const { action } = message
    const tabId = sender.tab?.id
    const originalSender = { tabId, frameId: sender.frameId, documentId: sender.documentId, url: sender.url }
    const request = { ...message, internal: undefined, originalSender }
    if (action === ACTIONS.PRODUCT_PRICE) {
      const product = new URL(sender.url)
      if (product.pathname !== `/product/${message.sku}.html` ||
        product.searchParams.get('jbb_lite_request') !== message.requestId) return { result: 'ignored' }
    }
    if (action === ACTIONS.RUN_STATUS) {
      const task = getTasksForLocation(new URL(sender.url))[0]
      if (task?.id !== message.taskId) return { result: 'ignored' }
    }
    if (action === ACTIONS.PAGE_SETTINGS) {
      const page = await pages.getContext(tabId)
      originalSender.taskId = page?.taskId
      originalSender.runToken = page?.runToken
    }
    if (action !== ACTIONS.BEAN_RESULT && action !== ACTIONS.PROTECTION_RESULT) return sendToOffscreen(request)

    const bean = action === ACTIONS.BEAN_RESULT
    const taskId = bean ? TASK_IDS.BEAN : TASK_IDS.ORDERS
    const token = bean ? message.payload?.runToken : message.runToken
    const page = await pages.getContext(tabId)
    const ordinaryVisit = !bean && !page && token == null
    if (!ordinaryVisit && (!Number.isSafeInteger(token) || token <= 0 ||
      (page && (page.taskId !== taskId || page.runToken !== token)))) {
      return bean ? { acknowledged: true, ignored: true } : { result: 'ignored' }
    }
    originalSender.runToken = token ?? null
    const response = await sendToOffscreen(request)
    if (bean && response?.acknowledged === true && !response.ignored) pages.confirmTaskResult(tabId, token)
    return response
  }
}
