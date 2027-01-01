import { compactText } from '../../shared/text.js'
import { parseBeanNumber } from './number.js'

export const SIGN_ROOT_SELECTOR = '#mybean-sign, #bean-sign-component, .mybean-card'

export function createBeanPage({ window, document }) {
  function queryAvailable(selector, root = document) {
    return Array.from(root.querySelectorAll(selector)).filter(element => {
      if (!element || !element.isConnected) return false
      for (let node = element; node; node = node.parentElement) {
        const style = window.getComputedStyle(node)
        if (style.display === 'none' || /^(hidden|collapse)$/.test(style.visibility)) return false
      }
      return true
    })
  }

  function getDomBeanBalance() {
    const preciseSelectors = [
      '.my-card-bean-num',
      '[class*="my-card-bean-num"]'
    ]
    for (const selector of preciseSelectors) {
      for (const element of queryAvailable(selector)) {
        if (element.closest('.my-card-bean-num-container, #mybean-sign, #bean-sign-component')) continue
        // The similarly named `my-card-bean-num-container` is JD's cash
        // equivalent (for example “可抵 ¥5.70”), not the bean count.
        const text = String(element.textContent || '').replace(/[\s,]/g, '')
        const parsed = /^[0-9]+$/.test(text) ? Number(text) : NaN
        const balance = Number.isSafeInteger(parsed) ? parsed : null
        if (balance !== null) return balance
      }
    }

    const patterns = [
      /(?:京豆余额|当前京豆|可用京豆|京豆总数|京豆数量|我的京豆)(?:为|:|：)?([0-9,]+)(?![0-9,.])/,
      /(?:余额|当前|可用)(?:[^0-9]{0,12})([0-9,]+)(?:个)?京豆/,
      /(?:^|[^0-9.,])([0-9,]+)(?:个)?京豆(?:余额|可用)/
    ]
    const selector = [
      '[class*="balance"]', '[class*="Balance"]', '[class*="bean"]',
      '[class*="Bean"]', '[class*="amount"]', '[class*="Amount"]',
      '[class*="num"]', '[class*="Num"]', '[class*="count"]', '[class*="Count"]'
    ].join(',')

    for (const element of queryAvailable(selector)) {
      // Sign-in reward nodes also contain numbers followed by “京豆”; those
      // numbers are not the account balance and must not become the baseline.
      if (element.closest('.my-card-bean-num-container, #mybean-sign, #bean-sign-component')) continue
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

  function getBeanBalance() {
    // Cash text can lag behind the bean count after sign-in. It is neither a
    // balance source nor a reason to reject the authoritative integer count.
    // JD caches carry no verifiable load/run identity. Reusing them after a
    // reload defeats the two-page comparison and can invent a zero baseline.
    return getDomBeanBalance()
  }

  function getSignRoot() {
    return queryAvailable(SIGN_ROOT_SELECTOR)[0] || null
  }

  function isAlreadySigned() {
    const root = getSignRoot()
    if (!root) return false

    const current = queryAvailable('.node.current', root)[0]
    if (current) {
      const currentClass = String(current.className || '')
      if (/(no-sign|nosign|un-sign|unsigned|continuity-no-sign)/i.test(currentClass)) return false
      if (/(continuity-sign|has-sign|already-sign|sign-in|signed|finish|complete|done|success)/i.test(currentClass)) return true
    }

    // JD's current SDK marks today's completed node as `prev sign-in` and moves
    // the `current` marker to a node whose label is “明天”.
    const completed = queryAvailable('.node.sign-in, .node.signed, .node.has-sign, .node.continuity-sign', root)[0]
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
      const sdkButton = queryAvailable('#bean-sign-component .btn, .btn', root)
        .find(element => !element.matches(':disabled, [disabled], .disabled, .disable'))
      if (sdkButton) return sdkButton
    }

    const candidates = queryAvailable([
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
  return { getBeanBalance, isAlreadySigned, findCheckinButton, clickCheckinButton, elementMarker }
}
