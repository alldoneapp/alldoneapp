import fs from 'fs'
import path from 'path'

import {
    resolveOtaDecision,
    OTA_DECISION,
    installShellOtaUpdater,
    queueBundleForNextStart,
    checkShellOtaNow,
    SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS,
} from './shellOtaUpdater'
import { SHELL_UPDATE_RELOAD_KEY } from './shellUpdateReloadMarker'

const mockDb = { terminate: jest.fn(() => Promise.resolve()) }
const mockGlobalWatcherUnsub = {}
jest.mock('./backends/firestore', () => ({
    getDb: () => mockDb,
    getHostingUrl: () => '',
    globalWatcherUnsub: mockGlobalWatcherUnsub,
}))

const CI_CURRENT = { version: 'aaa111', channel: 'ci' }

describe('resolveOtaDecision', () => {
    it('applies when the deployed version differs', () => {
        expect(
            resolveOtaDecision(CI_CURRENT, { version: 'bbb222', channel: 'ci', url: '/ota/bundle-bbb222.zip' })
        ).toBe(OTA_DECISION.APPLY)
    })

    it('does nothing when already on the deployed version', () => {
        expect(
            resolveOtaDecision(CI_CURRENT, { version: 'aaa111', channel: 'ci', url: '/ota/bundle-aaa111.zip' })
        ).toBe(OTA_DECISION.UP_TO_DATE)
    })

    it('never updates FROM a local dev build', () => {
        expect(
            resolveOtaDecision(
                { version: 'dev', channel: 'local' },
                { version: 'bbb', channel: 'ci', url: '/ota/b.zip' }
            )
        ).toBe(OTA_DECISION.LOCAL_BUILD)
        expect(resolveOtaDecision(null, { version: 'bbb', channel: 'ci', url: '/ota/b.zip' })).toBe(
            OTA_DECISION.LOCAL_BUILD
        )
    })

    it('never updates TO a non-ci or malformed manifest', () => {
        expect(resolveOtaDecision(CI_CURRENT, { version: 'bbb', channel: 'local', url: '/ota/b.zip' })).toBe(
            OTA_DECISION.BAD_MANIFEST
        )
        expect(resolveOtaDecision(CI_CURRENT, null)).toBe(OTA_DECISION.BAD_MANIFEST)
        expect(
            resolveOtaDecision(CI_CURRENT, { version: 'bbb', channel: 'ci', url: 'https://evil.example/x.zip' })
        ).toBe(OTA_DECISION.BAD_MANIFEST)
        expect(resolveOtaDecision(CI_CURRENT, { version: '', channel: 'ci', url: '/ota/b.zip' })).toBe(
            OTA_DECISION.BAD_MANIFEST
        )
    })
})

