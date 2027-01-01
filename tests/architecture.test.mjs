import assert from 'node:assert/strict'
import test from 'node:test'
import { DateTime } from 'luxon'
import { createClock, createStorage, createFakeDatabase, deferred } from './helpers.mjs'
import { createRuntimeClient } from '../src/platform/runtime.js'
import { createSettings } from '../src/platform/settings.js'
import { createRepositories } from '../src/storage/repositories.js'
import { mergeOrder, uniqueGoods, parseProductPrice } from '../src/domain/orders.js'
import { calculateAccumulatedBeanGains } from '../src/domain/beans.js'
import { createSnapshots } from '../src/services/snapshots.js'
import { createTaskRunner } from '../src/services/task-runner.js'
import { createTaskPageRegistry } from '../src/services/task-pages-registry.js'
import { createPriceLookup } from '../src/services/price-lookup.js'
import { createPriceApplications } from '../src/services/price-applications.js'
import { createBeanCheckinService } from '../src/services/bean-checkin.js'
import { cleanupLegacyState } from '../src/services/migrations.js'
import { createScheduler, ALARM_PREFIXES } from '../src/worker/scheduler.js'
import { createTaskPages } from '../src/worker/task-pages.js'
import { createOffscreenBridge } from '../src/worker/offscreen.js'
import { canForwardAction, canRequestWorker } from '../src/worker/authorization.js'
import { createBackgroundRouter } from '../src/background/router.js'
import { createOrderTasks } from '../src/content/orders.js'
import { createPopupState, createPopupController } from '../src/popup/controller.js'
import { createPopupViewModel, normalizeOrders, normalizeMessages, recordPrefix } from '../src/popup/view-model.js'
import { ACTIONS, EVENTS, INTERNAL, WORKER_REQUESTS, OFFSCREEN_ACTIONS } from '../src/shared/protocol.js'
import { STATE_KEYS, MESSAGE_POLICY, TASK_IDS, URLS } from '../src/shared/policy.js'
import { productFrameRule } from '../src/worker/network-rules.js'

const silent = { error() {}, info() {} }
const settingsFixture = () => createSettings(createStorage())

test('shared transport times out missing callbacks and ignores late responses', async () => {
  const clock = createClock()
  let callback
  const client = createRuntimeClient({ runtime: { sendMessage(message, reply) { callback = reply } }, timers: clock })
  const failure = client.request({ action: 'test' }, { timeoutMs: 50 }).catch(error => error)
  await clock.advance(51)
  assert.match((await failure).message, /超时/)
  callback({ result: 'late' })
})

test('strict transport propagates remote task metadata while safe transport returns null', async () => {
  const client = createRuntimeClient({ runtime: { sendMessage(message, reply) { reply({ error: 'failed', taskStarted: true }) } } })
  await assert.rejects(client.request({}), error => error.taskStarted && error.remoteResponse)
  assert.equal(await client.safeRequest({}), null)
})

test('transport handles invalidated extension contexts without an unhandled rejection', async () => {
  const client = createRuntimeClient({ runtime: { sendMessage() { throw new Error('Extension context invalidated') } } })
  assert.equal(await client.safeRequest({}), null)
})

test('settings adapter preserves legacy raw values and supports targeted removals', () => {
  const settings = createSettings(createStorage({ raw: 'old-value' }))
  assert.equal(settings.get('raw'), 'old-value')
  settings.set('new', { value: 0 })
  assert.deepEqual(settings.get('new'), { value: 0 })
  settings.remove('new')
  assert.deepEqual(settings.keys(), ['raw'])
})

test('concurrent product updates are serialized in repository transactions', async () => {
  const db = createFakeDatabase()
  const repo = createRepositories(db)
  await Promise.all(Array.from({ length: 30 }, (_, index) => repo.addOrderGood('order', { sku: String(index), name: 'item', order_price: 10 })))
  assert.equal((await db.orders.get('order')).goods.length, 30)
  assert.equal(db.transactions.length, 30)
  assert.ok(db.transactions.every(transaction => transaction.mode === 'rw'))
})

