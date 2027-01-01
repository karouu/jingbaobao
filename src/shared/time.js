import { DateTime } from 'luxon'

export function sameLocalDay(left, right = Date.now()) {
  const time = Number(left)
  return Number.isFinite(time) && DateTime.fromMillis(time).hasSame(DateTime.fromMillis(right), 'day')
}

export function readableTime(dateTime, withSeconds = false) {
  if (!dateTime?.isValid) return '时间未知'
  const mode = withSeconds ? DateTime.TIME_24_WITH_SECONDS : DateTime.TIME_SIMPLE
  const date = dateTime.setLocale('zh-cn')
  if (DateTime.local().hasSame(dateTime, 'day')) return `今天 ${date.toLocaleString(mode)}`
  if (DateTime.local().hasSame(dateTime.plus({ days: 1 }), 'day')) return `昨天 ${date.toLocaleString(mode)}`
  return date.toFormat('f')
}
