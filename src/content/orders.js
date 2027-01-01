import { compactText } from '../shared/text.js'
import { ACTIONS } from '../shared/protocol.js'
import { TASK_IDS } from '../shared/policy.js'
import { createOrderReaders } from './orders/readers.js'
import { createProtectionApplications } from './orders/applications.js'

export function createOrderTasks({ window, document, sendMessage, $, now = Date.now }) {
  const { parseMoney, parseOrderTime, readMobileProductPrice, extractOrderCenterOrder,
    readProtectionBatches, readProtectionHeader, readProtectionProduct } = createOrderReaders({ window, $, now })
  const { handleProductPrice } = createProtectionApplications({ window, document, sendMessage, $ })
  let orderSyncing = false

  function reportMobileProductPrice() {
    const price = readMobileProductPrice()
    if (price?.requestId && (price.normalPrice || price.plusPrice)) sendMessage(price)
  }

  async function collectProtectionOrders() {
    let count = 0
    for (const { order, products } of readProtectionBatches()) {
      const header = readProtectionHeader(order)
      if (!header) continue
      count += 1
      const orderId = header.id
      await sendMessage({ action: ACTIONS.FIND_ORDER, orderId, order: header })
      for (const element of products) {
        const row = readProtectionProduct($(element))
        if (!row) continue
        const { good, applyButton, applyId } = row
        await sendMessage({ action: ACTIONS.FIND_GOOD, orderId, good })
        if (applyButton.attr('id') !== applyId) continue
        applyButton
          .addClass('applyBtn')
          .attr('data-jjb-sku', good.sku)
          .attr('data-jjb-order-price', good.order_price)
          .attr('data-jjb-product-name', good.name)
        sendMessage({ action: ACTIONS.GET_PRODUCT_PRICE, sku: good.sku })
      }
    }
    await sendMessage({ action: ACTIONS.PUBLISH_ORDERS })
    return count
  }

  function runPriceProtection(task) {
    if (!task || String(task.id) !== TASK_IDS.ORDERS || window.top !== window) return

    sendMessage({ action: ACTIONS.RUN_STATUS, taskId: TASK_IDS.ORDERS })
    let attempts = 0
    let finished = false

    const report = (status, message) => {
      if (finished) return
      finished = true
      sendMessage({
        action: ACTIONS.PROTECTION_RESULT,
        runToken: task.runToken ?? null,
        status,
        message
      })
    }

    const inspect = async () => {
      if (finished) return
      attempts += 1
      const mainContainer = document.getElementById('mescroll0') ? $('#mescroll0') : $(window)
      const productCount = $('.bd-product-list li, #dataList0 li, #dataList .tr-th, .co-th').length
      const pageText = compactText(document.body?.innerText)
      mainContainer.scrollTop(80000)

      if (productCount > 0) {
        try {
          await new Promise(resolve => window.setTimeout(resolve, 6500))
          mainContainer.scrollTop(0)
          const orders = await collectProtectionOrders()
          report('success', `已读取价保页面，发现${orders}个有效订单`)
        } catch (error) {
          report('failed', `处理价保商品时发生错误：${error.message || error}`)
        }
        return
      }

      if (/(暂无.*(?:订单|商品)|没有.*(?:价保|订单)|暂无可申请|无可申请)/.test(pageText)) {
        report('success', '价保页面读取完成，当前没有可申请价保的商品')
        return
      }
      if (/(系统繁忙|加载失败|访问异常|网络异常)/.test(pageText)) {
        report('failed', '京东价保页面加载失败，请稍后重新运行')
        return
      }
      if (attempts >= 20) {
        report('failed', '未识别到京东价保商品列表，可能需要重新登录或页面结构已调整')
        return
      }
      window.setTimeout(() => {
        void inspect().catch(error => report('failed', `检查价保页面时发生错误：${error.message || error}`))
      }, 2000)
    }
    void inspect().catch(error => report('failed', `检查价保页面时发生错误：${error.message || error}`))
  }

  async function syncOrderCenterOrders() {
    if (orderSyncing) return
    orderSyncing = true
    try {
      const orders = $('.order-tb, tbody[id^="tb-"], .order-list .order, .order-item')
        .toArray()
        .map(extractOrderCenterOrder)
        .filter(Boolean)
      const unique = Array.from(new Map(orders.map(order => [order.id, order])).values())
      for (const order of unique) {
        await sendMessage({ action: ACTIONS.FIND_ORDER, orderId: order.id, order })
      }
      if (unique.length) await sendMessage({ action: ACTIONS.PUBLISH_ORDERS })
    } finally {
      window.setTimeout(() => { orderSyncing = false }, 2000)
    }
  }
  return { handleProductPrice, reportMobileProductPrice, runPriceProtection, syncOrderCenterOrders, readMobileProductPrice, parseMoney, parseOrderTime }
}
