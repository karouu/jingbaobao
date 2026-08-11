import { runBeanCheckin } from './content/bean-checkin'
import { detectLoginState } from './content/login-state'
import {
  handleProductPrice,
  reportMobileProductPrice,
  runPriceProtection,
  syncOrderCenterOrders
} from './content/orders'
import { sendMessage } from './content/runtime'

function triggerTask(task) {
  switch (String(task && task.id || '')) {
    case '1':
      runPriceProtection(task)
      break
    case '11':
      runBeanCheckin(task)
      break
    default:
      break
  }
}

async function runPageTasks() {
  if (window.top !== window) return
  const response = await sendMessage({
    action: 'getPageSetting',
    location: {
      host: window.location.host,
      pathname: window.location.pathname
    }
  })
  const tasks = response && Array.isArray(response.tasks) ? response.tasks : []
  tasks.forEach((task, index) => {
    window.setTimeout(() => triggerTask(task), 1500 + index * 15000)
  })
}

function initialize() {
  if (window.top === window) {
    detectLoginState()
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

chrome.runtime.onMessage.addListener(message => {
  if (message && message.action === 'productPrice') handleProductPrice(message)
})

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize, { once: true })
} else {
  initialize()
}
