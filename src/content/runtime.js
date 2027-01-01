import { createRuntimeClient } from '../platform/runtime.js'

export function createContentRuntime({ runtime, window }) {
  const client = createRuntimeClient({ runtime, timers: window })
  return {
    sendMessage: client.safeRequest,
    delay: milliseconds => new Promise(resolve => window.setTimeout(resolve, milliseconds)),
    now: Date.now
  }
}
