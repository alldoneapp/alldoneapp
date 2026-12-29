import {
    beginIosWatchCredentialProvisioning,
    getIosWatchPlugin,
    isCurrentIosWatchCredentialProvisioning,
} from './CapacitorShell'
import { mintIosWidgetToken } from './backends/firestore'
import { createIosDeviceCredentialProvisioner } from './iosDeviceCredential'

// PT-5870: the Apple Watch app has no sign-in of its own. The signed-in phone app fetches a token for it,
// which the native side hands over (WatchLink.swift). It is a widget token, as the watch uses the widget's
// two functions, but for an installation ID of its own: the watch and the widget are revoked separately.
const provision = createIosDeviceCredentialProvisioner({ functionName: 'iosWidgetTasks', label: 'Apple Watch' })

export async function ensureIosWatchCredential(userId, deps = {}) {
    const plugin = deps.plugin || getIosWatchPlugin()
    // Most people have no watch, or not the app on it: no token for them.
    if (!plugin || !(await plugin.getCredential())?.isWatchAppInstalled) return false
    return provision(userId, {
        plugin,
        beginProvisioning: deps.beginProvisioning || beginIosWatchCredentialProvisioning,
        isCurrentProvisioning: deps.isCurrentProvisioning || isCurrentIosWatchCredentialProvisioning,
        mintToken: deps.mintToken || mintIosWidgetToken,
    })
}

/**
 * Provides the watch with a token now, and again when the native side reports a change: the watch app was
 * installed, or the server refused its token. Returns the function that ends it, or undefined outside the
 * iOS app.
 */
export default function keepIosWatchCredential(userId, deps = {}) {
    const plugin = deps.plugin || getIosWatchPlugin()
    if (!plugin || !userId) return undefined
    let stopped = false
    const ensure = () => {
        if (stopped) return
        ensureIosWatchCredential(userId, { ...deps, plugin }).catch(error =>
            console.warn('Could not prepare the Apple Watch app', error)
        )
    }
    const listener = plugin.addListener('change', ensure)
    ensure()
    return () => {
        stopped = true
        // Capacitor returns the handle directly or as a promise, depending on the bridge.
        Promise.resolve(listener)
            .then(handle => handle?.remove?.())
            .catch(() => {})
    }
}
