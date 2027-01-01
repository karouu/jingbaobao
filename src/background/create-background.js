import { createSettings } from '../platform/settings.js'
import { createRuntimeClient } from '../platform/runtime.js'
import { createDatabase } from '../storage/database.js'
import { createRepositories } from '../storage/repositories.js'
import { createSnapshots } from '../services/snapshots.js'
import { createNotifications } from '../services/notifications.js'
import { createBeanCheckinService } from '../services/bean-checkin.js'
import { createTaskRunner } from '../services/task-runner.js'
import { createPriceLookup } from '../services/price-lookup.js'
import { createPriceApplications } from '../services/price-applications.js'
import { createTaskPageRegistry } from '../services/task-pages-registry.js'
import { cleanupLegacyState } from '../services/migrations.js'
import { createBackgroundRouter } from './router.js'
import * as tasks from '../tasks.js'
import { MESSAGE_POLICY } from '../shared/policy.js'
import { WORKER_REQUESTS, errorResponse } from '../shared/protocol.js'

export function createBackground({ runtime, document, storage, timers = globalThis, database = createDatabase(), logger = console }) {
  const settings = createSettings(storage)
  const client = createRuntimeClient({ runtime, timers })
  const worker = (type, payload = {}) => client.request({ target: 'worker', type, ...payload }, {
    timeoutMs: type === WORKER_REQUESTS.OPEN_TASK ? MESSAGE_POLICY.taskTimeoutMs : MESSAGE_POLICY.timeoutMs
  })
  const repositories = createRepositories(database)
  const snapshots = createSnapshots({ repositories, settings, events: client })
  const notifications = createNotifications({ settings, worker })
  const beans = createBeanCheckinService({ settings, messages: repositories, publishMessages: snapshots.publishMessages, logger })
  const pages = createTaskPageRegistry({ settings })
  const runner = createTaskRunner({ getTask: tasks.getTask, settings, worker,
    recordBeanCheckin: beans.recordBeanCheckin, publishOrders: snapshots.publishOrders, notify: notifications.notify, pages, timers })
  const prices = createPriceLookup({ document, settings, worker, timers })
  const applications = createPriceApplications({ settings })
  const router = createBackgroundRouter({ settings, tasks, runner, repositories, snapshots,
    notifications, applications, prices, pages, worker, events: client })

  const ready = new Promise(resolve => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', resolve, { once: true })
    else resolve()
  }).then(async () => {
    cleanupLegacyState(settings)
    await beans.resetBeanHistoryOnce()
    // Only migrations gate routing. A blocked UI read must not delay page
    // registration, sign-in receipts, or verification after a cold start.
    void snapshots.publishOrders().catch(error => logger.error('[京保保Lite] 订单缓存初始化失败', error))
    void snapshots.publishMessages().catch(error => logger.error('[京保保Lite] 签到缓存初始化失败', error))
    void notifications.setUnreadCount(0).catch(error => logger.error('[京保保Lite] 角标更新失败', error))
    logger.info('[京保保Lite] 离屏后台已就绪')
  })
  ready.catch(error => logger.error('[京保保Lite] 后台初始化失败', error))
  const unsubscribe = client.subscribe((message, sender, sendResponse) => {
    if (!message || message.target !== 'offscreen') return false
    if (sender.id !== runtime.id || sender.tab ||
      (sender.url && sender.url !== runtime.getURL('static/service_worker.js'))) {
      sendResponse({ error: '不允许直接调用离屏后台' })
      return false
    }
    ready.then(() => router.route(message)).then(result => sendResponse(result === undefined ? { result: 'ok' } : result))
      .catch(error => { logger.error('[京保保Lite] 后台操作失败', error); sendResponse(errorResponse(error)) })
    return true
  })
  return { ready, dispose() { unsubscribe(); prices.dispose() } }
}
