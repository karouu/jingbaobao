import { compactText, normalizeText, sendMessage } from './runtime'

const PRICE_PROTECTION_URL = 'https://pcsitepp-fm.jd.com/rest/pricepro/priceapply'
const MINIMUM_PRICE_DIFFERENCE = 0.1

function parseMoney(text) {
  const matches = normalizeText(text).match(/-?\d+(?:,\d{3})*(?:\.\d+)?/g)
  if (!matches || matches.length === 0) return null
  const value = Number(matches[matches.length - 1].replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

function parseOrderTime(text) {
  const match = normalizeText(text).match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{1,2}(?::\d{1,2})?)?/)
  if (!match) return Date.now()
  const parsed = new Date(match[0].replace(/-/g, '/'))
  return Number.isNaN(parsed.getTime()) ? Date.now() : parsed.getTime()
}

function simulateClick(element) {
  const node = element && element.jquery ? element.get(0) : element
  if (!node) return
  const options = { bubbles: true, cancelable: true, view: window }
  for (const type of ['mouseover', 'mousedown', 'mouseup']) {
    node.dispatchEvent(new MouseEvent(type, options))
  }
  node.click()
}

function observeElement(element, callback) {
  if (!element) return null
  const observer = new MutationObserver(() => callback(observer))
  observer.observe(element, { childList: true, subtree: true, characterData: true })
  return observer
}

async function applyPriceProtection(button, priceInfo) {
  const applyId = button.attr('id')
  const orderPrice = Number(button.attr('data-jjb-order-price'))
  const productName = button.attr('data-jjb-product-name') || ''
  if (!applyId || !priceInfo || !Number.isFinite(priceInfo.price)) return
  if (!(priceInfo.price > 0 && orderPrice - priceInfo.price > MINIMUM_PRICE_DIFFERENCE)) return

  const lastApply = await sendMessage({ action: 'getValue', key: `last_apply_price:${applyId}` })
  if (lastApply && Number(lastApply.price) - priceInfo.price <= MINIMUM_PRICE_DIFFERENCE) return

  simulateClick(button)
  window.setTimeout(async () => {
    const resultId = `applyResult_${applyId.slice(8)}`
    const resultElement = document.getElementById(resultId)
    await sendMessage({
      action: 'setValue',
      key: `last_apply_price:${applyId}`,
      value: { price: priceInfo.price, submitted: true, time: new Date().toISOString() }
    })
    await sendMessage({
      action: 'priceProtectionNotice',
      title: '发现价格保护机会',
      productName,
      message: `购买价：${orderPrice} 现价：${priceInfo.price}，已自动提交价保申请。`
    })

    if (!resultElement) {
      await sendMessage({
        action: 'priceProtectionNotice',
        title: '价保申请状态未确认',
        productName,
        message: '提交后未找到京东价保结果区域，请前往价保页面确认申请状态'
      })
      return
    }

    let reported = false
    const reportResult = async observer => {
      const resultText = normalizeText(resultElement.textContent)
      if (reported || !resultText || /(预计|繁忙)/.test(resultText)) return
      reported = true
      if (observer) observer.disconnect()
      await sendMessage({
        action: 'priceProtectionNotice',
        title: '价保申请有结果了',
        productName,
        message: `价保结果：${resultText}`
      })
    }
    const observer = observeElement(resultElement, reportResult)
    reportResult(observer)
  }, 1500)
}

function handleProductPrice(priceInfo) {
  $('.applyBtn').each(function () {
    const button = $(this)
    if (String(button.attr('data-jjb-sku')) === String(priceInfo && priceInfo.sku)) {
      applyPriceProtection(button, priceInfo)
    }
  })
}

function readMobileProductPrice() {
  const match = /item\.m\.jd\.com\/product\/(\d+)\.html/.exec(window.location.href)
  if (!match) return null

  const firstNumber = (...values) => {
    for (const value of values) {
      const parsed = parseMoney(value)
      if (parsed !== null && parsed > 0) return parsed
    }
    return null
  }
  return {
    action: 'productPrice',
    sku: match[1],
    name: normalizeText($('#itemName').text()),
    normalPrice: firstNumber(
      $('#priceSaleChoice').text(),
      $('#jdPrice').val(),
      $('#specJdPrice').text(),
      $('#priceSale').text(),
      $('#specPrice').text(),
      $('#orginBuyBtn span').text(),
      $('#ysOriPrice').text()
    ),
    plusPrice: firstNumber($('.vip_price #priceSaleChoice1').text(), $('#specPlusPrice').text())
  }
}

function reportMobileProductPrice() {
  const price = readMobileProductPrice()
  if (price && price.normalPrice) sendMessage(price)
}

function protectionLogs(product) {
  const rows = product.find('.show-detail p').length
    ? product.find('.show-detail p')
    : product.next().next().find('.item-jb')
  return rows.toArray().map(element => {
    const row = $(element)
    const message = normalizeText(row.text())
      .replace('查看退款详情', '')
      .replace('查看申请记录', '')
      .replace('查看详细规则', '')
    return {
      status: message.includes('成功') || row.hasClass('jb-has-succ') ? 'success' : 'failed',
      message
    }
  }).filter(log => log.message)
}

