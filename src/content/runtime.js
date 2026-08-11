function sendMessage(message) {
  return new Promise(resolve => {
    if (!chrome.runtime || !chrome.runtime.id) {
      resolve(null)
      return
    }

    try {
      chrome.runtime.sendMessage(message, response => {
        if (chrome.runtime.lastError) {
          resolve(null)
          return
        }
        resolve(response ?? null)
      })
    } catch (error) {
      if (!/Extension context invalidated/i.test(String(error && error.message || error))) {
        console.error('[京保保Lite] 消息发送失败', error)
      }
      resolve(null)
    }
  })
}

function delay(milliseconds) {
  return new Promise(resolve => window.setTimeout(resolve, milliseconds))
}

function normalizeText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

function compactText(value) {
  return normalizeText(value).replace(/\s/g, '')
}

function isVisible(element) {
  if (!element || !element.isConnected) return false
  const style = window.getComputedStyle(element)
  return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0
}

export { compactText, delay, isVisible, normalizeText, sendMessage }
