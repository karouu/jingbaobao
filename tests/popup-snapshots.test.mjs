import assert from 'node:assert/strict'
import test from 'node:test'
import { createClock, createStorage, deferred } from './helpers.mjs'
import { createSettings } from '../src/platform/settings.js'
import { createPopupController, createPopupState } from '../src/popup/controller.js'
import { ACTIONS, EVENTS } from '../src/shared/protocol.js'
import { STATE_KEYS } from '../src/shared/policy.js'

function popup() {
  const clock = createClock()
  const settings = createSettings(createStorage())
  const state = createPopupState(settings)
  const replies = new Map()
  const client = {
    subscribe: () => () => {},
    safeRequest: async () => null,
    request({ action }) {
      const reply = deferred()
      replies.set(action, reply)
      return reply.promise
    }
  }
  const controller = createPopupController({ state, settings, client, timers: clock, now: () => clock.now })
  const reply = action => replies.get(action)
  const push = (...messages) => controller.receive({ action: EVENTS.MESSAGES, messages })
  return { state, settings, controller, clock, reply, push }
}

const record = (timestamp, runToken = timestamp) => ({ id: 'checkin:bean:today', taskId: '11', timestamp, runToken })

test('a late delete response cannot erase a replacement record with the same daily ID', async () => {
  const { state, controller, clock, reply, push } = popup()
  const original = record(clock.now - 100)
  push(original)
  const deletion = controller.deleteCheckinRecord(original)
  push(record(clock.now))
  reply(ACTIONS.DELETE_MESSAGE).resolve({ result: 'deleted', messages: [] })
  await deletion
  assert.equal(state.checkinMessages[0]?.runToken, clock.now)
  assert.equal(state.deletingMessageId, null)
})

test('a late startup read cannot resurrect a deleted record when the broadcast is lost', async () => {
  const { state, controller, clock, reply, push } = popup()
  const original = record(clock.now)
  push(original)
  const mount = controller.mount()
  const deletion = controller.deleteCheckinRecord(original)
  reply(ACTIONS.DELETE_MESSAGE).resolve({ result: 'deleted', messages: [] })
  await deletion
  reply(ACTIONS.GET_MESSAGES).resolve({ messages: [original] })
  reply(ACTIONS.GET_ORDERS).resolve({ orders: [] })
  await mount
  assert.deepEqual(state.checkinMessages, [])
})

test('a delete acknowledgement removes just its original record when another list arrived first', async () => {
  const { state, controller, clock, reply, push } = popup()
  const original = record(clock.now)
  const other = { ...record(clock.now - 50), id: 'checkin:bean:yesterday' }
  push(original)
  const deletion = controller.deleteCheckinRecord(original)
  push(original, other)
  reply(ACTIONS.DELETE_MESSAGE).resolve({ result: 'deleted', messages: [] })
  await deletion
  assert.deepEqual(state.checkinMessages.map(row => row.id), [other.id])
})

test('a joined run reconciles the earlier broadcast without replacing it with an older cache', async () => {
  const { state, controller, settings, clock, reply, push } = popup()
  const joined = clock.now - 100
  settings.set(STATE_KEYS.messages, [record(joined - 200)])
  const pending = controller.runBeanCheckin()
  push(record(clock.now, joined))
  assert.equal(state.runningBean, true)
  reply(ACTIONS.RUN_TASK).resolve({ result: 'success', runToken: joined, inProgress: true })
  await pending
  assert.equal(state.checkinMessages[0]?.runToken, joined)
  assert.equal(state.runningBean, false)
})

test('a known run requires an exact token, even when an unrelated record is newer', async () => {
  const { state, controller, clock, reply, push } = popup()
  const pending = controller.runBeanCheckin()
  reply(ACTIONS.RUN_TASK).resolve({ result: 'success', runToken: clock.now, inProgress: true })
  await pending
  push(record(clock.now + 100))
  assert.equal(state.runningBean, true)
  push(record(clock.now + 200, clock.now))
  assert.equal(state.runningBean, false)
})

test('a cached exact result can finish a run without undoing an intervening deletion', async () => {
  const { state, controller, settings, clock, reply, push } = popup()
  const pending = controller.runBeanCheckin()
  push()
  settings.set(STATE_KEYS.messages, [record(clock.now)])
  reply(ACTIONS.RUN_TASK).resolve({ result: 'success', runToken: clock.now, inProgress: true })
  await pending
  assert.deepEqual(state.checkinMessages, [])
  assert.equal(state.runningBean, false)
})

test('disposal invalidates initial requests and their errors', async () => {
  const { state, controller, clock, reply } = popup()
  const mount = controller.mount()
  controller.dispose()
  reply(ACTIONS.GET_MESSAGES).resolve({ messages: [record(clock.now)] })
  reply(ACTIONS.GET_ORDERS).reject(new Error('late error'))
  await mount
  assert.deepEqual(state.checkinMessages, [])
  assert.equal(state.ordersLoadError, '')
})

test('initial load errors belong to the correct panel and expire on a newer live snapshot', async () => {
  const { state, controller, reply, push } = popup()
  const mount = controller.mount()
  push()
  reply(ACTIONS.GET_MESSAGES).reject(new Error('stale read failure'))
  reply(ACTIONS.GET_ORDERS).reject(new Error('orders unavailable'))
  await mount
  assert.equal(state.beanActionError, '')
  assert.equal(state.ordersLoadError, 'orders unavailable')
  assert.equal(state.messagesLoadError, '')
  assert.equal(state.loadingOrders, false)
  controller.receive({ action: EVENTS.ORDERS, orders: [] })
  assert.equal(state.ordersLoadError, '')
})
