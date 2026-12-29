import { getIosPushPlugin } from './CapacitorShell'

// Push notifications in the iOS app (PT-5882). WKWebView has no web push, so the native side asks for the
// permission and gets Apple's device token (IosPushPlugin.swift), and the server sends to it directly
// (functions/PushNotifications/apnsPush.js). Which token belongs to whom is only known on the server.
//
// `callFunction` is the backend's runHttpsCallableFunction, handed in because the backend imports this file.

// A logout wins over a registration that is still waiting for the person or for the server.
let generation = 0
let registeredToken = ''

/** `prompt`, `granted` or `denied`; '' outside the iOS app and when iOS does not say. */
export async function getIosPushPermission(plugin = getIosPushPlugin()) {
    if (!plugin) return ''
    try {
        return (await plugin.getPermission())?.permission || ''
    } catch (error) {
        console.warn('Could not read the iOS notification permission', error)
        return ''
    }
}

// iOS answers with a token only once it reaches Apple: offline that can take until the network is back.
async function sendToken(callFunction, plugin, current) {
    try {
        const { token, sandbox } = await plugin.register()
        if (current !== generation || !token) return
        registeredToken = token
        await callFunction('registerIosPushToken', { token, sandbox: !!sandbox })
    } catch (error) {
        // The next start of the app registers again.
        console.warn('Could not register this iPhone for push notifications', error)
    }
}

/**
 * Asks for the permission when iOS has not asked yet. Telling the server where to send goes on in the
 * background: the onboarding waits for this answer.
 * @returns {Promise<boolean>} whether the person allows notifications
 */
export async function registerIosPush(callFunction, plugin = getIosPushPlugin()) {
    if (!plugin) return false
    const current = ++generation
    const { permission } = await plugin.requestPermission()
    if (permission !== 'granted') return false
    if (current === generation) sendToken(callFunction, plugin, current)
    return true
}

/** Every start: Apple may have issued a new token. Asks only somebody who has push switched on. */
export async function refreshIosPush({ enabled, callFunction }, plugin = getIosPushPlugin()) {
    if (!plugin || !enabled) return
    try {
        await registerIosPush(callFunction, plugin)
    } catch (error) {
        console.warn('Could not refresh the iOS push registration', error)
    }
}

/** Before sign-out, while the session still exists. The native step comes first: it also works offline. */
export async function releaseIosPush(callFunction, plugin = getIosPushPlugin()) {
    generation++
    const token = registeredToken
    registeredToken = ''
    if (!plugin) return
    await plugin.unregister()
    if (token) await callFunction('unregisterIosPushToken', { token })
}
