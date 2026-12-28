import { isCapacitorShell } from './CapacitorShell'
import { markShellUpdateReload } from './shellUpdateReloadMarker'

// Self-hosted over-the-air updates for the iOS Capacitor shell.
//
// Every web deploy publishes itself as /ota/latest.json + an immutable
// /ota/bundle-<sha>.zip on the SAME hosting the web app ships from (see
// ci/buildOtaBundle.js; the /ota/** CORS header in firebase.json is what lets
// a capacitor:// origin read the manifest). The shell checks that manifest on
// boot and whenever it returns to the foreground, downloads a differing
// version through @capgo/capacitor-updater, and queues it for the next start of
// the app (never a reload while it is in use) — so an installed iOS app tracks
// web deploys without an App Store release. A queued bundle is offered through the
// update popup; its Reload switches at once (applyQueuedShellUpdate).
//
// Update policy: only bundles whose ota-version.json carries channel 'ci' ever
// self-update, and only TO a latest.json also carrying channel 'ci'. A locally
// built dev shell is 'local' and stays put — otherwise it would replace itself
// with the deployed web the moment it launches.
//
// Rollback guard: the plugin reverts (and deletes) a new bundle unless the
// boot calls notifyAppReady() within appReadyTimeout (60s in
// capacitor.config.json). That call happens at MODULE EVALUATION below, not
// component mount — the timeout races the entire app bootstrap, and a slow
// first paint losing that race puts the shell into an endless
// download-revert-redownload loop (observed live before this fix).

const CHECK_THROTTLE_MS = 5 * 60 * 1000

// Where the manifest lives. HOSTING_URL is env-injected per environment, but ONLY
// into the BEGIN-ENVS block of utils/backends/firestore.js — that block, and two
// like it, are the whole of what ci/replace-envs.sh (and the equivalent sed in
// .gitlab-ci.yml) rewrites. A second `import { HOSTING_URL } from
// 'react-native-dotenv'` in this file is not covered by that pass, so it survives
// into the bundle as an unresolved dotenv import and fails the production build
// outright: `"HOSTING_URL" is not defined in .env` (there is no .env in the web
// build images — react-native-dotenv only ever resolves what the sed left behind).
// Read it through the accessor firestore.js already exports instead.
//
// Required lazily, and inside the check rather than at module scope, for the
// reason in the header: this module's EVALUATION races appReadyTimeout, and a
// static import would put the whole Firestore client in front of notifyAppReady().
const resolveHostingUrl = () => {
    try {
        // eslint-disable-next-line global-require
        return require('./backends/firestore').getHostingUrl() || ''
    } catch (error) {
        return ''
    }
}

export const OTA_DECISION = {
    APPLY: 'apply',
    UP_TO_DATE: 'up_to_date',
    LOCAL_BUILD: 'local_build',
    BAD_MANIFEST: 'bad_manifest',
}

// Pure: decide what to do given the running bundle's identity and the fetched
// manifest. Exported for tests.
export const resolveOtaDecision = (currentInfo, latestInfo) => {
    if (!currentInfo || currentInfo.channel !== 'ci') return OTA_DECISION.LOCAL_BUILD
    if (
        !latestInfo ||
        latestInfo.channel !== 'ci' ||
        typeof latestInfo.version !== 'string' ||
        !latestInfo.version ||
        typeof latestInfo.url !== 'string' ||
        !latestInfo.url.startsWith('/ota/')
    ) {
        return OTA_DECISION.BAD_MANIFEST
    }
    if (latestInfo.version === currentInfo.version) return OTA_DECISION.UP_TO_DATE
    return OTA_DECISION.APPLY
}

const getUpdaterPlugin = () => {
    if (!isCapacitorShell()) return null
    const plugins = window.Capacitor.Plugins
    return (plugins && plugins.CapacitorUpdater) || null
}

// Confirm the boot as healthy as early as possible (see header comment). The
// call is idempotent; installShellOtaUpdater repeats it for safety.
try {
    const earlyUpdater = getUpdaterPlugin()
    if (earlyUpdater) earlyUpdater.notifyAppReady().catch(() => {})
} catch (error) {
    // Never let the guard break bundle evaluation.
}

