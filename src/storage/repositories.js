import { isBeanMessage, sameBeanRecord } from '../domain/beans.js'
import { mergeOrder, uniqueGoods } from '../domain/orders.js'
import { RETENTION } from '../shared/policy.js'

export function createRepositories(db, { now = Date.now } = {}) {
  async function upsertOrder(orderId, data) {
    const id = String(orderId || data?.id || '')
    if (!id) throw new Error('订单号不能为空')
    return db.transaction('rw', db.orders, async () => {
      const order = mergeOrder(await db.orders.get(id), data, id)
      await db.orders.put(order)
      return order
    })
  }
  async function addOrderGood(orderId, good) {
    const id = String(orderId || '')
    if (!id || !good) return
    return db.transaction('rw', db.orders, async () => {
      const order = await db.orders.get(id) || { id, timestamp: now(), goods: [] }
      order.goods = uniqueGoods([...(order.goods || []), good])
      await db.orders.put(order)
      return order
    })
  }
  async function listOrders() {
    const since = now() - RETENTION.ordersDays * 86400000
    return (await db.orders.where('timestamp').above(since).reverse().sortBy('timestamp'))
      .map(order => ({ ...order, goods: uniqueGoods(order.goods) }))
      .filter(order => order.goods.length)
  }
  async function saveMessage(messageId, data) {
    const id = String(messageId || '')
    if (!id) throw new Error('消息 ID 不能为空')
    return db.transaction('rw', db.messages, async () => {
      const created = !(await db.messages.get(id))
      await db.messages.put({ ...data, id })
      return { id, created }
    })
  }
  async function listMessages() {
    const since = now() - RETENTION.messagesDays * 86400000
    return (await db.messages.where('timestamp').above(since).reverse().sortBy('timestamp')).filter(isBeanMessage)
  }
  function removeMessage(expected) {
    // All runs on a date share one ID. Compare and delete in the same
    // transaction so a stale popup cannot delete a replacement result.
    return db.transaction('rw', db.messages, async () => {
      const row = await db.messages.get(expected.id)
      if (!row) return 'deleted'
      if (!isBeanMessage(row) || !sameBeanRecord(row, expected)) return 'changed'
      await db.messages.delete(expected.id)
      return 'deleted'
    })
  }
  const clearBeanMessages = () => db.messages.filter(isBeanMessage).delete()
  return { upsertOrder, addOrderGood, listOrders, saveMessage, listMessages, removeMessage, clearBeanMessages }
}
