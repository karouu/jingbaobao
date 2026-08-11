const TASK_DEFINITIONS = [
  {
    id: '1',
    key: 'orders',
    title: '最近订单与价保',
    url: 'https://pcsitepp-fm.jd.com/rest/pricepro/priceapply',
    schedule: { hour: 10, minute: 0 },
    matches: [
      { host: 'pcsitepp-fm.jd.com' },
      { host: 'msitepp-fm.jd.com' }
    ]
  },
  {
    id: '11',
    key: 'bean',
    title: '每日京豆签到',
    url: 'https://bean.jd.com/myJingBean/list',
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

  const lastRunAt = Number(localStorage.getItem(`job${definition.id}_lasttime`))
  return {
    ...definition,
    lastRunAt: Number.isFinite(lastRunAt) && lastRunAt > 0 ? lastRunAt : null
  }
}

function getTasks() {
  return TASK_DEFINITIONS.map(task => getTask(task.id))
}

function getTasksForLocation(location) {
  if (!location || !location.host) return []
  return getTasks().filter(task => task.matches.some(match => (
    match.host === location.host &&
    (!match.pathname || String(location.pathname || '').startsWith(match.pathname))
  )))
}

export {
  TASK_DEFINITIONS,
  getTask,
  getTasks,
  getTasksForLocation
}
