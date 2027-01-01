import assert from 'node:assert/strict'
import test from 'node:test'
import { DateTime as RealDateTime } from 'luxon'
import { createClock, createStorage } from './helpers.mjs'
import { createContentRuntime } from '../src/content/runtime.js'
import { createBeanCheckin } from '../src/content/bean-checkin.js'
import { createBeanPage as createPageReader } from '../src/content/bean-checkin/page.js'
import { createTaskPages } from '../src/worker/task-pages.js'
import { createBeanCheckinService } from '../src/services/bean-checkin.js'
import { createPageTaskDispatcher } from '../src/content/page-tasks.js'
import { createTaskRunner } from '../src/services/task-runner.js'
import { INTERNAL } from '../src/shared/protocol.js'
import { BEAN_POLICY, MESSAGE_POLICY, TASK_START_RETRY_DELAYS, URLS } from '../src/shared/policy.js'

function createBeanPage({ balance = null, signed = false, storage, denyStorage = false, reward = null, cashEquivalent = null, markSignedOnClick = true, response, clock = createClock(), sessionStorage = createStorage(storage), onReload } = {}) {
  const messages = []
  const state = { balance, signed, cashEquivalent, clicks: 0, reloads: 0, brokenDom: false }
  const timers = new Set()
  const button = {
    isConnected: true, textContent: '签到领京豆', className: 'btn',
    getAttribute: () => null, matches: () => false, closest: () => root,
    scrollIntoView() {}, dispatchEvent() {},
    click() { state.clicks += 1; if (markSignedOnClick) state.signed = true }
  }
  const root = {
    isConnected: true, textContent: '签到领京豆 今天 明天',
    querySelectorAll(selector) {
      if (selector === '.node.current') return [{
        isConnected: true, className: state.signed ? 'node current sign-in' : 'node current unsigned',
        textContent: '今天'
      }]
      if (selector.includes('.btn')) return [button]
      return []
    }
  }
  const window = {
    setTimeout(callback, delay) { const id = clock.setTimeout(callback, delay); timers.add(id); return id },
    clearTimeout: clock.clearTimeout,
    sessionStorage, localStorage: createStorage(),
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    location: { reload() { state.reloads += 1; onReload?.() } },
    MouseEvent: class {}, PointerEvent: class {}
  }
  window.top = window
  if (denyStorage) {
    for (const key of ['sessionStorage', 'localStorage']) {
      Object.defineProperty(window, key, { get() { throw new Error('Storage access denied') } })
    }
  }
  const document = {
    body: { innerText: '我的京豆 签到领京豆 今天' },
    querySelectorAll(selector) {
      if (state.brokenDom) throw new Error('DOM unavailable')
      if (selector === '#mybean-sign, #bean-sign-component, .mybean-card') return [root]
      if (selector === '.my-card-bean-num') {
        return state.balance === null ? [] : [{ isConnected: true, textContent: String(state.balance), closest: () => null }]
      }
      if (['.my-card-bean-num-container', '[class*="my-card-bean-num"]'].includes(selector) && state.cashEquivalent !== null) {
        return [{ isConnected: true, textContent: `可抵 ¥${state.cashEquivalent}`, closest: () => ({}) }]
      }
      if (selector.startsWith('[class*="balance"]') && reward !== null) {
        return [{
          isConnected: true, textContent: `签到领${reward}京豆`, className: 'bean-sign',
          closest: () => root
        }]
      }
      if (selector.startsWith('a,button,')) return [button]
      return []
    }
  }
  const context = {
    window, document, Date: clock.Date, console,
    chrome: { runtime: {
      id: 'lite', lastError: null,
      sendMessage(message, callback) {
        messages.push(message)
        if (response) return response(message, callback)
        callback(message.action === 'beanCheckinPageResult' ? { acknowledged: true } : { focused: true })
      }
    } }
  }
  const runtime = createContentRuntime({ window, runtime: context.chrome.runtime })
  const api = createBeanCheckin({ window, document, sendMessage: runtime.sendMessage, delay: runtime.delay, now: () => clock.now })
  return { clock, messages, state, sessionStorage, button,
    dispose() { for (const id of timers) clock.clearTimeout(id) },
    run: task => api.runBeanCheckin(task || { id: '11' }) }
}

