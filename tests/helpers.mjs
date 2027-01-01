import assert from 'node:assert/strict'

export function createClock() {
  let now = Date.UTC(2026, 9, 11, 1)
  let nextId = 0
  const timers = new Map()
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])) }
    static now() { return now }
  }
  const flush = async () => { for (let index = 0; index < 100; index += 1) await Promise.resolve() }
  return {
    Date: ClockDate,
    get now() { return now },
    flush,
    setTimeout(callback, delay = 0) {
      const id = ++nextId
      timers.set(id, { callback, at: now + Math.max(0, Number(delay)) })
      return id
    },
    clearTimeout(id) { timers.delete(id) },
    // Model a suspended page: wall time advances without running its callbacks.
    suspend(milliseconds) { now += milliseconds },
    async advance(milliseconds) {
      const end = now + milliseconds
      await flush()
      let iterations = 0
      while (true) {
        const next = [...timers].sort((left, right) => left[1].at - right[1].at)[0]
        if (!next || next[1].at > end) break
        assert.ok(++iterations < 10000, 'task must not spin indefinitely')
        now = Math.max(now, next[1].at)
        timers.delete(next[0])
        next[1].callback()
        await flush()
      }
      now = end
      await flush()
    }
  }
}

export function createStorage(values = {}) {
  const data = new Map(Object.entries(values))
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    get length() { return data.size },
    key: index => [...data.keys()][index] ?? null
  }
}

export function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

export function createFakeDatabase() {
  const clone = value => value === undefined ? undefined : structuredClone(value)
  function table(name) {
    const data = new Map()
    return {
      name, data,
      async get(id) { await Promise.resolve(); return clone(data.get(id)) },
      async put(value) { data.set(value.id, clone(value)) },
      async delete(id) { data.delete(id) },
      where(field) { return { above(minimum) { return {
        reverse() { return this },
        async sortBy() { return [...data.values()].filter(row => row[field] > minimum).sort((a, b) => b[field] - a[field]).map(clone) }
      } } } },
      filter(predicate) { return { async delete() { for (const [id, value] of data) if (predicate(value)) data.delete(id) } } }
    }
  }
  let queue = Promise.resolve()
  const transactions = []
  return {
    orders: table('orders'), messages: table('messages'), transactions,
    transaction(mode, store, operation) {
      transactions.push({ mode, store: store.name })
      const work = queue.then(operation)
      queue = work.catch(() => undefined)
      return work
    }
  }
}
