import assert from 'node:assert/strict'
import test from 'node:test'
import { createClock, createFakeDatabase, createStorage } from './helpers.mjs'
import { createSettings } from '../src/platform/settings.js'
import { createRuntimeClient } from '../src/platform/runtime.js'
import { createBackground } from '../src/background/create-background.js'
import { createWorker } from '../src/worker/create-worker.js'
import { createPopupState, createPopupController } from '../src/popup/controller.js'
import { ACTIONS, INTERNAL } from '../src/shared/protocol.js'
import { STATE_KEYS, URLS } from '../src/shared/policy.js'

const root = 'chrome-extension://lite/'
const silent = { info() {}, error() {} }
const event = () => ({ addListener() {} })

function createMessageBus() {
  const endpoints = []
  return {
    endpoint(url, tab = undefined, metadata = {}) {
      const listeners = new Set()
      const runtime = {
        id: 'lite', getURL: path => `${root}${path}`, getContexts: async () => [{}],
        onMessage: { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener) },
        sendMessage(message, callback) {
          queueMicrotask(() => {
            let answered = false
            let pending = false
            const sendResponse = result => { if (!answered) { answered = true; callback?.(structuredClone(result)) } }
            for (const endpoint of endpoints) {
              if (endpoint.runtime === runtime) continue
              for (const listener of endpoint.listeners) {
                if (listener(structuredClone(message), { id: 'lite', url, tab, ...metadata }, sendResponse) === true) pending = true
              }
            }
            if (!answered && !pending) {
              runtime.lastError = { message: 'No receiving end' }
              callback?.()
              runtime.lastError = null
            }
          })
        }
      }
      endpoints.push({ runtime, listeners })
      return runtime
    }
  }
}

async function integrationFixture({ sendTabMessage, beforeBoot } = {}) {
  const bus = createMessageBus()
  const workerRuntime = bus.endpoint(undefined)
  const backgroundRuntime = bus.endpoint(`${root}offscreen.html`)
  const popupRuntime = bus.endpoint(`${root}popup.html`)
  const contentRuntime = bus.endpoint(URLS.bean, { id: 404 })
  const storage = createStorage()
  const settings = createSettings(storage)
  settings.set(STATE_KEYS.beanReset, { startDate: '2026-09-22' })
  settings.set('lite-architecture-cleanup-v1', true)
  settings.set(STATE_KEYS.beanSummary, { date: '2026-10-13', balance: '584京豆', value: '12京豆', accumulatedValue: '79豆' })
  settings.set(STATE_KEYS.beanHistory, { '2026-10-13': { balance: 584 } })
  settings.set(STATE_KEYS.login, { state: 'alive' })
  const database = createFakeDatabase()
  beforeBoot?.(database)
  await database.orders.put({ id: '100', timestamp: Date.now(), goods: [{ sku: '123', name: 'item', order_price: 10 }] })
  const frames = []
  const document = { readyState: 'complete', createElement: () => ({ remove() {} }), body: { appendChild(frame) { frames.push(frame) } } }
  const background = createBackground({ runtime: backgroundRuntime, document, storage, database, logger: silent })
  const alarms = new Map([['lite:daily:11', { when: 1 }], ['lite:daily:1', { when: 2 }]])
  let onTabUpdated, onInstalled
  const chrome = {
    runtime: { ...workerRuntime, onInstalled: { addListener(listener) { onInstalled = listener } }, onStartup: event() },
    alarms: { get: async name => alarms.get(name), create: async (name, options) => alarms.set(name, options), clearAll: async () => alarms.clear(), onAlarm: event() },
    contextMenus: { removeAll: async () => {}, create() {}, onClicked: event() },
    declarativeNetRequest: { updateDynamicRules: async () => {} },
    tabs: { onRemoved: event(), onUpdated: { addListener(listener) { onTabUpdated = listener } }, sendMessage: sendTabMessage },
    notifications: { onClicked: event() },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} }
  }
  const worker = createWorker({ chrome, logger: silent })
  await worker.start()
  await background.ready
  const client = createRuntimeClient({ runtime: popupRuntime })
  const state = createPopupState(settings)
  const popup = createPopupController({ state, settings, client })
  return { bus, settings, background, worker, client, state, popup, contentRuntime, database,
    frames, alarms, installed: () => onInstalled(), tabUpdated: (...args) => onTabUpdated?.(...args) }
}

