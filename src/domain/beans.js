import { DateTime } from 'luxon'

export function isBeanMessage(message) {
  return Boolean(message) && (String(message.taskId) === '11' || message.batch === 'bean' ||
    String(message.id || '').startsWith('checkin:bean:'))
}

export function sameBeanRecord(row, expected) {
  return Boolean(row && expected) && row.id === expected.id && row.timestamp === expected.timestamp &&
    (row.runToken ?? null) === (expected.runToken ?? null)
}

export function parseBalance(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value.trim()))) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

export function calculateAccumulatedBeanGains(history) {
  return Object.keys(history).sort().reduce((total, date) => {
    const currentDate = DateTime.fromISO(date)
    if (!currentDate.isValid) return total
    const current = parseBalance(history[date]?.balance)
    const previous = parseBalance(history[currentDate.minus({ days: 1 }).toISODate()]?.balance)
    return current === null || previous === null ? total : total + current - previous
  }, 0)
}
