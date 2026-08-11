import { DateTime } from 'luxon'
import { getLoginState } from './account'
import {
  addOrderGood,
  publishMessages,
  publishOrders,
  removeMessage,
  upsertOrder
} from './db'
import { recordBeanCheckin } from './services/bean-checkin'
import { getTask, getTasksForLocation } from './tasks'
import { getSetting, saveSetting } from './utils'

const pendingPriceTabs = new Map()
const activePriceFrames = new Set()
const priceFrameTimers = new Map()
const priceQueue = []
const MAX_PRICE_FRAMES = 4

function requestWorker(type, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ target: 'worker', type, ...payload }, response => {
      const error = chrome.runtime.lastError
      if (error) {
        reject(new Error(error.message))
        return
      }
      if (response && response.error) {
        reject(new Error(response.error))
        return
      }
      resolve(response)
    })
  })
}

function sameLocalDay(left, right = Date.now()) {
  const leftTime = Number(left)
  return Number.isFinite(leftTime) && DateTime.fromMillis(leftTime).hasSame(DateTime.fromMillis(right), 'day')
}

function saveLoginState(state) {
  if (!state || state.type !== 'pc') return
  saveSetting('jjb_login-state_pc', {
    time: new Date().toISOString(),
    message: state.message || state.content || '',
    state: state.state || 'unknown'
  })
  chrome.runtime.sendMessage({ action: 'loginState_updated', data: state }).catch(() => undefined)
}

async function setUnreadCount(change = 0, reset = false) {
  const current = Number(getSetting('unreadCount', 0)) || 0
  const count = reset ? 0 : Math.max(0, current + Number(change || 0))
  saveSetting('unreadCount', count)
  await requestWorker('SET_UNREAD', { count })
  return count
}

async function notify({ id, title, message, incrementUnread = false }) {
  if (incrementUnread) await setUnreadCount(1)
  return requestWorker('NOTIFY', { id, title, message })
}

async function failTask(task, message) {
  if (task.id === '11') {
    const result = await recordBeanCheckin({ status: 'failed', content: message }, notify)
    saveSetting('task-result-at:11', Date.now())
    return result
  }

  saveSetting('job1_lasttime', Date.now())
  saveSetting('task-result-at:1', Date.now())
  await notify({
    id: `price-run-failed_${Date.now()}`,
    title: '价格保护检查未完成',
    message
  })
  return { status: 'failed', content: message }
}

async function runTask(taskId, manual = false) {
  const task = getTask(taskId)
  if (task.unavailable) return { result: 'failed', message: '未找到 Lite 任务' }

  const attemptKey = `task-attempted-at:${task.id}`
  const lastAttempt = getSetting(attemptKey, null)
  if (!manual && sameLocalDay(lastAttempt)) return { result: 'skipped', message: '今日固定任务已运行' }

  const runToken = Date.now()
  saveSetting(attemptKey, runToken)
  saveSetting(`task-started-at:${task.id}`, runToken)
  try {
    await requestWorker('OPEN_TASK', { task, runToken })
    return { result: 'success', taskId: task.id, runToken }
  } catch (error) {
    await failTask(task, `未能打开任务页面：${error.message || error}`)
    return { result: 'failed', message: error.message || String(error) }
  }
}

async function verifyTask(taskId, runToken) {
  const task = getTask(taskId)
  if (task.unavailable) return
  const resultAt = Number(getSetting(`task-result-at:${task.id}`, 0))
  if (resultAt >= Number(runToken || 0)) return

  const message = task.id === '11'
    ? '任务页面未返回签到结果，请检查京东登录状态后重新运行'
    : '价保页面未返回检查结果，请检查京东登录状态后重新运行'
  await failTask(task, message)
}

