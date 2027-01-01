import { createBackground } from './background/create-background.js'

createBackground({ runtime: chrome.runtime, document, storage: localStorage })
