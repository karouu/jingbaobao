import { ACTIONS, WORKER_REQUESTS } from '../shared/protocol.js'
import { TASK_IDS, URLS } from '../shared/policy.js'
import { TASK_DEFINITIONS, getTasksForLocation } from '../tasks.js'

const UI_ACTIONS = new Set([ACTIONS.RUN_TASK, ACTIONS.CLEAR_UNREAD, ACTIONS.DELETE_MESSAGE,
  ACTIONS.GET_MESSAGES, ACTIONS.GET_ORDERS, ACTIONS.OPEN_LOGIN])
const PROTECTION_ACTIONS = new Set([ACTIONS.GET_APPLICATION, ACTIONS.RECORD_APPLICATION,
  ACTIONS.PROTECTION_RESULT, ACTIONS.PROTECTION_NOTICE, ACTIONS.GET_PRODUCT_PRICE, ACTIONS.FIND_GOOD])
const ORDER_CENTER = new URL(URLS.orders)
const CONTENT_HOSTS = new Set([ORDER_CENTER.host, 'item.m.jd.com',
  ...TASK_DEFINITIONS.flatMap(task => task.matches.map(match => match.host))])

function senderRole(sender, extensionRoot) {
  const url = String(sender?.url || '')
  if (url.startsWith(extensionRoot)) {
    const path = url.slice(extensionRoot.length).split(/[?#]/)[0]
    if (path === 'offscreen.html') return 'offscreen'
    if (path === 'popup.html') return 'popup'
  }
  try {
    const page = new URL(url)
    if (page.protocol !== 'https:' || !CONTENT_HOSTS.has(page.host)) return 'unknown'
    if (page.host === 'item.m.jd.com' && sender.frameId !== 0 && /^\/product\/\d+\.html$/.test(page.pathname)) return 'product'
    if ((sender.frameId ?? 0) !== 0 || !Number.isInteger(sender.tab?.id)) return 'unknown'
    if (page.host === ORDER_CENTER.host && page.pathname === ORDER_CENTER.pathname) return 'orders'
    const task = getTasksForLocation(page)[0]
    if (task?.id === TASK_IDS.ORDERS) return 'protection'
    return task?.id === TASK_IDS.BEAN ? 'bean' : 'content'
  } catch { return 'unknown' }
}

export function canForwardAction(action, sender, extensionRoot) {
  const role = senderRole(sender, extensionRoot)
  if (UI_ACTIONS.has(action)) return role === 'popup'
  if (action === ACTIONS.PRODUCT_PRICE) return role === 'product'
  if (action === ACTIONS.BEAN_RESULT) return role === 'bean'
  if (PROTECTION_ACTIONS.has(action)) return role === 'protection'
  if (action === ACTIONS.FIND_ORDER || action === ACTIONS.PUBLISH_ORDERS) return role === 'orders' || role === 'protection'
  if (action === ACTIONS.RUN_STATUS) return role === 'bean' || role === 'protection'
  if (action === ACTIONS.PAGE_SETTINGS || action === ACTIONS.LOGIN_STATE) {
    return ['bean', 'protection', 'orders', 'content'].includes(role)
  }
  return false
}

export function canRequestWorker(type, sender, extensionRoot) {
  return senderRole(sender, extensionRoot) === (type === WORKER_REQUESTS.FOCUS_BEAN ? 'bean' : 'offscreen')
}