test('duplicate goods update logs instead of retaining an obsolete first record', async () => {
  const db = createFakeDatabase()
  const repo = createRepositories(db)
  const good = { sku: '1', name: 'item', order_price: 10, quantity: 1 }
  await repo.addOrderGood('1', { ...good, logs: [{ message: '处理中' }] })
  await repo.addOrderGood('1', { ...good, logs: [{ message: '价保成功' }] })
  const order = await db.orders.get('1')
  assert.equal(order.goods.length, 1)
  assert.equal(order.goods[0].logs[0].message, '价保成功')
})

test('order headers preserve goods and order-center refreshes preserve matching protection logs', () => {
  const existing = { id: '1', goods: [{ sku: '2', name: 'item', order_price: 10, logs: [{ message: '成功' }] }] }
  assert.equal(mergeOrder(existing, { goods: [] }, '1').goods.length, 1)
  const refreshed = mergeOrder(existing, { goods: [{ sku: '2', name: 'item', order_price: 10, logs: [] }] }, '1')
  assert.equal(refreshed.goods[0].logs[0].message, '成功')
  assert.equal(uniqueGoods([null, existing.goods[0], existing.goods[0]]).length, 1)
})

test('concurrent same-day messages have one creation flag', async () => {
  const repo = createRepositories(createFakeDatabase())
  const results = await Promise.all([repo.saveMessage('checkin:bean:today', {}), repo.saveMessage('checkin:bean:today', {})])
  assert.equal(results.filter(result => result.created).length, 1)
})

test('snapshot publication is ordered even when the first query stalls', async () => {
  const settings = settingsFixture()
  const first = deferred()
  const events = []
  let queries = 0
  const snapshots = createSnapshots({ settings, events: { broadcast: event => events.push(event) }, repositories: {
    listOrders() { return ++queries === 1 ? first.promise : Promise.resolve([{ id: 'new' }]) }
  } })
  const oldPublish = snapshots.publishOrders()
  const newPublish = snapshots.publishOrders()
  first.resolve([{ id: 'old' }])
  await Promise.all([oldPublish, newPublish])
  assert.equal(settings.get(STATE_KEYS.orders)[0].id, 'new')
  assert.deepEqual(events.map(event => event.orders[0].id), ['old', 'new'])
})

test('shared bean math uses adjacent daily snapshots, not reward fields', () => {
  const history = { '2026-10-11': { balance: 570, reward: 10000 }, '2026-10-12': { balance: 572 }, '2026-10-13': { balance: 584 } }
  assert.equal(calculateAccumulatedBeanGains(history), 14)
  delete history['2026-10-12']
  assert.equal(calculateAccumulatedBeanGains(history), 0)
})

function runnerFixture(overrides = {}) {
  const clock = createClock()
  const settings = settingsFixture()
  const pages = createTaskPageRegistry({ settings, now: () => clock.now })
  const failures = []
  const runner = createTaskRunner({ settings, pages, now: () => clock.now, timers: clock,
    getTask: id => ({ id, title: 'task' }), worker: async () => ({}),
    recordBeanCheckin: async payload => { failures.push(payload); return payload },
    publishOrders: async () => [], notify: async () => {}, ...overrides })
  return { runner, clock, settings, pages, failures }
}

test('two overlapping manual requests share one task execution', async () => {
  const pending = deferred()
  let opens = 0
  const { runner } = runnerFixture({ worker: () => { opens += 1; return pending.promise } })
  const left = runner.runTask('11', true)
  const right = runner.runTask('11', true)
  assert.equal(left, right)
  pending.resolve({})
  await Promise.all([left, right])
  assert.equal(opens, 1)
})

test('daily task runs once while manual runs remain available and tokens do not collide', async () => {
  let opens = 0
  const { runner } = runnerFixture({ worker: async () => { opens += 1 } })
  const first = await runner.runTask('11')
  assert.equal((await runner.runTask('11')).result, 'skipped')
  const manual = await runner.runTask('11', true)
  assert.ok(manual.runToken > first.runToken)
  assert.equal(opens, 2)
})

test('an older verification alarm cannot fail a newer task', async () => {
  const { runner, settings, clock, failures } = runnerFixture()
  settings.set('task-started-at:11', clock.now)
  await runner.verifyTask('11', clock.now - 1)
  assert.equal(failures.length, 0)
})

