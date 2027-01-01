import { parseProductPrice } from '../domain/orders.js'
import { PRICE_LOOKUP_POLICY, STATE_KEYS } from '../shared/policy.js'
import { ACTIONS, WORKER_REQUESTS } from '../shared/protocol.js'

export function createPriceLookup({ document, settings, worker, timers = globalThis, now = Date.now }) {
  const pending = new Map()
  const active = new Set()
  const queue = []
  let sequence = 0
  let disposed = false

  function release(job) {
    if (pending.get(job.sku) !== job) return
    pending.delete(job.sku)
    active.delete(job.sku)
    if (job.timer !== undefined) timers.clearTimeout(job.timer)
    job.frame?.remove()
  }
  function finish(job) {
    release(job)
    pump()
  }
  function pump() {
    while (active.size < PRICE_LOOKUP_POLICY.maxFrames && queue.length) {
      const sku = queue.shift()
      const job = pending.get(sku)
      if (!job || active.has(sku)) continue
      active.add(sku)
      job.requestId = `${now()}-${++sequence}`
      try {
        job.frame = document.createElement('iframe')
        job.frame.id = `price-frame-${sku}`
        job.frame.hidden = true
        job.frame.src = `https://item.m.jd.com/product/${sku}.html?jbb_lite_request=${job.requestId}`
        const parent = document.body || document.documentElement
        parent.appendChild(job.frame)
        job.timer = timers.setTimeout(() => finish(job), PRICE_LOOKUP_POLICY.timeoutMs)
      } catch {
        // A failed mount has no timer to release its slot. Continue pumping
        // here rather than recursively starting the rest of the queue.
        release(job)
      }
    }
  }
  function requestProductPrice(sku, tabId, documentId) {
    const id = String(sku || '')
    if (disposed || !/^\d+$/.test(id)) return { working: false }
    let job = pending.get(id)
    if (!job) {
      job = { sku: id, tabs: new Map() }
      pending.set(id, job)
      queue.push(id)
    }
    if (Number.isInteger(tabId)) job.tabs.set(tabId, documentId)
    pump()
    return { working: pending.get(id) === job }
  }
  async function saveProductPrice(message) {
    const info = parseProductPrice(message, now())
    if (!info) return { error: '未读取到商品价格' }
    const job = pending.get(info.sku)
    if (!job || !active.has(info.sku) || message.requestId !== job.requestId) return { result: 'ignored' }
    try {
      const cache = settings.get(STATE_KEYS.prices, {})
      settings.set(STATE_KEYS.prices, { ...cache, [info.sku]: info })
    } finally {
      finish(job)
    }
    // Never fall back to a tab-wide delivery if the requesting document was
    // replaced: the new page might contain a different application's controls.
    await Promise.all([...job.tabs].map(([tabId, documentId]) => worker(WORKER_REQUESTS.SEND_TAB_MESSAGE, {
      tabId, ...(documentId ? { documentId } : {}), message: { action: ACTIONS.PRODUCT_PRICE, ...info }
    }).catch(() => undefined)))
    return info
  }
  function dispose() {
    disposed = true
    queue.length = 0
    for (const job of pending.values()) release(job)
  }
  return { requestProductPrice, saveProductPrice, dispose }
}