function createWorker({ persisted = false, startResponse, tabState } = {}) {
  const clock = createClock()
  const listeners = {}
  const windows = []
  const updates = []
  const removed = []
  const alarms = []
  let focusedWindowId = 7
  const event = name => ({ addListener(callback) { listeners[name] = callback } })
  const chrome = {
    runtime: {
      getURL: file => `chrome-extension://lite/${file}`,
      getContexts: async () => [{}], lastError: null,
      onMessage: event('message'), onInstalled: event('installed'), onStartup: event('startup'),
      sendMessage(message, callback) {
        callback(message.internal === 'GET_TASK_RESULT'
          ? { acknowledged: persisted }
          : { acknowledged: true })
      }
    },
    windows: {
      getLastFocused: async () => ({ id: focusedWindowId }),
      create: async options => {
        windows.push(options)
        if (options.focused) focusedWindowId = 8
        return { id: 8, tabs: [{ id: 42 }] }
      },
      update: async (id, options) => {
        updates.push({ id, ...options })
        if (options.focused) focusedWindowId = id
      },
      remove: async id => removed.push(id)
    },
    tabs: {
      get: async () => ({ id: 42, windowId: 8, url: URLS.bean, ...tabState }),
      update: async () => ({}), sendMessage: startResponse || (async (tabId, message) => ({ result: 'started', runToken: message.task.runToken })),
      query: async () => [{ id: 42 }], remove: async id => removed.push(id),
      onRemoved: event('removed')
    },
    alarms: { create: (name, options) => alarms.push({ name, ...options }), onAlarm: event('alarm') },
    notifications: { onClicked: event('notification') },
    contextMenus: { onClicked: event('menu'), removeAll: async () => {}, create() {} }
  }
  const contexts = new Map()
  const api = createTaskPages({ chrome, timers: clock, now: () => clock.now, sendToOffscreen: async message => {
    if (message.internal === INTERNAL.REGISTER_PAGE) { contexts.set(message.context.tabId, message.context); return message.context }
    if (message.internal === INTERNAL.GET_PAGE) return contexts.get(message.tabId) || null
    if (message.internal === INTERNAL.REMOVE_PAGE) { contexts.delete(message.tabId); return { result: 'removed' } }
    return { acknowledged: persisted, current: true }
  } })
  return { clock, listeners, windows, updates, removed, alarms, ...api }
}

test('an available sign-in button with no balance reports a bounded failure instead of hanging', async () => {
  const page = createBeanPage()
  page.run()
  await page.clock.advance(100000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.ok(result, 'missing balance must return a result before the worker deadline')
  assert.equal(result.payload.status, 'failed')
  assert.match(result.payload.content, /签到前.*余额/)
  assert.equal(page.state.clicks, 0)
})

test('slow task creation does not expire the first balance read before inspection starts', async () => {
  const page = createBeanPage({ balance: 683 })
  page.run({ id: '11', runToken: page.clock.now - 65000 })
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 1)
  assert.equal(page.state.reloads, 1)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, 0)
  assert.equal(JSON.parse(page.sessionStorage.getItem('jbb-lite:bean-checkin-confirmation')).beforeBalance, 683)
})

test('a missing first-page balance refocuses and reopens once before any sign-in click', async () => {
  const page = createBeanPage()
  page.run({ id: '11', runToken: page.clock.now })
  await page.clock.advance(16000)
  assert.equal(page.state.reloads, 1)
  assert.equal(page.state.clicks, 0)
  assert.ok(page.messages.some(message => message.type === 'FOCUS_BEAN_TASK'))
  const pending = JSON.parse(page.sessionStorage.getItem('jbb-lite:bean-initial-read'))
  assert.equal(pending.phaseStartedAt, page.clock.now - 16000)
  assert.equal(pending.runToken, pending.phaseStartedAt)
  assert.equal(pending.reloads, 1)
  assert.equal(page.sessionStorage.getItem('jbb-lite:bean-checkin-confirmation'), null)
})

test('a recovered first page uses its freshly loaded balance and clears recovery metadata before clicking', async () => {
  const page = createBeanPage({ balance: 683 })
  page.sessionStorage.setItem('jbb-lite:bean-initial-read', JSON.stringify({
    startedAt: page.clock.now - 80000, phaseStartedAt: page.clock.now - 15000,
    runToken: page.clock.now - 80000, reloads: 1
  }))
  page.run({ id: '11', runToken: page.clock.now - 80000 })
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 1)
  assert.equal(page.state.reloads, 1)
  assert.equal(page.sessionStorage.getItem('jbb-lite:bean-initial-read'), null)
  assert.equal(JSON.parse(page.sessionStorage.getItem('jbb-lite:bean-checkin-confirmation')).beforeBalance, 683)
})

test('a second blank initial load retains its deadline and never reloads or clicks again', async () => {
  const page = createBeanPage()
  page.sessionStorage.setItem('jbb-lite:bean-initial-read', JSON.stringify({
    startedAt: page.clock.now - 20000, phaseStartedAt: page.clock.now - 20000, reloads: 1
  }))
  page.run()
  await page.clock.advance(39000)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, 0)
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'failed')
  assert.equal(page.state.clicks, 0)
  assert.equal(page.state.reloads, 0)
  assert.equal(page.sessionStorage.getItem('jbb-lite:bean-initial-read'), null)
})

test('initial recovery from an older run cannot consume a new manual task budget', async () => {
  const page = createBeanPage({ balance: 683, signed: true })
  page.sessionStorage.setItem('jbb-lite:bean-initial-read', JSON.stringify({
    startedAt: page.clock.now - 70000, phaseStartedAt: page.clock.now - 70000,
    runToken: page.clock.now - 70000, reloads: 1
  }))
  page.run({ id: '11', runToken: page.clock.now })
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'success')
  assert.equal(result.payload.balance, 683)
  assert.equal(page.state.clicks, 0)
})

test('zero visible beans is a valid initial balance and still triggers sign-in', async () => {
  const page = createBeanPage({ balance: 0 })
  page.run()
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 1)
  assert.equal(page.state.reloads, 1)
  assert.equal(JSON.parse(page.sessionStorage.getItem('jbb-lite:bean-checkin-confirmation')).beforeBalance, 0)
})

