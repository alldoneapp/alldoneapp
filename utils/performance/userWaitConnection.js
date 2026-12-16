import { startConnectionLatencySample } from '../connectionHealth'

let finishAppBootWait = null

// AppContent owns this wait for the lifetime of the loading screen, across
// progress steps. Background auth and the app_boot performance trace can outlive it.
export const startAppBootConnectionWait = () => {
    if (finishAppBootWait) return
    finishAppBootWait = startConnectionLatencySample('app_boot')
}

export const finishAppBootConnectionWait = () => {
    if (!finishAppBootWait) return
    const finish = finishAppBootWait
    finishAppBootWait = null
    finish()
}

export const __resetUserWaitConnectionForTests = () => {
    finishAppBootConnectionWait()
}
