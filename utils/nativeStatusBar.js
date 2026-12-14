import { getNativeAppAppearancePlugin } from './CapacitorShell'

// Alldone has its own Auto / Light / Dark setting, but iOS colors the status bar (clock, Wi-Fi,
// battery) from the device's appearance. When the two differ the status bar is dark on a dark
// page, or light on a light one; on the iPhone Duo it is a column beside the app and always in
// view. The iOS shell takes the app's resolved mode instead (AppAppearancePlugin.swift).

let lastSent = null

export const syncNativeStatusBar = mode => {
    const plugin = getNativeAppAppearancePlugin()
    if (!plugin || typeof plugin.setMode !== 'function' || mode === lastSent) return
    lastSent = mode
    Promise.resolve()
        .then(() => plugin.setMode({ mode }))
        .catch(() => {
            // An older shell without the method, or a bridge hiccup: let the next change retry.
            if (lastSent === mode) lastSent = null
        })
}

export const resetNativeStatusBarForTests = () => {
    lastSent = null
}
