// Existing wire names and persisted keys stay compatible with installed Lite.
export const ACTIONS = Object.freeze({
  BEAN_RESULT: 'beanCheckinPageResult', CLEAR_UNREAD: 'clearUnread', DELETE_MESSAGE: 'deleteMessage',
  FIND_GOOD: 'findGood', FIND_ORDER: 'findOrder', GET_MESSAGES: 'getMessages', GET_ORDERS: 'getOrders',
  PAGE_SETTINGS: 'getPageSetting', GET_PRODUCT_PRICE: 'getProductPrice', OPEN_LOGIN: 'openLogin',
  PROTECTION_NOTICE: 'priceProtectionNotice', PROTECTION_RESULT: 'priceProtectionRunResult',
  PRODUCT_PRICE: 'productPrice', PUBLISH_ORDERS: 'publishOrders', RUN_STATUS: 'runStatus',
  RUN_TASK: 'runTask', LOGIN_STATE: 'saveLoginState',
  GET_APPLICATION: 'getPriceApplication', RECORD_APPLICATION: 'recordPriceApplication'
})
export const EVENTS = Object.freeze({ ORDERS: 'orders_updated', MESSAGES: 'messages_updated', LOGIN: 'loginState_updated' })
export const WORKER_REQUESTS = Object.freeze({
  OPEN_TASK: 'OPEN_TASK', FOCUS_BEAN: 'FOCUS_BEAN_TASK', OPEN_TAB: 'OPEN_TAB',
  SEND_TAB_MESSAGE: 'SEND_TAB_MESSAGE', NOTIFY: 'NOTIFY', SET_UNREAD: 'SET_UNREAD'
})
export const INTERNAL = Object.freeze({
  RUN_TASK: 'RUN_TASK', VERIFY_TASK: 'VERIFY_TASK', GET_RESULT: 'GET_TASK_RESULT',
  REGISTER_PAGE: 'REGISTER_TASK_PAGE', GET_PAGE: 'GET_TASK_PAGE', REMOVE_PAGE: 'REMOVE_TASK_PAGE', CLEAR_OLD_PAGES: 'CLEAR_OLD_TASK_PAGES'
})
export const OFFSCREEN_ACTIONS = new Set(Object.values(ACTIONS))

export function errorResponse(error) {
  return { error: error?.message || String(error), taskStarted: Boolean(error?.taskStarted) }
}

export function priceApplicationKey(applyId) {
  if (typeof applyId !== 'string' || !/^\w[\w-]{0,159}$/.test(applyId)) throw new Error('无效的价保申请 ID')
  return `last_apply_price:${applyId}`
}
