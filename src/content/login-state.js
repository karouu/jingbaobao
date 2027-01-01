import { compactText } from '../shared/text.js'
import { ACTIONS } from '../shared/protocol.js'

function detectLoginState({ window, document, sendMessage }) {
  if (window.top !== window) return

  const nickname = document.querySelector('#ttbar-login .nickname, .nickname')
  const logout = document.querySelector('#J_user .user_show .user_logout')
  if (compactText(nickname?.textContent) || logout) {
    sendMessage({
      action: ACTIONS.LOGIN_STATE,
      type: 'pc',
      state: 'alive',
      message: '京东网页检测到已登录账号'
    })
    return
  }

  const pageText = compactText(document.body?.innerText)
  if (/(请先登录|登录后查看)/.test(pageText)) {
    sendMessage({
      action: ACTIONS.LOGIN_STATE,
      type: 'pc',
      state: 'failed',
      message: '京东网页需要重新登录'
    })
  }
}

export { detectLoginState }