function finishPriceFrame(sku, discardPending = false) {
  const id = `price-frame-${sku}`
  const timer = priceFrameTimers.get(sku)
  if (timer) window.clearTimeout(timer)
  priceFrameTimers.delete(sku)
  document.getElementById(id)?.remove()
  activePriceFrames.delete(sku)
  if (discardPending) pendingPriceTabs.delete(sku)
  pumpPriceQueue()
}

function createPriceFrame(sku) {
  document.getElementById(`price-frame-${sku}`)?.remove()

  const iframe = document.createElement('iframe')
  iframe.id = `price-frame-${sku}`
  iframe.hidden = true
  iframe.src = `https://item.m.jd.com/product/${sku}.html`
  ;(document.body || document.documentElement).appendChild(iframe)
  const timer = window.setTimeout(() => {
    priceFrameTimers.delete(sku)
    finishPriceFrame(sku, true)
  }, 60 * 1000)
  priceFrameTimers.set(sku, timer)
}

function pumpPriceQueue() {
  while (activePriceFrames.size < MAX_PRICE_FRAMES && priceQueue.length) {
    const sku = priceQueue.shift()
    if (!pendingPriceTabs.has(sku) || activePriceFrames.has(sku)) continue
    activePriceFrames.add(sku)
    createPriceFrame(sku)
  }
}

function requestProductPrice(sku, tabId) {
  const normalizedSku = String(sku || '').replace(/\D/g, '')
  if (!normalizedSku) return { working: false }
  if (!pendingPriceTabs.has(normalizedSku)) pendingPriceTabs.set(normalizedSku, new Set())
  if (Number.isInteger(tabId)) pendingPriceTabs.get(normalizedSku).add(tabId)
  if (!activePriceFrames.has(normalizedSku) && !priceQueue.includes(normalizedSku)) {
    priceQueue.push(normalizedSku)
    pumpPriceQueue()
  }
  return { working: true }
}

async function saveProductPrice(message) {
  const normalPrice = Number(message.normalPrice)
  const plusPrice = Number(message.plusPrice)
  const price = Number.isFinite(normalPrice) && normalPrice > 0
    ? normalPrice
    : (Number.isFinite(plusPrice) && plusPrice > 0 ? plusPrice : null)
  if (!message.sku || price === null) return { error: '未读取到商品价格' }

  const priceInfo = {
    sku: String(message.sku),
    name: message.name || '',
    price,
    normalPrice: Number.isFinite(normalPrice) ? normalPrice : null,
    plusPrice: Number.isFinite(plusPrice) ? plusPrice : null,
    timestamp: Date.now()
  }
  const prices = getSetting('skuPriceList', {}) || {}
  prices[priceInfo.sku] = priceInfo
  saveSetting('skuPriceList', prices)

  const tabs = pendingPriceTabs.get(priceInfo.sku) || new Set()
  await Promise.all(Array.from(tabs).map(tabId =>
    requestWorker('SEND_TAB_MESSAGE', {
      tabId,
      message: { action: 'productPrice', ...priceInfo }
    }).catch(() => undefined)
  ))
  pendingPriceTabs.delete(priceInfo.sku)
  finishPriceFrame(priceInfo.sku)
  return priceInfo
}

async function handlePriceProtectionResult(message) {
  const status = message.status === 'success' ? 'success' : 'failed'
  saveSetting('job1_lasttime', Date.now())
  saveSetting('task-result-at:1', Date.now())
  await publishOrders()
  if (status === 'failed') {
    await notify({
      id: `price-run-failed_${Date.now()}`,
      title: '价格保护检查未完成',
      message: message.message || '价保页面未返回检查结果'
    })
  }
  return { status }
}

