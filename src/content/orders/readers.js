import { normalizeText } from '../../shared/text.js'
import { ACTIONS } from '../../shared/protocol.js'

export function createOrderReaders({ window, $, now }) {
  function parseMoney(text) {
    const matches = normalizeText(text).match(/-?\d+(?:,\d{3})*(?:\.\d+)?/g)
    if (!matches || matches.length === 0) return null
    const value = Number(matches[matches.length - 1].replace(/,/g, ''))
    return Number.isFinite(value) ? value : null
  }

  function parseOrderTime(text) {
    const match = normalizeText(text).match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{1,2}(?::\d{1,2})?)?/)
    if (!match) return now()
    const parsed = new Date(match[0].replace(/-/g, '/'))
    return Number.isNaN(parsed.getTime()) ? now() : parsed.getTime()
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
      action: ACTIONS.PRODUCT_PRICE,
      sku: match[1],
      requestId: new URL(window.location.href).searchParams.get('jbb_lite_request'),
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

  function readProtectionProduct(product) {
    const name = normalizeText(product.find('.p-name a').text() || product.find('.item-name .name').text())
    const orderPrice = parseMoney(product.find('.price-count .price').text() || product.find('.item-opt .price').text())
    const applyButton = product.find('.item-opt .apply').length
      ? product.find('.item-opt .apply').first()
      : product.find('.btn a').first()
    const applyId = String(applyButton.attr('id') || '')
    const parts = applyId.split('_')
    if (!/^\d+$/.test(parts[2] || '') || !orderPrice || orderPrice < 0.01) return

    const sku = parts[2]
    const quantity = parseMoney(product.find('.price-count .count').text() || product.find('.item-name .count').text()) || 1
    const image = product.find('a img').first().attr('src') || product.find('.img img').first().attr('src')
    const good = { sku, name, img: image, order_price: orderPrice, logs: protectionLogs(product), quantity }
    return { good, applyButton, applyId }
  }

  function readProtectionHeader(order) {
    const timeText = order.find('span.time').text() || order.find('.title span').last().text().split('：')[1]
    const orderId = normalizeText(
      order.find('span.order').text() || order.find('.title .order-code').text().split('：')[1]
    ).replace(/[^0-9]+/g, '')
    if (!orderId) return
    return { id: orderId, timestamp: parseOrderTime(timeText), goods: [] }
  }

  function readProtectionBatches() {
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
    return batches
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

  return { parseMoney, parseOrderTime, readMobileProductPrice, extractOrderCenterOrder,
    readProtectionBatches, readProtectionHeader, readProtectionProduct }
}