let lastCheckAt = 0
let applying = false

const readJson = async url => {
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) return null
    return await response.json()
}

// The version (and bundle id) already downloaded and queued for the next start in this JS context.
let queuedVersion = null
let queuedBundleId = null

/**
 * Queues a downloaded bundle for the NEXT START of the app, never for now.
 *
 * `set()` used to swap the bundle at once: the webview reloaded a few seconds after the user
 * opened the app, under their hands. Worse, that in-place reload could leave the new page's
 * Firestore stuck (2026-12-13, production: the reloaded page never got its tasks or Anna's
 * conversation, while two later cold starts of the same bundle were fine). `next()` keeps this
 * session running; the `kill` delay condition keeps the plugin from swapping on the next
 * background too, which would be the same in-place reload, only out of sight. The bundle becomes
 * active when iOS or the user ends the app and it starts again, the same rule the web app
 * follows since its service worker waits for the next start (docs/claude/offline.md).
 */
export const queueBundleForNextStart = async (updater, bundle) => {
    try {
        await updater.setMultiDelay({ delayConditions: [{ kind: 'kill' }] })
    } catch (error) {
        // Without the condition the plugin applies the bundle on the next background, which
        // is still better than reloading in the foreground.
        console.warn('[shellOta] could not hold the update until the next start:', error)
    }
    await updater.next({ id: bundle.id })
    queuedVersion = bundle.version
    queuedBundleId = bundle.id
}

// A queued bundle is announced like a web release (2026-12-14, Karsten: "Wenn es ein Update gibt
// sollte es wieder das Reload needed popup geben"): the optional-version popup and the sidebar
// refresher. Their Reload goes through deleteCacheAndRefresh -> appReloader.reload ->
// applyQueuedShellUpdate below. Once per JS context, so a dismissed popup does not come back on
// every resume. Redux is required lazily for the evaluation-order reason in the header.
//
// A release flagged mandatory (`info/version.isMandatory`, set by hand for a release the old bundle
// must not keep running past) gets the blocking "needs to reload" popup instead, once its bundle is
// here: utils/Observers.js leaves it to this module in the shell, because a Reload before the
// download restarted the old bundle (2026-12-14). It is shown even after the optional one.
let announced = false
let announcedMandatory = false
const announceQueuedUpdate = () => {
    try {
        // eslint-disable-next-line global-require
        const store = require('../redux/store').default
        // eslint-disable-next-line global-require
        const actions = require('../redux/actions')
        const { alldoneNewVersion, alldoneVersion } = store.getState()
        if (alldoneNewVersion && alldoneNewVersion.isMandatory) {
            if (announcedMandatory) return
            announcedMandatory = true
            announced = true
            store.dispatch([
                actions.setShowSideBarVersionRefresher(false),
                actions.setShowOptionalVersionNotification(false),
                actions.showConfirmPopup({ trigger: 'CONFIRM POPUP MANDATORY NOTIFICATION', object: {} }),
            ])
            return
        }
        if (announced) return
        announced = true
        const hasNewVersionNumber = !!alldoneNewVersion && (alldoneNewVersion.major > 0 || alldoneNewVersion.minor > 0)
        const hasVersionNumber = !!alldoneVersion && (alldoneVersion.major > 0 || alldoneVersion.minor > 0)
        store.dispatch([
            // In the shell the running bundle always counts as current (runningBundle.js), so the
            // stored release number is the one hosting serves, i.e. the one queued here.
            ...(!hasNewVersionNumber && hasVersionNumber ? [actions.setNewVersion(alldoneVersion)] : []),
            actions.setShowSideBarVersionRefresher(true),
            actions.setShowOptionalVersionNotification(true),
        ])
    } catch (error) {
        console.warn('[shellOta] could not offer the update:', error)
    }
}