test('an old JD cache cannot substitute for a balance absent from the current page', async () => {
  const page = createBeanPage({ signed: true, storage: { overview: JSON.stringify({ balanceStr: '¥5.84', balance: 584 }) } })
  page.run()
  await page.clock.advance(100000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'failed')
  assert.equal(result.payload.balance, null)
  assert.equal(page.state.clicks, 0)
})

test('confirmation from another task never supplies the new task baseline or deadline', async () => {
  const page = createBeanPage({ balance: 683, signed: true })
  page.sessionStorage.setItem('jbb-lite:bean-checkin-confirmation', JSON.stringify({
    beforeBalance: 683, startedAt: page.clock.now - 61000, runToken: page.clock.now - 61000,
    confirmationStartedAt: page.clock.now - 61000, clickAttempts: 1
  }))
  page.run({ id: '11', runToken: page.clock.now })
  await page.clock.advance(2000)
  assert.equal(page.messages.find(message => message.action === 'beanCheckinPageResult').payload.status, 'success')
})

test('slow creation cannot expire a still-current confirmation and make it sign in again', async () => {
  const page = createBeanPage({ balance: 683 })
  const runToken = page.clock.now - 181000
  page.sessionStorage.setItem('jbb-lite:bean-checkin-confirmation', JSON.stringify({
    beforeBalance: 671, startedAt: runToken, runToken,
    confirmationStartedAt: page.clock.now - 10000, clickAttempts: 1
  }))
  page.run({ id: '11', runToken })
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 0)
  assert.equal(page.messages.find(message => message.action === 'beanCheckinPageResult')?.payload.status, 'success')
})

test('a suspended initial page reads the ready balance before declaring a deadline failure', async () => {
  const page = createBeanPage({ signed: true })
  page.run()
  page.clock.suspend(65000)
  page.state.balance = 683
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'success')
  assert.equal(result.payload.balance, 683)
})

test('a suspended confirmation page still compares two settled visible balances', async () => {
  const page = createBeanPage({ signed: true })
  page.sessionStorage.setItem('jbb-lite:bean-checkin-confirmation', JSON.stringify({
    beforeBalance: 671, startedAt: page.clock.now, confirmationStartedAt: page.clock.now, clickAttempts: 1
  }))
  page.run()
  await page.clock.flush()
  page.clock.suspend(65000)
  page.state.balance = 683
  await page.clock.advance(2000)
  assert.equal(page.messages.find(message => message.action === 'beanCheckinPageResult').payload.status, 'success')
})

test('a detached retry button cannot erase the original confirmation baseline', async () => {
  let focuses = 0
  const page = createBeanPage({ balance: 671, response(message, callback) {
    if (message.type === 'FOCUS_BEAN_TASK' && ++focuses === 2) page.button.isConnected = false
    callback({ focused: true, acknowledged: true })
  } })
  page.sessionStorage.setItem('jbb-lite:bean-checkin-confirmation', JSON.stringify({
    beforeBalance: 671, startedAt: page.clock.now, confirmationStartedAt: page.clock.now, clickAttempts: 1
  }))
  page.run()
  await page.clock.advance(10000)
  assert.equal(JSON.parse(page.sessionStorage.getItem('jbb-lite:bean-checkin-confirmation'))?.beforeBalance, 671)
  assert.equal(page.state.clicks, 0)
})

test('a completed sign-in that appears while focusing cancels the pending click', async () => {
  const page = createBeanPage({ balance: 683, response(message, callback) {
    if (message.type === 'FOCUS_BEAN_TASK') page.state.signed = true
    callback({ focused: true, acknowledged: true })
  } })
  page.run()
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 0)
  assert.equal(page.state.reloads, 0)
  assert.equal(page.messages.find(message => message.action === 'beanCheckinPageResult')?.payload.status, 'success')
})

test('a button disabled while focusing is no longer a valid sign-in target', async () => {
  const page = createBeanPage({ balance: 683, response(message, callback) {
    if (message.type === 'FOCUS_BEAN_TASK') page.button.matches = () => true
    callback({ focused: true, acknowledged: true })
  } })
  page.run()
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 0)
  assert.equal(page.sessionStorage.getItem(BEAN_POLICY.confirmationKey), null)
})

test('an increased balance during confirmation focus prevents a second sign-in click', async () => {
  let focuses = 0
  const page = createBeanPage({ balance: 683, response(message, callback) {
    if (message.type === 'FOCUS_BEAN_TASK' && ++focuses === 2) page.state.balance = 686
    callback({ focused: true, acknowledged: true })
  } })
  page.sessionStorage.setItem(BEAN_POLICY.confirmationKey, JSON.stringify({
    beforeBalance: 683, startedAt: page.clock.now, confirmationStartedAt: page.clock.now, clickAttempts: 1
  }))
  page.run()
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 0)
  assert.equal(page.state.reloads, 0)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'success')
  assert.equal(result.payload.balance, 686)
})

test('a first balance rendered by recovery focus is settled in place without a reload', async () => {
  const page = createBeanPage({ signed: true, response(message, callback) {
    if (message.type === 'FOCUS_BEAN_TASK') page.state.balance = 683
    callback({ focused: true, acknowledged: true })
  } })
  page.run()
  await page.clock.advance(20000)
  assert.equal(page.state.reloads, 0)
  assert.equal(page.state.clicks, 0)
  assert.equal(page.messages.find(message => message.action === 'beanCheckinPageResult')?.payload.balance, 683)
})

