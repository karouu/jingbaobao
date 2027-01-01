import { priceApplicationKey } from '../shared/protocol.js'

export function createPriceApplications({ settings, now = Date.now }) {
  const get = applyId => settings.get(priceApplicationKey(applyId))
  function record(applyId, price) {
    const amount = Number(price)
    if (!(Number.isFinite(amount) && amount > 0)) throw new Error('无效的申请价格')
    return settings.set(priceApplicationKey(applyId), {
      price: amount, submitted: true, time: new Date(now()).toISOString()
    })
  }
  return { get, record }
}
