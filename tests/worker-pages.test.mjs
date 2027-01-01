import assert from 'node:assert/strict'
import test from 'node:test'
import { createTaskPages } from '../src/worker/task-pages.js'
import { createTaskPageRegistry } from '../src/services/task-pages-registry.js'
import { createSettings } from '../src/platform/settings.js'
import { getTask } from '../src/tasks.js'
import { INTERNAL } from '../src/shared/protocol.js'
import { BEAN_POLICY, TASK_IDS, TASK_START_RETRY_DELAYS, URLS } from '../src/shared/policy.js'
import { createClock, createStorage } from './helpers.mjs'

function fixture(taskId = TASK_IDS.BEAN) {
  const task = getTask(taskId)
  const clock = createClock()
  const registry = createTaskPageRegistry({ settings: createSettings(createStorage()), now: () => clock.now })
  const tab = { id: 42, windowId: 8, url: task.url }
  const removed = []
  const focused = []
  const alarms = []
  let focusedWindow = 7
  const chrome = {
    alarms: { create: name => alarms.push(name) },
    windows: {
      getLastFocused: async () => ({ id: focusedWindow }),
      create: async () => { focusedWindow = 8; return { id: 8, tabs: [tab] } },
      update: async id => focused.push(id),
      remove: async id => removed.push({ window: id })
    },
    tabs: {
      create: async () => tab, update: async () => {},
      get: async () => ({ ...tab }), query: async () => [tab],
      sendMessage: async (id, { task }) => ({ result: 'started', runToken: task.runToken }),
      remove: async id => removed.push(id)
    }
  }
  async function sendToOffscreen(message) {
    switch (message.internal) {
      case INTERNAL.REGISTER_PAGE: return registry.register(message.context)
      case INTERNAL.GET_PAGE: return registry.get(message.tabId)
      case INTERNAL.REMOVE_PAGE: return registry.remove(message.tabId, message.runToken)
      case INTERNAL.GET_RESULT: return { current: true, acknowledged: false }
      default: throw new Error('unexpected request')
    }
  }
  const restart = () => createTaskPages({ chrome, timers: clock, now: () => clock.now, sendToOffscreen })
  const pages = restart()
  const open = (runToken = 100) => pages.openTaskTab({ task, runToken })
  return { open, restart, pages, chrome, clock, tab, alarms, registry, focused, removed }
}

test('an alarm for an old run cannot close or unregister a replacement tab across restarts', async () => {
  const { open, alarms, restart, registry, removed, tab } = fixture(TASK_IDS.ORDERS)
  await open()
  assert.ok(alarms.includes('lite:close-tab:42:100'))
  const pages = restart()
  await pages.closeManagedTab(42, null)
  await pages.closeManagedTab(42, 99)
  assert.equal(registry.get(42).runToken, 100)
  registry.register({ ...registry.get(42), runToken: 101 })
  await pages.closeManagedTab(42, 100)
  assert.deepEqual(removed, [])
  assert.equal(registry.get(42).runToken, 101)
  tab.url += '?page=2#orders'
  await pages.closeManagedTab(42, 101)
  assert.deepEqual(removed, [42])
  assert.equal(registry.get(42), null)
})

test('closing a bean task with another tab leaves its window and focus alone', async () => {
  const { open, pages, clock, tab, chrome, removed, focused } = fixture()
  chrome.tabs.query = async () => [tab, { id: 43, url: 'https://example.com/' }]
  const result = open()
  await clock.flush()
  pages.confirmTaskResult(42, 99)
  await clock.advance(1000)
  assert.deepEqual(removed, [])
  pages.confirmTaskResult(42, 100)
  await clock.advance(1000)
  assert.equal((await result).resultConfirmed, true)
  assert.deepEqual(removed, [42])
  assert.deepEqual(focused, [])
})

for (const [description, change] of [
  ['a similar page', { url: URLS.bean + 'ing' }],
  ['a pending navigation', { pendingUrl: 'https://example.com/' }],
  ['an unreadable URL', { url: undefined }],
  ['a moved tab', { windowId: 12 }]
]) {
  test(`cleanup retires task ownership but preserves ${description}`, async () => {
    const { open, pages, tab, registry, clock, removed, focused } = fixture()
    const result = open()
    await clock.flush()
    Object.assign(tab, change)
    pages.confirmTaskResult(42, 100)
    await clock.advance(1000)
    assert.equal((await result).resultConfirmed, true)
    assert.equal(registry.get(42), null)
    assert.deepEqual(removed, [])
    assert.deepEqual(focused, [])
  })
}

test('an order alarm does not close a different path sharing the task URL prefix', async () => {
  const { open, pages, tab, removed, registry } = fixture(TASK_IDS.ORDERS)
  await open()
  tab.url += '/unrelated'
  await pages.closeManagedTab(42, 100)
  assert.deepEqual(removed, [])
  assert.equal(registry.get(42), null)
})

test('overlapping cleanup paths close an owned page exactly once', async () => {
  const { open, pages, removed } = fixture(TASK_IDS.ORDERS)
  await open()
  await Promise.all([pages.closeManagedTab(42, 100), pages.closeManagedTab(42, 100)])
  assert.deepEqual(removed, [42])
})

test('navigation during asynchronous focus restoration preserves the new page', async () => {
  const { open, chrome, pages, clock, removed, tab } = fixture()
  chrome.windows.update = async () => { tab.url = 'https://example.com/' }
  const result = open()
  await clock.flush()
  pages.confirmTaskResult(42, 100)
  await clock.advance(1000)
  assert.equal((await result).resultConfirmed, true)
  assert.deepEqual(removed, [])
})

test('the startup deadline caps even a permanently open last message channel', async () => {
  const { open, chrome, clock, removed } = fixture()
  chrome.tabs.sendMessage = () => new Promise(() => {})
  const result = assert.rejects(open(), /启动回执超时/)
  await clock.advance(BEAN_POLICY.startupTimeoutMs - 1)
  assert.deepEqual(removed, [])
  await clock.advance(1)
  await result
  assert.deepEqual(removed, [42])
})

test('orders retain their finite retry schedule without the bean polling period', async () => {
  const { open, chrome, clock, removed } = fixture(TASK_IDS.ORDERS)
  let calls = 0
  chrome.tabs.sendMessage = async () => { calls++; throw new Error('no listener') }
  const result = assert.rejects(open(), /no listener/)
  await clock.advance(TASK_START_RETRY_DELAYS.reduce((a, b) => a + b, 0))
  await result
  assert.equal(calls, TASK_START_RETRY_DELAYS.length)
  assert.deepEqual(removed, [42])
})
