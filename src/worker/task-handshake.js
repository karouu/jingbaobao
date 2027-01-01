import { BEAN_POLICY, TASK_IDS, TASK_START_MESSAGE_TIMEOUT_MS, TASK_START_RETRY_DELAYS } from '../shared/policy.js'
import { isBeanPageUrl } from '../tasks.js'

// A listener can accept a message but leave its reply channel open indefinitely.
// Bound every attempt, including the last one before the overall startup deadline.
export function createTaskHandshake({ chrome, timers, now }) {
  const wait = delay => new Promise(resolve => timers.setTimeout(resolve, delay))

  async function requestStart(tabId, task, timeoutMs = TASK_START_MESSAGE_TIMEOUT_MS) {
    let timeoutId
    const timeout = new Promise((resolve, reject) => {
      timeoutId = timers.setTimeout(() => reject(new Error('任务页面启动回执超时')), timeoutMs)
    })
    try {
      const response = await Promise.race([
        chrome.tabs.sendMessage(tabId, { action: 'startPageTask', task }, { frameId: 0 }),
        timeout
      ])
      if (!['started', 'already-started'].includes(response?.result) ||
        (task.id === TASK_IDS.BEAN && response.runToken !== task.runToken)) {
        throw new Error(response?.message || '任务页面未确认启动')
      }
    } finally { timers.clearTimeout(timeoutId) }
  }

  // Read navigation metadata only. Do not include URLs, query strings or page
  // contents in a failure notification.
  async function navigation(tabId) {
    try {
      const tab = await chrome.tabs.get(tabId)
      const url = tab.pendingUrl || tab.url
      const host = new URL(url || 'about:blank').hostname
      return { url, status: tab.status, login: host === 'passport.jd.com' || host === 'plogin.m.jd.com' }
    } catch { return {} }
  }

  async function startupError(tabId, beanTask, lastError) {
    if (beanTask) {
      const { login, status } = await navigation(tabId)
      if (login) return new Error('任务页面已跳转到京东登录页，请重新登录后重试')
      if (status === 'loading') return new Error('任务页面在60秒内未加载完成，内容脚本尚未就绪，请检查网络后重试')
      if (status === 'complete') return new Error('任务页面已加载，但未连接到扩展内容脚本，请检查扩展的京东网站访问权限并重新加载扩展')
    }
    return new Error(`任务页面内容脚本未就绪：${lastError?.message || '未知错误'}`)
  }

  async function completionError(tabId) {
    const { login, status, url } = await navigation(tabId)
    let message = '签到页面已启动，但扩展未收到余额核对结果，请在“我的京豆”确认签到状态后重试'
    if (login) message = '余额复核时京东跳转到登录页，请重新登录后重试'
    else if (status === 'loading') message = '重新打开的签到任务页面仍在加载，未能复核京豆余额，请检查网络后重试'
    else if (url && !isBeanPageUrl(url)) message = '签到任务页面已离开“我的京豆”，无法复核余额，请检查京东登录状态后重试'
    return Object.assign(new Error(message), { taskStarted: true })
  }

  async function start(tabId, task, isCurrent) {
    const beanTask = task.id === TASK_IDS.BEAN
    const deadline = beanTask ? now() + BEAN_POLICY.startupTimeoutMs : Infinity
    let lastError
    // Bean pages can inject document_end well after the ordinary order backoff.
    for (let attempt = 0; beanTask || attempt < TASK_START_RETRY_DELAYS.length; attempt++) {
      const delay = TASK_START_RETRY_DELAYS[attempt] ?? BEAN_POLICY.startupPollMs
      if (delay && now() < deadline) await wait(Math.min(delay, deadline - now()))
      const remaining = deadline - now()
      if (remaining <= 0 || !isCurrent()) break
      try {
        await requestStart(tabId, task, Math.min(TASK_START_MESSAGE_TIMEOUT_MS, remaining))
        return
      } catch (error) { lastError = error }
    }
    throw await startupError(tabId, beanTask, lastError)
  }

  // An acknowledgement belongs to one document. Reattach the replacement
  // document to the same run without extending its result deadline.
  async function resume(tabId, task, readState) {
    for (const delay of BEAN_POLICY.resumeRetryDelays) {
      if (delay) await wait(delay)
      const state = await readState()
      if (state?.acknowledged || state?.current === false) return
      if (state?.current !== true) continue
      try {
        await requestStart(tabId, task)
        return
      } catch { /* A reload can temporarily remove the content receiver. */ }
    }
  }

  return { start, resume, completionError }
}
