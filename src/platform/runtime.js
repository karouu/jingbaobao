import { MESSAGE_POLICY } from '../shared/policy.js'

// The only runtime transport. Callers choose strict errors or a safe null,
// but share bounded waits, callback handling, and invalid-context cleanup.
export function createRuntimeClient({ runtime, timers = globalThis } = {}) {
  function request(message, { timeoutMs = MESSAGE_POLICY.timeoutMs } = {}) {
    return new Promise((resolve, reject) => {
      let settled = false
      let timeoutId = null
      const finish = (response, error = null) => {
        if (settled) return
        settled = true
        if (timeoutId !== null) timers.clearTimeout(timeoutId)
        if (error) reject(error)
        else resolve(response ?? null)
      }
      try {
        if (!runtime?.sendMessage) throw new Error('扩展后台不可用')
        timeoutId = timers.setTimeout(() => finish(null, new Error('扩展操作超时，请稍后重试')), timeoutMs)
        runtime.sendMessage(message, response => {
          try {
            const failure = runtime.lastError
            if (failure) return finish(null, new Error(failure.message))
            if (response?.error) {
              const error = new Error(response.error)
              error.taskStarted = Boolean(response.taskStarted)
              error.remoteResponse = true
              return finish(null, error)
            }
            finish(response)
          } catch (error) { finish(null, error) }
        })
      } catch (error) { finish(null, error) }
    })
  }
  const safeRequest = (message, options) => request(message, options).catch(() => null)
  const broadcast = message => { void safeRequest(message) }
  function subscribe(listener) {
    runtime.onMessage.addListener(listener)
    return () => runtime.onMessage.removeListener(listener)
  }
  return { request, safeRequest, broadcast, subscribe }
}
