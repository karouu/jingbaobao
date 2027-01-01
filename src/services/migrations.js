// Keep existing one-time guards and exact legacy keys. This refactor does not
// change the database schema, reset bean history again, or discard orders.
export function cleanupLegacyState(settings) {
  if (settings.get('lite-architecture-cleanup-v1', false)) return
  const exact = new Set([
    'account', 'autoLoginQuota', 'is_plus', 'jjb_plus', 'jobStack',
    'lastOpenPopupAt', 'mute_night', 'prompt_only', 'refund_type',
    'task-parameters', 'taskFrequency', 'taskSettings'
  ])
  const tasks = '(2|5|14|15|16|22|23|32)'
  for (const key of settings.keys()) {
    if (exact.has(key) || new RegExp(`^job${tasks}(_|$)`).test(key) ||
      new RegExp(`^task-(?:usage|started-at|attempted-at):${tasks}$`).test(key) ||
      /^temporary:task-messages:/.test(key) || /^last_apply_price(?!:)/.test(key) ||
      /^jjb_checkin_(?!bean$)/.test(key)) settings.remove(key)
  }
  settings.set('lite-architecture-cleanup-v1', true)
}