test('only the original page and exact result token may complete a managed task', async () => {
  const fixture = await integrationFixture()
  try {
    const { settings, bus } = fixture
    settings.set('task-started-at:11', 200)
    settings.set('task-started-at:1', 300)
    settings.set(STATE_KEYS.taskPages, {
      404: { tabId: 404, taskId: '11', runToken: 200 },
      405: { tabId: 405, taskId: '1', runToken: 300 }
    })
    const bean = createRuntimeClient({ runtime: fixture.contentRuntime })
    const protection = createRuntimeClient({ runtime: bus.endpoint(URLS.protection, { id: 405 }) })
    const payload = { status: 'success', balance: 999 }
    for (const runToken of [undefined, 100]) {
      const result = await bean.request({ action: ACTIONS.BEAN_RESULT, runToken: 200, payload: { ...payload, runToken } })
      assert.equal(result.ignored, true)
      const staleOrder = await protection.request({ action: ACTIONS.PROTECTION_RESULT, runToken, status: 'success' })
      assert.equal(staleOrder.result, 'ignored')
    }
    await assert.rejects(protection.request({ action: ACTIONS.BEAN_RESULT, payload: { ...payload, runToken: 200 } }), /不允许/)
    assert.equal(settings.get('task-result-run:11'), null)
    assert.equal(settings.get('job1_lasttime'), null)
    const reply = await protection.request({ action: ACTIONS.PROTECTION_RESULT, runToken: 300, status: 'success' })
    assert.equal(reply.status, 'success')
    assert.equal(settings.get('task-result-run:1').completed, true)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('stalled initial order cache does not block sign-in delivery during cold start', async () => {
  const fixture = await integrationFixture({ beforeBoot(database) {
    database.orders.where = () => ({ above: () => ({ reverse: () => ({ sortBy: () => new Promise(() => {}) }) }) })
  } })
  try {
    fixture.settings.set('task-started-at:11', 400)
    const content = createRuntimeClient({ runtime: fixture.contentRuntime })
    const reply = await content.request({
      action: ACTIONS.BEAN_RESULT, payload: { status: 'success', runToken: 400, balance: 601 }
    })
    assert.equal(reply.acknowledged, true)
    assert.equal(fixture.settings.get(STATE_KEYS.beanSummary).balance, '601京豆')
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('the real sender location, not supplied metadata, determines allowed page tasks and actions', async () => {
  const fixture = await integrationFixture()
  try {
    const request = { action: ACTIONS.PAGE_SETTINGS, location: { host: 'pcsitepp-fm.jd.com', pathname: '/' },
      originalSender: { url: URLS.protection, taskId: '1' } }
    for (const url of [URLS.orders, URLS.bean + 'Other']) {
      const page = createRuntimeClient({ runtime: fixture.bus.endpoint(url, { id: 41 }) })
      assert.deepEqual((await page.request(request)).tasks, [])
      await assert.rejects(page.request({ action: ACTIONS.RECORD_APPLICATION, applyId: 'test', price: 10 }), /不允许/)
      await assert.rejects(page.request({ target: 'worker', type: 'FOCUS_BEAN_TASK' }), /不允许/)
    }
    const frame = createRuntimeClient({ runtime: fixture.bus.endpoint(URLS.bean, { id: 404 }, { frameId: 2 }) })
    await assert.rejects(frame.request({ action: ACTIONS.BEAN_RESULT }), /不允许/)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('price requests return only to the original Chrome document and lookup misses are explicit', async () => {
  const deliveries = []
  const fixture = await integrationFixture({ sendTabMessage: async (...args) => deliveries.push(args) })
  try {
    const protection = createRuntimeClient({ runtime: fixture.bus.endpoint(URLS.protection, { id: 501 }, { documentId: 'doc-A' }) })
    const get = () => protection.request({ action: ACTIONS.GET_APPLICATION, applyId: 'applyBtn_2' })
    assert.deepEqual(await get(), { found: false })
    await protection.request({ action: ACTIONS.RECORD_APPLICATION, applyId: 'applyBtn_2', price: 47 })
    assert.equal((await get()).price, 47)
    await protection.request({ action: ACTIONS.GET_PRODUCT_PRICE, sku: '123', originalSender: { documentId: 'doc-B' } })
    const url = new URL(fixture.frames[0].src)
    const product = createRuntimeClient({ runtime: fixture.bus.endpoint(url.href, undefined, { frameId: 5 }) })
    const other = createRuntimeClient({ runtime: fixture.bus.endpoint(url.href.replace('/123.html', '/456.html'), undefined, { frameId: 6 }) })
    const wrongProduct = await other.request({ action: ACTIONS.PRODUCT_PRICE, sku: '123', normalPrice: 1, requestId: url.searchParams.get('jbb_lite_request') })
    assert.equal(wrongProduct.result, 'ignored')
    assert.equal(deliveries.length, 0)
    await product.request({ action: ACTIONS.PRODUCT_PRICE, sku: '123', normalPrice: 45, requestId: url.searchParams.get('jbb_lite_request') })
    assert.equal(deliveries.length, 1)
    assert.equal(deliveries[0][0], 501)
    assert.deepEqual(deliveries[0][2], { documentId: 'doc-A' })
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('an upgrade preserves due, verification and cleanup alarms', async () => {
  const fixture = await integrationFixture()
  try {
    const alarms = fixture.alarms
    alarms.set('lite:verify:11:200', { when: 3 })
    alarms.set('lite:close-tab:404:200', { when: 4 })
    const before = new Map(alarms)
    fixture.installed()
    await createClock().flush()
    assert.deepEqual(alarms, before)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('a stale popup cannot delete a newer run sharing the daily record ID', async () => {
  const fixture = await integrationFixture()
  try {
    const { database, popup, state, settings } = fixture
    const first = { id: 'checkin:bean:today', taskId: '11', timestamp: Date.now(), runToken: 200 }
    await database.messages.put(first)
    await popup.mount()
    const stale = state.checkinMessages[0]
    const replacement = { ...first, runToken: 201 }
    await database.messages.put(replacement)
    await popup.deleteCheckinRecord(stale)
    assert.deepEqual(await database.messages.get(first.id), replacement)
    assert.equal(state.checkinMessages[0].runToken, 201)
    assert.match(state.beanActionError, /已更新/)
    await popup.deleteCheckinRecord(state.checkinMessages[0])
    assert.equal(await database.messages.get(first.id), undefined)
    assert.equal(state.checkinMessages.length, 0)
    assert.equal(settings.get(STATE_KEYS.beanHistory)['2026-10-13'].balance, 584)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('popup reads real worker/offscreen/repository routes without losing existing data', async () => {
  const fixture = await integrationFixture()
  try {
    await fixture.popup.mount()
    assert.equal(fixture.state.orders.length, 1)
    assert.equal(fixture.state.orders[0].id, '100')
    assert.equal(fixture.state.beanRecord.balance, '584京豆')
    assert.equal(fixture.state.beanActionError, '')
    assert.equal(fixture.settings.get(STATE_KEYS.beanHistory)['2026-10-13'].balance, 584)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('content cannot bypass worker routing to invoke private offscreen commands', async () => {
  const fixture = await integrationFixture()
  try {
    const content = createRuntimeClient({ runtime: fixture.contentRuntime })
    await assert.rejects(content.request({ target: 'offscreen', internal: INTERNAL.CLEAR_OLD_PAGES, timestamp: Date.now() }), /不允许直接/)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('public action cannot smuggle a private command, and detached stale results remain ignored', async () => {
  const fixture = await integrationFixture()
  try {
    fixture.settings.set('task-started-at:11', 200)
    const content = createRuntimeClient({ runtime: fixture.contentRuntime })
    const result = await content.request({
      action: ACTIONS.BEAN_RESULT, internal: INTERNAL.REGISTER_PAGE,
      context: { tabId: 999, taskId: '11', runToken: 100 }, payload: { status: 'success', balance: 999, runToken: 100 }
    })
    assert.equal(result.ignored, true)
    assert.equal(fixture.settings.get(STATE_KEYS.beanSummary).balance, '584京豆')
    assert.equal(fixture.settings.get(STATE_KEYS.taskPages, {})[999], undefined)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('a managed page cannot relabel an old confirmation as the current task result', async () => {
  const fixture = await integrationFixture()
  try {
    fixture.settings.set('task-started-at:11', 200)
    fixture.settings.set(STATE_KEYS.taskPages, { 404: { tabId: 404, taskId: '11', runToken: 200, createdAt: Date.now() } })
    const content = createRuntimeClient({ runtime: fixture.contentRuntime })
    const result = await content.request({ action: ACTIONS.BEAN_RESULT, payload: { status: 'success', balance: 999, runToken: 100 } })
    assert.equal(result.ignored, true)
    assert.equal(fixture.settings.get(STATE_KEYS.beanSummary).balance, '584京豆')
    assert.equal(fixture.settings.get('task-result-run:11'), null)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('opening an ordinary bean page cannot start sign-in from leftover session state', async () => {
  const fixture = await integrationFixture()
  try {
    const content = createRuntimeClient({ runtime: fixture.contentRuntime })
    const request = { action: ACTIONS.PAGE_SETTINGS, location: { host: 'bean.jd.com', pathname: '/myJingBean/list' } }
    assert.deepEqual((await content.request(request)).tasks, [])
    fixture.settings.set('task-started-at:11', 200)
    fixture.settings.set(STATE_KEYS.taskPages, { 404: { tabId: 404, taskId: '11', runToken: 200, createdAt: Date.now() } })
    const managed = await content.request(request)
    assert.equal(managed.tasks.length, 1)
    assert.equal(managed.tasks[0].runToken, 200)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('a reloaded managed page gets the same run from Chrome navigation even without its settings request', async () => {
  const seen = []
  const fixture = await integrationFixture({ sendTabMessage: async (tabId, message, options) => {
    seen.push({ tabId, message, options })
    return { result: 'started', runToken: message.task.runToken }
  } })
  try {
    fixture.settings.set('task-started-at:11', 200)
    fixture.settings.set(STATE_KEYS.taskPages, { 404: { tabId: 404, taskId: '11', runToken: 200, url: URLS.bean, createdAt: Date.now() } })
    const clock = createClock()
    fixture.tabUpdated(405, { status: 'complete' }, { url: URLS.bean })
    fixture.tabUpdated(404, { status: 'complete' }, { url: 'https://bean.jd.com/other' })
    fixture.tabUpdated(404, { status: 'complete' }, { url: URLS.bean })
    await clock.flush()
    assert.equal(seen.length, 1)
    assert.equal(seen[0].tabId, 404)
    assert.equal(seen[0].message.task.runToken, 200)
    assert.equal(seen[0].options.frameId, 0)
    fixture.settings.set('task-result-run:11', { runToken: 200, completed: true })
    fixture.tabUpdated(404, { status: 'complete' }, { url: URLS.bean })
    await clock.flush()
    assert.equal(seen.length, 1, 'navigation must not restart a completed run')
    const content = createRuntimeClient({ runtime: fixture.contentRuntime })
    const settings = await content.request({ action: ACTIONS.PAGE_SETTINGS, location: { host: 'bean.jd.com', pathname: '/myJingBean/list' } })
    assert.deepEqual(settings.tasks, [], 'page-initiated recovery must also respect completed runs')
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})

test('a durable bean result is acknowledged even when refreshing the check-in list stalls', async () => {
  const fixture = await integrationFixture()
  try {
    fixture.settings.set('task-started-at:11', 200)
    const content = createRuntimeClient({ runtime: fixture.contentRuntime })
    const clock = createClock()
    fixture.database.messages.where = () => ({ above: () => ({ reverse: () => ({ sortBy: () => new Promise(() => {}) }) }) })
    let result
    const send = balance => content.request({ action: ACTIONS.BEAN_RESULT, payload: { status: 'success', balance, runToken: 200 } })
    const pending = send(686).then(value => { result = value })
    await clock.flush()
    assert.ok(fixture.database.messages.data.size === 1, 'record was already stored')
    assert.equal(result?.acknowledged, true)
    assert.deepEqual(fixture.settings.get('task-result-run:11'), { runToken: 200, completed: true })
    await pending
    await send(687) // Repeat delivery after a lost reply must not rewrite the stored result.
    assert.equal([...fixture.database.messages.data.values()][0].balance, 686)
  } finally { fixture.popup.dispose(); fixture.background.dispose() }
})
