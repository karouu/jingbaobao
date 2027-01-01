export const TASK_IDS = Object.freeze({ ORDERS: '1', BEAN: '11' })

export const URLS = Object.freeze({
  bean: 'https://bean.jd.com/myJingBean/list',
  protection: 'https://pcsitepp-fm.jd.com/rest/pricepro/priceapply',
  orders: 'https://order.jd.com/center/list.action',
  login: 'https://passport.jd.com/uc/login'
})

export const MESSAGE_POLICY = Object.freeze({ timeoutMs: 10000, taskTimeoutMs: 300000 })
export const BEAN_POLICY = Object.freeze({
  pageTimeoutMs: 60000,
  resultRetryDelays: Object.freeze([0, 500, 1000, 2000, 4000]),
  resultMessageTimeoutMs: 5000,
  confirmationKey: 'jbb-lite:bean-checkin-confirmation',
  initialReadKey: 'jbb-lite:bean-initial-read',
  initialReloadGraceMs: 15000,
  maxInitialReloads: 1,
  confirmationTtlMs: 180000,
  confirmationReloadGraceMs: 15000,
  maxConfirmationReloads: 1,
  maxClickAttempts: 3,
  clickRetryGraceAttempts: 5,
  focusSettleMs: 400,
  clickResponseTimeoutMs: 5000,
  clickResponsePollMs: 250,
  balanceStabilityMs: 1000,
  resultWaitMs: 180000,
  startupTimeoutMs: 60000,
  startupPollMs: 2000,
  resumeRetryDelays: Object.freeze([0, 500, 1500]),
  verifyDelayMinutes: 5,
  closeDelayMinutes: 6
})
export const ORDER_POLICY = Object.freeze({ verifyDelayMinutes: 3, closeDelayMinutes: 6, minimumPriceDifference: 0.1 })
export const TASK_START_RETRY_DELAYS = Object.freeze([0, 250, 500, 1000, 2000, 4000, 8000])
export const TASK_START_MESSAGE_TIMEOUT_MS = 2000
export const PRICE_LOOKUP_POLICY = Object.freeze({ maxFrames: 4, timeoutMs: 60000 })
export const RETENTION = Object.freeze({ ordersDays: 45, messagesDays: 30, balancesDays: 90 })

export const STATE_KEYS = Object.freeze({
  beanHistory: 'jjb_bean_balance_history',
  beanSummary: 'jjb_checkin_bean',
  beanReset: 'bean-history-reset-2026-09-22',
  orders: 'jjb_orders',
  messages: 'jjb_messages',
  prices: 'skuPriceList',
  login: 'jjb_login-state_pc',
  unread: 'unreadCount',
  taskPages: 'lite_task_pages'
})