test('unacknowledged delivery remains terminal and stops retrying after the result budget', async () => {
  const page = createBeanPage({ signed: true, balance: 683, response(message, callback) { callback(null) } })
  page.run()
  await page.clock.advance(5000)
  page.state.signed = false
  page.state.balance = 684
  await page.clock.advance(BEAN_POLICY.resultWaitMs + 5000)
  const attempts = page.messages.filter(message => message.action === 'beanCheckinPageResult')
  assert.ok(attempts.length > BEAN_POLICY.resultRetryDelays.length)
  assert.ok(attempts.every(message => message.payload.status === 'success' && message.payload.balance === 683))
  await page.clock.advance(20000)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, attempts.length)
  assert.equal(page.state.clicks, 0)
})

test('an ignored result from an old page does not clear a new run’s pending confirmation', async () => {
  const page = createBeanPage({ signed: true, balance: 683, response(message, callback) {
    if (message.action === 'beanCheckinPageResult') {
      page.sessionStorage.setItem(BEAN_POLICY.confirmationKey, JSON.stringify({ runToken: 200, beforeBalance: 683 }))
      callback({ acknowledged: true, ignored: true })
    } else callback(null)
  } })
  page.run({ id: '11', runToken: 100 })
  await page.clock.advance(20000)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, 1)
  assert.equal(JSON.parse(page.sessionStorage.getItem(BEAN_POLICY.confirmationKey)).runToken, 200)
})

test('balance parsing rejects generic cash decimals and balances under hidden ancestors', () => {
  let text = '京豆余额5.70'
  let parentHidden = false
  const parentElement = { parentElement: null }
  const element = { isConnected: true, parentElement, className: 'bean-balance', closest: () => null, get textContent() { return text } }
  const reader = createPageReader({
    window: { getComputedStyle: node => ({ display: node === parentElement && parentHidden ? 'none' : 'block', visibility: 'visible' }) },
    document: { querySelectorAll: selector => selector.startsWith('[class*="balance"]') ? [element] : [] }
  })
  for (const candidate of ['京豆余额5.70', '5.70京豆余额', '余额5.70', '可抵¥5.70']) {
    text = candidate
    assert.equal(reader.getBeanBalance(), null, candidate)
  }
  text = '京豆余额683'
  assert.equal(reader.getBeanBalance(), 683)
  parentHidden = true
  assert.equal(reader.getBeanBalance(), null)
})

test('a DOM error after asynchronous focus returns a failure instead of abandoning the task', async () => {
  const page = createBeanPage({ balance: 683, response(message, callback) {
    if (message.type === 'FOCUS_BEAN_TASK') page.state.brokenDom = true
    callback({ focused: true, acknowledged: true })
  } })
  page.run()
  await page.clock.advance(10000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'failed')
  assert.match(result.payload.content, /DOM unavailable/)
  assert.equal(page.state.clicks, 0)
})

test('managed run identity survives the confirmation reload metadata', async () => {
  const page = createBeanPage({ balance: 572 })
  page.run({ id: '11', runToken: page.clock.now })
  await page.clock.advance(5000)
  const pending = JSON.parse(page.sessionStorage.getItem('jbb-lite:bean-checkin-confirmation'))
  assert.equal(pending.runToken, page.clock.now - 5000)
})

test('sign-in reward numbers cannot substitute for a missing account balance', async () => {
  const page = createBeanPage({ reward: 5 })
  page.run()
  await page.clock.advance(100000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'failed')
  assert.equal(result.payload.balance, null)
  assert.equal(page.state.clicks, 0)
})

test('JD cash-equivalent container cannot be parsed as five beans', async () => {
  const page = createBeanPage({ signed: true, cashEquivalent: '5.70' })
  page.run()
  await page.clock.advance(100000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'failed')
  assert.equal(result.payload.balance, null)
})

test('a partially painted balance is not saved before its count settles', async () => {
  const page = createBeanPage({ balance: 5, signed: true, cashEquivalent: '5.70' })
  page.run()
  await page.clock.advance(500)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, 0)
  page.state.balance = 570
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'success')
  assert.equal(result.payload.balance, 570)
})

test('balance must settle across consecutive reads before being saved', async () => {
  const page = createBeanPage({ balance: 5, signed: true })
  page.run()
  await page.clock.advance(500)
  page.state.balance = 57
  await page.clock.advance(500)
  page.state.balance = 570
  await page.clock.advance(1000)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, 0)
  await page.clock.advance(1000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.balance, 570)
})

test('an actual five-bean balance remains valid when its cash equivalent is 0.05', async () => {
  const page = createBeanPage({ balance: 5, signed: true, cashEquivalent: '0.05' })
  page.run()
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'success')
  assert.equal(result.payload.balance, 5)
})

test('storage denial cannot abort inspection without a result', async () => {
  const page = createBeanPage({ denyStorage: true })
  assert.doesNotThrow(() => page.run())
  await page.clock.advance(100000)
  assert.ok(page.messages.some(message => message.action === 'beanCheckinPageResult'))
  assert.equal(page.state.clicks, 0)
})