// How long the switch waits for Firestore to shut down. The in-place reload of 2026-12-13 (and
// again on 2026-12-15 when a 1.5s cap timed out mid-boot) left the new page's Firestore deadlocked
// on WebKit's IndexedDB (`firestore-restart_timeout`) because `terminate()` had not finished
// removing its `pagehide` handler and closing its IDB handle before `WKWebView.load()`. Detaching
// active watchers stops new callbacks from queueing work. `terminate()` returns in ~50–300ms when
// idle, but it waits behind everything already in the SDK queue: during the initial sync that was
// more than the 5s this used to allow, and the switch went ahead anyway (2026-12-25, the same
// 6-minute hang). So the bundle is only switched once Firestore has stopped. The ceiling is for a
// client that never stops; it then reloads without switching.
export const SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS = 20000

const unwatchActiveFirestoreListeners = firestoreModule => {
    const watchers = firestoreModule?.globalWatcherUnsub
    if (!watchers || typeof watchers !== 'object') return
    Object.keys(watchers).forEach(key => {
        const unsub = watchers[key]
        delete watchers[key]
        if (typeof unsub === 'function') {
            try {
                unsub()
            } catch (error) {
                // Best effort teardown.
            }
        }
    })
}

// Resolves true once Firestore no longer works on IndexedDB, false when it is still busy after
// SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS. A rejected terminate() counts as stopped: the SDK queue ran it
// (or refuses all work), so nothing of the old page is still in flight.
const shutDownFirestore = async () => {
    let timer
    try {
        // eslint-disable-next-line global-require
        const firestoreModule = require('./backends/firestore')
        unwatchActiveFirestoreListeners(firestoreModule)
        const db = typeof firestoreModule.getDb === 'function' ? firestoreModule.getDb() : null
        if (!db || typeof db.terminate !== 'function') return true
        return await Promise.race([
            db.terminate().then(() => true),
            new Promise(resolve => {
                timer = setTimeout(() => resolve(false), SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS)
            }),
        ])
    } catch (error) {
        return true
    } finally {
        clearTimeout(timer)
    }
}

let switchingBundle = false
const switchListeners = new Set()
const setSwitchingBundle = value => {
    switchingBundle = value
    switchListeners.forEach(listener => listener())
}

// Waiting for Firestore can take up to SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS after the tap on Reload.
// ShellUpdateNotice shows it, so the app does not look frozen.
export const isPreparingShellUpdate = () => switchingBundle
export const subscribeShellUpdatePreparation = listener => {
    switchListeners.add(listener)
    return () => switchListeners.delete(listener)
}

// True from the moment Firestore is told to stop until the page is gone. Unlike `switchingBundle` it
// stays true when the switch fails, because the caller then reloads the page: this Firestore client
// never works again.
let replacingPage = false
export const isShellUpdateReplacingPage = () => replacingPage

/**
 * AT-3384: a component that starts a listener while the page is being replaced (the startup
 * listeners mount about five seconds after a cold start, which is when Reload gets tapped). The SDK
 * throws synchronously from the moment `terminate()` is called, so the throw leaves the effect and
 * reaches the error boundary. It is a consequence of the switch, not a defect. Any other error, and
 * this one outside a switch, is a real failure.
 */
export const isShellUpdateTeardownError = error =>
    replacingPage &&
    error?.code === 'failed-precondition' &&
    /client has already been terminated/i.test(error?.message || '')

// The page is still here long after it should have been replaced: let the next Reload try again
// (`switchingBundle` would swallow it).
export const abandonShellUpdateSwitch = () => {
    replacingPage = false
    setSwitchingBundle(false)
}

/**
 * Switches to the queued bundle NOW. Only for a reload the user asked for (the Reload of the
 * update popup or the sidebar refresher, the daily reload, the error boundary): all of them reload
 * the page anyway, and in the shell `location.reload()` would boot the old bundle again.
 * Resolves false when there is nothing to switch to (outside the shell, no queued bundle, or the
 * plugin refused) or Firestore did not stop, so the caller reloads the ordinary way. The bundle then
 * stays queued for the next start.
 */
