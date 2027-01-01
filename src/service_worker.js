import { createWorker } from './worker/create-worker.js'

createWorker({ chrome }).start().catch(error => console.error('[京保保Lite] 初始化失败', error))