test('a run changed during verification grace is protected from a late failure', async () => {
  const { runner, settings, clock, failures } = runnerFixture()
  settings.set('task-started-at:11', clock.now)
  const checking = runner.verifyTask('11', clock.now)
  settings.set('task-started-at:11', clock.now + 1)
  await clock.advance(4000)
  await checking
  assert.equal(failures.length, 0)
})

test('timestamp-only updates cannot acknowledge a new correlated run', async () => {
  const { runner, settings, clock } = runnerFixture()
  const { runToken } = await runner.runTask('11', true)
  settings.set('task-result-at:11', clock.now + 100)
  assert.equal(runner.hasTaskResult('11', runToken), false)
  await runner.recordBeanResult({ status: 'success', balance: 200 }, runToken)
  assert.equal(runner.hasTaskResult('11', runToken), true)
})

test('worker channel loss with a registered page is startup success, not a false sign-in failure', async () => {
  const { runner, pages, clock, failures } = runnerFixture({ worker: async ({}, { runToken }) => {
    pages.register({ tabId: 42, runToken, taskId: '11', url: URLS.bean })
    throw new Error('message port closed')
  } })
  const result = await runner.runTask('11', true)
  assert.equal(result.inProgress, true)
  assert.equal(failures.length, 0)
  assert.equal((await runner.runTask('11', true)).runToken, clock.now)
})

test('persisted page contexts survive factory recreation and removals honor run tokens', () => {
  const settings = settingsFixture()
  const original = createTaskPageRegistry({ settings })
  original.register({ tabId: 1, taskId: '11', runToken: 10 })
  const restarted = createTaskPageRegistry({ settings })
  assert.equal(restarted.get(1).runToken, 10)
  restarted.remove(1, 9)
  assert.ok(restarted.get(1))
  restarted.remove(1, 10)
  assert.equal(restarted.get(1), null)
})

test('restarted task-page adapter can refocus a durable bean window', async () => {
  const calls = []
  const context = { tabId: 42, taskId: '11', windowId: 8, returnWindowId: 7, runToken: 1 }
  const pages = createTaskPages({ chrome: { windows: {
    getLastFocused: async () => ({ id: 7 }), update: async (id, patch) => calls.push({ id, patch })
  } }, sendToOffscreen: async message => message.internal === INTERNAL.GET_PAGE ? context : null })
  assert.equal((await pages.focusBeanTaskPage(42)).focused, true)
  assert.equal(calls[0].id, 8)
})

test('cold worker scheduling does not replace a due alarm or the other scheduled task', async () => {
  const created = []
  const scheduled = new Map([['lite:daily:11', { scheduledTime: 1 }], ['lite:daily:1', { scheduledTime: 2 }]])
  const scheduler = createScheduler({ alarms: { get: async name => scheduled.get(name), create: async (name, options) => created.push({ name, options }) } })
  await scheduler.ensureDailyTasks()
  assert.deepEqual(created, [])
  await scheduler.scheduleTask('11')
  assert.deepEqual(created.map(item => item.name), [`${ALARM_PREFIXES.DAILY}11`])
})

test('offscreen bridge never retries a business error', async () => {
  let calls = 0
  const bridge = createOffscreenBridge({ chrome: { runtime: {
    getURL: path => `chrome-extension://lite/${path}`, getContexts: async () => [{}],
    sendMessage(message, callback) { calls += 1; callback({ error: 'business failed' }) }
  } } })
  await assert.rejects(bridge.sendToOffscreen({ action: ACTIONS.DELETE_MESSAGE }), /business failed/)
  assert.equal(calls, 1)
})

test('sender permissions separate UI commands, content reports, and worker APIs', () => {
  const root = 'chrome-extension://lite/'
  const popup = { url: `${root}popup.html` }
  const content = { url: URLS.bean, tab: { id: 1 } }
  assert.ok(canForwardAction(ACTIONS.RUN_TASK, popup, root))
  assert.equal(canForwardAction(ACTIONS.RUN_TASK, content, root), false)
  assert.ok(canForwardAction(ACTIONS.BEAN_RESULT, content, root))
  assert.equal(canRequestWorker(WORKER_REQUESTS.OPEN_TASK, content, root), false)
  assert.ok(canRequestWorker(WORKER_REQUESTS.FOCUS_BEAN, content, root))
  assert.equal(OFFSCREEN_ACTIONS.has('setValue'), false)
  assert.equal(OFFSCREEN_ACTIONS.has('getValue'), false)
})

