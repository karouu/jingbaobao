export function normalizeText(value) { return String(value || '').replace(/\s+/g, ' ').trim() }
export function compactText(value) { return normalizeText(value).replace(/\s/g, '') }
