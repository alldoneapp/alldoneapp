// No task in the fixture has a VM session, so nothing is ever watched.
export const VM_BADGE_STATE_IN_PROGRESS = 'in_progress'
export const VM_BADGE_STATE_PAUSED = 'paused'
export const VM_BADGE_STATE_FAILED = 'failed'
export const getVmSessionBadgeState = () => null
export const watchVmSessionStatus = () => () => {}
