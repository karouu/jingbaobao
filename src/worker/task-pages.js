import { TASK_IDS, BEAN_POLICY, ORDER_POLICY } from '../shared/policy.js'
import { INTERNAL } from '../shared/protocol.js'
import { ALARM_PREFIXES } from './scheduler.js'
import { createTaskHandshake } from './task-handshake.js'
import { getTask, isBeanPageUrl } from '../tasks.js'

function isTaskTab(tab, context) {
  if (tab?.id !== context.tabId || (Number.isInteger(context.windowId) && tab.windowId !== context.windowId)) return false
  const target = getTask(context.taskId)
  if (target.unavailable || context.url !== target.url) return false
  const matches = url => {
    if (target.id === TASK_IDS.BEAN) return isBeanPageUrl(url)
    try {
      const page = new URL(url)
      const expected = new URL(target.url)
      return page.origin === expected.origin && page.pathname === expected.pathname
    } catch { return false }
  }
  // A matching committed URL can still be navigating to an unrelated page.
  return matches(tab.url) && (!tab.pendingUrl || matches(tab.pendingUrl))
}

export function createTaskPages({ chrome, sendToOffscreen, timers = globalThis, now = Date.now }) {
  const handshake = createTaskHandshake({ chrome, timers, now })
  const taskResultWaiters = new Map()
  const taskPageContexts = new Map()
  const resumingPages = new Set()
  const closingPages = new Set()
  const isCurrent = context => taskPageContexts.get(context.tabId) === context
  const canRun = context => isCurrent(context) && !closingPages.has(context)

  async function getContext(tabId) {
    if (taskPageContexts.has(tabId)) return taskPageContexts.get(tabId)
    const context = await sendToOffscreen({ internal: INTERNAL.GET_PAGE, tabId })
    if (!taskPageContexts.has(tabId) && context?.tabId === tabId) taskPageContexts.set(tabId, context)
    return taskPageContexts.get(tabId) ?? null
  }

  function createTaskResultWaiter({ tabId, runToken }) {
    let resolveResult
    let timeoutId
    const promise = new Promise(resolve => { resolveResult = resolve })
    function settle(confirmed) {
      if (taskResultWaiters.get(tabId) !== waiter) return
      timers.clearTimeout(timeoutId)
      taskResultWaiters.delete(tabId)
      resolveResult(confirmed)
    }
    function restartTimeout() {
      if (taskResultWaiters.get(tabId) !== waiter) return
      timers.clearTimeout(timeoutId)
      timeoutId = timers.setTimeout(() => settle(false), BEAN_POLICY.resultWaitMs)
    }
    const waiter = { runToken, promise, settle, restartTimeout }
    taskResultWaiters.get(tabId)?.settle(false)
    taskResultWaiters.set(tabId, waiter)
    restartTimeout()
    return waiter
  }

  function confirmTaskResult(tabId, runToken) {
    const waiter = taskResultWaiters.get(tabId)
    if (waiter && (runToken === undefined || runToken === waiter.runToken)) waiter.settle(true)
  }

  async function readResult({ taskId, runToken }) {
    try {
      return await sendToOffscreen({ internal: INTERNAL.GET_RESULT, taskId, runToken }, {
        timeoutMs: BEAN_POLICY.resultMessageTimeoutMs
      })
    } catch { return null }
  }

  async function waitForBeanResult(context, waiter) {
    // The listener exists before startup so a fast acknowledgement isn't lost,
    // but the full result budget starts only after the receiver is ready.
    waiter.restartTimeout()
    const confirmed = (await readResult(context))?.acknowledged === true ||
      await waiter.promise || (await readResult(context))?.acknowledged === true
    if (!confirmed) throw await handshake.completionError(context.tabId)
    await new Promise(resolve => timers.setTimeout(resolve, 750))
  }

  async function resumeBeanPage(tabId, url) {
    if (!isBeanPageUrl(url) || resumingPages.has(tabId)) return
    resumingPages.add(tabId)
    try {
      const context = await getContext(tabId)
      if (context?.taskId !== TASK_IDS.BEAN) return
      const task = { ...getTask(context.taskId), runToken: context.runToken }
      await handshake.resume(tabId, task, async () => {
        const state = canRun(context) ? await readResult(context) : null
        return canRun(context) ? state : { current: false }
      })
    } finally { resumingPages.delete(tabId) }
  }

  async function createTaskPage(task) {
    if (task.id !== TASK_IDS.BEAN) {
      const tab = await chrome.tabs.create({ url: task.url, active: false })
      return { tab, windowId: tab?.windowId ?? null }
    }

    let returnWindowId = null
    try {
      const previousWindow = await chrome.windows.getLastFocused()
      if (Number.isInteger(previousWindow?.id)) returnWindowId = previousWindow.id
    } catch (error) {
      // The task can still run if the previous Chrome window is unavailable.
    }

    // Focus is required before reading the initial balance, not only before
    // clicking. Waiting for a balance before focusing can otherwise deadlock.
    const taskWindow = await chrome.windows.create({
      url: task.url,
      type: 'popup',
      focused: true,
      width: 480,
      height: 720
    })
    const tabs = Array.isArray(taskWindow.tabs) && taskWindow.tabs.length
      ? taskWindow.tabs
      : await chrome.tabs.query({ windowId: taskWindow.id })
    return { tab: tabs[0], windowId: taskWindow.id, returnWindowId }
  }

  function unregister({ tabId, runToken }) {
    return sendToOffscreen({ internal: INTERNAL.REMOVE_PAGE, tabId, runToken })
  }

  async function closeTaskPage(context) {
    if (!canRun(context)) return
    closingPages.add(context)
    const { tabId } = context
    try {
      // The offscreen registry is the authority after a worker restart. Its
      // token-checked removal also prevents two cleanup paths claiming one tab.
      const removed = await unregister(context)
      if (removed?.result !== 'removed' || !isCurrent(context)) return
      await restoreBeanTaskFocus(context)
      const tab = await chrome.tabs.get(tabId)
      // Closing the last tab closes the popup naturally. Never remove a whole
      // window: another tab can appear even after a single-tab query.
      if (isCurrent(context) && isTaskTab(tab, context)) await chrome.tabs.remove(tabId)
    } catch { /* User closed the tab or ownership could not be verified. */ }
    finally {
      closingPages.delete(context)
      if (isCurrent(context)) taskPageContexts.delete(tabId)
    }
  }

  async function focusBeanTaskPage(tabId) {
    const context = await getContext(tabId)
    if (context?.taskId !== TASK_IDS.BEAN || !Number.isInteger(context.windowId) || !canRun(context)) return { focused: false }

    try {
      const currentWindow = await chrome.windows.getLastFocused()
      if (!Number.isInteger(context.returnWindowId) && currentWindow &&
        Number.isInteger(currentWindow.id) && currentWindow.id !== context.windowId) {
        context.returnWindowId = currentWindow.id
      }
    } catch (error) {
      // Restoring focus is best effort; obtaining focus for the task is required.
    }

    if (!canRun(context)) return { focused: false }
    await chrome.windows.update(context.windowId, { focused: true })
    return { focused: true }
  }

  async function restoreBeanTaskFocus(context) {
    if (!Number.isInteger(context.returnWindowId)) return
    try {
      const [currentWindow, tabs] = await Promise.all([
        chrome.windows.getLastFocused(), chrome.tabs.query({ windowId: context.windowId })
      ])
      // The user may have switched windows, added a tab or navigated away.
      if (currentWindow?.id !== context.windowId || tabs.length !== 1 || tabs[0].id !== context.tabId) return
      const tab = await chrome.tabs.get(context.tabId)
      if (isCurrent(context) && isTaskTab(tab, context)) {
        await chrome.windows.update(context.returnWindowId, { focused: true })
      }
    } catch { /* Restoring focus is best effort. */ }
  }

  async function openTaskTab({ task, runToken }) {
    const { tab, windowId, returnWindowId } = await createTaskPage(task)
    if (!Number.isInteger(tab?.id)) throw new Error('未能创建任务页面')

    const tabId = tab.id
    const context = { tabId, windowId, returnWindowId, taskId: task.id, runToken, url: task.url }
    taskPageContexts.set(tabId, context)
    const beanTask = task.id === TASK_IDS.BEAN
    const policy = beanTask ? BEAN_POLICY : ORDER_POLICY
    let waiter
    let leaveOpen = false
    try {
      await sendToOffscreen({ internal: INTERNAL.REGISTER_PAGE, context })
      await chrome.tabs.update(tabId, { muted: true })
      chrome.alarms.create(`${ALARM_PREFIXES.VERIFY}${task.id}:${runToken}`, { delayInMinutes: policy.verifyDelayMinutes })
      chrome.alarms.create(`${ALARM_PREFIXES.CLOSE_TAB}${tabId}:${runToken}`, { delayInMinutes: policy.closeDelayMinutes })
      if (beanTask) waiter = createTaskResultWaiter(context)
      try {
        await handshake.start(tabId, { ...task, runToken }, () => canRun(context))
      } catch (error) {
        // A page may have auto-started and saved its result despite lost replies.
        if (beanTask && (await readResult(context))?.acknowledged === true) {
          return { tabId, taskStarted: true, resultConfirmed: true }
        }
        throw error
      }
      if (!beanTask) {
        leaveOpen = true
        return { tabId, taskStarted: true }
      }
      await waitForBeanResult(context, waiter)
      return { tabId, taskStarted: true, resultConfirmed: true }
    } finally {
      waiter?.settle(false)
      if (!leaveOpen) await closeTaskPage(context)
    }
  }

  async function closeManagedTab(tabId, runToken = null) {
    const context = await getContext(tabId)
    if (Number.isFinite(runToken) && context?.runToken === runToken) await closeTaskPage(context)
  }

  async function forgetTab(tabId) {
    const context = taskPageContexts.get(tabId)
    if (context) {
      taskPageContexts.delete(tabId)
      taskResultWaiters.get(tabId)?.settle(false)
      if (!closingPages.has(context)) await unregister(context)
    } else {
      const saved = await sendToOffscreen({ internal: INTERNAL.GET_PAGE, tabId })
      if (saved?.tabId === tabId && !taskPageContexts.has(tabId)) await unregister(saved)
    }
  }
  return { openTaskTab, focusBeanTaskPage, confirmTaskResult, forgetTab, closeManagedTab, resumeBeanPage, getContext }
}
