import assert from 'node:assert/strict'
import test from 'node:test'
import { createClock, createStorage, deferred } from './helpers.mjs'
import { createSettings } from '../src/platform/settings.js'
import { createBeanCheckinService } from '../src/services/bean-checkin.js'
import { createTaskRunner } from '../src/services/task-runner.js'
import { createTaskPageRegistry } from '../src/services/task-pages-registry.js'
import { createBackgroundRouter } from '../src/background/router.js'
import { getTask } from '../src/tasks.js'
import { parseBalance } from '../src/domain/beans.js'
import { ACTIONS } from '../src/shared/protocol.js'
import { STATE_KEYS } from '../src/shared/policy.js'

test('balances reject non-integer payloads instead of coercing them to snapshots', () => {
  for (const invalid of [false, true, ' ', [], -1, 4.1, '1.3', '2e3', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(parseBalance(invalid), null)
  }
  assert.equal(parseBalance(0), 0)
  assert.equal(parseBalance('900'), 900)
})

function lifecycle({ worker = async () => ({}), write = async value => value } = {}) {
  const clock = createClock()
  const settings = createSettings(createStorage())
  const now = () => clock.now
  const pages = createTaskPageRegistry({ settings, now })
  const writes = []
  const notifications = []
  const notify = async value => notifications.push(value)
  const recordBeanCheckin = value => { writes.push(value); return write(value) }
  const runner = createTaskRunner({ getTask, settings, worker, now, timers: clock, pages, recordBeanCheckin,
    notify, publishOrders: async () => {} })
  const router = createBackgroundRouter({ runner, settings, now, events: { broadcast() {} } })
  const report = runToken => router.route({ action: ACTIONS.BEAN_RESULT, originalSender: { runToken },
    payload: { status: 'success', balance: 900 } })
  return { runner, report, settings, pages, clock, writes, notifications }
}

test('page reply, verification and a manual retry share the pending result transaction', async () => {
  const saving = deferred()
  const { runner, report, settings, clock, writes } = lifecycle({ write: () => saving.promise })
  const { runToken } = await runner.runTask('11', true)
  const verification = runner.verifyTask('11', runToken)
  const reply = report(runToken)
  await clock.advance(3100)
  assert.equal(writes.length, 1)
  assert.equal(runner.hasTaskResult('11', runToken), false)
  assert.equal((await runner.runTask('11', true)).runToken, runToken)
  saving.resolve(writes[0])
  await Promise.all([verification, reply])
  assert.equal(settings.get('task-result-state:11').status, 'success')
})

test('worker channel failure during a successful save does not write a second result', async () => {
  const open = deferred()
  const saving = deferred()
  const { runner, report, clock, writes } = lifecycle({ worker: () => open.promise, write: () => saving.promise })
  const run = runner.runTask('11', true)
  const reply = report(clock.now)
  open.reject(new Error('port closed'))
  await clock.flush()
  saving.resolve(writes[0])
  await reply
  assert.equal((await run).resultConfirmed, true)
  assert.equal(writes.length, 1)
})

test('rejected result transaction can be retried; uncorrelated results never write a balance', async () => {
  let fail = true
  const { runner, report, writes } = lifecycle({ write: async value => {
    if (fail) throw new Error('db unavailable')
    return value
  } })
  const { runToken } = await runner.runTask('11', true)
  assert.equal((await report(null)).ignored, true)
  await assert.rejects(report(runToken), /db unavailable/)
  assert.equal(runner.hasTaskResult('11', runToken), false)
  fail = false
  assert.equal((await report(runToken)).acknowledged, true)
  assert.equal(writes.length, 2)
})

test('a stale page registration does not block a newer manual run', async () => {
  const { runner, pages, settings, clock } = lifecycle()
  settings.set('task-started-at:11', clock.now)
  pages.register({ taskId: '11', tabId: 123, runToken: clock.now - 1 })
  assert.ok((await runner.runTask('11', true)).runToken > clock.now)
})

test('a late failed order report cannot replace a completed successful refresh', async () => {
  const { runner, notifications, settings } = lifecycle()
  const { runToken } = await runner.runTask('1')
  await runner.recordProtectionResult({ status: 'success' }, runToken)
  await runner.recordProtectionResult({ status: 'failed' }, runToken)
  assert.equal(settings.get('task-result-state:1').status, 'success')
  assert.equal(notifications.length, 0)
})

test('a rejected database transaction leaves the daily snapshots and UI unchanged', async () => {
  const settings = createSettings(createStorage())
  const service = createBeanCheckinService({ settings, messages: {
    async saveMessage() { throw new Error('transaction aborted') }
  }, publishMessages: async () => {} })
  await assert.rejects(service.recordBeanCheckin({ status: 'success', balance: 850 }), /transaction aborted/)
  assert.equal(settings.get(STATE_KEYS.beanHistory), null)
  assert.equal(settings.get(STATE_KEYS.beanSummary), null)
  assert.equal(settings.get('job11_lasttime'), null)
})
