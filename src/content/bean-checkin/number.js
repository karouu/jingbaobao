export function parseBeanNumber(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null
  const match = String(value ?? '').replace(/[\s,]/g, '').match(/^(\d+)(?:个)?(?:京豆)?$/)
  const number = match ? Number(match[1]) : NaN
  return Number.isSafeInteger(number) ? number : null
}
