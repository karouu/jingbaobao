import { DateTime as DefaultDateTime } from 'luxon'
import { calculateAccumulatedBeanGains, parseBalance } from '../domain/beans.js'
import { RETENTION, STATE_KEYS } from '../shared/policy.js'

export { calculateAccumulatedBeanGains } from '../domain/beans.js'

export function createBeanCheckinService({ settings, messages, publishMessages, DateTime = DefaultDateTime, now: timestamp = Date.now, logger = console }) {
  const { get: getSetting, set: saveSetting } = settings
  const { clearBeanMessages, saveMessage } = messages
  const HISTORY_KEY = STATE_KEYS.beanHistory
  const SUMMARY_KEY = STATE_KEYS.beanSummary
  const RESET_KEY = STATE_KEYS.beanReset

  async function resetBeanHistoryOnce() {
    if (getSetting(RESET_KEY, false)) return
    const today = DateTime.local().toISODate()
    // Keep only an actual current-day snapshot; an older balance is not a
    // valid baseline and must never be interpreted as zero beans.
    const snapshot = getBalanceHistory()[today]
    const balance = parseBalance(snapshot?.balance)
    await clearBeanMessages()
    saveSetting(HISTORY_KEY, {})
    settings.remove(SUMMARY_KEY)
    saveSetting('jjb_messages', [])
    saveSetting('unreadCount', 0)
    if (balance !== null) {
      await recordBeanCheckin({ status: 'success', balance })
    }
    // Written last so an interrupted cleanup is retried before new results.
    saveSetting(RESET_KEY, { startDate: today, resetAt: timestamp() })
  }

  function getBalanceHistory() {
    const history = getSetting(HISTORY_KEY, {})
    return history && !Array.isArray(history) && typeof history === 'object' ? history : {}
  }

  function trimHistory(history, now) {
    const oldest = now.minus({ days: RETENTION.balancesDays }).startOf('day')
    Object.keys(history).forEach(date => {
      const parsed = DateTime.fromISO(date)
      if (parsed.isValid && parsed < oldest) delete history[date]
    })
  }

  async function recordBeanCheckin(payload, notifyFailure) {
    const now = DateTime.local()
    const today = now.toISODate()
    const yesterday = now.minus({ days: 1 }).toISODate()
    const balance = parseBalance(payload && payload.balance)
    const status = payload && payload.status === 'success' && balance !== null
      ? 'success'
      : 'failed'

    const history = { ...getBalanceHistory() }
    const yesterdayBalance = parseBalance(history[yesterday]?.balance)

    if (status === 'success') {
      history[today] = { date: today, time: now.toISO(), balance }
      trimHistory(history, now)
    }

    const value = yesterdayBalance !== null && balance !== null
      ? balance - yesterdayBalance
      : null
    const accumulatedValue = calculateAccumulatedBeanGains(history)

    let title = '每日京豆签到未完成'
    let content = payload && payload.content || '我的京豆页面未返回签到结果'
    if (payload && payload.status === 'success' && balance === null) {
      content = '签到已完成，但未读取到当前京豆余额，请稍后手动刷新'
    }

    if (status === 'success') {
      title = `${now.toFormat('MM.dd')}签到${value ?? '--'}京豆-已累计获取${accumulatedValue}京豆，当前京豆总计${balance}`
      content = [
        yesterdayBalance !== null ? `昨日余额${yesterdayBalance}京豆` : '昨日余额未记录',
        `今日余额${balance}京豆`,
        value !== null ? `今日获取京豆${value}` : '今日获取京豆暂无法计算'
      ].join('，')
    }

    const saved = await saveMessage(`checkin:bean:${today}`, {
      taskId: '11',
      runToken: payload?.runToken ?? null,
      type: 'checkin_notice',
      batch: 'bean',
      reward: status === 'success' ? 'bean' : null,
      unit: '京豆',
      value,
      accumulatedValue,
      yesterdayBalance,
      balance,
      date: today,
      status,
      title,
      content,
      timestamp: timestamp()
    })
    // Never publish a balance for a transaction that failed to commit.
    if (status === 'success') {
      saveSetting(HISTORY_KEY, history)
      saveSetting(SUMMARY_KEY, {
        date: today,
        time: now.toISO(),
        value: value !== null ? `${value}京豆` : null,
        accumulatedValue: `${accumulatedValue}豆`,
        yesterdayBalance: yesterdayBalance !== null ? `${yesterdayBalance}京豆` : null,
        balance: `${balance}京豆`
      })
    }
    saveSetting('job11_lasttime', timestamp())
    // The transaction is durable. A slow/rejected history refresh must not
    // hold back the run ledger, worker acknowledgement or task-window close.
    Promise.resolve().then(publishMessages).catch(error => {
      logger.error('[京保保Lite] 签到列表刷新失败', error)
    })
    if (status === 'failed' && typeof notifyFailure === 'function') {
      Promise.resolve().then(() => notifyFailure({
        id: `bean-checkin_${today}`, title, message: content, incrementUnread: saved.created
      })).catch(error => {
        logger.error('[京保保Lite] 签到失败通知发送失败', error)
      })
    }

    return { status, value, accumulatedValue, balance, content }
  }

  return { recordBeanCheckin, resetBeanHistoryOnce }
}