function cleanupLegacyState() {
  if (getSetting('lite-architecture-cleanup-v1', false)) return
  const exactKeys = new Set([
    'account', 'autoLoginQuota', 'is_plus', 'jjb_plus', 'jobStack',
    'lastOpenPopupAt', 'mute_night', 'prompt_only', 'refund_type',
    'task-parameters', 'taskFrequency', 'taskSettings'
  ])
  const obsoleteTaskIds = '(2|5|14|15|16|22|23|32)'
  const removable = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (
      exactKeys.has(key) ||
      new RegExp(`^job${obsoleteTaskIds}(_|$)`).test(key) ||
      new RegExp(`^task-(?:usage|started-at|attempted-at):${obsoleteTaskIds}$`).test(key) ||
      /^temporary:task-messages:/.test(key) ||
      /^last_apply_price(?!:)/.test(key) ||
      /^jjb_checkin_(?!bean$)/.test(key)
    ) removable.push(key)
  }
  removable.forEach(key => localStorage.removeItem(key))
  saveSetting('lite-architecture-cleanup-v1', true)
}

async function handleAction(message) {
  const sender = message.originalSender || {}
  switch (message.action) {
    case 'getPageSetting':
      return { tasks: getTasksForLocation(message.location || {}) }
    case 'runTask':
      return runTask(message.taskId, true)
    case 'runStatus': {
      const task = getTask(message.taskId)
      if (!task.unavailable) saveSetting(`job${task.id}_lasttime`, Date.now())
      saveLoginState({ type: 'pc', state: 'alive', message: `${task.title}页面已加载` })
      return { result: 'recorded' }
    }
    case 'beanCheckinPageResult': {
      const result = await recordBeanCheckin(message.payload || {}, notify)
      saveSetting('task-result-at:11', Date.now())
      return result
    }
    case 'saveLoginState':
      saveLoginState(message)
      return message
    case 'openLogin':
      await requestWorker('OPEN_TAB', { url: 'https://passport.jd.com/uc/login', active: true })
      return { result: 'opened' }
    case 'getProductPrice':
      return requestProductPrice(message.sku, Number(sender.tabId))
    case 'productPrice':
      return saveProductPrice(message)
    case 'findOrder':
      await upsertOrder(message.orderId, message.order)
      if (message.order && Array.isArray(message.order.goods) && message.order.goods.length) await publishOrders()
      return { result: 'saved' }
    case 'findGood':
      await addOrderGood(message.orderId, message.good)
      await publishOrders()
      return { result: 'saved' }
    case 'publishOrders':
    case 'getOrders':
      return { orders: await publishOrders() }
    case 'getMessages':
      return { messages: await publishMessages() }
    case 'deleteMessage':
      return { result: 'deleted', messages: await removeMessage(message.messageId) }
    case 'clearUnread':
      await setUnreadCount(0, true)
      return { result: 'cleared' }
    case 'getValue':
      return getSetting(message.key, null)
    case 'setValue':
      return saveSetting(message.key, message.value)
    case 'priceProtectionRunResult':
      return handlePriceProtectionResult(message)
    case 'priceProtectionNotice':
      await notify({
        id: `price-protection_${Date.now()}`,
        title: message.title || '京保保Lite价保通知',
        message: `${message.productName ? `${message.productName.slice(0, 22)} ` : ''}${message.message || ''}`
      })
      return { result: 'notified' }
    default:
      return { error: `未知 Lite 操作：${message.action}` }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false

  const operation = message.internal === 'RUN_TASK'
    ? runTask(message.taskId, Boolean(message.manual))
    : message.internal === 'VERIFY_TASK'
      ? verifyTask(message.taskId, message.runToken)
      : handleAction(message)

  Promise.resolve(operation).then(result => {
    sendResponse(result ?? { result: 'ok' })
  }).catch(error => {
    console.error('[京保保Lite] 后台操作失败', error)
    sendResponse({ error: error.message || String(error) })
  })
  return true
})

async function initialize() {
  cleanupLegacyState()
  await publishOrders()
  await publishMessages()
  await setUnreadCount(0)
  console.info('[京保保Lite] 离屏后台已就绪', getLoginState())
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => initialize().catch(console.error), { once: true })
} else {
  initialize().catch(console.error)
}
