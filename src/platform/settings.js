export function createSettings(storage) {
  function get(key, fallback = null) {
    const value = storage.getItem(key)
    if (value === null) return fallback
    try { return JSON.parse(value) } catch { return value }
  }
  function set(key, value) {
    storage.setItem(key, JSON.stringify(value))
    return value
  }
  const remove = key => storage.removeItem(key)
  function keys() {
    return Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(Boolean)
  }
  return { get, set, remove, keys }
}