test('stale page results are acknowledged without overwriting current data', async () => {
  const { settings, runner, failures } = runnerFixture()
  settings.set('task-started-at:11', 20)
  const router = createBackgroundRouter({ settings, runner })
  const result = await router.route({ action: ACTIONS.BEAN_RESULT, originalSender: { runToken: 10 } })
  assert.equal(result.ignored, true)
  assert.equal(failures.length, 0)
})

test('page loading alone is not treated as proof of login or completed refresh', async () => {
  const settings = settingsFixture()
  const router = createBackgroundRouter({ settings, tasks: { getTask: id => ({ id }) } })
  await router.route({ action: ACTIONS.RUN_STATUS, taskId: '1' })
  assert.equal(settings.get(STATE_KEYS.login), null)
  assert.equal(settings.get('job1_lasttime'), null)
})

test('product-frame response-header rule is limited to the extension initiator', () => {
  const rule = productFrameRule('extension-id')
  assert.deepEqual(rule.condition.initiatorDomains, ['extension-id'])
  assert.deepEqual(rule.condition.requestDomains, ['item.m.jd.com'])
  assert.deepEqual(rule.condition.resourceTypes, ['sub_frame'])
})

function priceFixture() {
  const clock = createClock()
  const frames = []
  const deliveries = []
  const settings = settingsFixture()
  const document = { createElement() { return { remove() { this.removed = true } } }, body: { appendChild: frame => frames.push(frame) } }
  const prices = createPriceLookup({ document, settings, timers: clock, now: () => clock.now,
    worker: async (type, payload) => deliveries.push({ type, ...payload }) })
  return { prices, clock, frames, deliveries, settings }
}

test('price lookup shares one frame per SKU and notifies all requesting tabs', async () => {
  const { prices, frames, deliveries } = priceFixture()
  prices.requestProductPrice('123', 1)
  prices.requestProductPrice('123', 2)
  assert.equal(frames.length, 1)
  const requestId = new URL(frames[0].src).searchParams.get('jbb_lite_request')
  await prices.saveProductPrice({ sku: '123', normalPrice: 99, requestId })
  assert.deepEqual(deliveries.map(item => item.tabId), [1, 2])
  assert.equal(frames[0].removed, true)
})

test('price broker limits concurrency and advances the queue after timeouts', async () => {
  const { prices, frames, clock } = priceFixture()
  for (let index = 1; index <= 6; index += 1) prices.requestProductPrice(String(index), index)
  assert.equal(frames.length, 4)
  await clock.advance(60001)
  assert.equal(frames.length, 6)
  prices.dispose()
  assert.ok(frames.every(frame => frame.removed))
})

test('duplicate old price replies cannot close a new lookup or overwrite its cache', async () => {
  const { prices, frames, settings } = priceFixture()
  prices.requestProductPrice('123', 1)
  const old = new URL(frames[0].src).searchParams.get('jbb_lite_request')
  await prices.saveProductPrice({ sku: '123', normalPrice: 99, requestId: old })
  prices.requestProductPrice('123', 2)
  assert.equal((await prices.saveProductPrice({ sku: '123', normalPrice: 80, requestId: old })).result, 'ignored')
  assert.equal(frames[1].removed, undefined)
  assert.equal(settings.get(STATE_KEYS.prices)['123'].price, 99)
  prices.dispose()
})

test('product prices reject invalid identifiers and preserve the plus-only fallback', () => {
  assert.equal(parseProductPrice({ sku: '../1', normalPrice: 10 }), null)
  assert.equal(parseProductPrice({ sku: '1', normalPrice: -1 }), null)
  assert.equal(parseProductPrice({ sku: '1', normalPrice: null, plusPrice: 88 }).price, 88)
})

