import assert from 'node:assert/strict'
import test from 'node:test'
import { createOrderTasks } from '../src/content/orders.js'
import { createPriceLookup } from '../src/services/price-lookup.js'
import { ACTIONS, WORKER_REQUESTS } from '../src/shared/protocol.js'
import { createClock, deferred } from './helpers.mjs'

function applicationFixture(lookup = () => ({ found: false })) {
  const clock = createClock()
  const attrs = { id: 'applyBtn_1_2', 'data-jjb-sku': '2', 'data-jjb-order-price': '100' }
  let clicks = 0
  const node = { isConnected: true, dispatchEvent() {}, click() { clicks += 1 } }
  const button = { jquery: true, get: () => node, attr: key => attrs[key] }
  const $ = value => value === '.applyBtn' ? { each: callback => callback.call(node) } : button
  const sent = []
  const orders = createOrderTasks({
    window: { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, MouseEvent: class {} },
    document: { getElementById: () => null }, $,
    sendMessage: async message => {
      sent.push(message)
      return message.action === ACTIONS.GET_APPLICATION ? lookup() : null
    }
  })
  return { clock, node, attrs, sent, get clicks() { return clicks },
    price: (price = 90) => orders.handleProductPrice({ sku: '2', price }) }
}

test('an unanswered or malformed application lookup cannot authorize a submission', async () => {
  for (const reply of [null, {}, { price: null }, { error: 'offline' }]) {
    const app = applicationFixture(() => reply)
    app.price()
    await app.clock.advance(2000)
    assert.equal(app.clicks, 0)
    assert.equal(app.sent.length, 1)
  }
})

test('a price comparison uses whole cents for both paid and previously submitted prices', async () => {
  const app = applicationFixture()
  app.attrs['data-jjb-order-price'] = '1.10'
  app.price(1)
  await app.clock.advance(2000)
  assert.equal(app.clicks, 0)
  const previous = applicationFixture(() => ({ price: 1.1, submitted: true }))
  previous.price(1)
  await previous.clock.advance(2000)
  assert.equal(previous.clicks, 0)
  previous.price(0.99)
  await previous.clock.advance(2000)
  assert.equal(previous.clicks, 1)
})

test('a pending lookup cannot click a detached, disabled or repurposed application button', async () => {
  for (const update of [
    app => { app.node.isConnected = false },
    app => { app.node.disabled = true },
    app => { app.attrs.id = 'applyBtn_2_2' },
    app => { app.attrs['data-jjb-sku'] = '3' },
    app => { app.attrs['data-jjb-order-price'] = '70' }
  ]) {
    const response = deferred()
    const app = applicationFixture(() => response.promise)
    app.price()
    update(app)
    response.resolve({ found: false })
    await app.clock.advance(2000)
    assert.equal(app.clicks, 0)
    assert.equal(app.sent.some(message => message.action === ACTIONS.RECORD_APPLICATION), false)
  }
})

test('a lost submission-record callback does not allow another same-price click in this document', async () => {
  const app = applicationFixture()
  app.price()
  await app.clock.advance(2000)
  app.price()
  await app.clock.advance(2000)
  assert.equal(app.clicks, 1)
  app.price(88)
  await app.clock.advance(2000)
  assert.equal(app.clicks, 2)
})

