import { compactText, isVisible, sendMessage } from './runtime'

const TASK_ID = '11'
const SIGN_ROOT_SELECTOR = '#mybean-sign, #bean-sign-component, .mybean-card'

function parseBeanNumber(value) {
  if (typeof value === 'number' && value >= 0) return value
  const match = String(value || '').replace(/,/g, '').match(/[0-9]+/)
  return match ? Number(match[0]) : null
}

function queryVisible(selector, root = document) {
  return Array.from(root.querySelectorAll(selector)).filter(isVisible)
}

function getDomBeanBalance() {
  const preciseSelectors = [
    '.my-card-bean-num',
    '.my-card-bean-num-container .num',
    '.my-card-bean-num-container [class*="num"]',
    '[class*="my-card-bean-num"]'
  ]
  for (const selector of preciseSelectors) {
    for (const element of queryVisible(selector)) {
      const balance = parseBeanNumber(element.textContent)
      if (balance !== null) return balance
    }
  }

  const patterns = [
    /(?:京豆余额|当前京豆|可用京豆|京豆总数|京豆数量|我的京豆|余额)(?:为|:|：)?([0-9,]+)/,
    /(?:余额|当前|可用)(?:[^0-9]{0,12})([0-9,]+)(?:个)?京豆/,
    /([0-9,]+)(?:个)?京豆(?:余额|可用)?/
  ]
  const selector = [
    '[class*="balance"]', '[class*="Balance"]', '[class*="bean"]',
    '[class*="Bean"]', '[class*="amount"]', '[class*="Amount"]',
    '[class*="num"]', '[class*="Num"]', '[class*="count"]', '[class*="Count"]'
  ].join(',')

  for (const element of queryVisible(selector)) {
    const marker = compactText([
      element.textContent,
      element.className,
      element.id
    ].filter(Boolean).join(' '))
    if (!marker || marker.length > 160 || !/(京豆|余额|当前|可用|bean)/i.test(marker)) continue
    for (const pattern of patterns) {
      const match = marker.match(pattern)
      const balance = match ? parseBeanNumber(match[1]) : null
      if (balance !== null) return balance
    }
  }
  return null
}

function getStoredBeanBalance() {
  for (const storage of [window.sessionStorage, window.localStorage]) {
    for (const key of ['overview', 'beanOverview', 'myBeanOverview']) {
      try {
        const raw = storage.getItem(key)
        if (!raw) continue
        const data = JSON.parse(raw)
        const balance = parseBeanNumber(data.balanceStr || data.balance || data.beanBalance || data.jdBean)
        if (balance !== null) return balance
      } catch (error) {
        // A JD-owned storage value may not be JSON; continue to the next source.
      }
    }
  }
  return null
}

function getBeanBalance() {
  return getDomBeanBalance() ?? getStoredBeanBalance()
}

function getSignRoot() {
  return queryVisible(SIGN_ROOT_SELECTOR)[0] || null
}

function isAlreadySigned() {
  const root = getSignRoot()
  if (!root) return false

  const current = queryVisible('.node.current', root)[0]
  if (current) {
    const currentClass = String(current.className || '')
    if (/(no-sign|nosign|un-sign|unsigned|continuity-no-sign)/i.test(currentClass)) return false
    if (/(continuity-sign|has-sign|already-sign|sign-in|signed|finish|complete|done|success)/i.test(currentClass)) return true
  }

  // JD's current SDK marks today's completed node as `prev sign-in` and moves
  // the `current` marker to a node whose label is “明天”.
  const completed = queryVisible('.node.sign-in, .node.signed, .node.has-sign, .node.continuity-sign', root)[0]
  if (completed && completed.classList.contains('prev') && /^(明天|tomorrow)$/i.test(compactText(current?.textContent))) {
    return true
  }

  return /(今日已签到|已签到|已领取|明天再来)/.test(compactText(root.textContent))
}

function elementMarker(element) {
  return compactText([
    element.textContent,
    element.getAttribute('aria-label'),
    element.title,
    element.className,
    element.id,
    element.getAttribute('href'),
    element.getAttribute('onclick'),
    element.getAttribute('clstag'),
    element.getAttribute('data-click'),
    element.getAttribute('data-event')
  ].filter(Boolean).join(' '))
}

function isDisabledEntry(element, marker) {
  return element.matches(':disabled, [disabled], .disabled, .disable, .disable-apply') ||
    /(已签到|已领取|明天再来|签到记录|签到日历|签到明细|规则|攻略|任务|去完成)/.test(marker)
}

