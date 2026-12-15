/**
 * @jest-environment jsdom
 *
 * A release flagged mandatory in the iOS shell (2026-12-14). The blocking "needs to reload" popup
 * used to appear at once, and its Reload restarted the OLD bundle because the new one had not been
 * downloaded yet. utils/Observers.js now leaves the release to the updater in the shell, and the
 * updater shows the mandatory popup instead of the optional one once the bundle is queued.
 */

jest.mock('./backends/firestore', () => ({
    getDb: () => ({ terminate: () => Promise.resolve() }),
    getHostingUrl: () => 'https://hosting.example',
}))

const mockState = {}
const mockDispatch = jest.fn()
jest.mock('../redux/store', () => ({
    __esModule: true,
    default: { getState: () => mockState, dispatch: (...args) => mockDispatch(...args) },
}))
jest.mock('../redux/actions', () => ({
    setNewVersion: version => ({ type: 'setNewVersion', version }),
    setShowSideBarVersionRefresher: value => ({ type: 'setShowSideBarVersionRefresher', value }),
    setShowOptionalVersionNotification: value => ({ type: 'setShowOptionalVersionNotification', value }),
    showConfirmPopup: data => ({ type: 'showConfirmPopup', data }),
}))

const RUNNING = { version: 'aaa111', channel: 'ci' }
const LATEST = { version: 'bbb222', channel: 'ci', url: '/ota/bundle-bbb222.zip' }

const createUpdater = () => ({
    notifyAppReady: jest.fn(() => Promise.resolve()),
    download: jest.fn(() => Promise.resolve({ id: 'b2', version: LATEST.version })),
    setMultiDelay: jest.fn(() => Promise.resolve()),
    next: jest.fn(() => Promise.resolve()),
    set: jest.fn(() => Promise.resolve()),
    getNextBundle: jest.fn(() => Promise.resolve(null)),
})

const flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0))
}

const dispatched = () => mockDispatch.mock.calls.flatMap(([a]) => (Array.isArray(a) ? a : [a]))

describe('shell update for a mandatory release', () => {
    let updater
    let checkShellOtaNow

    beforeEach(() => {
        mockDispatch.mockClear()
        Object.keys(mockState).forEach(key => delete mockState[key])
        mockState.alldoneVersion = { major: 1, minor: 4, patch: 0 }
        updater = createUpdater()
        window.Capacitor = { isNativePlatform: () => true, Plugins: { CapacitorUpdater: updater } }
        global.fetch = jest.fn(url =>
            Promise.resolve({ ok: true, json: () => Promise.resolve(url.includes('latest') ? LATEST : RUNNING) })
        )
        jest.isolateModules(() => {
            ;({ checkShellOtaNow } = require('./shellOtaUpdater'))
        })
        jest.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => {
        delete window.Capacitor
        delete global.fetch
        console.log.mockRestore()
    })

    it('checks the bundle at the app root when a release arrives on a project route', async () => {
        const previous = window.location.href
        try {
            window.history.replaceState(null, '', '/projects/tasks/open?assistant=chat')
            global.fetch.mockImplementation(async url => {
                const path = new URL(url, document.baseURI).pathname
                const info = { '/ota-version.json': RUNNING, '/ota/latest.json': LATEST }[path]
                return { ok: !!info, json: async () => info }
            })
            checkShellOtaNow()
            await flush()
            expect(updater.next).toHaveBeenCalledWith({ id: 'b2' })
            expect(dispatched()).toContainEqual({ type: 'setShowOptionalVersionNotification', value: true })
        } finally {
            window.history.replaceState(null, '', previous)
        }
    })

    it('shows the blocking popup only once the new bundle is queued, not the optional one', async () => {
        mockState.alldoneNewVersion = { major: 1, minor: 5, patch: 0, isMandatory: true }
        expect(checkShellOtaNow()).toBe(true)
        await flush()

        expect(updater.download).toHaveBeenCalled()
        expect(updater.next).toHaveBeenCalledWith({ id: 'b2' })
        expect(updater.next.mock.invocationCallOrder[0]).toBeLessThan(mockDispatch.mock.invocationCallOrder[0])
        const actions = dispatched()
        expect(actions).toContainEqual({
            type: 'showConfirmPopup',
            data: { trigger: 'CONFIRM POPUP MANDATORY NOTIFICATION', object: {} },
        })
        expect(actions).toContainEqual({ type: 'setShowOptionalVersionNotification', value: false })
    })

    it('still shows the blocking popup after the optional one was offered for the same bundle', async () => {
        mockState.alldoneNewVersion = { major: 1, minor: 5, patch: 0 }
        checkShellOtaNow()
        await flush()
        expect(dispatched()).toContainEqual({ type: 'setShowOptionalVersionNotification', value: true })

        mockDispatch.mockClear()
        mockState.alldoneNewVersion = { major: 1, minor: 6, patch: 0, isMandatory: true }
        updater.getNextBundle.mockResolvedValue({ id: 'b2', version: LATEST.version })
        checkShellOtaNow()
        await flush()
        expect(dispatched().map(a => a.type)).toContain('showConfirmPopup')
    })

    it('keeps offering the optional popup for an ordinary release', async () => {
        mockState.alldoneNewVersion = { major: 1, minor: 5, patch: 0 }
        checkShellOtaNow()
        await flush()
        const types = dispatched().map(a => a.type)
        expect(types).toContain('setShowOptionalVersionNotification')
        expect(types).not.toContain('showConfirmPopup')
    })
})
