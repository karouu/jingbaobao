import { createBeanCheckin } from './content/bean-checkin.js'
import { detectLoginState } from './content/login-state.js'
import { createOrderTasks } from './content/orders.js'
import { createContentRuntime } from './content/runtime.js'
import { createPageTaskDispatcher } from './content/page-tasks.js'
import { TASK_IDS } from './shared/policy.js'
import { ACTIONS } from './shared/protocol.js'
import { isBeanPageUrl } from './tasks.js'

const { sendMessage, delay, now } = createContentRuntime({ window, runtime: chrome.runtime })
const { runBeanCheckin } = createBeanCheckin({ window, document, sendMessage, delay, now })
const { runPriceProtection, handleProductPrice, reportMobileProductPrice, syncOrderCenterOrders } = createOrderTasks({ window, document, sendMessage, $, now })
const dispatcher = createPageTaskDispatcher({ window, handlers: { [TASK_IDS.BEAN]: runBeanCheckin, [TASK_IDS.ORDERS]: runPriceProtection } })
const PAGE_TASK_RETRY_DELAYS = [0, 250, 500, 1000, 2000, 4000]

async function getPageTasks() {
  for (const retryDelay of PAGE_TASK_RETRY_DELAYS) {
    if (retryDelay) await delay(retryDelay)
    const response = await sendMessage({ action: ACTIONS.PAGE_SETTINGS })
    if (response && Array.isArray(response.tasks)) return response.tasks
  }
  return []
}

async function runPageTasks() {
  if (window.top !== window) return
  const tasks = await getPageTasks()
  tasks.forEach((task, index) => {
    window.setTimeout(() => dispatcher.triggerTask(task), 1500 + index * 15000)
  })
}

function initialize() {
  if (window.top === window) {
    detectLoginState({ window, document, sendMessage })
    // Reload recovery must first obtain the managed task's current identity;
    // session data alone must never choose which run to resume.
    runPageTasks()

    if (window.location.host === 'order.jd.com' && window.location.pathname === '/center/list.action') {
      window.setTimeout(syncOrderCenterOrders, 1500)
      window.setTimeout(syncOrderCenterOrders, 5000)
    }
  }

  if (window.location.host === 'item.m.jd.com' && window.top !== window) {
    window.setTimeout(reportMobileProductPrice, 500)
    window.setTimeout(reportMobileProductPrice, 1500)
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.action === 'startPageTask') {
    // Navigation can change again before the worker's resume message arrives.
    if (String(message.task?.id) === TASK_IDS.BEAN && !isBeanPageUrl(window.location.href)) {
      sendResponse({ result: 'ignored' })
      return false
    }
    sendResponse(dispatcher.triggerTask(message.task))
    return false
  }
  if (message && message.action === ACTIONS.PRODUCT_PRICE) handleProductPrice(message)
  return false
})

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize, { once: true })
} else {
  initialize()
}
