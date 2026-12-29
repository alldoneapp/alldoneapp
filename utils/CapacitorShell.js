// Detection and native-bridge access for the Capacitor iOS shell (ios-app/).
// The web bundle deliberately has NO npm dependency on Capacitor: inside the
// shell the native runtime injects `window.Capacitor` and exposes every
// registered native plugin on `window.Capacitor.Plugins`, which is all we
// need. In a normal browser these helpers are inert and return false/null, so
// call sites can branch on them without their own environment checks.

export function isCapacitorShell() {
    if (typeof window === 'undefined') return false
    const cap = window.Capacitor
    return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform())
}

function getShellPlugin(name) {
    if (!isCapacitorShell()) return null
    const plugins = window.Capacitor.Plugins
    return (plugins && plugins[name]) || null
}

// @capacitor-firebase/authentication, configured with skipNativeAuth so the
// web Firebase SDK stays the single owner of the auth session. Null outside
// the shell or if the native plugin is missing from the build.
export function getNativeGoogleAuthPlugin() {
    return getShellPlugin('FirebaseAuthentication')
}

// Sign in with Apple is only offered on the iOS shell (App Store guideline
// 4.8 requires it there; nowhere else does it make sense).
export function isCapacitorIosShell() {
    if (!isCapacitorShell()) return false
    const cap = window.Capacitor
    return typeof cap.getPlatform === 'function' && cap.getPlatform() === 'ios'
}

// @revenuecat/purchases-capacitor — StoreKit purchases for the iOS shell.
// Null outside the shell or when the native plugin is missing from the build.
export function getNativePurchasesPlugin() {
    return getShellPlugin('Purchases')
}

// Local native bridge owned by ios-app/. It stores only the scoped share-
// extension capability in the shared App Group; no Firebase session material
// leaves the web view.
export function getIosShareExtensionPlugin() {
    return isCapacitorIosShell() ? getShellPlugin('IosShareExtension') : null
}

// Local native bridge owned by ios-app/ (IosWidgetPlugin.swift, PT-5866): the Home Screen widget's
// read-only token, and the taps on the widget. Null on shells built before the widget.
export function getIosWidgetPlugin() {
    return isCapacitorIosShell() ? getShellPlugin('IosWidget') : null
}

// Local native bridge owned by ios-app/ (IosPushPlugin.swift, PT-5882): Apple's push token and the taps on
// notifications. Null on shells built before it.
export function getIosPushPlugin() {
    return isCapacitorIosShell() ? getShellPlugin('IosPush') : null
}

// Local native bridge owned by ios-app/ (IosWatchPlugin.swift, PT-5870): the token the phone hands to the
// Apple Watch app. Null on shells built before the watch app.
export function getIosWatchPlugin() {
    return isCapacitorIosShell() ? getShellPlugin('IosWatch') : null
}

// Local native bridge owned by ios-app/ (IosMeetingRecorderPlugin.swift, AT-3399): meetings recorded without
// the app. Null before iOS 26 and on shells built before it.
export function getIosMeetingRecorderPlugin() {
    return isCapacitorIosShell() ? getShellPlugin('IosMeetingRecorder') : null
}

// Local native bridge owned by ios-app/ (CallAudioSessionPlugin.swift). It
// configures the host app's AVAudioSession for a voice chat around an
// assistant call so the `audio` UIBackgroundMode keeps the WebRTC capture
// alive when the app is backgrounded (AT-2496). iOS only: Android is a TWA
// where Chrome owns the microphone and its own foreground notification.
export function getNativeCallAudioSessionPlugin() {
    return isCapacitorIosShell() ? getShellPlugin('CallAudioSession') : null
}

// Local native bridge owned by ios-app/ (AppAppearancePlugin.swift). It sets the
// status bar's text color to the app's own light/dark mode (utils/nativeStatusBar.js).
// Null on shells built before it, which then keep iOS's choice.
export function getNativeAppAppearancePlugin() {
    return isCapacitorIosShell() ? getShellPlugin('AppAppearance') : null
}

// Local native bridge owned by ios-app/ (GmailAppPlugin.swift, AT-3400): whether the Gmail app is
// installed. Null on shells built before it.
export function getNativeGmailAppPlugin() {
    return isCapacitorIosShell() ? getShellPlugin('GmailApp') : null
}

// Provisioning can overlap when auth state changes quickly. Only the newest
// attempt may publish a token to the App Group; logout invalidates every
// attempt that was already waiting on the backend.
function createProvisioningGeneration() {
    let current = 0
    return {
        begin: () => (current += 1),
        invalidate: () => {
            current += 1
        },
        isCurrent: generation => generation === current,
    }
}

const shareProvisioning = createProvisioningGeneration()
export const beginIosShareCredentialProvisioning = shareProvisioning.begin
export const invalidateIosShareCredentialProvisioning = shareProvisioning.invalidate
export const isCurrentIosShareCredentialProvisioning = shareProvisioning.isCurrent

const widgetProvisioning = createProvisioningGeneration()
export const beginIosWidgetCredentialProvisioning = widgetProvisioning.begin
export const invalidateIosWidgetCredentialProvisioning = widgetProvisioning.invalidate
export const isCurrentIosWidgetCredentialProvisioning = widgetProvisioning.isCurrent

const watchProvisioning = createProvisioningGeneration()
export const beginIosWatchCredentialProvisioning = watchProvisioning.begin
export const invalidateIosWatchCredentialProvisioning = watchProvisioning.invalidate
export const isCurrentIosWatchCredentialProvisioning = watchProvisioning.isCurrent