test('a loaded price-protection row is registered before the price request and reports the matching result', async () => {
  const clock = createClock()
  const attrs = { id: 'applyBtn_123_456' }
  let clicks = 0, disconnected = 0
  const element = { isConnected: true, dispatchEvent() {}, click() { clicks += 1 } }
  const button = {
    length: 1, get: () => element, first() { return this }, addClass() { return this },
    attr(key, value) { if (value === undefined) return attrs[key]; attrs[key] = String(value); return this }
  }
  const text = value => ({ text: () => value, first() { return this }, attr: () => null })
  const product = {
    text: () => '', next: () => ({ hasClass: () => false }),
    find(selector) {
      if (selector === '.item-opt .apply') return button
      if (selector === '.show-detail p') return { length: 1, toArray: () => [] }
      return text({ '.p-name a': '商品', '.price-count .price': '¥100', '.price-count .count': 'x2' }[selector] || '')
    }
  }
  const header = {
    next: () => product, clone() { return this },
    find: selector => text(selector === 'span.order' ? '订单号：123' : '2026-12-10')
  }
  const window = {
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, MouseEvent: class {},
    MutationObserver: class { observe() {} disconnect() { disconnected += 1 } }
  }
  window.top = window
  const $ = selector => {
    if (selector === window) return { scrollTop() {} }
    if (selector === element) return button
    if (selector === product || selector === header) return selector
    if (selector === '#dataList .tr-th') return { each: callback => callback.call(header) }
    if (selector === '.applyBtn') return { each: callback => callback.call(element) }
    return { length: 1, each() {} }
  }
  const sent = []
  const orders = createOrderTasks({
    window, $, now: () => clock.now,
    document: { getElementById: id => id === 'applyResult_123_456' ? { textContent: '申请成功' } : null },
    sendMessage: async message => {
      sent.push(message)
      if (message.action === ACTIONS.GET_PRODUCT_PRICE) orders.handleProductPrice({ sku: message.sku, price: 90 })
      if (message.action === ACTIONS.GET_APPLICATION) return { found: false }
    }
  })
  orders.runPriceProtection({ id: '1', runToken: 42 })
  await clock.advance(10000)
  const good = sent.find(message => message.action === ACTIONS.FIND_GOOD)
  assert.equal(good.orderId, '123')
  assert.equal(good.good.sku, '456')
  assert.equal(good.good.quantity, 2)
  assert.equal(clicks, 1)
  assert.equal(sent.find(message => message.action === ACTIONS.PROTECTION_RESULT).runToken, 42)
  assert.ok(sent.some(message => message.action === ACTIONS.PROTECTION_NOTICE && message.message.includes('申请成功')))
  assert.equal(disconnected, 1)
  await clock.advance(61000)
  assert.equal(disconnected, 1)
})

function brokerFixture({ append, save } = {}) {
  const clock = createClock()
  const frames = []
  const deliveries = []
  const broker = createPriceLookup({
    now: () => clock.now, timers: clock,
    document: { createElement: () => ({ remove() { this.removed = true } }),
      body: { appendChild(frame) { append?.(frame); frames.push(frame) } } },
    settings: { get: () => ({}), set: save || (() => {}) },
    worker: async (type, payload) => { deliveries.push({ type, ...payload }) }
  })
  const saveFirst = () => broker.saveProductPrice({
    sku: '1', normalPrice: 20, requestId: new URL(frames[0].src).searchParams.get('jbb_lite_request')
  })
  return { broker, saveFirst, frames, deliveries }
}

test('price replies retain the requesting document and replace stale subscriptions for a reused tab', async () => {
  const { broker, saveFirst, frames, deliveries } = brokerFixture()
  broker.requestProductPrice('1', 42, 'previous')
  broker.requestProductPrice('1', 42, 'replacement')
  broker.requestProductPrice('1', 43)
  assert.equal(frames.length, 1)
  await saveFirst()
  assert.equal(deliveries.length, 2)
  assert.equal(deliveries[0].type, WORKER_REQUESTS.SEND_TAB_MESSAGE)
  assert.equal(deliveries[0].documentId, 'replacement')
  assert.equal(deliveries[1].tabId, 43)
  assert.equal(Object.hasOwn(deliveries[1], 'documentId'), false)
})

test('failure to mount a product frame releases its slot and allows another lookup', () => {
  let blocked = true
  const { broker, frames } = brokerFixture({ append() { if (blocked) throw new Error('no frame') } })
  assert.equal(broker.requestProductPrice('1', 42).working, false)
  blocked = false
  assert.equal(broker.requestProductPrice('1', 42).working, true)
  assert.equal(frames.length, 1)
  broker.dispose()
  assert.equal(broker.requestProductPrice('2', 42).working, false)
})

test('a failed cache write still releases the product frame and starts the next queued lookup', async () => {
  const { broker, frames, saveFirst } = brokerFixture({ save() { throw new Error('storage full') } })
  for (let sku = 1; sku <= 5; sku += 1) broker.requestProductPrice(sku, 42)
  await assert.rejects(saveFirst(), /storage full/)
  assert.equal(frames.length, 5)
  assert.equal(frames[0].removed, true)
  broker.dispose()
})
