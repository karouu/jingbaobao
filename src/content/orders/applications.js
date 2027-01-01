import { qualifiesForProtection } from '../../domain/orders.js'
import { normalizeText } from '../../shared/text.js'
import { ACTIONS } from '../../shared/protocol.js'

export function createProtectionApplications({ window, document, sendMessage, $ }) {
  const applying = new Set()
  const submitted = new Map()
  const onError = error => console.error('[京保保Lite] 价保申请失败', error)

  function simulateClick(node) {
    const options = { bubbles: true, cancelable: true, view: window }
    for (const type of ['mouseover', 'mousedown', 'mouseup']) {
      node.dispatchEvent(new window.MouseEvent(type, options))
    }
    node.click()
  }

  function watchResult(element, productName) {
    const observer = new window.MutationObserver(report)
    const timeout = window.setTimeout(() => observer.disconnect(), 60000)
    let reported = false
    function report() {
      const resultText = normalizeText(element.textContent)
      if (reported || !resultText || /(预计|繁忙)/.test(resultText)) return
      reported = true
      observer.disconnect()
      window.clearTimeout(timeout)
      void sendMessage({
        action: ACTIONS.PROTECTION_NOTICE,
        title: '价保申请有结果了',
        productName,
        message: `价保结果：${resultText}`
      })
    }
    observer.observe(element, { childList: true, subtree: true, characterData: true })
    report()
  }

  async function recordSubmission(applyId, price, productName, orderPrice) {
    await sendMessage({ action: ACTIONS.RECORD_APPLICATION, applyId, price })
    await sendMessage({
      action: ACTIONS.PROTECTION_NOTICE,
      title: '发现价格保护机会',
      productName,
      message: `购买价：${orderPrice} 现价：${price}，已自动提交价保申请。`
    })
    const suffix = applyId.slice(applyId.indexOf('_') + 1)
    const result = document.getElementById(`applyResult_${suffix}`) ||
      document.getElementById(`applyResult_${applyId.slice(8)}`)
    if (result) return watchResult(result, productName)
    await sendMessage({
      action: ACTIONS.PROTECTION_NOTICE,
      title: '价保申请状态未确认',
      productName,
      message: '提交后未找到京东价保结果区域，请前往价保页面确认申请状态'
    })
  }

  async function apply(button, { sku, price }) {
    const applyId = button.attr('id')
    const orderPrice = Number(button.attr('data-jjb-order-price'))
    if (!applyId || applying.has(applyId) || !qualifiesForProtection(orderPrice, price)) return
    if (submitted.has(applyId) && !qualifiesForProtection(submitted.get(applyId), price)) return
    applying.add(applyId)
    try {
      // A transport failure is not proof that this order has no application.
      const last = await sendMessage({ action: ACTIONS.GET_APPLICATION, applyId })
      if (last?.found !== false && !(Number.isFinite(last?.price) && qualifiesForProtection(last.price, price))) return

      // JD may rerender or disable a row while the persistent lookup is pending.
      const node = button.get(0)
      if (!node || node.isConnected === false || node.disabled ||
        node.matches?.('[disabled], [aria-disabled="true"], .disabled, .disable-apply') ||
        button.attr('id') !== applyId || String(button.attr('data-jjb-sku')) !== String(sku) ||
        Number(button.attr('data-jjb-order-price')) !== orderPrice) return
      const productName = button.attr('data-jjb-product-name') || ''
      simulateClick(node)
      // Retain the attempted price even if the persistence callback is lost.
      submitted.set(applyId, price)
      await new Promise(resolve => window.setTimeout(resolve, 1500))
      await recordSubmission(applyId, price, productName, orderPrice)
    } finally { applying.delete(applyId) }
  }

  function handleProductPrice(priceInfo) {
    if (!priceInfo?.sku || !Number.isFinite(priceInfo.price)) return
    $('.applyBtn').each(function () {
      const button = $(this)
      if (String(button.attr('data-jjb-sku')) === String(priceInfo.sku)) {
        void apply(button, priceInfo).catch(onError)
      }
    })
  }

  return { handleProductPrice }
}
