import { getSetting } from './utils'

function getLoginState() {
  const pc = getSetting('jjb_login-state_pc', { state: 'unknown' })
  return {
    pc,
    class: pc.state === 'alive' ? 'alive' : (pc.state === 'failed' ? 'failed' : 'warning')
  }
}

export { getLoginState }
