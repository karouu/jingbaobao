import { compactText } from '../shared/text.js'
import { BEAN_POLICY, TASK_IDS } from '../shared/policy.js'
import { ACTIONS, WORKER_REQUESTS } from '../shared/protocol.js'
import { createBeanPage, SIGN_ROOT_SELECTOR } from './bean-checkin/page.js'
import { createConfirmationStore } from './bean-checkin/confirmation.js'
import { createBeanResultReporter } from './bean-checkin/result-reporter.js'

export function createBeanCheckin({ window, document, sendMessage, delay, now = Date.now }) {
  const { getBeanBalance, isAlreadySigned, findCheckinButton, clickCheckinButton, elementMarker } = createBeanPage({ window, document })
  const {
    restoreRun, savePendingConfirmation, clearPendingConfirmation, saveInitialRead, clearInitialRead
  } = createConfirmationStore({ window, now })

  async function focusTaskPage() {
    const response = await sendMessage({ target: 'worker', type: WORKER_REQUESTS.FOCUS_BEAN }, {
      timeoutMs: BEAN_POLICY.resultMessageTimeoutMs
    })
    if (response?.focused) await delay(BEAN_POLICY.focusSettleMs)
  }

  async function waitForCheckinClickResponse(beforeBalance) {
    const deadline = now() + BEAN_POLICY.clickResponseTimeoutMs
    while (now() < deadline) {
      await delay(BEAN_POLICY.clickResponsePollMs)
      const currentBalance = getBeanBalance()
      if (isAlreadySigned() || (currentBalance !== null && currentBalance > beforeBalance)) return true
    }
    return false
  }

  function runBeanCheckin(task) {
    if (!task || String(task.id) !== TASK_IDS.BEAN || window.top !== window) return

    sendMessage({ action: ACTIONS.RUN_STATUS, taskId: TASK_IDS.BEAN })
    const { pendingConfirmation, initialRead, runToken, startedAt, pageOpenedAt, phaseStartedAt } = restoreRun(task.runToken)
    let activity = 'inspecting'
    let attempts = 0
    let initialRecoveryAttempted = false
    let pageMarker = ''
    let initialBalance = null
    let lastBalance = null
    let observedBalance = null
    let balanceObservedAt = 0
    let inspectionTimer = null
    let deadlineTimer = null
    let finalReadUntil = null
    let committedClickAttempts = pendingConfirmation?.clickAttempts || 0
    let deadlineAt = phaseStartedAt + BEAN_POLICY.pageTimeoutMs

    const scheduleInspection = (milliseconds = 1000) => {
      if (inspectionTimer !== null) window.clearTimeout(inspectionTimer)
      inspectionTimer = window.setTimeout(inspect, milliseconds)
    }

    const reporter = createBeanResultReporter({
      runToken, sendMessage, delay, now,
      onReport() {
        if (inspectionTimer !== null) window.clearTimeout(inspectionTimer)
        if (deadlineTimer !== null) window.clearTimeout(deadlineTimer)
      },
      onAcknowledged() {
        clearPendingConfirmation()
        clearInitialRead()
      }
    })
    const { report } = reporter

    const performCheckinClick = async (observedBeforeFocus) => {
      activity = 'preparing-click'
      await focusTaskPage()
      if (reporter.terminal) return

      // JD can update the existing button in place. isConnected alone does
      // not tell us that the button is enabled or that a retry is still due.
      const target = findCheckinButton()
      if (!target || isAlreadySigned() || getBeanBalance() !== observedBeforeFocus ||
        (pendingConfirmation && now() >= deadlineAt)) {
        activity = 'inspecting'
        pageMarker = '签到窗口聚焦后入口发生变化，正在重新识别'
        inspect()
        return
      }

      // Commit the phase transition only when the target and baseline are
      // still usable. A rerender during focus must not erase a previous click.
      const beforeBalance = pendingConfirmation?.beforeBalance ?? observedBeforeFocus
      const clickAttempts = committedClickAttempts + 1
      const confirmationStartedAt = pendingConfirmation?.confirmationStartedAt ?? now()
      if (!savePendingConfirmation(beforeBalance, startedAt, clickAttempts, {
        ...pendingConfirmation, confirmationStartedAt, runToken
      })) {
        void report('failed', '无法暂存签到前京豆余额，本次签到未执行')
        return
      }
      clearInitialRead()
      activity = 'awaiting-reload'
      committedClickAttempts = clickAttempts
      deadlineAt = confirmationStartedAt + BEAN_POLICY.pageTimeoutMs
      finalReadUntil = null
      if (deadlineTimer !== null) window.clearTimeout(deadlineTimer)
      deadlineTimer = window.setTimeout(onDeadline, Math.max(0, deadlineAt - now()))

      try {
        clickCheckinButton(target)
        await waitForCheckinClickResponse(beforeBalance)
      } catch (error) {
        pageMarker = `签到点击执行异常：${error && error.message || error}`
      }
      // The next load is the authoritative balance check. Restoring focus here
      // can prevent JD from initializing its widget on that confirmation load.
      if (!reporter.terminal) {
        try { window.location.reload() }
        catch { void report('failed', '已尝试签到，但无法重新打开页面确认余额，请重新运行任务', null, lastBalance) }
      }
    }

    const runEffect = operation => {
      void operation.catch(error => {
        void report('failed', `签到页面准备异常：${error?.message || error}`, null, lastBalance)
      })
    }

    const reportTimeout = () => {
      let content
      if (pendingConfirmation) {
        const detail = lastBalance === null
          ? '第二次打开我的京豆页面后仍未读取到余额'
          : `签到前京豆余额${pendingConfirmation.beforeBalance}，第二次打开页面余额${lastBalance}，余额未增加`
        content = `${detail}，已尝试签到${committedClickAttempts}次，本次签到未确认成功`
      } else if (initialBalance === null) {
        content = '我的京豆页面未读取到签到前京豆余额，本次未执行签到，请确认京东页面已加载'
      } else if (committedClickAttempts > 0) {
        content = '已点击京豆签到入口，但未能重新打开页面确认余额变化'
      } else if (activity === 'preparing-click') {
        content = '已读取签到前京豆余额，但签到入口尚未就绪，本次未执行签到'
      } else {
        content = `我的京豆页面未找到可点击签到入口。${pageMarker || '页面未出现京豆签到模块'}`
      }
      void report('failed', content, null, lastBalance)
    }

    const recoverInitialPage = async () => {
      initialRecoveryAttempted = true
      activity = 'recovering'
      await focusTaskPage()
      if (reporter.terminal) return
      if (now() >= deadlineAt || getBeanBalance() !== null) {
        activity = 'inspecting'
        inspect()
        return
      }
      if (!saveInitialRead({ startedAt, phaseStartedAt, runToken, reloads: (initialRead?.reloads || 0) + 1 })) {
        // Without durable metadata a reload could reset the budget forever.
        activity = 'inspecting'
        scheduleInspection()
        return
      }
      // Recover an uninitialized widget before clicking; the reload retains
      // the first page's deadline and cannot become a new sign-in attempt.
      try { window.location.reload() }
      catch {
        activity = 'inspecting'
        scheduleInspection()
      }
    }

    const inspectPage = () => {
      attempts += 1
      const pageText = compactText(document.body?.innerText)
      const rawBalance = getBeanBalance()
      if (rawBalance !== observedBalance) {
        observedBalance = rawBalance
        balanceObservedAt = now()
      }
      const currentBalance = rawBalance !== null && now() - balanceObservedAt >= BEAN_POLICY.balanceStabilityMs
        ? rawBalance
        : null
      if (currentBalance !== null) lastBalance = currentBalance
      if (/我的京豆/.test(pageText)) pageMarker = '我的京豆页面已加载'
      if (/(签到|京豆)/.test(pageText)) pageMarker = '页面包含签到/京豆模块'

      if (pendingConfirmation) {
        if (currentBalance !== null && currentBalance > pendingConfirmation.beforeBalance) {
          void report(
            'success',
            `重新打开页面后京豆余额由${pendingConfirmation.beforeBalance}增加到${currentBalance}`,
            currentBalance - pendingConfirmation.beforeBalance,
            currentBalance
          )
          return
        }

        if (
          attempts >= BEAN_POLICY.clickRetryGraceAttempts &&
          now() < deadlineAt &&
          currentBalance !== null &&
          !isAlreadySigned() &&
          pendingConfirmation.clickAttempts < BEAN_POLICY.maxClickAttempts
        ) {
          const retryButton = findCheckinButton()
          if (retryButton) {
            pageMarker = `第${pendingConfirmation.clickAttempts + 1}次尝试京豆签到`
            runEffect(performCheckinClick(currentBalance))
            return
          }
        }

        if (rawBalance === null &&
          now() - pageOpenedAt >= BEAN_POLICY.confirmationReloadGraceMs &&
          pendingConfirmation.confirmationReloads < BEAN_POLICY.maxConfirmationReloads &&
          now() + BEAN_POLICY.balanceStabilityMs < deadlineAt) {
          if (!savePendingConfirmation(pendingConfirmation.beforeBalance, startedAt,
            pendingConfirmation.clickAttempts, {
              ...pendingConfirmation,
              confirmationReloads: pendingConfirmation.confirmationReloads + 1
            })) {
            void report('failed', '无法保存余额确认状态，未能重新打开确认页面')
            return
          }
          // Reopen only the balance page, never repeat a sign-in click because
          // its balance widget failed to load. The baseline/deadline survive.
          activity = 'awaiting-reload'
          window.location.reload()
          return
        }
        waitOrTimeout()
        return
      }

      if (currentBalance !== null) initialBalance = currentBalance

      if (/(请先登录|登录后查看|账号登录)/.test(pageText)) {
        void report('failed', '我的京豆页面未登录，请登录京东后重新运行任务')
        return
      }

      if (rawBalance === null && !initialRecoveryAttempted &&
        (initialRead?.reloads || 0) < BEAN_POLICY.maxInitialReloads &&
        now() - pageOpenedAt >= BEAN_POLICY.initialReloadGraceMs &&
        now() + BEAN_POLICY.resultMessageTimeoutMs + BEAN_POLICY.focusSettleMs + BEAN_POLICY.balanceStabilityMs < deadlineAt) {
        runEffect(recoverInitialPage())
        return
      }

      if (isAlreadySigned()) {
        if (currentBalance !== null) {
          void report('success', '页面显示今日京豆签到已完成，已刷新当前余额', null, currentBalance)
        } else {
          pageMarker = '页面显示今日已签到，正在读取当前京豆余额'
          waitOrTimeout()
        }
        return
      }

      const button = findCheckinButton()
      if (button) {
        if (currentBalance === null) {
          pageMarker = '已找到签到入口，正在读取签到前京豆余额'
          waitOrTimeout()
          return
        }
        pageMarker = button.closest(SIGN_ROOT_SELECTOR)
          ? '已找到京豆签到 SDK 图片按钮'
          : `已找到签到入口：${elementMarker(button).slice(0, 80)}`
        runEffect(performCheckinClick(currentBalance))
        return
      }

      waitOrTimeout()
    }

    const waitOrTimeout = () => {
      if (finalReadUntil !== null && now() >= finalReadUntil) reportTimeout()
      else scheduleInspection()
    }

    const inspect = () => {
      if (reporter.terminal || activity !== 'inspecting') return
      // Delayed callbacks can run after JD has painted the balance. Before
      // failing, take a fresh pair of readings, with just one stability window
      // of grace (never another full phase or a confirmation retry click).
      if (now() >= deadlineAt && finalReadUntil === null) finalReadUntil = now() + BEAN_POLICY.balanceStabilityMs
      try {
        inspectPage()
      } catch (error) {
        void report('failed', `签到页面检查异常：${error && error.message || error}`, null, lastBalance)
      }
    }

    const onDeadline = () => {
      if (reporter.terminal) return
      if (activity !== 'inspecting') reportTimeout()
      else inspect()
    }
    deadlineTimer = window.setTimeout(onDeadline, Math.max(0, deadlineAt - now()))
    if (pendingConfirmation) {
      // A navigation may leave JD's SDK waiting for a visible/focused page.
      // Re-establish task-window focus on this load, not only before the click.
      runEffect(focusTaskPage().then(inspect))
    } else inspect()
  }
  return { runBeanCheckin }
}
