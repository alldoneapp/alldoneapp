/**
 * Getting a deliberate reload onto the newest release.
 *
 * The service worker serves the app shell from its precache, and a new release's worker
 * waits while a page of the old one is open (web-bundler/service-worker.js). A plain
 * `location.reload()` would therefore boot the old precache again. Every reload the app
 * starts on purpose (version refresher, daily reload, forced reload) goes through
 * `reloadIntoLatestBundle`: it lets a worker that is still installing finish, asks the
 * waiting one to take over, waits for that, then reloads. Each wait is capped; a worker
 * that is not ready in time simply serves the start after this one.
 */

export const ACTIVATION_TIMEOUT_MS = 3000

const waitFor = (subscribe, timeoutMs, setTimer) =>
    new Promise(resolve => {
        let done = false
        const finish = value => {
            if (done) return
            done = true
            resolve(value)
        }
        setTimer(() => finish(false), timeoutMs)
        try {
            subscribe(() => finish(true))
        } catch (error) {
            finish(false)
        }
    })

const waitUntilInstalled = (worker, timeoutMs, setTimer) => {
    if (!worker || worker.state !== 'installing') return Promise.resolve()
    return waitFor(
        done =>
            worker.addEventListener('statechange', () => {
                if (worker.state !== 'installing') done()
            }),
        timeoutMs,
        setTimer
    )
}

/** Resolves true when a waiting worker took control of this page. */
export async function activateWaitingServiceWorker({
    navigatorObject = typeof navigator === 'undefined' ? undefined : navigator,
    timeoutMs = ACTIVATION_TIMEOUT_MS,
    setTimer = setTimeout,
} = {}) {
    try {
        const container = navigatorObject && navigatorObject.serviceWorker
        if (!container || typeof container.getRegistration !== 'function') return false
        const registration = await container.getRegistration()
        if (!registration) return false

        await waitUntilInstalled(registration.installing, timeoutMs, setTimer)
        const waiting = registration.waiting
        if (!waiting) return false

        const controllerChanged = waitFor(
            done => container.addEventListener('controllerchange', done, { once: true }),
            timeoutMs,
            setTimer
        )
        waiting.postMessage({ type: 'SKIP_WAITING' })
        return await controllerChanged
    } catch (error) {
        // Never let a service worker problem stand between the user and the reload.
        return false
    }
}

export async function reloadIntoLatestBundle({
    windowObject = typeof window === 'undefined' ? undefined : window,
    activate = activateWaitingServiceWorker,
} = {}) {
    await activate()
    if (windowObject && windowObject.location) windowObject.location.reload()
}
