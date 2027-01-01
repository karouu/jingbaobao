import { TASK_IDS, URLS } from './shared/policy.js'

const TASK_DEFINITIONS = [
  {
    id: TASK_IDS.ORDERS,
    key: 'orders',
    title: '最近订单与价保',
    url: URLS.protection,
    schedule: { hour: 10, minute: 0 },
    matches: [
      { host: 'pcsitepp-fm.jd.com' },
      { host: 'msitepp-fm.jd.com' }
    ]
  },
  {
    id: TASK_IDS.BEAN,
    key: 'bean',
    title: '每日京豆签到',
    url: URLS.bean,
    schedule: { hour: 9, minute: 0 },
    matches: [
      { host: 'bean.jd.com', pathname: '/myJingBean/list' }
    ]
  }
]

function getTask(taskId) {
  const definition = TASK_DEFINITIONS.find(task => task.id === String(taskId))
  if (!definition) {
    return {
      id: taskId == null ? null : String(taskId),
      unavailable: true,
      title: '未知任务'
    }
  }

  return { ...definition }
}

function getTasks() {
  return TASK_DEFINITIONS.map(task => getTask(task.id))
}

function isBeanPageUrl(url) {
  try {
    const page = new URL(url)
    const target = new URL(URLS.bean)
    return page.origin === target.origin && (page.pathname === target.pathname || page.pathname === `${target.pathname}/`)
  } catch { return false }
}

function getTasksForLocation(location) {
  if (!location || !location.host) return []
  return getTasks().filter(task => task.matches.some(match => (
    match.host === location.host &&
    (!match.pathname || location.pathname === match.pathname || location.pathname === `${match.pathname}/`)
  )))
}

export {
  TASK_DEFINITIONS,
  getTask,
  getTasks,
  isBeanPageUrl,
  getTasksForLocation
}