async function recordProtectionProduct(product, orderId) {
  const name = normalizeText(product.find('.p-name a').text() || product.find('.item-name .name').text())
  const orderPrice = parseMoney(product.find('.price-count .price').text() || product.find('.item-opt .price').text())
  const applyButton = product.find('.item-opt .apply').length
    ? product.find('.item-opt .apply').first()
    : product.find('.btn a').first()
  const parts = String(applyButton.attr('id') || '').split('_')
  if (parts.length < 3 || !orderPrice || orderPrice < 0.01) return

  const sku = parts[2]
  const quantity = parseMoney(product.find('.price-count .count').text() || product.find('.item-name .count').text()) || 1
  const image = product.find('a img').first().attr('src') || product.find('.img img').first().attr('src')

  await sendMessage({
    action: 'findGood',
    orderId,
    good: { sku, name, img: image, order_price: orderPrice, logs: protectionLogs(product), quantity }
  })
  sendMessage({ action: 'getProductPrice', sku })

  applyButton
    .addClass('applyBtn')
    .attr('data-jjb-sku', sku)
    .attr('data-jjb-order-price', orderPrice)
    .attr('data-jjb-product-name', name)
}

async function recordProtectionOrder(order, products) {
  const timeText = order.find('span.time').text() || order.find('.title span').last().text().split('：')[1]
  const orderId = normalizeText(
    order.find('span.order').text() || order.find('.title .order-code').text().split('：')[1]
  ).replace(/[^0-9]+/g, '')
  if (!orderId) return

  await sendMessage({
    action: 'findOrder',
    orderId,
    order: { id: orderId, timestamp: parseOrderTime(timeText), goods: [] }
  })
  for (const element of products) await recordProtectionProduct($(element), orderId)
}

async function collectProtectionOrders() {
  const batches = []
  $('#dataList0 li').each(function () {
    const order = $(this)
    const products = order.find('.product-item').toArray().filter(element => {
      const product = $(element)
      const result = product.next().next().text()
      return !/(已过期|未开通价保服务)/.test(result) && !product.find('.apply').hasClass('disable-apply')
    })
    if (products.length) batches.push({ order, products })
  })

  $('#dataList .tr-th').each(function () {
    const header = $(this).clone()
    let product = $(this).next()
    const products = [product]
    while (product.next().hasClass('co-th')) {
      product = product.next()
      products.push(product)
    }
    const valid = products.filter(row => !/(已过期|未开通价保服务)/.test(row.text()))
    if (valid.length) batches.push({ order: header, products: valid })
  })

  for (const batch of batches) await recordProtectionOrder(batch.order, batch.products)
  await sendMessage({ action: 'publishOrders' })
  return batches.length
}

function runPriceProtection(task) {
  if (!task || String(task.id) !== '1' || window.top !== window) return

  sendMessage({ action: 'runStatus', taskId: '1' })
  let attempts = 0
  let finished = false

  const report = (status, message) => {
    if (finished) return
    finished = true
    sendMessage({
      action: 'priceProtectionRunResult',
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
    window.setTimeout(inspect, 2000)
  }
  inspect()
}

function extractSku(url) {
  const match = /(item\.jd\.com\/|item\.m\.jd\.com\/product\/|mitem\.jd\.hk\/product\/)(\d+)/.exec(url || '')
  return match ? match[2] : null
}

function extractOrderCenterGood(element, fallbackPrice) {
  const good = $(element)
  const link = good.find('.p-name a[href], .goods-msg a[href], a[href*="item.jd.com"], a[href*="item.m.jd.com"]').first()
  const sku = extractSku(link.attr('href'))
  const name = normalizeText(link.text()) || normalizeText(good.find('.p-name, .goods-msg, .name').first().text())
  const image = good.find('.p-img img, img').first().attr('src') || good.find('.p-img img, img').first().attr('data-lazy-img')
  const quantity = parseMoney(good.find('.goods-number, .p-num, .quantity').first().text()) || 1
  const price = parseMoney(good.find('.p-price, .price, .goods-price').first().text()) || fallbackPrice
  if (!sku || !name || !price || price < 0.01) return null
  return { sku, name, img: image && image.replace(/^https?:/, ''), order_price: price, logs: [], quantity }
}

function extractOrderCenterOrder(element) {
  const order = $(element)
  const idText = normalizeText(order.find('.number, .order-num, .order-code').first().text()) || order.attr('id')
  const id = idText ? idText.replace(/[^0-9]+/g, '') : null
  if (!id) return null

  const timestamp = parseOrderTime(order.find('.dealtime, .time, .order-time').first().text())
  const fallbackPrice = parseMoney(order.find('.amount .ftx-13, .amount, .order-price, .price').last().text())
  let goodNodes = order.find('.goods-item, .goods-list .item, .tr-bd .goods').toArray()
  if (!goodNodes.length) {
    goodNodes = order.find('a[href*="item.jd.com"], a[href*="item.m.jd.com"]').closest('td, .goods, .goods-item, .item').toArray()
  }
  const goods = goodNodes.map(node => extractOrderCenterGood(node, fallbackPrice)).filter(Boolean)
  return goods.length ? { id, timestamp, goods } : null
}

async function syncOrderCenterOrders() {
  if (window.__jjbLiteOrderSyncing) return
  window.__jjbLiteOrderSyncing = true
  try {
    const orders = $('.order-tb, tbody[id^="tb-"], .order-list .order, .order-item')
      .toArray()
      .map(extractOrderCenterOrder)
      .filter(Boolean)
    const unique = Array.from(new Map(orders.map(order => [order.id, order])).values())
    for (const order of unique) {
      await sendMessage({ action: 'findOrder', orderId: order.id, order })
    }
    if (unique.length) await sendMessage({ action: 'publishOrders' })
  } finally {
    window.setTimeout(() => { window.__jjbLiteOrderSyncing = false }, 2000)
  }
}

export {
  PRICE_PROTECTION_URL,
  handleProductPrice,
  reportMobileProductPrice,
  runPriceProtection,
  syncOrderCenterOrders
}
