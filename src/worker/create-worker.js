import { createOffscreenBridge } from './offscreen.js'
import { createForwarder } from './forwarding.js'
import { createTaskPages } from './task-pages.js'
import { createScheduler, ALARM_PREFIXES } from './scheduler.js'
import { canForwardAction, canRequestWorker } from './authorization.js'
import { installNetworkRules } from './network-rules.js'
import { getTask } from '../tasks.js'
import { URLS } from '../shared/policy.js'
import { INTERNAL, OFFSCREEN_ACTIONS, WORKER_REQUESTS, errorResponse } from '../shared/protocol.js'

export function createWorker({ chrome, timers = globalThis, logger = console }) {
  const bridge = createOffscreenBridge({ chrome, timers })
  const pages = createTaskPages({ chrome, sendToOffscreen: bridge.sendToOffscreen, timers })
  const forward = createForwarder({ pages, sendToOffscreen: bridge.sendToOffscreen })
  const scheduler = createScheduler({ alarms: chrome.alarms })
  const extensionRoot = chrome.runtime.getURL('')
  const reportError = error => logger.error('[京保保Lite] Worker 操作失败', error)

  async function handleWorkerRequest(message, sender) {
    if (!canRequestWorker(message.type, sender, extensionRoot)) throw new Error('不允许的 worker 请求来源')
    switch (message.type) {
      case WORKER_REQUESTS.OPEN_TASK: {
        const task = getTask(message.task?.id)
        if (task.unavailable) throw new Error('未知 Lite 任务')
        return pages.openTaskTab({ task, runToken: message.runToken })
      }
      case WORKER_REQUESTS.FOCUS_BEAN: return pages.focusBeanTaskPage(sender.tab.id)
      case WORKER_REQUESTS.OPEN_TAB: return chrome.tabs.create({ url: message.url, active: message.active !== false })
      case WORKER_REQUESTS.SEND_TAB_MESSAGE: return message.documentId
        ? chrome.tabs.sendMessage(Number(message.tabId), message.message, { documentId: message.documentId })
        : chrome.tabs.sendMessage(Number(message.tabId), message.message)
      case WORKER_REQUESTS.NOTIFY: return chrome.notifications.create(String(message.id || Date.now()), {
        type: 'basic', title: message.title || '京保保Lite', message: message.message || '任务状态已更新',
        iconUrl: chrome.runtime.getURL('static/image/icon/128.png')
      })
      case WORKER_REQUESTS.SET_UNREAD: {
        const count = Math.max(0, Number(message.count) || 0)
        await chrome.action.setBadgeText({ text: count ? count > 99 ? '99+' : String(count) : '' })
        if (count) await chrome.action.setBadgeBackgroundColor({ color: '#16a05d' })
        return { result: 'updated' }
      }
      default: throw new Error(`未知 worker 请求：${message.type}`)
    }
  }
  function onMessage(message, sender, sendResponse) {
    if (message?.target === 'worker') {
      handleWorkerRequest(message, sender).then(sendResponse).catch(error => sendResponse(errorResponse(error)))
      return true
    }
    if (!message || message.target === 'offscreen' || !OFFSCREEN_ACTIONS.has(message.action)) return false
    if (!canForwardAction(message.action, sender, extensionRoot)) {
      sendResponse({ error: '不允许的 Lite 操作来源' })
      return false
    }
    forward(message, sender).then(sendResponse).catch(error => sendResponse(errorResponse(error)))
    return true
  }
  async function onAlarm(alarm) {
    if (alarm.name.startsWith(ALARM_PREFIXES.DAILY)) {
      const taskId = alarm.name.slice(ALARM_PREFIXES.DAILY.length)
      // Re-arm only the fired task; the other due task must remain pending.
      await scheduler.scheduleTask(taskId)
      await bridge.sendToOffscreen({ internal: INTERNAL.RUN_TASK, taskId, manual: false })
    } else if (alarm.name.startsWith(ALARM_PREFIXES.VERIFY)) {
      const [taskId, token] = alarm.name.slice(ALARM_PREFIXES.VERIFY.length).split(':')
      await bridge.sendToOffscreen({ internal: INTERNAL.VERIFY_TASK, taskId, runToken: Number(token) })
    } else if (alarm.name.startsWith(ALARM_PREFIXES.CLOSE_TAB)) {
      const [tabId, runToken] = alarm.name.slice(ALARM_PREFIXES.CLOSE_TAB.length).split(':').map(Number)
      if (Number.isInteger(tabId) && Number.isSafeInteger(runToken) && runToken > 0) await pages.closeManagedTab(tabId, runToken)
    }
  }
  async function initialize({ sessionStartedAt = null } = {}) {
    // Upgrades must not erase pending verification and task cleanup alarms.
    await installNetworkRules(chrome)
    await scheduler.ensureDailyTasks()
    await chrome.contextMenus.removeAll()
    chrome.contextMenus.create({ id: 'open-popup', title: '作为独立窗口打开', contexts: ['action'] })
    await bridge.ensureOffscreenDocument()
    if (sessionStartedAt !== null) await bridge.sendToOffscreen({ internal: INTERNAL.CLEAR_OLD_PAGES, timestamp: sessionStartedAt })
  }
  function start() {
    chrome.runtime.onMessage.addListener(onMessage)
    chrome.alarms.onAlarm.addListener(alarm => { void onAlarm(alarm).catch(reportError) })
    chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
      if (change.status === 'complete') void pages.resumeBeanPage(tabId, tab.url).catch(reportError)
    })
    chrome.tabs.onRemoved.addListener(tabId => { void pages.forgetTab(tabId).catch(reportError) })
    chrome.runtime.onInstalled.addListener(() => { void initialize().catch(reportError) })
    chrome.runtime.onStartup.addListener(() => { void initialize({ sessionStartedAt: Date.now() }).catch(reportError) })
    chrome.notifications.onClicked.addListener(id => {
      void chrome.tabs.create({ url: id.startsWith('bean-') ? URLS.bean : URLS.protection, active: true }).catch(reportError)
    })
    chrome.contextMenus.onClicked.addListener(info => {
      if (info.menuItemId === 'open-popup') void chrome.windows.create({
        url: chrome.runtime.getURL('popup.html'), type: 'popup', width: 900, height: 900, focused: true
      }).catch(reportError)
    })
    return initialize()
  }
  return { start, onMessage, onAlarm, initialize }
}
