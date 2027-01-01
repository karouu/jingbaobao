import { ORDER_POLICY } from '../shared/policy.js'

// JD quotes in yuan. Compare rounded fen so a ¥0.10 difference never crosses
// the strict application threshold due to binary subtraction.
export function qualifiesForProtection(previousPrice, currentPrice) {
  const previous = Math.round(previousPrice * 100)
  const current = Math.round(currentPrice * 100)
  return Number.isSafeInteger(previous) && Number.isSafeInteger(current) && current > 0 &&
    previous - current > Math.round(ORDER_POLICY.minimumPriceDifference * 100)
}

export function goodKey(good) {
  return [good.sku || '', good.name || '', Number(good.order_price || 0), Number(good.quantity || 1)].join('|')
}

function mergeGood(previous, incoming) {
  const merged = { ...previous, ...incoming }
  if (!incoming.logs?.length && previous?.logs?.length) merged.logs = previous.logs
  return merged
}

export function uniqueGoods(goods) {
  const items = new Map()
  for (const good of Array.isArray(goods) ? goods : []) {
    if (!good || typeof good !== 'object') continue
    const key = goodKey(good)
    items.set(key, mergeGood(items.get(key), good))
  }
  return [...items.values()]
}

export function mergeOrder(existing, data, id) {
  const previous = new Map(uniqueGoods(existing?.goods).map(good => [goodKey(good), good]))
  const goods = data?.goods?.length
    ? uniqueGoods(data.goods).map(good => mergeGood(previous.get(goodKey(good)), good))
    : uniqueGoods(existing?.goods)
  return { ...existing, ...data, id, goods }
}

export function parseProductPrice(message, now = Date.now()) {
  const sku = String(message?.sku || '')
  const normalPrice = Number(message?.normalPrice)
  const plusPrice = Number(message?.plusPrice)
  const price = normalPrice > 0 && Number.isFinite(normalPrice) ? normalPrice
    : plusPrice > 0 && Number.isFinite(plusPrice) ? plusPrice : null
  if (!/^\d+$/.test(sku) || price === null) return null
  return {
    sku, name: String(message.name || ''), price,
    normalPrice: Number.isFinite(normalPrice) ? normalPrice : null,
    plusPrice: Number.isFinite(plusPrice) ? plusPrice : null,
    timestamp: now
  }
}
