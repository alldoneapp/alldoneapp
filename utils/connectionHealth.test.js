/** @jest-environment jsdom */

import {
    CONNECTION_HEALTH_LIVE,
    CONNECTION_HEALTH_OFFLINE,
    CONNECTION_HEALTH_RECONNECTING,
    CONNECTION_HEALTH_SLOW,
    CONNECTION_HEALTH_STALE,
    SLOW_CONNECTION_THRESHOLD_MS,
    STALE_RETRY_MAX_MS,
    continueOffline,
    evaluateConnectionHealth,
    getConnectionHealth,
    handleAppResume,
    hasDelayedSync,
    installConnectionHealthMonitor,
    isManualOfflineMode,
    markServerContact,
    nextStaleRetryDelay,
    reconnectNow,
    recoverStalledTaskWrites,
    resetConnectionHealthForTests,
    startConnectionLatencySample,
} from './connectionHealth'
import { resetFirestoreRestartLeaseForTests } from './backends/firestoreRestartLease'
import { setFirestoreNetworkReleasedToVisibleTab } from './backends/firestoreNetworkRelease'
import {
    SHELL_UPDATE_RELOAD_KEY,
    SHELL_UPDATE_RELOAD_MAX_AGE_MS,
    markShellUpdateReload,
} from './shellUpdateReloadMarker'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const createFakeWindow = () => {
    const listeners = {}
    return {
        addEventListener: (type, fn) => {
            listeners[type] = listeners[type] || []
            listeners[type].push(fn)
        },
        removeEventListener: (type, fn) => {
            listeners[type] = (listeners[type] || []).filter(listener => listener !== fn)
        },
        emit: type => (listeners[type] || []).forEach(fn => fn()),
        listenerCount: type => (listeners[type] || []).length,
    }
}

/**
 * `get` behaviours: 'ok' resolves, 'hang' never settles (the timeout path — the
 * realistic shape of a dead transport, which does NOT reject), 'denied' rejects
 * with permission-denied, 'unavailable' rejects.
 */
const createFakeDb = (behaviours, { disableNetwork = 'ok', enableNetwork = 'ok' } = {}) => {
    const remaining = [...behaviours]
    const calls = { get: 0, disableNetwork: 0, enableNetwork: 0 }
    const networkOperation = behaviour => {
        if (behaviour === 'hang') return new Promise(() => {})
        if (behaviour === 'fail') return Promise.reject(new Error('restart failed'))
        return Promise.resolve()
    }
    return {
        calls,
        doc: () => ({
            get: () => {
                calls.get++
                const behaviour = remaining.length > 1 ? remaining.shift() : remaining[0]
                if (behaviour === 'ok') return Promise.resolve({ exists: true })
                if (behaviour === 'hang') return new Promise(() => {})
                if (behaviour === 'denied') return Promise.reject({ code: 'permission-denied' })
                return Promise.reject({ code: 'unavailable' })
            },
        }),
        disableNetwork: () => {
            calls.disableNetwork++
            return networkOperation(disableNetwork)
        },
        enableNetwork: () => {
            calls.enableNetwork++
            return networkOperation(enableNetwork)
        },
    }
}

const install = ({ db, offline = false, ...rest } = {}) => {
    const windowObject = createFakeWindow()
    const documentObject = { ...createFakeWindow(), visibilityState: 'visible' }
    const dispatched = []
    const tracked = []
    const stop = installConnectionHealthMonitor({
        windowObject,
        documentObject,
        intervalMs: 1000000,
        getDb: () => db,
        isOffline: () => offline,
        probeTimeoutMs: 5,
        dispatchHealth: health => dispatched.push(health),
        trackEvent: (name, params) => tracked.push({ name, params }),
        ...rest,
    })
    return { windowObject, documentObject, dispatched, tracked, stop }
}

