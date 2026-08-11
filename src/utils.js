import { DateTime } from 'luxon'

function getSetting(key, fallback = null) {
  const storedValue = localStorage.getItem(key)
  if (storedValue === null) return fallback
  try {
    return JSON.parse(storedValue)
  } catch (error) {
    return storedValue
  }
}

function saveSetting(key, value) {
  localStorage.setItem(key, JSON.stringify(value))
  return value
}

function readableTime(dateTime, withSeconds = false) {
  if (!dateTime || !dateTime.isValid) return '时间未知'
  const mode = withSeconds ? DateTime.TIME_24_WITH_SECONDS : DateTime.TIME_SIMPLE
  if (DateTime.local().hasSame(dateTime, 'day')) {
    return '今天 ' + dateTime.setLocale('zh-cn').toLocaleString(mode)
  }
  if (DateTime.local().hasSame(dateTime.plus({ days: 1 }), 'day')) {
    return '昨天 ' + dateTime.setLocale('zh-cn').toLocaleString(mode)
  }
  return dateTime.setLocale('zh-cn').toFormat('f')
}

export {
  getSetting,
  saveSetting,
  readableTime
}
