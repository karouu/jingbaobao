export function productFrameRule(extensionId) {
  return {
    id: 1001, priority: 1,
    action: { type: 'modifyHeaders', responseHeaders: [
      { header: 'x-frame-options', operation: 'remove' },
      { header: 'frame-options', operation: 'remove' },
      { header: 'content-security-policy', operation: 'remove' }
    ] },
    condition: {
      initiatorDomains: [extensionId], requestDomains: ['item.m.jd.com'],
      urlFilter: '|https://item.m.jd.com/product/', resourceTypes: ['sub_frame']
    }
  }
}

export function installNetworkRules(chrome) {
  // Preserve the existing product-frame capability but limit it to this
  // extension's own frames, not product embeds on arbitrary websites.
  return chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [1001], addRules: [productFrameRule(chrome.runtime.id)] })
}