test('a confirmed bean count is not discarded when JD cash text is still stale', async () => {
  const page = createBeanPage({ balance: 584, signed: true, cashEquivalent: '5.72', storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 572, startedAt: Date.UTC(2026, 9, 11, 1),
      confirmationStartedAt: Date.UTC(2026, 9, 11, 1), clickAttempts: 1
    })
  } })
  page.run()
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'success')
  assert.equal(result.payload.balance, 584)
  assert.equal(page.state.clicks, 0)
})

test('a slow confirmation page can load its balance after the old 30-poll cutoff', async () => {
  const page = createBeanPage({ signed: true, storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 572, startedAt: Date.UTC(2026, 9, 11, 1),
      confirmationStartedAt: Date.UTC(2026, 9, 11, 1), clickAttempts: 1, confirmationReloads: 1
    })
  } })
  page.run()
  await page.clock.advance(35000)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, 0,
    'confirmation must not fail after 30 checks while its own deadline remains')
  page.state.balance = 584
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'success')
  assert.equal(result.payload.balance, 584)
})

test('a slow first page cannot consume the second page confirmation budget', async () => {
  const page = createBeanPage({ balance: 584, signed: true, storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 572, startedAt: Date.UTC(2026, 9, 11, 1) - 59000,
      confirmationStartedAt: Date.UTC(2026, 9, 11, 1), clickAttempts: 1
    })
  } })
  page.run()
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'success')
  assert.equal(result.payload.balance, 584)
})

test('a blank confirmation page reopens once without repeating the sign-in click or resetting its deadline', async () => {
  const page = createBeanPage({ storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 572, startedAt: Date.UTC(2026, 9, 11, 1),
      confirmationStartedAt: Date.UTC(2026, 9, 11, 1), clickAttempts: 1
    })
  } })
  page.run()
  await page.clock.advance(16000)
  assert.equal(page.state.reloads, 1)
  assert.equal(page.state.clicks, 0)
  const saved = JSON.parse(page.sessionStorage.getItem('jbb-lite:bean-checkin-confirmation'))
  assert.equal(saved.confirmationReloads, 1)
  assert.equal(saved.confirmationStartedAt, Date.UTC(2026, 9, 11, 1))

  const reopened = createBeanPage({ balance: 584, signed: true, storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify(saved)
  } })
  await reopened.clock.advance(16000)
  reopened.run()
  await reopened.clock.advance(2000)
  const result = reopened.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'success')
  assert.equal(result.payload.balance, 584)
  assert.equal(reopened.state.clicks, 0)
})

test('a second blank confirmation load fails at the retained deadline without another reload', async () => {
  const page = createBeanPage({ storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 572, startedAt: Date.UTC(2026, 9, 11, 1),
      confirmationStartedAt: Date.UTC(2026, 9, 11, 1), clickAttempts: 1, confirmationReloads: 1
    })
  } })
  await page.clock.advance(16000)
  page.run()
  await page.clock.advance(45000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'failed')
  assert.equal(page.state.reloads, 0)
  assert.equal(page.state.clicks, 0)
})

test('a late initial balance transitions to confirmation without the initial timer interrupting the click', async () => {
  const page = createBeanPage({ markSignedOnClick: false })
  // Model the second initial load: the one allowed recovery navigation has
  // happened, but its original phase deadline must still apply.
  page.sessionStorage.setItem('jbb-lite:bean-initial-read', JSON.stringify({
    startedAt: page.clock.now, phaseStartedAt: page.clock.now, reloads: 1
  }))
  page.run()
  await page.clock.advance(57000)
  page.state.balance = 572
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 1)
  assert.equal(page.state.reloads, 1)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, 0)
  const pending = JSON.parse(page.sessionStorage.getItem('jbb-lite:bean-checkin-confirmation'))
  assert.ok(pending.confirmationStartedAt > pending.startedAt)
})

test('a missing confirmation focus response cannot block a readable increased balance', async () => {
  const page = createBeanPage({ balance: 584, signed: true, storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 572, startedAt: Date.UTC(2026, 9, 11, 1),
      confirmationStartedAt: Date.UTC(2026, 9, 11, 1), clickAttempts: 1
    })
  }, response(message, callback) {
    if (message.type === 'FOCUS_BEAN_TASK') return
    callback({ acknowledged: true })
  } })
  page.run()
  await page.clock.advance(10000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'success')
  assert.equal(result.payload.balance, 584)
  assert.equal(page.state.clicks, 0)
})

test('inspection errors return an explicit failure rather than leaving a started task idle', async () => {
  const page = createBeanPage()
  page.state.brokenDom = true
  assert.doesNotThrow(() => page.run())
  await page.clock.flush()
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'failed')
  assert.match(result.payload.content, /DOM unavailable/)
})

test('a missing message callback times out, allowing result delivery to retry', async () => {
  let results = 0
  const page = createBeanPage({ balance: 52, signed: true, response(message, callback) {
    if (message.action === 'beanCheckinPageResult' && ++results === 1) return
    callback({ acknowledged: true })
  } })
  page.run()
  await page.clock.advance(20000)
  assert.ok(results >= 2, 'a lost acknowledgement must not trap the first send forever')
})

test('a missing focus callback cannot trap the click and confirmation flow', async () => {
  const page = createBeanPage({ balance: 52, response(message, callback) {
    if (message.type === 'FOCUS_BEAN_TASK') return
    callback({ acknowledged: true })
  } })
  page.run()
  await page.clock.advance(10000)
  assert.equal(page.state.clicks, 1)
  assert.equal(page.state.reloads, 1)
})

