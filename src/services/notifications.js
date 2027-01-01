import { STATE_KEYS } from '../shared/policy.js'
import { WORKER_REQUESTS } from '../shared/protocol.js'

export function createNotifications({ settings, worker }) {
  async function setUnreadCount(change = 0, reset = false) {
    const current = Number(settings.get(STATE_KEYS.unread, 0)) || 0
    const count = reset ? 0 : Math.max(0, current + Number(change || 0))
    settings.set(STATE_KEYS.unread, count)
    await worker(WORKER_REQUESTS.SET_UNREAD, { count })
    return count
  }
  async function notify({ id, title, message, incrementUnread = false }) {
    if (incrementUnread) await setUnreadCount(1)
    return worker(WORKER_REQUESTS.NOTIFY, { id, title, message })
  }
  return { setUnreadCount, notify }
}
