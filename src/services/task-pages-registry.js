import { MESSAGE_POLICY, STATE_KEYS } from '../shared/policy.js'

// The offscreen store, not a worker's temporary Map, owns page identity.
export function createTaskPageRegistry({ settings, now = Date.now }) {
  function read() {
    const value = settings.get(STATE_KEYS.taskPages, {})
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  }
  function register(context) {
    if (!Number.isInteger(context?.tabId) || !Number.isFinite(context.runToken) || context.runToken <= 0) {
      throw new Error('无效的任务页面标识')
    }
    const pages = read()
    pages[context.tabId] = { ...context, createdAt: now() }
    settings.set(STATE_KEYS.taskPages, pages)
    return pages[context.tabId]
  }
  const get = tabId => read()[Number(tabId)] || null
  function remove(tabId, runToken = null) {
    const pages = read()
    if (runToken !== null && pages[tabId]?.runToken !== runToken) return { result: 'ignored' }
    delete pages[Number(tabId)]
    settings.set(STATE_KEYS.taskPages, pages)
    return { result: 'removed' }
  }
  function clearOlderThan(timestamp) {
    const pages = read()
    for (const [id, page] of Object.entries(pages)) if (page.createdAt < timestamp) delete pages[id]
    settings.set(STATE_KEYS.taskPages, pages)
    return { result: 'cleared' }
  }
  function active(taskId, matches = () => true) {
    return Object.values(read()).find(page => page.taskId === taskId && matches(page.runToken) &&
      now() - page.createdAt < MESSAGE_POLICY.taskTimeoutMs) || null
  }
  return { register, get, remove, clearOlderThan, active }
}
