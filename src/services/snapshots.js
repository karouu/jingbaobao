import { STATE_KEYS } from '../shared/policy.js'
import { EVENTS } from '../shared/protocol.js'

export function createSnapshots({ repositories, settings, events }) {
  let ordersQueue = Promise.resolve()
  let messagesQueue = Promise.resolve()
  async function publishOrders() {
    const operation = ordersQueue.then(async () => {
      const orders = await repositories.listOrders()
      settings.set(STATE_KEYS.orders, orders)
      events.broadcast({ action: EVENTS.ORDERS, orders })
      return orders
    })
    ordersQueue = operation.catch(() => undefined)
    return operation
  }
  async function publishMessages() {
    const operation = messagesQueue.then(async () => {
      const messages = await repositories.listMessages()
      settings.set(STATE_KEYS.messages, messages)
      events.broadcast({ action: EVENTS.MESSAGES, messages })
      return messages
    })
    messagesQueue = operation.catch(() => undefined)
    return operation
  }
  return { publishOrders, publishMessages }
}