test('a reopened page confirms success only from a strictly increased balance', async () => {
  const page = createBeanPage({ balance: 54, storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 52, startedAt: Date.UTC(2026, 9, 11, 1), clickAttempts: 1
    })
  } })
  page.run()
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'success')
  assert.equal(result.payload.balance, 54)
  assert.equal(page.state.clicks, 0)
})

test('an already-signed page waits for a readable balance before reporting success', async () => {
  const page = createBeanPage({ signed: true })
  page.run()
  await page.clock.advance(5000)
  assert.equal(page.messages.filter(message => message.action === 'beanCheckinPageResult').length, 0)
  page.state.balance = 54
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'success')
  assert.equal(result.payload.balance, 54)
  assert.equal(page.state.clicks, 0)
})

test('reloads retain the original deadline instead of restarting the balance wait', async () => {
  const page = createBeanPage({ balance: 52, signed: true, storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 52, startedAt: Date.UTC(2026, 9, 11, 1) - 59000, clickAttempts: 1
    })
  } })
  page.run()
  await page.clock.advance(2000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result?.payload.status, 'failed')
  assert.equal(page.state.clicks, 0)
})

test('unchanged balance on a signed confirmation page remains a failure', async () => {
  const page = createBeanPage({ balance: 52, signed: true, storage: {
    'jbb-lite:bean-checkin-confirmation': JSON.stringify({
      beforeBalance: 52, startedAt: Date.UTC(2026, 9, 11, 1), clickAttempts: 1
    })
  } })
  page.run()
  await page.clock.advance(100000)
  const result = page.messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'failed')
  assert.equal(page.state.clicks, 0)
})

test('task window is focused from initial load and the previous window is restored on completion', async () => {
  const worker = createWorker()
  const operation = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now })
  await worker.clock.flush()
  assert.equal(worker.windows[0].focused, true)
  assert.equal(worker.alarms.find(alarm => alarm.name.startsWith('lite:verify:11:')).delayInMinutes, 5)
  assert.equal(worker.alarms.find(alarm => alarm.name.startsWith('lite:close-tab:')).delayInMinutes, 6)
  worker.confirmTaskResult(42)
  await worker.clock.advance(1000)
  assert.equal((await operation).resultConfirmed, true)
  assert.ok(worker.updates.some(update => update.id === 7 && update.focused))
  assert.deepEqual(worker.removed, [42])
})

test('worker keeps the task window alive through both page budgets before accepting the result', async () => {
  const worker = createWorker()
  const operation = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now })
  await worker.clock.advance(125000)
  assert.deepEqual(worker.removed, [])
  worker.confirmTaskResult(42)
  await worker.clock.advance(1000)
  assert.equal((await operation).resultConfirmed, true)
  assert.deepEqual(worker.removed, [42])
})

test('worker reattaches a fresh confirmation document after a transient missing receiver', async () => {
  const sessionStorage = createStorage()
  const pages = []
  let firstNavigation = true
  let receiver
  let resumeAttempts = 0
  const worker = createWorker({ startResponse: async (tabId, message) => {
    if (!firstNavigation) resumeAttempts += 1
    if (!receiver) throw new Error('Receiving end does not exist.')
    return receiver.triggerTask(message.task)
  } })
  function load(balance, options) {
    const page = createBeanPage({ balance, clock: worker.clock, sessionStorage, ...options, response(message, callback) {
      if (message.action === 'beanCheckinPageResult') worker.confirmTaskResult(42)
      callback({ acknowledged: true, focused: true })
    } })
    pages.push(page)
    const top = {}; top.top = top
    receiver = createPageTaskDispatcher({ window: top, handlers: { '11': page.run } })
  }
  load(683, { onReload() {
    firstNavigation = false
    pages[0].dispose()
    receiver = null
    // The new document does not request getPageSetting on its own.
    void worker.resumeBeanPage(42, URLS.bean)
    worker.clock.setTimeout(() => load(686, { signed: true }), 300)
  } })
  const runToken = worker.clock.now
  const operation = worker.openTaskTab({ task: { id: '11', url: URLS.bean }, runToken })
  await worker.clock.advance(10000)
  assert.equal((await operation).resultConfirmed, true)
  assert.equal(resumeAttempts, 2)
  assert.deepEqual(pages.map(page => page.state.clicks), [1, 0])
  const result = pages[1].messages.find(message => message.action === 'beanCheckinPageResult')
  assert.equal(result.payload.status, 'success')
  assert.equal(result.payload.balance, 686)
  assert.equal(result.payload.runToken, runToken)
  assert.deepEqual(worker.removed, [42])
})

test('lost worker acknowledgement does not replace an already persisted result with a timeout', async () => {
  const worker = createWorker({ persisted: true })
  const operation = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now })
  await worker.clock.advance(200000)
  assert.equal((await operation).resultConfirmed, true)
})

test('a genuinely missing result closes the task window and identifies the completion phase', async () => {
  const worker = createWorker()
  const outcome = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now })
    .then(result => ({ result }), error => ({ error }))
  await worker.clock.advance(200000)
  const { error } = await outcome
  assert.equal(error.taskStarted, true)
  assert.match(error.message, /页面已启动.*未收到余额核对结果/)
  assert.ok(worker.updates.some(update => update.id === 7 && update.focused))
  assert.deepEqual(worker.removed, [42])
})

