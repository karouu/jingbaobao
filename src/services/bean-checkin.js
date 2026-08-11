import { DateTime } from 'luxon'
import { publishMessages, saveMessage } from '../db'
import { getSetting, saveSetting } from '../utils'

const HISTORY_KEY = 'jjb_bean_balance_history'
const SUMMARY_KEY = 'jjb_checkin_bean'

function parseBalance(value) {
  if (value === null || typeof value === 'undefined' || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function getBalanceHistory() {
  const history = getSetting(HISTORY_KEY, {})
  return history && !Array.isArray(history) && typeof history === 'object' ? history : {}
}

function calculateAccumulatedBeanGains(history) {
  return Object.keys(history).sort().reduce((total, date) => {
    const currentDate = DateTime.fromISO(date)
    if (!currentDate.isValid) return total

    const currentBalance = parseBalance(history[date] && history[date].balance)
    const previousBalance = parseBalance(history[currentDate.minus({ days: 1 }).toISODate()]?.balance)
    if (currentBalance === null || previousBalance === null) return total
    return total + currentBalance - previousBalance
  }, 0)
}

function trimHistory(history, now) {
  const oldest = now.minus({ days: 90 }).startOf('day')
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

  const history = getBalanceHistory()
  const yesterdayBalance = parseBalance(history[yesterday]?.balance)

  if (status === 'success') {
    history[today] = { date: today, time: now.toISO(), balance }
    trimHistory(history, now)
    saveSetting(HISTORY_KEY, history)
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

    saveSetting(SUMMARY_KEY, {
      date: today,
      time: now.toISO(),
      value: value !== null ? `${value}京豆` : null,
      accumulatedValue: `${accumulatedValue}豆`,
      yesterdayBalance: yesterdayBalance !== null ? `${yesterdayBalance}京豆` : null,
      balance: `${balance}京豆`
    })
  }

  saveSetting('job11_lasttime', Date.now())
  const saved = await saveMessage(`checkin:bean:${today}`, {
    taskId: '11',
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
    timestamp: Date.now()
  })
  await publishMessages()

  if (status === 'failed' && typeof notifyFailure === 'function') {
    await notifyFailure({
      id: `bean-checkin_${today}`,
      title,
      message: content,
      incrementUnread: saved.created
    })
  }

  return { status, value, accumulatedValue, balance, content }
}

export { calculateAccumulatedBeanGains, recordBeanCheckin }
