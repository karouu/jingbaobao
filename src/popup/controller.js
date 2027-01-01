import { readPopupState, normalizeOrders, normalizeMessages } from './view-model.js'
import { createSnapshotChannel } from './snapshot-channel.js'
import { sameBeanRecord } from '../domain/beans.js'
import { ACTIONS, EVENTS } from '../shared/protocol.js'
import { MESSAGE_POLICY, STATE_KEYS, TASK_IDS } from '../shared/policy.js'

export function createPopupState(settings) {
  return {
    ...readPopupState(settings), orders: normalizeOrders(settings.get(STATE_KEYS.orders, [])),
    checkinMessages: normalizeMessages(settings.get(STATE_KEYS.messages, [])),
    loadingOrders: true, activePanel: 'checkins', runningBean: false, beanRunStartedAt: null,
    beanRunToken: null, beanActionError: '', deletingMessageId: null,
    ordersLoadError: '', messagesLoadError: ''
  }
}

export function createPopupController({ state, settings, client, timers = globalThis, now = Date.now }) {
  let disposed = false
  let unsubscribe = null
  let beanTimer = null
  let generation = 0
  const refresh = () => Object.assign(state, readPopupState(settings))
  const orders = createSnapshotChannel({
    apply(rows) {
      state.orders = normalizeOrders(rows)
      state.ordersLoadError = ''
      state.loadingOrders = false
      refresh()
    },
    onError(error) {
      state.ordersLoadError = error.message
      state.loadingOrders = false
    }
  })
  const checkins = createSnapshotChannel({
    apply(rows) {
      state.checkinMessages = normalizeMessages(rows)
      state.messagesLoadError = ''
      refresh()
      reconcileResult()
    },
    onError(error) { state.messagesLoadError = error.message }
  })
  function finishBeanRun() {
    state.runningBean = false
    state.beanRunStartedAt = null
    state.beanRunToken = null
    if (beanTimer !== null) timers.clearTimeout(beanTimer)
    beanTimer = null
  }
  function matchesRun(message) {
    if (String(message?.taskId) !== TASK_IDS.BEAN) return false
    if (state.beanRunToken !== null) return Number(message.runToken) === state.beanRunToken
    return Number(message.timestamp) >= state.beanRunStartedAt &&
      (message.runToken == null || Number(message.runToken) >= state.beanRunStartedAt)
  }
  function reconcileResult() {
    if (state.runningBean && state.checkinMessages.some(matchesRun)) {
      finishBeanRun()
      state.activePanel = 'checkins'
    }
  }
  function receive(message) {
    if (disposed || !message) return false
    if (message.action === EVENTS.ORDERS) orders.publish(message.orders)
    else if (message.action === EVENTS.MESSAGES) checkins.publish(message.messages)
    else if (message.action === EVENTS.LOGIN) refresh()
    return false
  }
  async function mount() {
    if (disposed || unsubscribe) return
    unsubscribe = client.subscribe(receive)
    refresh()
    await Promise.all([
      orders.initialize(async () => (await client.request({ action: ACTIONS.GET_ORDERS }))?.orders),
      checkins.initialize(async () => (await client.request({ action: ACTIONS.GET_MESSAGES }))?.messages),
      client.safeRequest({ action: ACTIONS.CLEAR_UNREAD })
    ])
  }
  async function runBeanCheckin() {
    if (state.runningBean || disposed) return
    const ownGeneration = ++generation
    const restoreCache = checkins.capture()
    state.runningBean = true
    state.beanActionError = ''
    state.beanRunStartedAt = now()
    state.beanRunToken = null
    beanTimer = timers.setTimeout(() => {
      finishBeanRun()
      state.beanActionError = '签到仍未返回结果，请检查京东登录状态'
    }, MESSAGE_POLICY.taskTimeoutMs)
    try {
      const response = await client.request({ action: ACTIONS.RUN_TASK, taskId: TASK_IDS.BEAN }, { timeoutMs: MESSAGE_POLICY.taskTimeoutMs })
      if (disposed || !state.runningBean || ownGeneration !== generation) return
      if (response?.result !== 'success') throw new Error(response?.message || '未能启动京豆签到，请确认扩展后台正在运行')
      state.beanRunToken = Number(response.runToken) || null
      refresh()
      // A joined run can have started before the popup opened. Its exact
      // identity only becomes known when the request resolves.
      reconcileResult()
      if (!state.runningBean) return
      const cached = settings.get(STATE_KEYS.messages, [])
      // An exact cached result still proves completion when a newer list
      // supersedes that cache (for example after a concurrent deletion).
      const hasCachedResult = Array.isArray(cached) && cached.some(matchesRun)
      if (hasCachedResult) restoreCache(cached)
      if (state.runningBean && (hasCachedResult || response.resultConfirmed === true)) {
        finishBeanRun()
        state.activePanel = 'checkins'
      }
    } catch (error) {
      if (disposed || !state.runningBean || ownGeneration !== generation) return
      finishBeanRun()
      state.beanActionError = error.message
    }
  }
  async function deleteCheckinRecord(message) {
    if (!message?.id || state.deletingMessageId || disposed) return
    state.deletingMessageId = message.id
    const commit = checkins.capture()
    try {
      const response = await client.request({
        action: ACTIONS.DELETE_MESSAGE, messageId: message.id, timestamp: message.timestamp, runToken: message.runToken
      })
      if (disposed) return
      if (response?.result === 'changed') {
        commit(response.messages)
        throw new Error('该日签到记录已更新，已保留最新记录')
      }
      if (response?.result !== 'deleted') throw new Error('删除签到记录失败，请稍后重试')
      if (!commit(response.messages)) {
        // A newer list may include the row that was just deleted, or a fresh
        // result with the same daily ID. Remove only the original version.
        const remaining = state.checkinMessages.filter(row => !sameBeanRecord(row, message))
        if (remaining.length !== state.checkinMessages.length) checkins.publish(remaining)
      }
    } catch (error) { if (!disposed) state.beanActionError = error.message }
    finally { if (!disposed) state.deletingMessageId = null }
  }
  async function openLogin() {
    try { await client.request({ action: ACTIONS.OPEN_LOGIN }) }
    catch (error) { if (!disposed) state.beanActionError = error.message }
  }
  function dispose() {
    disposed = true
    generation += 1
    unsubscribe?.()
    orders.close()
    checkins.close()
    if (beanTimer !== null) timers.clearTimeout(beanTimer)
  }
  return { mount, dispose, receive, runBeanCheckin, deleteCheckinRecord, openLogin }
}