test('a login redirect after startup is diagnosed as a confirmation failure, not a startup failure', async () => {
  const worker = createWorker({ tabState: { status: 'complete', url: 'https://passport.jd.com/uc/login' } })
  const outcome = worker.openTaskTab({ task: { id: '11', url: URLS.bean }, runToken: worker.clock.now }).catch(error => error)
  await worker.clock.advance(200000)
  const error = await outcome
  assert.match(error.message, /余额复核.*重新登录/)
  assert.equal(error.taskStarted, true)
  assert.deepEqual(worker.removed, [])
})

test('rejected or stalled notifications cannot block acknowledgement of a saved check-in result', async () => {
  const settings = new Map()
  const clock = createClock()
  const api = createBeanCheckinService({
    DateTime: {
      local: () => RealDateTime.fromMillis(clock.now),
      fromISO: (...args) => RealDateTime.fromISO(...args)
    },
    settings: { get: (key, fallback) => settings.get(key) ?? fallback, set: (key, value) => settings.set(key, value) },
    messages: { saveMessage: async () => ({ created: true }), clearBeanMessages: async () => {} },
    publishMessages: async () => [], now: () => clock.now, logger: { error() {} }
  })
  const result = await api.recordBeanCheckin({ status: 'failed', content: '余额未增加' }, async () => {
    throw new Error('Chrome notifications unavailable')
  })
  assert.equal(result.status, 'failed')
  assert.equal(result.content, '余额未增加')
  let resolved = false
  api.recordBeanCheckin({ status: 'failed', content: '余额未增加' }, () => new Promise(() => {}))
    .then(() => { resolved = true })
  await clock.flush()
  assert.equal(resolved, true, 'notification response is not part of result persistence')
})

test('a content task whose startup throws can be retried instead of claiming already-started', () => {
  let starts = 0
  const context = {
    window: {}, document: { readyState: 'loading', addEventListener() {} },
    chrome: { runtime: { onMessage: { addListener() {} } } },
    runBeanCheckin() { if (++starts === 1) throw new Error('startup failed') },
    console
  }
  context.window.top = context.window
  const api = createPageTaskDispatcher({ window: context.window, handlers: { '11': context.runBeanCheckin } })
  assert.equal(api.triggerTask({ id: '11' }).result, 'failed')
  assert.equal(api.triggerTask({ id: '11' }).result, 'started')
  assert.equal(starts, 2)
})

test('a running page cannot acknowledge startup for another run identity', () => {
  const window = {}; window.top = window
  let starts = 0
  const dispatcher = createPageTaskDispatcher({ window, handlers: { '11': () => { starts += 1 } } })
  assert.equal(dispatcher.triggerTask({ id: '11', runToken: 100 }).result, 'started')
  assert.equal(dispatcher.triggerTask({ id: '11', runToken: 100 }).result, 'already-started')
  assert.equal(dispatcher.triggerTask({ id: '11', runToken: 200 }).result, 'failed')
  assert.equal(starts, 1)
})

test('a lost page startup callback is bounded and still cleans up the window', async () => {
  const worker = createWorker({ startResponse: () => new Promise(() => {}) })
  let settled = false
  const operation = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now })
    .catch(error => { settled = true; return error })
  await worker.clock.advance(70000)
  assert.equal(settled, true)
  assert.match((await operation).message, /内容脚本未就绪/)
  assert.deepEqual(worker.removed, [42])
})

test('a content receiver installed after 35 seconds is not closed by the startup retries', async () => {
  let ready = false
  const worker = createWorker({ startResponse: async (tabId, message) => {
    if (!ready) throw new Error('Could not establish connection. Receiving end does not exist.')
    return { result: 'started', runToken: message.task.runToken }
  } })
  const operation = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now })
    .then(result => result, error => ({ error }))
  await worker.clock.advance(35000)
  assert.deepEqual(worker.removed, [])
  ready = true
  await worker.clock.advance(5000)
  worker.confirmTaskResult(42)
  await worker.clock.advance(1000)
  assert.equal((await operation).resultConfirmed, true)
})

for (const [tabState, expected] of [
  [{ status: 'loading', url: 'https://bean.jd.com/myJingBean/list' }, /未加载完成/],
  [{ status: 'complete', url: 'https://bean.jd.com/myJingBean/list' }, /网站访问权限/],
  [{ status: 'complete', url: 'https://passport.jd.com/uc/login' }, /重新登录/]
]) {
  test(`missing receiver has bounded cleanup and navigation diagnosis: ${expected}`, async () => {
    const worker = createWorker({ tabState, startResponse: async () => { throw new Error('Receiving end does not exist.') } })
    const outcome = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now }).catch(error => error)
    await worker.clock.advance(59000)
    assert.deepEqual(worker.removed, [])
    await worker.clock.advance(2000)
    assert.match((await outcome).message, expected)
    assert.deepEqual(worker.removed, tabState.url === URLS.bean ? [42] : [])
  })
}

