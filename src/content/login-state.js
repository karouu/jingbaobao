import { compactText, sendMessage } from './runtime'

function detectLoginState() {
  if (window.top !== window) return

  const nickname = document.querySelector('#ttbar-login .nickname, .nickname')
  const logout = document.querySelector('#J_user .user_show .user_logout')
  if (compactText(nickname?.textContent) || logout) {
    sendMessage({
      action: 'saveLoginState',
      type: 'pc',
      state: 'alive',
      message: '京东网页检测到已登录账号'
    })
    return
  }

  const pageText = compactText(document.body?.innerText)
  if (/(请先登录|登录后查看)/.test(pageText)) {
    sendMessage({
      action: 'saveLoginState',
      type: 'pc',
      state: 'failed',
      message: '京东网页需要重新登录'
    })
  }
}

export { detectLoginState }
