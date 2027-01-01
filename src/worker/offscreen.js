import { createRuntimeClient } from '../platform/runtime.js'
import { ACTIONS, INTERNAL } from '../shared/protocol.js'
import { MESSAGE_POLICY } from '../shared/policy.js'

export function createOffscreenBridge({ chrome, timers = globalThis }) {
  const path = 'offscreen.html'
  const client = createRuntimeClient({ runtime: chrome.runtime, timers })
  let creating = null
  async function ensureOffscreenDocument() {
    const url = chrome.runtime.getURL(path)
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })
    if (contexts.length) return
    if (!creating) creating = chrome.offscreen.createDocument({
      url: path, reasons: ['DOM_SCRAPING', 'IFRAME_SCRIPTING'],
      justification: '运行京保保Lite固定签到和订单价保任务'
    }).finally(() => { creating = null })
    await creating
  }
  async function sendToOffscreen(message, options = {}) {
    await ensureOffscreenDocument()
    const timeoutMs = options.timeoutMs ?? (message.internal === INTERNAL.RUN_TASK || message.action === ACTIONS.RUN_TASK
      ? MESSAGE_POLICY.taskTimeoutMs : MESSAGE_POLICY.timeoutMs)
    try { return await client.request({ ...message, target: 'offscreen' }, { timeoutMs }) }
    catch (error) {
      if (error.remoteResponse || /超时/.test(error.message)) throw error
      // Retry only connection setup, never a business error or uncertain write.
      await new Promise(resolve => timers.setTimeout(resolve, 50))
      return client.request({ ...message, target: 'offscreen' }, { timeoutMs })
    }
  }
  return { ensureOffscreenDocument, sendToOffscreen }
}
