// Initial reads are a fallback. A live publication or a completed mutation
// supersedes them, even if its corresponding runtime broadcast gets lost.
export function createSnapshotChannel({ apply, onError }) {
  let revision = 0
  let closed = false

  function publish(rows) {
    if (closed) return
    revision += 1
    apply(rows)
  }

  async function initialize(read) {
    const initial = revision
    try {
      const rows = await read()
      if (!closed && revision === initial) apply(rows)
    } catch (error) {
      if (!closed && revision === initial) onError(error)
    }
  }

  // Capture before a request. Its returned list or cache is safe to use only
  // when no newer publication has reached this popup in the meantime.
  function capture() {
    const issued = revision
    return rows => {
      if (closed || revision !== issued) return false
      publish(rows)
      return true
    }
  }

  return { initialize, publish, capture, close() { closed = true } }
}