function findCheckinButton() {
  const root = getSignRoot()
  if (root && /(签到领?京豆|今天|明天|后天|连签|京豆)/.test(compactText(root.textContent))) {
    const sdkButton = queryVisible('#bean-sign-component .btn, .btn', root)
      .find(element => !element.matches(':disabled, [disabled], .disabled, .disable'))
    if (sdkButton) return sdkButton
  }

  const candidates = queryVisible([
    'a', 'button', '[role="button"]', '[tabindex]', '[class*="sign"]',
    '[class*="Sign"]', '[class*="check"]', '[class*="Check"]',
    '[class*="qiandao"]', '[class*="bean"]', 'div', 'span'
  ].join(',')).filter(element => {
    const marker = elementMarker(element)
    if (!marker || marker.length > 600 || isDisabledEntry(element, marker)) return false
    return /(签到领?京豆|领京豆|领取京豆|立即签到|马上签到|去签到|点此签到|每日签到|打卡领|签到有礼)/.test(marker) ||
      (/(sign|signin|checkin|qiandao|qd|bean)/i.test(marker) && /(京豆|签到|领|receive|award|bean)/i.test(marker))
  })

  const score = element => {
    const marker = elementMarker(element)
    let value = 0
    if (/(签到领?京豆|领取京豆|领京豆)/.test(marker)) value += 5
    if (/(立即签到|马上签到|去签到|点此签到|每日签到)/.test(marker)) value += 4
    if (/(button|btn|sign|checkin|qiandao|qd)/i.test(marker)) value += 2
    if (/^(A|BUTTON)$/i.test(element.tagName)) value += 2
    if (marker.length < 120) value += 1
    return value
  }
  return candidates.sort((left, right) => score(right) - score(left))[0] || null
}

function clickCheckinButton(element) {
  try {
    element.scrollIntoView({ block: 'center', inline: 'center' })
  } catch (error) {
    // Scrolling is optional.
  }

  const options = { bubbles: true, cancelable: true, view: window }
  for (const eventType of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
    const EventType = eventType.startsWith('pointer') && window.PointerEvent
      ? window.PointerEvent
      : window.MouseEvent
    element.dispatchEvent(new EventType(eventType, options))
  }
  element.click()
}

function runBeanCheckin(task) {
  if (!task || String(task.id) !== TASK_ID || window.top !== window) return

  sendMessage({ action: 'runStatus', taskId: TASK_ID })
  let finished = false
  let attempts = 0
  let clicked = false
  let pageMarker = ''
  let initialBalance = null

  const report = (status, content, value = null, balance = null) => {
    if (finished) return
    finished = true
    sendMessage({
      action: 'beanCheckinPageResult',
      taskId: TASK_ID,
      payload: { status, content, value, balance }
    })
  }

  const reportSuccess = (content, value, waitForValue) => {
    const expectedBalance = initialBalance !== null && value ? initialBalance + value : null
    let balanceAttempts = 0
    const waitForBalance = () => {
      if (finished) return
      balanceAttempts += 1
      const balance = getBeanBalance()
      const inferredValue = !value && initialBalance !== null && balance !== null && balance > initialBalance
        ? balance - initialBalance
        : value
      const ready = expectedBalance !== null
        ? balance !== null && balance >= expectedBalance
        : Boolean(inferredValue) || (!waitForValue && isAlreadySigned()) || balanceAttempts >= 6
      if (ready) {
        report('success', content || '今日京豆签到已完成', inferredValue, balance)
      } else {
        window.setTimeout(waitForBalance, 1000)
      }
    }
    waitForBalance()
  }

  const inspect = () => {
    if (finished) return
    attempts += 1
    const pageText = compactText(document.body?.innerText)
    if (initialBalance === null) initialBalance = getBeanBalance()
    if (/我的京豆/.test(pageText)) pageMarker = '我的京豆页面已加载'
    if (/(签到|京豆)/.test(pageText)) pageMarker = '页面包含签到/京豆模块'

    const reward = pageText.match(/签到成功[^+]{0,100}\+([0-9]+)/)
    if (/(签到成功|领取成功)/.test(pageText)) {
      reportSuccess('今日京豆签到已完成', reward ? Number(reward[1]) : null, clicked)
      return
    }

    if (isAlreadySigned()) {
      if (clicked) reportSuccess('今日京豆签到已完成', null, true)
      else report('success', '今日京豆签到已完成', null, getBeanBalance())
      return
    }

    if (/(请先登录|登录后查看|账号登录)/.test(pageText)) {
      report('failed', '我的京豆页面未登录，请登录京东后重新运行任务')
      return
    }

    const button = findCheckinButton()
    if (button && !clicked) {
      clicked = true
      pageMarker = button.closest(SIGN_ROOT_SELECTOR)
        ? '已找到京豆签到 SDK 图片按钮'
        : `已找到签到入口：${elementMarker(button).slice(0, 80)}`
      clickCheckinButton(button)
    }

    if (attempts >= 75) {
      report('failed', clicked
        ? `已点击京豆签到入口，但页面未返回签到结果，请稍后重试。${pageMarker}`
        : `我的京豆页面未找到可点击签到入口，请确认页面已登录。${pageMarker || '页面未出现京豆签到模块'}`)
      return
    }
    window.setTimeout(inspect, 1000)
  }

  inspect()
}

export { runBeanCheckin }