export const applyQueuedShellUpdate = async (updater = getUpdaterPlugin()) => {
    if (!updater) return false
    if (switchingBundle) return true
    let bundleId = queuedBundleId
    if (!bundleId) {
        try {
            const next = await updater.getNextBundle()
            bundleId = next && next.id && next.id !== 'builtin' ? next.id : null
        } catch (error) {
            bundleId = null
        }
    }
    if (!bundleId) return false

    setSwitchingBundle(true)
    replacingPage = true
    const firestoreStopped = await shutDownFirestore()
    // Either way this page is about to be replaced; the next one checks its Firestore early.
    markShellUpdateReload()
    if (!firestoreStopped) {
        setSwitchingBundle(false)
        console.warn('[shellOta] Firestore did not stop in time; reloading without switching the bundle.')
        return false
    }
    try {
        await updater.set({ id: bundleId })
        return true
    } catch (error) {
        setSwitchingBundle(false)
        console.error('[shellOta] could not switch to the queued bundle:', error)
        return false
    }
}

const isAlreadyQueued = async (updater, version) => {
    if (queuedVersion === version) return true
    try {
        const next = await updater.getNextBundle()
        return !!next && next.version === version
    } catch (error) {
        return false
    }
}

const checkAndApply = async updater => {
    if (applying) return
    const now = Date.now()
    if (now - lastCheckAt < CHECK_THROTTLE_MS) return
    lastCheckAt = now

    const hostingUrl = resolveHostingUrl()
    if (!hostingUrl) {
        // Nothing to compare against: a relative fetch from inside the shell
        // resolves against capacitor://localhost, not the deployment.
        console.log('[shellOta] not updating: no hosting url')
        return
    }

    try {
        // The running bundle lives at the Capacitor origin root. After navigation a
        // document-relative URL would look under e.g. /projects/tasks/ and fail on resume.
        const currentInfo = await readJson('/ota-version.json')
        const latestInfo = await readJson(`${hostingUrl}/ota/latest.json`)
        const decision = resolveOtaDecision(currentInfo, latestInfo)
        if (decision !== OTA_DECISION.APPLY) {
            if (decision !== OTA_DECISION.UP_TO_DATE) {
                console.log(`[shellOta] not updating: ${decision}`)
            }
            return
        }
        if (await isAlreadyQueued(updater, latestInfo.version)) {
            announceQueuedUpdate()
            return
        }

        applying = true
        console.log(`[shellOta] downloading web bundle ${latestInfo.version.slice(0, 12)}`)
        const bundle = await updater.download({
            url: `${hostingUrl}${latestInfo.url}`,
            version: latestInfo.version,
        })
        // Active from the next start on; if that boot never reaches notifyAppReady,
        // the plugin restores the previous bundle.
        await queueBundleForNextStart(updater, bundle)
        console.log('[shellOta] update queued for the next start')
        announceQueuedUpdate()
    } catch (error) {
        console.error('[shellOta] update check failed:', error)
    } finally {
        applying = false
    }
}

// A release was published while the app is open (utils/Observers.js, `info/version`): look for its
// bundle now instead of at the next resume, so the popup appears once the bundle is here.
export const checkShellOtaNow = () => {
    const updater = getUpdaterPlugin()
    if (!updater) return false
    lastCheckAt = 0
    checkAndApply(updater)
    return true
}

// Returns the "check now" callback for the resume signal, or a no-op outside the
// shell. It deliberately does NOT register a visibilitychange listener of its own:
// utils/appResume.js is the single owner of "the app just came back" (PT-4660),
// and re-deriving that here would be wrong in exactly the case this feature exists
// for — an iOS home-screen/shell app announces its return with `pageshow` (a
// bfcache restore), which a bare visibilitychange listener never observes.
// AppNavigator hands this to installAppResumeListener as `onResume`.
export const installShellOtaUpdater = () => {
    const updater = getUpdaterPlugin()
    if (!updater) return () => {}

    updater.notifyAppReady().catch(() => {})

    checkAndApply(updater)
    return () => checkAndApply(updater)
}
