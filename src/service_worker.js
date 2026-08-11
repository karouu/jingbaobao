import { TASK_DEFINITIONS } from './tasks'

const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html'
const DAILY_ALARM_PREFIX = 'lite:daily:'
const VERIFY_ALARM_PREFIX = 'lite:verify:'
const CLOSE_TAB_ALARM_PREFIX = 'lite:close-tab:'
const OFFSCREEN_ACTIONS = new Set([
  'beanCheckinPageResult',
  'clearUnread',
  'deleteMessage',
  'findGood',
  'findOrder',
  'getMessages',
  'getOrders',
  'getPageSetting',
  'getProductPrice',
  'getValue',
  'openLogin',
  'priceProtectionNotice',
  'priceProtectionRunResult',
  'productPrice',
  'publishOrders',
  'runStatus',
  'runTask',
  'saveLoginState',
  'setValue'
])

let creatingOffscreenDocument = null

async function ensureOffscreenDocument() {
  const url = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH)
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [url]
  })
  if (contexts.length) return
  if (!creatingOffscreenDocument) {
    creatingOffscreenDocument = chrome.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ['DOM_SCRAPING', 'IFRAME_SCRIPTING'],
      justification: '运行京保保Lite固定签到和订单价保任务'
    }).finally(() => { creatingOffscreenDocument = null })
  }
  await creatingOffscreenDocument
}

function runtimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, response => {
      const error = chrome.runtime.lastError
      if (error) reject(new Error(error.message))
      else resolve(response)
    })
  })
}

async function sendToOffscreen(message) {
  await ensureOffscreenDocument()
  try {
    return await runtimeMessage({ ...message, target: 'offscreen' })
  } catch (error) {
    // The document can need one event-loop turn after creation before its
    // listener is ready.
    await new Promise(resolve => setTimeout(resolve, 50))
    return runtimeMessage({ ...message, target: 'offscreen' })
  }
}

function nextOccurrence(hour, minute) {
  const now = new Date()
  const next = new Date(now)
  next.setHours(hour, minute, 0, 0)
  if (next <= now) next.setDate(next.getDate() + 1)
  return next.getTime()
}

function scheduleDailyTasks() {
  TASK_DEFINITIONS.forEach(task => {
    chrome.alarms.create(`${DAILY_ALARM_PREFIX}${task.id}`, {
      when: nextOccurrence(task.schedule.hour, task.schedule.minute)
    })
  })
}

async function openTaskTab({ task, runToken }) {
  const tab = await chrome.tabs.create({ url: task.url, active: false })
  if (!tab || !Number.isInteger(tab.id)) throw new Error('未能创建任务页面')
  await chrome.tabs.update(tab.id, { muted: true })
  chrome.alarms.create(`${VERIFY_ALARM_PREFIX}${task.id}:${runToken}`, {
    delayInMinutes: task.id === '11' ? 2 : 3
  })
  chrome.alarms.create(`${CLOSE_TAB_ALARM_PREFIX}${tab.id}`, {
    delayInMinutes: task.id === '11' ? 3 : 6
  })
  return { tabId: tab.id }
}

async function createNotification({ id, title, message }) {
  return chrome.notifications.create(String(id || Date.now()), {
    type: 'basic',
    title: title || '京保保Lite',
    message: message || '任务状态已更新',
    iconUrl: chrome.runtime.getURL('static/image/icon/128.png')
  })
}

function updateBadge(count) {
  const value = Math.max(0, Number(count) || 0)
  chrome.action.setBadgeText({ text: value ? (value > 99 ? '99+' : String(value)) : '' })
  if (value) chrome.action.setBadgeBackgroundColor({ color: '#16a05d' })
}

async function handleWorkerRequest(message) {
  switch (message.type) {
    case 'OPEN_TASK':
      return openTaskTab(message)
    case 'OPEN_TAB':
      return chrome.tabs.create({ url: message.url, active: message.active !== false })
    case 'SEND_TAB_MESSAGE':
      return chrome.tabs.sendMessage(Number(message.tabId), message.message)
    case 'NOTIFY':
      return createNotification(message)
    case 'SET_UNREAD':
      updateBadge(message.count)
      return { result: 'updated' }
    default:
      throw new Error(`未知 worker 请求：${message.type}`)
  }
}

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name.startsWith(DAILY_ALARM_PREFIX)) {
    const taskId = alarm.name.slice(DAILY_ALARM_PREFIX.length)
    scheduleDailyTasks()
    await sendToOffscreen({ internal: 'RUN_TASK', taskId, manual: false })
    return
  }
  if (alarm.name.startsWith(VERIFY_ALARM_PREFIX)) {
    const [taskId, runToken] = alarm.name.slice(VERIFY_ALARM_PREFIX.length).split(':')
    await sendToOffscreen({ internal: 'VERIFY_TASK', taskId, runToken: Number(runToken) })
    return
  }
  if (alarm.name.startsWith(CLOSE_TAB_ALARM_PREFIX)) {
    const tabId = Number(alarm.name.slice(CLOSE_TAB_ALARM_PREFIX.length))
    if (!Number.isInteger(tabId)) return
    try {
      await chrome.tabs.get(tabId)
      await chrome.tabs.remove(tabId)
    } catch (error) {
      // The user may already have closed the task tab.
    }
  }
})

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.target === 'worker') {
    handleWorkerRequest(message).then(sendResponse).catch(error => {
      sendResponse({ error: error.message || String(error) })
    })
    return true
  }

  const action = message && (message.action || message.text)
  if (!OFFSCREEN_ACTIONS.has(action) || message.target === 'offscreen') return false

  sendToOffscreen({
    ...message,
    action,
    originalSender: {
      tabId: sender.tab && sender.tab.id,
      frameId: sender.frameId,
      url: sender.url
    }
  }).then(sendResponse).catch(error => {
    sendResponse({ error: error.message || String(error) })
  })
  return true
})

chrome.notifications.onClicked.addListener(notificationId => {
  const url = notificationId.startsWith('bean-')
    ? 'https://bean.jd.com/myJingBean/list'
    : 'https://pcsitepp-fm.jd.com/rest/pricepro/priceapply'
  chrome.tabs.create({ url, active: true })
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'open-popup') return
  chrome.windows.create({
    url: chrome.runtime.getURL('popup.html'),
    type: 'popup',
    width: 900,
    height: 900,
    focused: true
  })
})

async function initialize({ reset = false } = {}) {
  if (reset) await chrome.alarms.clearAll()
  scheduleDailyTasks()
  await chrome.contextMenus.removeAll()
  chrome.contextMenus.create({ id: 'open-popup', title: '作为独立窗口打开', contexts: ['action'] })
  await ensureOffscreenDocument()
}

chrome.runtime.onInstalled.addListener(() => initialize({ reset: true }))
chrome.runtime.onStartup.addListener(() => initialize())

initialize().catch(error => console.error('[京保保Lite] 初始化失败', error))
