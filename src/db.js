import Dexie from 'dexie'
import { saveSetting } from './utils'

const DATABASE_NAME = 'orders'
const ORDER_RETENTION_DAYS = 45
const MESSAGE_RETENTION_DAYS = 30

const db = new Dexie(DATABASE_NAME)

// Versions 1-3 mirror the schemas used by the full extension so existing Lite
// installs keep their recent orders. Version 4 removes the unused task-log
// table and keeps only bean check-in messages.
db.version(1).stores({
  orders: '++id,timestamp',
  messages: '++id,type,timestamp'
})
db.version(2).stores({
  orders: '++id,timestamp',
  messages: '++id,type,timestamp'
})
db.version(3).stores({
  orders: '++id,timestamp',
  messages: '++id,type,timestamp',
  taskLogs: '++id,taskId,timestamp'
})
db.version(4).stores({
  orders: '++id,timestamp',
  messages: '++id,type,timestamp',
  taskLogs: null
}).upgrade(async transaction => {
  await transaction.table('messages').filter(message => !isBeanMessage(message)).delete()
})

function isBeanMessage(message) {
  return Boolean(message) && (
    String(message.taskId) === '11' ||
    message.batch === 'bean' ||
    String(message.id || '').startsWith('checkin:bean:')
  )
}

function uniqueGoods(goods) {
  const seen = new Set()
  return (Array.isArray(goods) ? goods : []).filter(good => {
    if (!good) return false
    const key = [
      good.sku || '',
      good.name || '',
      Number(good.order_price || 0),
      Number(good.quantity || 1)
    ].join('|')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

async function upsertOrder(orderId, data) {
  const id = String(orderId || data && data.id || '')
  if (!id) throw new Error('订单号不能为空')

  const existing = await db.orders.get(id)
  const incomingGoods = data && Array.isArray(data.goods) && data.goods.length
    ? data.goods
    : existing && existing.goods
  const order = {
    ...(existing || {}),
    ...(data || {}),
    id,
    goods: uniqueGoods(incomingGoods)
  }
  await db.orders.put(order)
  return order
}

async function addOrderGood(orderId, good) {
  const id = String(orderId || '')
  if (!id || !good) return

  const existing = await db.orders.get(id)
  const order = existing || { id, timestamp: Date.now(), goods: [] }
  order.goods = uniqueGoods([...(order.goods || []), good])
  await db.orders.put(order)
}

async function publishOrders() {
  const since = Date.now() - ORDER_RETENTION_DAYS * 24 * 60 * 60 * 1000
  const orders = (await db.orders.where('timestamp').above(since).reverse().sortBy('timestamp'))
    .map(order => ({ ...order, goods: uniqueGoods(order.goods) }))
    .filter(order => order.goods.length > 0)

  saveSetting('jjb_orders', orders)
  chrome.runtime.sendMessage({ action: 'orders_updated', orders }).catch(() => undefined)
  return orders
}

async function saveMessage(messageId, data) {
  const id = String(messageId || '')
  if (!id) throw new Error('消息 ID 不能为空')
  const created = !(await db.messages.get(id))
  await db.messages.put({ ...(data || {}), id })
  return { id, created }
}

async function publishMessages() {
  const since = Date.now() - MESSAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000
  const messages = (await db.messages.where('timestamp').above(since).reverse().sortBy('timestamp'))
    .filter(isBeanMessage)

  saveSetting('jjb_messages', messages)
  chrome.runtime.sendMessage({ action: 'messages_updated', messages }).catch(() => undefined)
  return messages
}

async function removeMessage(messageId) {
  if (messageId) await db.messages.delete(String(messageId))
  return publishMessages()
}

export {
  addOrderGood,
  publishMessages,
  publishOrders,
  removeMessage,
  saveMessage,
  upsertOrder
}