test('an auto-started durable result survives completely lost startup replies', async () => {
  const worker = createWorker({ persisted: true, startResponse: async () => { throw new Error('Receiving end does not exist.') } })
  const outcome = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now })
  await worker.clock.advance(61000)
  assert.equal((await outcome).resultConfirmed, true)
  assert.deepEqual(worker.removed, [42])
})

test('worker wait starts again at handshake so startup does not consume phase/result budgets', async () => {
  let calls = 0
  const worker = createWorker({ startResponse: async (tabId, message) => {
    if (++calls < TASK_START_RETRY_DELAYS.length) throw new Error('not loaded yet')
    return { result: 'started', runToken: message.task.runToken }
  } })
  const operation = worker.openTaskTab({ task: { id: '11', url: 'https://bean.jd.com/myJingBean/list' }, runToken: worker.clock.now })
    .then(result => result, error => ({ error }))
  await worker.clock.advance(185000)
  assert.deepEqual(worker.removed, [])
  worker.confirmTaskResult(42)
  await worker.clock.advance(1000)
  assert.equal((await operation).resultConfirmed, true)
})

test('worker and caller watchdogs leave room for page phases, final reads and result retries', () => {
  const resultBudget = BEAN_POLICY.resultRetryDelays.reduce((total, delay) => total + delay + BEAN_POLICY.resultMessageTimeoutMs, 0)
  const pageBudget = 2 * (BEAN_POLICY.pageTimeoutMs + BEAN_POLICY.balanceStabilityMs) +
    BEAN_POLICY.resultMessageTimeoutMs + BEAN_POLICY.focusSettleMs
  const handshakeBudget = BEAN_POLICY.startupTimeoutMs
  const workerBudget = handshakeBudget + BEAN_POLICY.resultWaitMs + 2 * BEAN_POLICY.resultMessageTimeoutMs + 750
  assert.ok(pageBudget + resultBudget < BEAN_POLICY.resultWaitMs)
  assert.ok(workerBudget < MESSAGE_POLICY.taskTimeoutMs)
  assert.ok(workerBudget < BEAN_POLICY.verifyDelayMinutes * 60000)
})

test('first-page recovery, sign-in, and confirmation recovery survive real content-instance replacement', async () => {
  const clock = createClock()
  const sessionStorage = createStorage()
  const runToken = clock.now
  const pages = []
  const balances = [null, 671, null, 683]
  function load() {
    const page = createBeanPage({ clock, sessionStorage, balance: balances[pages.length], onReload() {
      page.dispose() // Navigation destroys the old page's timers and factory.
      clock.setTimeout(load, 1200)
    } })
    pages.push(page)
    assert.ok(pages.length <= 4, 'neither phase may reload indefinitely')
    page.run({ id: '11', runToken })
  }
  load()
  await clock.advance(100000)
  const results = pages.flatMap(page => page.messages).filter(message => message.action === 'beanCheckinPageResult')
  assert.equal(pages.length, 4)
  assert.equal(pages.reduce((sum, page) => sum + page.state.clicks, 0), 1)
  assert.equal(results.length, 1)
  assert.equal(results[0].payload.status, 'success')
  assert.equal(results[0].payload.balance, 683)
  assert.equal(results[0].payload.runToken, runToken)
  assert.equal(sessionStorage.getItem(BEAN_POLICY.confirmationKey), null)
  assert.equal(sessionStorage.getItem(BEAN_POLICY.initialReadKey), null)
})

for (const scenario of ['blank', 'unchanged']) {
  test(`real navigation remains bounded when every load is ${scenario}`, async () => {
    const clock = createClock()
    const sessionStorage = createStorage()
    const runToken = clock.now
    const pages = []
    function load() {
      const page = createBeanPage({ clock, sessionStorage, balance: scenario === 'blank' ? null : 671,
        markSignedOnClick: false, onReload() {
          page.dispose()
          clock.setTimeout(load, 1000)
        } })
      pages.push(page)
      assert.ok(pages.length <= 4)
      page.run({ id: '11', runToken })
    }
    load()
    await clock.advance(180000)
    const results = pages.flatMap(page => page.messages).filter(message => message.action === 'beanCheckinPageResult')
    assert.equal(results.length, 1)
    assert.equal(results[0].payload.status, 'failed')
    assert.equal(pages.length, scenario === 'blank' ? 2 : 4)
    assert.equal(pages.reduce((sum, page) => sum + page.state.clicks, 0), scenario === 'blank' ? 0 : 3)
  })
}

test('a late OPEN_TASK error cannot overwrite a result already saved by the background', async () => {
  const clock = createClock()
  const settings = new Map()
  let failures = 0
  const api = createTaskRunner({
    now: () => clock.now, timers: clock,
    getTask: id => ({ id, title: '每日京豆签到' }),
    settings: { get: (key, fallback) => settings.get(key) ?? fallback, set: (key, value) => settings.set(key, value) },
    recordBeanCheckin: async payload => {
      if (payload.status === 'failed') failures += 1
      return payload
    },
    worker: async () => {
      await api.recordBeanResult({ status: 'success', balance: 200 }, settings.get('task-started-at:11'))
      const error = new Error('lost response'); error.taskStarted = true; throw error
    }
  })
  assert.equal((await api.runTask('11', true)).result, 'success')
  assert.equal(failures, 0)
  assert.equal(api.hasTaskResult('11', clock.now + 1), false, 'old results cannot confirm a later run')
})
