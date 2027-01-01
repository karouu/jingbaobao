import { BEAN_POLICY, TASK_IDS } from '../../shared/policy.js'
import { ACTIONS } from '../../shared/protocol.js'

// One terminal decision per document. While delivery is retried, no timeout,
// focus response or DOM change may choose a different result or start a click.
export function createBeanResultReporter({ runToken, sendMessage, delay, now, onReport, onAcknowledged }) {
  const expiresAt = now() + BEAN_POLICY.resultWaitMs
  const retries = BEAN_POLICY.resultRetryDelays
  let terminal = false

  async function report(status, content, value = null, balance = null) {
    if (terminal) return
    terminal = true
    onReport()
    const message = {
      action: ACTIONS.BEAN_RESULT, taskId: TASK_IDS.BEAN,
      payload: { status, content, value, balance, runToken }
    }
    // Keep the final backoff instead of restarting the burst. If a document
    // outlives its worker, it must eventually stop sending the same result.
    for (let attempt = 0; ; attempt += 1) {
      if (attempt > 0) {
        const backoff = retries[Math.min(attempt, retries.length - 1)]
        if (now() + backoff >= expiresAt) return
        await delay(backoff)
        if (now() >= expiresAt) return
      }
      const response = await sendMessage(message, { timeoutMs: BEAN_POLICY.resultMessageTimeoutMs })
      if (response?.acknowledged === true) {
        if (!response.ignored) onAcknowledged()
        return
      }
    }
  }

  return { report, get terminal() { return terminal } }
}