test('price-application API can only access validated application keys', () => {
  const settings = settingsFixture()
  const applications = createPriceApplications({ settings })
  applications.record('applyBtn_1_2', 90)
  assert.equal(applications.get('applyBtn_1_2').price, 90)
  assert.throws(() => applications.record('bad/id', 90), /ID/)
  assert.throws(() => applications.record('applyBtn_1', 0), /价格/)
  assert.equal(settings.get(STATE_KEYS.beanHistory), null)
})

test('mobile price reporting includes request identity and accepts plus-only prices', () => {
  const sent = []
  const $ = selector => ({ text: () => selector === '.vip_price #priceSaleChoice1' ? '¥88' : '', val: () => '' })
  const orders = createOrderTasks({ $, document: {}, window: { location: { href: 'https://item.m.jd.com/product/123.html?jbb_lite_request=10-1' } }, sendMessage: message => sent.push(message) })
  orders.reportMobileProductPrice()
  assert.equal(sent[0].requestId, '10-1')
  assert.equal(sent[0].plusPrice, 88)
})

test('overlapping price reports do not click the same application twice', async () => {
  const clock = createClock()
  let clicks = 0
  const sent = []
  const node = { dispatchEvent() {}, click() { clicks += 1 } }
  const button = { jquery: true, get: () => node, attr: key => ({ id: 'applyBtn_1_2', 'data-jjb-sku': '1', 'data-jjb-order-price': '100' }[key]) }
  const $ = value => value === '.applyBtn' ? { each: callback => callback.call(node) } : button
  const window = { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, MouseEvent: class {} }
  const orders = createOrderTasks({ window, document: { getElementById: () => null }, $,
    sendMessage: async message => { sent.push(message); return message.action === ACTIONS.GET_APPLICATION ? { found: false } : null } })
  orders.handleProductPrice({ sku: '1', price: 90 })
  orders.handleProductPrice({ sku: '1', price: 90 })
  await clock.advance(2000)
  assert.equal(clicks, 1)
  assert.ok(sent.some(message => message.action === ACTIONS.RECORD_APPLICATION))
})

test('order page inspection errors produce a failure result instead of an unhandled rejection', async () => {
  const clock = createClock()
  const window = { setTimeout: clock.setTimeout }; window.top = window
  const sent = []
  const orders = createOrderTasks({ window, document: { getElementById() { throw new Error('DOM failed') } }, $() {}, sendMessage: message => sent.push(message) })
  orders.runPriceProtection({ id: '1' })
  await clock.flush()
  assert.ok(sent.some(message => message.action === ACTIONS.PROTECTION_RESULT && message.status === 'failed'))
})

test('legacy cleanup preserves Lite balances, current application keys, and order snapshots', () => {
  const settings = settingsFixture()
  settings.set('job2_lasttime', 1)
  settings.set(STATE_KEYS.beanHistory, { today: { balance: 584 } })
  settings.set(STATE_KEYS.orders, [{ id: '1' }])
  settings.set('last_apply_price:applyBtn_1', { price: 90 })
  cleanupLegacyState(settings)
  assert.equal(settings.get('job2_lasttime'), null)
  assert.equal(settings.get(STATE_KEYS.beanHistory).today.balance, 584)
  assert.equal(settings.get(STATE_KEYS.orders)[0].id, '1')
  assert.ok(settings.get('last_apply_price:applyBtn_1'))
})

test('already-completed history reset is never repeated by architecture initialization', async () => {
  const settings = settingsFixture()
  settings.set(STATE_KEYS.beanReset, { startDate: '2026-09-22' })
  settings.set(STATE_KEYS.beanHistory, { '2026-10-13': { balance: 584 } })
  let cleared = 0
  const beans = createBeanCheckinService({ settings, messages: { clearBeanMessages: async () => { cleared += 1 } }, publishMessages() {}, logger: silent })
  await beans.resetBeanHistoryOnce()
  assert.equal(cleared, 0)
  assert.equal(settings.get(STATE_KEYS.beanHistory)['2026-10-13'].balance, 584)
})