describe('installShellOtaUpdater wiring', () => {
    // These two guard the exact pair of failures this file caused on master: a
    // second react-native-dotenv import that the production build cannot resolve,
    // and a private visibilitychange listener that the PT-4660 ratchet forbids.
    // Neither is reproducible from behaviour here — jest gets a generated .env
    // (ci/writeTestEnv.js) that the web build has no equivalent of, so the import
    // resolves fine in this environment and only ever breaks in the bundler.
    const source = fs.readFileSync(path.join(__dirname, 'shellOtaUpdater.js'), 'utf8')

    it('reads the hosting URL through firestore.js, not a second dotenv import', () => {
        // Only the BEGIN-ENVS blocks are env-substituted by ci/replace-envs.sh, so a
        // dotenv import anywhere else fails the production webpack build outright.
        expect(source).not.toMatch(/from\s*'react-native-dotenv'/)
        expect(source).toContain('getHostingUrl')
    })

    it('registers no visibilitychange listener of its own', () => {
        // utils/appResume.js owns the resume signal; AppNavigator passes the
        // returned callback to it as `onResume`.
        expect(source).not.toMatch(/addEventListener\(\s*'visibilitychange'/)
    })

    it('returns a callable no-op outside the Capacitor shell', () => {
        // A browser has no window.Capacitor, so the caller must still get something
        // it can hand to installAppResumeListener without a typeof check.
        const check = installShellOtaUpdater()
        expect(typeof check).toBe('function')
        expect(() => check()).not.toThrow()
    })
})

describe('queueBundleForNextStart', () => {
    const createUpdater = () => ({
        setMultiDelay: jest.fn(() => Promise.resolve()),
        next: jest.fn(() => Promise.resolve({ id: 'b1' })),
        set: jest.fn(() => Promise.resolve()),
    })

    it('queues the bundle for the next start and never reloads the running app', async () => {
        const updater = createUpdater()
        await queueBundleForNextStart(updater, { id: 'b1', version: 'bbb222' })
        expect(updater.setMultiDelay).toHaveBeenCalledWith({ delayConditions: [{ kind: 'kill' }] })
        expect(updater.next).toHaveBeenCalledWith({ id: 'b1' })
        expect(updater.set).not.toHaveBeenCalled()
        // The delay condition is in place before the bundle is queued.
        expect(updater.setMultiDelay.mock.invocationCallOrder[0]).toBeLessThan(updater.next.mock.invocationCallOrder[0])
    })

    it('still queues the bundle when the delay condition cannot be set', async () => {
        const updater = createUpdater()
        updater.setMultiDelay.mockRejectedValueOnce(new Error('unsupported'))
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        await queueBundleForNextStart(updater, { id: 'b1', version: 'bbb222' })
        expect(updater.next).toHaveBeenCalledWith({ id: 'b1' })
        expect(updater.set).not.toHaveBeenCalled()
        console.warn.mockRestore()
    })

    // The only immediate switch is the one the user asks for (applyQueuedShellUpdate, reached
    // through appReloader.reload). Checks and downloads never swap the running bundle.
    it('swaps the bundle immediately only in applyQueuedShellUpdate', () => {
        const source = fs.readFileSync(path.join(__dirname, 'shellOtaUpdater.js'), 'utf8')
        expect(source).not.toMatch(/updater\.reload\(/)
        expect(source.match(/updater\.set\(/g)).toHaveLength(1)
        const applyStart = source.indexOf('export const applyQueuedShellUpdate')
        const applyEnd = source.indexOf('\n}', applyStart)
        const setAt = source.indexOf('updater.set(')
        expect(setAt).toBeGreaterThan(applyStart)
        expect(setAt).toBeLessThan(applyEnd)
    })
})

describe('applyQueuedShellUpdate (the Reload of the update popup in the iOS shell)', () => {
    const load = () => {
        let mod
        jest.isolateModules(() => {
            mod = require('./shellOtaUpdater')
        })
        return mod
    }
    const createUpdater = (nextBundle = null) => ({
        setMultiDelay: jest.fn(() => Promise.resolve()),
        next: jest.fn(() => Promise.resolve()),
        set: jest.fn(() => Promise.resolve()),
        getNextBundle: jest.fn(() => Promise.resolve(nextBundle)),
    })

    beforeEach(() => {
        mockDb.terminate.mockClear()
        Object.keys(mockGlobalWatcherUnsub).forEach(key => delete mockGlobalWatcherUnsub[key])
    })

    it('switches to the bundle queued in this session, after detaching watchers and shutting Firestore down', async () => {
        const { queueBundleForNextStart: queue, applyQueuedShellUpdate } = load()
        const updater = createUpdater()
        const unsub = jest.fn()
        mockGlobalWatcherUnsub.tasks = unsub
        await queue(updater, { id: 'b7', version: 'ccc333' })

        await expect(applyQueuedShellUpdate(updater)).resolves.toBe(true)
        expect(unsub).toHaveBeenCalledTimes(1)
        expect(mockGlobalWatcherUnsub.tasks).toBeUndefined()
        expect(updater.set).toHaveBeenCalledWith({ id: 'b7' })
        expect(mockDb.terminate).toHaveBeenCalled()
        expect(unsub.mock.invocationCallOrder[0]).toBeLessThan(mockDb.terminate.mock.invocationCallOrder[0])
        expect(mockDb.terminate.mock.invocationCallOrder[0]).toBeLessThan(updater.set.mock.invocationCallOrder[0])
    })

    it('ignores a second Reload tap while the bundle switch is already in flight', async () => {
        const { applyQueuedShellUpdate } = load()
        let finishTerminate
        mockDb.terminate.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    finishTerminate = resolve
                })
        )
        const updater = createUpdater({ id: 'b9', version: 'ddd444' })

        const first = applyQueuedShellUpdate(updater)
        await Promise.resolve()
        const second = applyQueuedShellUpdate(updater)
        finishTerminate()

        await expect(Promise.all([first, second])).resolves.toEqual([true, true])
        expect(mockDb.terminate).toHaveBeenCalledTimes(1)
        expect(updater.set).toHaveBeenCalledTimes(1)
    })

    it('takes a bundle queued before this start from the plugin', async () => {
        const { applyQueuedShellUpdate } = load()
        const updater = createUpdater({ id: 'b9', version: 'ddd444' })
        await expect(applyQueuedShellUpdate(updater)).resolves.toBe(true)
        expect(updater.set).toHaveBeenCalledWith({ id: 'b9' })
    })

    it('leaves the ordinary reload to the caller when nothing is queued', async () => {
        const { applyQueuedShellUpdate, isShellUpdateReplacingPage } = load()
        for (const next of [null, { id: 'builtin', version: 'builtin' }]) {
            const updater = createUpdater(next)
            await expect(applyQueuedShellUpdate(updater)).resolves.toBe(false)
            expect(updater.set).not.toHaveBeenCalled()
        }
        expect(mockDb.terminate).not.toHaveBeenCalled()
        await expect(applyQueuedShellUpdate(null)).resolves.toBe(false)
        expect(isShellUpdateReplacingPage()).toBe(false)
    })

    it('reports a refused switch so the caller still reloads', async () => {
        const { applyQueuedShellUpdate } = load()
        const updater = createUpdater({ id: 'b9', version: 'ddd444' })
        updater.set.mockRejectedValueOnce(new Error('bundle missing'))
        jest.spyOn(console, 'error').mockImplementation(() => {})
        await expect(applyQueuedShellUpdate(updater)).resolves.toBe(false)
        console.error.mockRestore()
    })

    describe('when Firestore takes long to stop', () => {
        beforeEach(() => {
            jest.useFakeTimers()
            window.localStorage.removeItem(SHELL_UPDATE_RELOAD_KEY)
        })
        afterEach(() => jest.useRealTimers())

        // 2026-12-25: terminate() was still queued behind the initial sync after 5s, the switch went
        // ahead, and the new page's Firestore hung for six minutes.
        it('switches only once terminate() is done, also after more than 5 seconds', async () => {
            const { applyQueuedShellUpdate } = load()
            let finishTerminate
            mockDb.terminate.mockImplementationOnce(() => new Promise(resolve => (finishTerminate = resolve)))
            const updater = createUpdater({ id: 'b9', version: 'ddd444' })

            const result = applyQueuedShellUpdate(updater)
            await jest.advanceTimersByTimeAsync(12000)
            expect(mockDb.terminate).toHaveBeenCalledTimes(1)
            expect(updater.set).not.toHaveBeenCalled()

            finishTerminate()
            await expect(result).resolves.toBe(true)
            expect(updater.set).toHaveBeenCalledWith({ id: 'b9' })
            expect(window.localStorage.getItem(SHELL_UPDATE_RELOAD_KEY)).not.toBeNull()
        })

        it('leaves the bundle queued and the reload to the caller when it never stops', async () => {
            const { applyQueuedShellUpdate, isPreparingShellUpdate, subscribeShellUpdatePreparation } = load()
            mockDb.terminate.mockImplementationOnce(() => new Promise(() => {}))
            jest.spyOn(console, 'warn').mockImplementation(() => {})
            const updater = createUpdater({ id: 'b9', version: 'ddd444' })
            const seen = []
            const unsubscribe = subscribeShellUpdatePreparation(() => seen.push(isPreparingShellUpdate()))

            const result = applyQueuedShellUpdate(updater)
            await jest.advanceTimersByTimeAsync(SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS)
            await expect(result).resolves.toBe(false)
            // "Preparing update" is shown for the wait and goes away with it.
            expect(seen).toEqual([true, false])
            unsubscribe()
            expect(updater.set).not.toHaveBeenCalled()
            // The ordinary reload can meet the same IndexedDB lock, so the next page checks too.
            expect(window.localStorage.getItem(SHELL_UPDATE_RELOAD_KEY)).not.toBeNull()
            console.warn.mockRestore()
        })

        // AT-3384: the caller now reloads the page, and until then every listener still throws.
        it('still counts as replacing the page when the switch did not happen', async () => {
            const { applyQueuedShellUpdate, isShellUpdateReplacingPage, isShellUpdateTeardownError } = load()
            const terminated = Object.assign(new Error('The client has already been terminated.'), {
                code: 'failed-precondition',
            })
            mockDb.terminate.mockImplementationOnce(() => new Promise(() => {}))
            jest.spyOn(console, 'warn').mockImplementation(() => {})
            expect(isShellUpdateTeardownError(terminated)).toBe(false)

            const result = applyQueuedShellUpdate(createUpdater({ id: 'b9', version: 'ddd444' }))
            await jest.advanceTimersByTimeAsync(SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS)
            await expect(result).resolves.toBe(false)

            expect(isShellUpdateReplacingPage()).toBe(true)
            expect(isShellUpdateTeardownError(terminated)).toBe(true)
            const missingIndex = Object.assign(new Error('The query requires an index.'), {
                code: 'failed-precondition',
            })
            expect(isShellUpdateTeardownError(missingIndex)).toBe(false)
            console.warn.mockRestore()
        })

        it('still switches when terminate() fails, because the client has stopped', async () => {
            const { applyQueuedShellUpdate } = load()
            mockDb.terminate.mockImplementationOnce(() => Promise.reject(new Error('shutdown failed')))
            const updater = createUpdater({ id: 'b9', version: 'ddd444' })
            await expect(applyQueuedShellUpdate(updater)).resolves.toBe(true)
            expect(updater.set).toHaveBeenCalledWith({ id: 'b9' })
        })
    })

    it('checkShellOtaNow is a no-op outside the shell', () => {
        expect(checkShellOtaNow()).toBe(false)
    })
})