describe('connectionHealth', () => {
    beforeEach(() => {
        resetConnectionHealthForTests()
        resetFirestoreRestartLeaseForTests()
        jest.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
        resetConnectionHealthForTests()
        resetFirestoreRestartLeaseForTests()
        jest.useRealTimers()
        console.warn.mockRestore()
    })

    it('is live before anything has happened', () => {
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)
    })

    it('offers the slow-loading choice after fifteen seconds', () => {
        expect(SLOW_CONNECTION_THRESHOLD_MS).toBe(15000)
    })

    // Behavioural counterpart to the constant above: an operation that is merely
    // sluggish must ride out the old ten-second mark in silence and only be called
    // slow at fifteen. Asserted against literals on purpose — a test written in terms of
    // SLOW_CONNECTION_THRESHOLD_MS passes at any threshold, including a reverted one.
    it('stays live through the previous ten-second threshold and only turns slow at fifteen', () => {
        jest.useFakeTimers()
        let clock = 1000
        const { stop } = install({
            db: createFakeDb(['ok']),
            now: () => clock,
        })

        const finish = startConnectionLatencySample('server_snapshot')

        clock += 10000
        jest.advanceTimersByTime(10000)
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)

        clock += 4999
        jest.advanceTimersByTime(4999)
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)

        clock += 1
        jest.advanceTimersByTime(1)
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_SLOW)

        finish()
        stop()
        jest.useRealTimers()
    })

    it('offers offline work when a real server operation stays slow despite other server traffic', () => {
        jest.useFakeTimers()
        let clock = 1000
        const { dispatched, tracked, stop } = install({
            db: createFakeDb(['ok']),
            now: () => clock,
        })

        const finish = startConnectionLatencySample('server_snapshot')
        clock += SLOW_CONNECTION_THRESHOLD_MS - 1
        jest.advanceTimersByTime(SLOW_CONNECTION_THRESHOLD_MS - 1)
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)

        clock += 1
        jest.advanceTimersByTime(1)

        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_SLOW)
        expect(dispatched).toContain(CONNECTION_HEALTH_SLOW)
        expect(tracked).toContainEqual({
            name: 'connection_slow_detected',
            params: {
                duration_ms: SLOW_CONNECTION_THRESHOLD_MS,
                browser_online: true,
                source: 'server_snapshot',
            },
        })

        // Other snapshots prove reachability, but they do not make this delayed
        // interactive operation fast or hide the user's offline choice.
        markServerContact('snapshot')
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_SLOW)

        finish()
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)

        stop()
        jest.useRealTimers()
    })

    it('starts fresh after 1s visible and 31s hidden, including a successful resume probe', async () => {
        jest.useFakeTimers()
        const { documentObject, windowObject, stop, tracked } = install({ db: createFakeDb(['ok']) })
        const finish = startConnectionLatencySample('app_boot')
        jest.advanceTimersByTime(1000)
        documentObject.visibilityState = 'hidden'
        documentObject.emit('visibilitychange')
        jest.advanceTimersByTime(31000)
        expect(getConnectionHealth()).toBe('live')
        windowObject.emit('focus')
        documentObject.visibilityState = 'visible'
        documentObject.emit('visibilitychange')
        await handleAppResume({ hiddenMs: 31000, probeAfterMs: 30000 })
        jest.advanceTimersByTime(5000)
        windowObject.emit('pageshow')
        windowObject.emit('focus')
        jest.advanceTimersByTime(9999)
        expect(getConnectionHealth()).toBe('live')
        jest.advanceTimersByTime(1)
        expect(getConnectionHealth()).toBe('slow')
        expect(tracked.filter(event => event.name === 'connection_slow_detected')).toEqual([
            expect.objectContaining({ params: { duration_ms: 15000, browser_online: true, source: 'app_boot' } }),
        ])
        finish()
        expect(getConnectionHealth()).toBe('live')
        expect(documentObject.listenerCount('visibilitychange')).toBe(0)
        stop()
    })

    it('clears a visible warning on pagehide and ignores waits finished in the background', () => {
        jest.useFakeTimers()
        const { windowObject, stop } = install({})
        const finish = startConnectionLatencySample()
        jest.advanceTimersByTime(15000)
        expect(getConnectionHealth()).toBe('slow')
        windowObject.emit('pagehide')
        expect(getConnectionHealth()).toBe('live')
        const endSync = startConnectionLatencySample('write_ack', { syncOnly: true })
        finish()
        jest.advanceTimersByTime(45000)
        expect(hasDelayedSync()).toBe(false)
        windowObject.emit('pageshow')
        jest.advanceTimersByTime(14999)
        expect(hasDelayedSync()).toBe(false)
        jest.advanceTimersByTime(1)
        expect(hasDelayedSync()).toBe(true)
        expect(getConnectionHealth()).toBe('live')
        endSync()
        expect(hasDelayedSync()).toBe(false)
        stop()
    })

    it('measures a hidden boot even before the app navigator installs its monitor', () => {
        jest.useFakeTimers()
        const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        try {
            const finish = startConnectionLatencySample('app_boot')
            jest.advanceTimersByTime(60000)
            expect(getConnectionHealth()).toBe('live')
            visibility.mockReturnValue('visible')
            document.dispatchEvent(new Event('visibilitychange'))
            jest.advanceTimersByTime(14999)
            expect(getConnectionHealth()).toBe('live')
            jest.advanceTimersByTime(1)
            expect(getConnectionHealth()).toBe('slow')
            finish()
            expect(getConnectionHealth()).toBe('live')
        } finally {
            visibility.mockRestore()
        }
    })

    it('keeps independent deadlines and clears only the last blocking wait', () => {
        jest.useFakeTimers()
        const { stop } = install({})
        const first = startConnectionLatencySample()
        const second = startConnectionLatencySample()
        jest.advanceTimersByTime(10000)
        const third = startConnectionLatencySample()
        jest.advanceTimersByTime(5000)
        first()
        first()
        expect(getConnectionHealth()).toBe('slow')
        second()
        expect(getConnectionHealth()).toBe('live')
        jest.advanceTimersByTime(10000)
        expect(getConnectionHealth()).toBe('slow')
        third()
        expect(getConnectionHealth()).toBe('live')
        stop()
    })

    it('drops pending timers and sync feedback on offline without reviving them on resume', () => {
        jest.useFakeTimers()
        const { windowObject, stop } = install({})
        const finish = startConnectionLatencySample('write_ack', { syncOnly: true })
        jest.advanceTimersByTime(15000)
        const cancel = startConnectionLatencySample()
        expect(hasDelayedSync()).toBe(true)
        windowObject.emit('offline')
        expect(hasDelayedSync()).toBe(false)
        windowObject.emit('pageshow')
        jest.advanceTimersByTime(20000)
        cancel()
        finish()
        expect(getConnectionHealth()).toBe('offline')
        stop()
    })

    it('does nothing and returns a noop without a window', () => {
        const stop = installConnectionHealthMonitor({ windowObject: undefined })
        expect(typeof stop).toBe('function')
        stop()
    })

    it('returns to live the moment a server snapshot arrives, without a probe', async () => {
        const db = createFakeDb(['unavailable'])
        const { dispatched, stop } = install({ db })

        await evaluateConnectionHealth({ trigger: 'test' })
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_STALE)

        // The recovery path is NOT debounced: a server snapshot is proof.
        markServerContact('snapshot')
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)
        expect(dispatched[dispatched.length - 1]).toBe(CONNECTION_HEALTH_LIVE)
        stop()
    })

    it('restarts the transport exactly once and re-probes before demoting to stale', async () => {
        const db = createFakeDb(['hang'])
        const { stop } = install({ db })

        await evaluateConnectionHealth({ trigger: 'test' })

        expect(db.calls.get).toBe(2) // probe, restart, re-probe
        expect(db.calls.disableNetwork).toBe(1)
        expect(db.calls.enableNetwork).toBe(1)
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_STALE)
        stop()
    })

    it('passes through reconnecting on the way to stale', async () => {
        const db = createFakeDb(['unavailable'])
        const { dispatched, stop } = install({ db })

        await evaluateConnectionHealth({ trigger: 'test' })

        expect(dispatched).toEqual([CONNECTION_HEALTH_RECONNECTING, CONNECTION_HEALTH_STALE])
        stop()
    })

    it('recovers to live when the probe succeeds after the restart', async () => {
        const db = createFakeDb(['unavailable', 'ok'])
        const { stop } = install({ db })

        await evaluateConnectionHealth({ trigger: 'test' })

        expect(db.calls.disableNetwork).toBe(1)
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)
        stop()
    })

    it('never reports stale for permission-denied — the server answered, so the transport works', async () => {
        const db = createFakeDb(['denied'])
        const { stop } = install({ db })

        await evaluateConnectionHealth({ trigger: 'test' })

        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)
        expect(db.calls.disableNetwork).toBe(0)
        stop()
    })

    it('never reports stale when there is no database handle', async () => {
        const { stop } = install({ db: null })

        await evaluateConnectionHealth({ trigger: 'test' })

        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)
        stop()
    })

    it('reports offline without probing when the browser is offline', async () => {
        const db = createFakeDb(['ok'])
        const { stop } = install({ db, offline: true })

        await evaluateConnectionHealth({ trigger: 'test' })

        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_OFFLINE)
        expect(db.calls.get).toBe(0)
        stop()
    })

    it('parks the transport when the user chooses offline and ignores late server contact', async () => {
        const db = createFakeDb(['ok'])
        const { tracked, stop } = install({ db })

        await continueOffline()

        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_OFFLINE)
        expect(isManualOfflineMode()).toBe(true)
        expect(db.calls.disableNetwork).toBe(1)
        expect(tracked.some(event => event.name === 'connection_manual_offline')).toBe(true)

        markServerContact('late_snapshot')
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_OFFLINE)

        await evaluateConnectionHealth({ trigger: 'staleness' })
        expect(db.calls.get).toBe(0)
        stop()
    })

    it('lets the user choose offline during the second probe without a late stale override', async () => {
        const db = createFakeDb(['unavailable', 'hang'])
        const { stop } = install({ db })

        const evaluating = evaluateConnectionHealth({ trigger: 'test' })
        await flush()
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_RECONNECTING)

        await continueOffline()
        await evaluating

        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_OFFLINE)
        expect(isManualOfflineMode()).toBe(true)
        stop()
    })

    it('coalesces concurrent evaluations into one probe cycle', async () => {
        const db = createFakeDb(['ok'])
        const { stop } = install({ db })

        await Promise.all([
            evaluateConnectionHealth({ trigger: 'a' }),
            evaluateConnectionHealth({ trigger: 'b' }),
            evaluateConnectionHealth({ trigger: 'c' }),
        ])

        expect(db.calls.get).toBe(1)
        stop()
    })

    it('emits connection_stale_detected with the browser-online flag — the core metric', async () => {
        const db = createFakeDb(['unavailable'])
        const { tracked, stop } = install({ db })

        await evaluateConnectionHealth({ trigger: 'staleness' })

        const staleEvent = tracked.find(event => event.name === 'connection_stale_detected')
        expect(staleEvent).toBeTruthy()
        expect(staleEvent.params.browser_online).toBe(true)
        stop()
    })

    it('caps the stale retry backoff', () => {
        expect(nextStaleRetryDelay(5000)).toBe(10000)
        expect(nextStaleRetryDelay(40000)).toBe(STALE_RETRY_MAX_MS)
        expect(nextStaleRetryDelay(STALE_RETRY_MAX_MS)).toBe(STALE_RETRY_MAX_MS)
    })

    it('goes offline on the browser offline event and re-probes on the online event', async () => {
        const db = createFakeDb(['ok'])
        let offline = false
        const { windowObject, stop } = install({ db, isOffline: () => offline })

        offline = true
        windowObject.emit('offline')
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_OFFLINE)

        // The browser's `online` event is optimistic (captive portals fire it), so
        // recovery must still be proven by a probe.
        offline = false
        windowObject.emit('online')
        await flush()
        expect(db.calls.get).toBe(1)
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)
        stop()
    })

    it('does not cycle Firestore again while the browser-online recovery is already rebuilding streams', async () => {
        const db = createFakeDb(['unavailable'])
        const { stop } = install({ db })

        await evaluateConnectionHealth({ trigger: 'browser_online' })

        expect(db.calls.get).toBe(2)
        expect(db.calls.disableNetwork).toBe(0)
        expect(db.calls.enableNetwork).toBe(0)
        expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_STALE)
        stop()
    })

    it('removes its listeners on uninstall', () => {
        const { windowObject, stop } = install({ db: createFakeDb(['ok']) })
        expect(windowObject.listenerCount('offline')).toBe(1)
        stop()
        expect(windowObject.listenerCount('offline')).toBe(0)
    })

    describe('the staleness monitor', () => {
        it('probes only after the silence threshold, and never straight to stale', async () => {
            const db = createFakeDb(['ok'])
            let clock = 1000
            const { stop } = install({
                db,
                intervalMs: 10,
                staleAfterMs: 5000,
                now: () => clock,
            })

            await new Promise(resolve => setTimeout(resolve, 30))
            expect(db.calls.get).toBe(0) // silent, but not long enough to be suspect

            clock += 6000
            await new Promise(resolve => setTimeout(resolve, 30))
            expect(db.calls.get).toBeGreaterThan(0)
            expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_LIVE)
            stop()
        })

        it('does not keep retrying into a hidden tab once stale, but does not give up either', async () => {
            const db = createFakeDb(['unavailable'])
            const { documentObject, stop } = install({ db, staleRetryBaseMs: 5 })

            await evaluateConnectionHealth({ trigger: 'test' })
            expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_STALE)
            const probesWhenStale = db.calls.get

            documentObject.visibilityState = 'hidden'
            await new Promise(resolve => setTimeout(resolve, 40))
            expect(db.calls.get).toBe(probesWhenStale)

            // Still armed: becoming visible again must resume the retries rather
            // than leave the session stuck in stale forever.
            documentObject.visibilityState = 'visible'
            await new Promise(resolve => setTimeout(resolve, 60))
            expect(db.calls.get).toBeGreaterThan(probesWhenStale)
            stop()
        })

        it('stands down entirely while the tab is hidden', async () => {
            const db = createFakeDb(['ok'])
            let clock = 1000
            const { documentObject, stop } = install({
                db,
                intervalMs: 10,
                staleAfterMs: 5000,
                now: () => clock,
            })
            documentObject.visibilityState = 'hidden'

            clock += 60000
            await new Promise(resolve => setTimeout(resolve, 30))

            expect(db.calls.get).toBe(0)
            stop()
        })
    })

    describe('handleAppResume', () => {
        it('does nothing below the probe threshold — a short resume must cost nothing', async () => {
            const db = createFakeDb(['ok'])
            const { stop } = install({ db })

            await handleAppResume({ hiddenMs: 5000, probeAfterMs: 30000 })

            expect(db.calls.get).toBe(0)
            stop()
        })

        it('probes above the threshold', async () => {
            const db = createFakeDb(['ok'])
            const { stop } = install({ db })

            await handleAppResume({ hiddenMs: 120000, probeAfterMs: 30000 })

            expect(db.calls.get).toBe(1)
            stop()
        })
    })

    describe('recoverStalledTaskWrites', () => {
        it('restarts even when reads work, without using a read as proof of write progress', async () => {
            const db = createFakeDb(['ok'])
            const { stop } = install({ db })
            expect(await recoverStalledTaskWrites()).toBe(true)
            expect(db.calls).toEqual({ get: 0, disableNetwork: 1, enableNetwork: 1 })
            stop()
        })

        it('respects manual offline and browser offline states', async () => {
            const db = createFakeDb(['ok'])
            const { stop } = install({ db })
            await continueOffline()
            expect(await recoverStalledTaskWrites()).toBe(false)
            expect(db.calls.enableNetwork).toBe(0)
            stop()
            resetConnectionHealthForTests()
            const offline = install({ db, offline: true })
            const previousDisables = db.calls.disableNetwork
            expect(await recoverStalledTaskWrites()).toBe(false)
            expect(db.calls.disableNetwork).toBe(previousDisables)
            offline.stop()
        })

        it('does not re-enable the network if the browser goes offline during the restart', async () => {
            const db = createFakeDb(['ok'])
            let offline = false
            db.disableNetwork = async () => {
                offline = true
            }
            const { stop } = install({ db, isOffline: () => offline })
            await recoverStalledTaskWrites()
            expect(db.calls.enableNetwork).toBe(0)
            stop()
        })

        it('keeps a connection this hidden tab handed to a visible tab handed over (AT-2907)', async () => {
            const db = createFakeDb(['ok'])
            const { stop } = install({ db })
            setFirestoreNetworkReleasedToVisibleTab(true)
            try {
                expect(await recoverStalledTaskWrites()).toBe(true)
                expect(db.calls).toEqual({ get: 0, disableNetwork: 1, enableNetwork: 0 })
            } finally {
                setFirestoreNetworkReleasedToVisibleTab(false)
                stop()
            }
        })

        it('replaces a blocked client only after the grace period and an independent server check', async () => {
            const db = createFakeDb(['ok'], { disableNetwork: 'hang' })
            const requestClientReload = jest.fn(() => true)
            const { stop } = install({
                db,
                firestoreRestartTimeoutMs: 5,
                firestoreRestartReloadGraceMs: 20,
                probeServerDirectly: () => Promise.resolve({ exists: true }),
                requestClientReload,
            })
            expect(await recoverStalledTaskWrites()).toBe(false)
            // Slow is not dead: the restart may still be queued behind a task write.
            expect(requestClientReload).not.toHaveBeenCalled()
            await new Promise(resolve => setTimeout(resolve, 40))
            expect(requestClientReload).toHaveBeenCalledWith('restart_timeout')
            stop()
        })

        it('keeps a client whose slow restart settles inside the grace period', async () => {
            const db = createFakeDb(['ok'])
            let finishDisable
            db.disableNetwork = () => new Promise(resolve => (finishDisable = resolve))
            const requestClientReload = jest.fn(() => true)
            const { stop } = install({
                db,
                firestoreRestartTimeoutMs: 5,
                firestoreRestartReloadGraceMs: 40,
                probeServerDirectly: () => Promise.resolve({ exists: true }),
                requestClientReload,
            })
            expect(await recoverStalledTaskWrites()).toBe(false)
            finishDisable()
            await new Promise(resolve => setTimeout(resolve, 60))
            expect(db.calls.enableNetwork).toBe(1)
            expect(requestClientReload).not.toHaveBeenCalled()
            stop()
        })

        it('replaces the client at once when a slow restart is finally rejected', async () => {
            const db = createFakeDb(['ok'])
            let failDisable
            db.disableNetwork = () => new Promise((_, reject) => (failDisable = reject))
            const requestClientReload = jest.fn(() => true)
            const { stop } = install({
                db,
                firestoreRestartTimeoutMs: 5,
                firestoreRestartReloadGraceMs: 100000,
                probeServerDirectly: () => Promise.resolve({ exists: true }),
                requestClientReload,
            })
            expect(await recoverStalledTaskWrites()).toBe(false)
            failDisable(new Error('queue failed'))
            await new Promise(resolve => setTimeout(resolve, 10))
            expect(requestClientReload).toHaveBeenCalledWith('restart_failed')
            stop()
        })

        it('does not reload if Continue offline is selected during the independent check', async () => {
            const db = createFakeDb(['ok'], { enableNetwork: 'fail' })
            const requestClientReload = jest.fn(() => true)
            const { stop } = install({
                db,
                probeServerDirectly: async () => {
                    await continueOffline()
                    return { exists: true }
                },
                requestClientReload,
            })
            expect(await recoverStalledTaskWrites()).toBe(false)
            expect(requestClientReload).not.toHaveBeenCalled()
            expect(isManualOfflineMode()).toBe(true)
            expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_OFFLINE)
            stop()
        })
    })

    describe('reconnectNow', () => {
        it('restarts the transport and reports the outcome', async () => {
            const db = createFakeDb(['ok'])
            const { tracked, stop } = install({ db })

            const outcome = await reconnectNow()

            expect(db.calls.disableNetwork).toBe(1)
            expect(outcome).toBe(CONNECTION_HEALTH_LIVE)
            expect(tracked.some(event => event.name === 'connection_manual_reconnect')).toBe(true)
            stop()
        })

        it('leaves the user in stale when the connection is genuinely dead', async () => {
            const db = createFakeDb(['unavailable'])
            const { stop } = install({ db })

            const outcome = await reconnectNow()

            expect(outcome).toBe(CONNECTION_HEALTH_STALE)
            stop()
        })

        it('exits manual offline before restarting and probing', async () => {
            const db = createFakeDb(['ok'])
            const { stop } = install({ db })
            await continueOffline()

            const outcome = await reconnectNow()

            expect(outcome).toBe(CONNECTION_HEALTH_LIVE)
            expect(isManualOfflineMode()).toBe(false)
            expect(db.calls.get).toBe(1)
            stop()
        })

        it('does not leave the UI waiting when the Firestore restart never settles', async () => {
            const db = createFakeDb(['ok'], { disableNetwork: 'hang' })
            const requestClientReload = jest.fn(() => true)
            const { tracked, stop } = install({
                db,
                firestoreRestartTimeoutMs: 5,
                firestoreRestartReloadGraceMs: 20,
                probeServerDirectly: () => Promise.resolve({ exists: true }),
                requestClientReload,
            })

            const outcome = await reconnectNow()

            expect(outcome).toBe(CONNECTION_HEALTH_STALE)
            expect(requestClientReload).not.toHaveBeenCalled()
            expect(tracked).toContainEqual({
                name: 'connection_manual_reconnect',
                params: { state_from: CONNECTION_HEALTH_LIVE, outcome: CONNECTION_HEALTH_STALE },
            })
            await new Promise(resolve => setTimeout(resolve, 40))
            expect(requestClientReload).toHaveBeenCalledWith('restart_timeout')
            stop()
        })

        it('requests a fresh client when Firestore rejects its own restart', async () => {
            const db = createFakeDb(['ok'], { enableNetwork: 'fail' })
            const requestClientReload = jest.fn(() => true)
            const { stop } = install({
                db,
                probeServerDirectly: () => Promise.resolve({ exists: true }),
                requestClientReload,
            })

            const outcome = await reconnectNow()

            expect(outcome).toBe(CONNECTION_HEALTH_STALE)
            expect(requestClientReload).toHaveBeenCalledWith('restart_failed')
            stop()
        })

        it('does not reload a stuck client when an independent server check is also unreachable', async () => {
            const db = createFakeDb(['ok'], { disableNetwork: 'hang' })
            const requestClientReload = jest.fn(() => true)
            const { stop } = install({
                db,
                firestoreRestartTimeoutMs: 5,
                firestoreRestartReloadGraceMs: 5,
                probeServerDirectly: () => Promise.reject(new Error('network unavailable')),
                requestClientReload,
            })

            const outcome = await reconnectNow()
            await new Promise(resolve => setTimeout(resolve, 30))

            expect(outcome).toBe(CONNECTION_HEALTH_STALE)
            expect(requestClientReload).not.toHaveBeenCalled()
            stop()
        })

        it('returns offline immediately without trying to restart an offline browser', async () => {
            const db = createFakeDb(['ok'], { disableNetwork: 'hang' })
            const requestClientReload = jest.fn(() => true)
            const { stop } = install({ db, offline: true, requestClientReload })

            const outcome = await reconnectNow()

            expect(outcome).toBe(CONNECTION_HEALTH_OFFLINE)
            expect(db.calls.disableNetwork).toBe(0)
            expect(requestClientReload).not.toHaveBeenCalled()
            stop()
        })
    })

    // 2026-12-25: after the Reload of an update the new page's Firestore hung, and nothing noticed
    // for six minutes.
    describe('the first seconds after a shell update', () => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
        // `cache` is what a cache read does: 'hang' is a blocked SDK queue.
        const createDb = ({ server, cache }) => {
            const db = createFakeDb(['ok'])
            const answer = behaviour =>
                behaviour === 'hang'
                    ? new Promise(() => {})
                    : behaviour === 'ok'
                      ? Promise.resolve({ exists: true })
                      : Promise.reject({ code: 'unavailable' })
            db.doc = () => ({ get: ({ source }) => answer(source === 'cache' ? cache : server) })
            return db
        }
        const installAfterUpdate = options => {
            const requestClientReload = jest.fn(() => true)
            const monitor = install({
                updateReloadCheckMs: 10,
                probeServerDirectly: () => Promise.resolve({ exists: true }),
                requestClientReload,
                ...options,
            })
            return { ...monitor, requestClientReload }
        }

        beforeEach(() => window.localStorage.removeItem(SHELL_UPDATE_RELOAD_KEY))

        it('replaces a client whose queue is blocked', async () => {
            markShellUpdateReload()
            const { requestClientReload, stop } = installAfterUpdate({
                db: createDb({ server: 'hang', cache: 'hang' }),
            })
            await wait(50)
            expect(requestClientReload).toHaveBeenCalledTimes(1)
            expect(requestClientReload).toHaveBeenCalledWith('update_reload_hang')
            stop()
        })

        it('checks one boot only, so the replacement page cannot reload again', async () => {
            markShellUpdateReload()
            installAfterUpdate({ db: createDb({ server: 'hang', cache: 'hang' }) }).stop()
            resetConnectionHealthForTests()
            const { requestClientReload, stop } = installAfterUpdate({
                db: createDb({ server: 'hang', cache: 'hang' }),
            })
            await wait(50)
            expect(requestClientReload).not.toHaveBeenCalled()
            stop()
        })

        it('ignores a marker left over from long ago', async () => {
            window.localStorage.setItem(
                SHELL_UPDATE_RELOAD_KEY,
                String(Date.now() - SHELL_UPDATE_RELOAD_MAX_AGE_MS - 1000)
            )
            const { requestClientReload, stop } = installAfterUpdate({
                db: createDb({ server: 'hang', cache: 'hang' }),
            })
            await wait(50)
            expect(requestClientReload).not.toHaveBeenCalled()
            stop()
        })

        it('does nothing once a server snapshot has arrived', async () => {
            markShellUpdateReload()
            const { requestClientReload, stop } = installAfterUpdate({
                db: createDb({ server: 'hang', cache: 'hang' }),
            })
            markServerContact('snapshot')
            await wait(50)
            expect(requestClientReload).not.toHaveBeenCalled()
            stop()
        })

        it.each(['ok', 'unavailable'])(
            'rebuilds the connection instead of the page when the queue still works (cache read: %s)',
            async cache => {
                markShellUpdateReload()
                const db = createDb({ server: 'hang', cache })
                const { requestClientReload, stop } = installAfterUpdate({ db })
                await wait(60)
                expect(requestClientReload).not.toHaveBeenCalled()
                expect(db.calls.disableNetwork).toBe(1)
                expect(getConnectionHealth()).toBe(CONNECTION_HEALTH_STALE)
                stop()
            }
        )

        it('keeps the page while the server cannot be reached, then replaces the client', async () => {
            markShellUpdateReload()
            let online = false
            const { requestClientReload, stop } = installAfterUpdate({
                db: createDb({ server: 'hang', cache: 'hang' }),
                probeServerDirectly: () => (online ? Promise.resolve({}) : Promise.reject(new Error('network'))),
            })
            await wait(60)
            expect(requestClientReload).not.toHaveBeenCalled()
            online = true
            await wait(60)
            expect(requestClientReload).toHaveBeenCalledWith('update_reload_hang')
            stop()
        })

        it('waits while the page is hidden', async () => {
            markShellUpdateReload()
            const { documentObject, requestClientReload, stop } = installAfterUpdate({
                db: createDb({ server: 'hang', cache: 'hang' }),
            })
            documentObject.visibilityState = 'hidden'
            await wait(60)
            expect(requestClientReload).not.toHaveBeenCalled()
            documentObject.visibilityState = 'visible'
            await wait(60)
            expect(requestClientReload).toHaveBeenCalledWith('update_reload_hang')
            stop()
        })
    })
})