function popupFixture() {
  const clock = createClock()
  const settings = settingsFixture()
  const state = createPopupState(settings)
  const run = deferred()
  let listener
  const client = { request: message => message.action === ACTIONS.RUN_TASK ? run.promise : Promise.resolve({ orders: [], messages: [] }),
    safeRequest: async () => null, subscribe: callback => { listener = callback; return () => { listener = null } } }
  const controller = createPopupController({ state, settings, client, timers: clock, now: () => clock.now })
  return { clock, settings, state, run, client, controller, get listener() { return listener } }
}

test('popup completion before a late run acknowledgement never restarts its timeout', async () => {
  const { controller, clock, state, run } = popupFixture()
  const pending = controller.runBeanCheckin()
  controller.receive({ action: EVENTS.MESSAGES, messages: [{ taskId: '11', timestamp: clock.now, status: 'success' }] })
  run.resolve({ result: 'success', runToken: clock.now })
  await pending
  await clock.advance(MESSAGE_POLICY.taskTimeoutMs + 1)
  assert.equal(state.runningBean, false)
  assert.equal(state.beanActionError, '')
})

test('popup watchdog is armed before waiting for the background callback', async () => {
  const { controller, clock, state, run } = popupFixture()
  const pending = controller.runBeanCheckin()
  await clock.advance(MESSAGE_POLICY.taskTimeoutMs + 1)
  assert.equal(state.runningBean, false)
  assert.match(state.beanActionError, /未返回/)
  run.resolve({ result: 'success' })
  await pending
})

test('the popup stops waiting on a confirmed result even without a refreshed message list', async () => {
  const { controller, clock, state, run } = popupFixture()
  const pending = controller.runBeanCheckin()
  run.resolve({ result: 'success', runToken: clock.now, resultConfirmed: true })
  await pending
  assert.equal(state.runningBean, false)
  await clock.advance(MESSAGE_POLICY.taskTimeoutMs + 1)
  assert.equal(state.beanActionError, '')
})

test('popup ignores a stale run result even if its transport arrives late', async () => {
  const { controller, clock, state, run } = popupFixture()
  const pending = controller.runBeanCheckin()
  controller.receive({ action: EVENTS.MESSAGES, messages: [{ taskId: '11', timestamp: clock.now + 10, runToken: clock.now - 1 }] })
  assert.equal(state.runningBean, true)
  run.resolve({ result: 'failed', message: 'test completed' })
  await pending
})

test('popup releases deletion state on request failure', async () => {
  const { controller, client, state } = popupFixture()
  client.request = async () => { throw new Error('request failed') }
  await controller.deleteCheckinRecord({ id: 'checkin:bean:today' })
  assert.equal(state.deletingMessageId, null)
  assert.equal(state.beanActionError, 'request failed')
})

test('popup disposal releases listeners and ignores late responses', async () => {
  const fixture = popupFixture()
  await fixture.controller.mount()
  assert.ok(fixture.listener)
  const pending = fixture.controller.runBeanCheckin()
  fixture.controller.dispose()
  fixture.run.resolve({ result: 'failed', message: 'late error' })
  await pending
  assert.equal(fixture.listener, null)
  assert.equal(fixture.state.beanActionError, '')
})

test('view models preserve record format and distinguish failed order refreshes', () => {
  const settings = settingsFixture()
  const state = createPopupState(settings)
  state.beanRecord = { date: '2026-10-13', balance: '584京豆', value: '12京豆', accumulatedValue: '79豆' }
  state.orderLastRunAt = DateTime.fromISO('2026-10-13T10:00').toMillis()
  state.orderResult = { status: 'failed', message: '读取失败' }
  const view = createPopupViewModel(state, { now: () => DateTime.fromISO('2026-10-13T12:00') })
  assert.equal(view.beanCompletedToday, true)
  assert.equal(view.currentBeanBalance, '584')
  assert.equal(view.orderRanToday, false)
  assert.equal(view.orderStatusLabel, '刷新未完成')
  assert.equal(recordPrefix({ date: '2026-10-13', value: 12, accumulatedValue: 79 }), '10.13签到12京豆-已累计获取79京豆，')
  assert.deepEqual(normalizeOrders(null), [])
  assert.deepEqual(normalizeMessages(null), [])
})
