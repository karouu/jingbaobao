import { DateTime } from 'luxon'
import { isBeanMessage } from '../domain/beans.js'
import { uniqueGoods } from '../domain/orders.js'
import { STATE_KEYS, TASK_IDS, URLS } from '../shared/policy.js'
import { getTask } from '../tasks.js'
import { readableTime } from '../shared/time.js'

export function normalizeOrders(orders) {
  return (Array.isArray(orders) ? orders : []).filter(Boolean).map(order => ({
    ...order, displayTime: order.timestamp ? readableTime(DateTime.fromMillis(Number(order.timestamp))) : '时间未知',
    goods: uniqueGoods(order.goods).filter(good => Number(good.order_price) > 0)
  })).filter(order => order.goods.length)
}
export function normalizeMessages(messages) {
  return (Array.isArray(messages) ? messages : []).filter(isBeanMessage)
    .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
    .map(message => ({ ...message, displayTime: message.timestamp ? readableTime(DateTime.fromMillis(Number(message.timestamp))) : '时间未知' }))
}
export function formatBeanValue(value) {
  if (value === null || value === undefined || value === '') return '--'
  return String(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)?.[0] || '--'
}
export function recordDate(message) {
  const value = message?.date || String(message?.id || '').match(/(\d{4}-\d{2}-\d{2})$/)?.[1]
  if (value) {
    const date = DateTime.fromISO(String(value))
    if (date.isValid) return date.toFormat('MM.dd')
  }
  const timestamp = Number(message?.timestamp)
  return Number.isFinite(timestamp) ? DateTime.fromMillis(timestamp).toFormat('MM.dd') : '--.--'
}
export const recordPrefix = message => `${recordDate(message)}签到${formatBeanValue(message.value)}京豆-已累计获取${formatBeanValue(message.accumulatedValue)}京豆，`
export const recordBalance = message => `当前京豆总计${formatBeanValue(message.balance)}`
export function currentPrice(good, prices) {
  const value = Number(good?.sku ? prices?.[good.sku]?.price : null)
  return Number.isFinite(value) && value > 0 ? value : null
}
export function priceDifference(good, prices) {
  const current = currentPrice(good, prices)
  const paid = Number(good?.order_price)
  return current === null || !Number.isFinite(paid) || paid <= current ? 0 : Number((paid - current).toFixed(2))
}
export function formatMoney(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number.toFixed(2).replace(/\.00$/, '') : '--'
}
export const productUrl = good => good?.sku ? `https://item.jd.com/${good.sku}.html` : URLS.orders
export function normalizeImageUrl(url) {
  if (!url) return ''
  if (/^(https?:|data:|chrome-extension:)/.test(url)) return url
  return url.startsWith('//') ? `https:${url}` : `https://${url}`
}
export function scheduleLabel(taskId) {
  const { hour, minute } = getTask(taskId).schedule
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}
export function createPopupViewModel(state, { now = DateTime.local } = {}) {
  function nextScheduleText(taskId) {
    const current = now()
    const schedule = getTask(taskId).schedule
    let next = current.set({ ...schedule, second: 0, millisecond: 0 })
    if (next <= current) next = next.plus({ days: 1 })
    return `下次执行：${next.hasSame(current, 'day') ? '今天' : '明天'} ${next.toFormat('HH:mm')}`
  }
  return {
    get loginClass() { return state.loginState?.pc?.state === 'alive' ? 'alive' : 'warning' },
    get loginLabel() { return this.loginClass === 'alive' ? '京东已登录' : '登录京东' },
    get beanCompletedToday() {
      const date = DateTime.fromISO(String(state.beanRecord?.date || ''))
      return date.isValid && now().hasSame(date, 'day')
    },
    get currentBeanBalance() { return formatBeanValue(state.beanRecord?.balance) },
    get beanStatusLabel() { return this.beanCompletedToday ? '今日已签到' : '等待今日签到' },
    get beanStatusDetail() {
      return this.beanCompletedToday
        ? `今日获取 ${state.beanRecord.value || '待次日计算'} · 累计 ${state.beanRecord.accumulatedValue || '0豆'}`
        : nextScheduleText(TASK_IDS.BEAN)
    },
    get orderRanToday() {
      return state.orderResult?.status !== 'failed' && Boolean(state.orderLastRunAt) && now().hasSame(DateTime.fromMillis(Number(state.orderLastRunAt)), 'day')
    },
    get orderStatusLabel() { return state.orderResult?.status === 'failed' ? '刷新未完成' : this.orderRanToday ? '今日已刷新' : '等待今日刷新' },
    get orderStatusDetail() {
      if (state.orderResult?.status === 'failed') return state.orderResult.message || '请检查京东登录状态'
      return this.orderRanToday ? `${readableTime(DateTime.fromMillis(Number(state.orderLastRunAt)))} · ${state.orders.length} 个订单`
        : nextScheduleText(TASK_IDS.ORDERS)
    }
  }
}

export function readPopupState(settings) {
  const pc = settings.get(STATE_KEYS.login, { state: 'unknown' })
  return {
    beanRecord: settings.get(STATE_KEYS.beanSummary), orderLastRunAt: settings.get('job1_lasttime'),
    orderResult: settings.get('task-result-state:1'),
    skuPriceList: settings.get(STATE_KEYS.prices, {}) || {}, loginState: { pc: pc || { state: 'unknown' } }
  }
}
