import { sameLocalDay } from '../shared/time.js'

// Only the offscreen document writes this ledger. Keep the lock from the first
// delivery through the durable write, even when a worker connection disappears.
export function createTaskRuns({ settings, now }) {
  const writing = new Map()
  const currentToken = id => Number(settings.get(`task-started-at:${id}`, 0))
  const isCurrent = (id, token) => Number.isSafeInteger(token) && token > 0 && currentToken(id) === token

  function begin(id, manual) {
    const attempted = `task-attempted-at:${id}`
    if (!manual && sameLocalDay(settings.get(attempted), now())) return null
    const runToken = Math.max(now(), currentToken(id) + 1)
    settings.set(attempted, runToken)
    settings.set(`task-started-at:${id}`, runToken)
    settings.set(`task-result-run:${id}`, { runToken, completed: false })
    return runToken
  }

  function hasResult(id, token) {
    if (!Number.isSafeInteger(token) || token <= 0) return false
    const result = settings.get(`task-result-run:${id}`)
    if (result) return result.completed === true && Number(result.runToken) === token
    return Number(settings.get(`task-result-at:${id}`, 0)) >= token
  }

  function markResult(id, runToken, { status, content = '' }) {
    const timestamp = now()
    settings.set(`task-result-at:${id}`, timestamp)
    settings.set(`task-result-state:${id}`, { status, message: content, timestamp })
    if (runToken !== null) settings.set(`task-result-run:${id}`, { runToken, completed: true })
  }

  function complete(id, token, save) {
    if (!isCurrent(id, token)) return Promise.resolve({ acknowledged: true, ignored: true })
    if (hasResult(id, token)) return Promise.resolve({ acknowledged: true })
    const pending = writing.get(id)
    if (pending) return pending.promise.then(() => ({ acknowledged: true }))
    const promise = Promise.resolve().then(save).then(result => {
      markResult(id, token, result)
      return { ...result, acknowledged: true }
    }).finally(() => writing.delete(id))
    writing.set(id, { runToken: token, promise })
    return promise
  }

  const recordVisit = (id, result) => markResult(id, null, result)
  return { begin, isCurrent, hasResult, complete, recordVisit, pending: id => writing.get(id) }
}
