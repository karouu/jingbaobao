// Native dates keep the worker's alarm scheduler independent of UI/date libs.
export function nextOccurrence(hour, minute, time = Date.now()) {
  const now = new Date(time)
  const next = new Date(time)
  next.setHours(hour, minute, 0, 0)
  if (next <= now) next.setDate(next.getDate() + 1)
  return next.getTime()
}
