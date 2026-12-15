/**
 * The iOS shell's web bundle arrives over the air (utils/shellOtaUpdater.js). 2026-12-14, Karsten:
 * "Wenn es ein Update gibt sollte es wieder das Reload needed popup geben und wenn ich das drücke,
 * dann wird die app halt neu geladen." Every deliberate reload goes through `appReloader.reload`,
 * so that is where a queued bundle takes the place of `location.reload()` (which would boot the old
 * bundle again), and a release published mid-session waits for its bundle before the popup shows.
 */

const mockApply = jest.fn()
const mockCheckNow = jest.fn()
jest.mock('../../utils/shellOtaUpdater', () => ({
    applyQueuedShellUpdate: (...args) => mockApply(...args),
    checkShellOtaNow: (...args) => mockCheckNow(...args),
}))

const mockReloadIntoLatest = jest.fn(() => Promise.resolve())
jest.mock('../../utils/serviceWorkerActivation', () => ({
    reloadIntoLatestBundle: (...args) => mockReloadIntoLatest(...args),
}))

const mockStoreState = { alldoneVersion: { major: 1, minor: 4, patch: 0 } }
jest.mock('../../redux/store', () => ({
    getState: () => mockStoreState,
    dispatch: jest.fn(),
}))

let mockWatchCallback = null
jest.mock('../../utils/BackendBridge', () => ({
    getAllDoneVersion: jest.fn(),
    watchAllDoneVersion: jest.fn(callback => {
        mockWatchCallback = callback
    }),
}))

jest.mock('../../redux/actions', () => ({
    hideConfirmPopup: jest.fn(() => ({ type: 'hideConfirmPopup' })),
    setNewVersion: jest.fn(version => ({ type: 'setNewVersion', version })),
    setShowOptionalVersionNotification: jest.fn(value => ({ type: 'setShowOptionalVersionNotification', value })),
    setShowSideBarVersionRefresher: jest.fn(value => ({ type: 'setShowSideBarVersionRefresher', value })),
    setVersion: jest.fn(version => ({ type: 'setVersion', version })),
    showConfirmPopup: jest.fn(data => ({ type: 'showConfirmPopup', data })),
}))

jest.mock('@react-native-async-storage/async-storage', () => ({
    getItem: jest.fn(() => Promise.resolve('1')),
    setItem: jest.fn(() => Promise.resolve()),
}))

const mockSelectRandomSomedayTask = jest.fn(() => Promise.resolve(null))
jest.mock('../../utils/backends/Tasks/randomSomedayTask', () => ({
    selectRandomSomedayTask: (...args) => mockSelectRandomSomedayTask(...args),
}))

const store = require('../../redux/store')
const { appReloader, deleteCacheAndRefresh, storeVersion } = require('../../utils/Observers')
const Backend = require('../../utils/BackendBridge')

beforeEach(() => {
    delete window.Capacitor
    mockApply.mockReset()
    mockCheckNow.mockReset()
    mockReloadIntoLatest.mockClear()
    mockSelectRandomSomedayTask.mockClear()
    store.dispatch.mockClear()
})

describe('appReloader.reload in the iOS shell', () => {
    it('switches to the queued bundle instead of reloading the old one', async () => {
        mockApply.mockResolvedValue(true)
        await appReloader.reload()
        expect(mockApply).toHaveBeenCalled()
        expect(mockReloadIntoLatest).not.toHaveBeenCalled()
    })

    it('reloads the ordinary way when no bundle is queued (and in a browser)', async () => {
        mockApply.mockResolvedValue(false)
        await appReloader.reload()
        expect(mockReloadIntoLatest).toHaveBeenCalled()
    })

    it('skips pre-reload Someday Firestore queries inside the Capacitor shell before switching bundles', async () => {
        window.Capacitor = { isNativePlatform: () => true }
        mockStoreState.loggedUser = { uid: 'u1' }
        mockApply.mockResolvedValue(true)

        await deleteCacheAndRefresh()

        expect(mockSelectRandomSomedayTask).not.toHaveBeenCalled()
        expect(mockApply).toHaveBeenCalled()
        delete mockStoreState.loggedUser
    })
})

describe('a release published while the app is open', () => {
    const watchFires = async newVersion => {
        Backend.getAllDoneVersion.mockResolvedValue({ major: 1, minor: 4, patch: 1 })
        await storeVersion()
        await new Promise(resolve => setTimeout(resolve, 0))
        store.dispatch.mockClear()
        mockWatchCallback(newVersion)
    }
    const dispatchedTypes = () =>
        store.dispatch.mock.calls.flatMap(([a]) => (Array.isArray(a) ? a : [a])).map(a => a.type)

    it('in the shell fetches the bundle first and does not show the popup yet', async () => {
        mockCheckNow.mockReturnValue(true)
        await watchFires({ major: 1, minor: 5, patch: 0 })
        expect(mockCheckNow).toHaveBeenCalled()
        expect(dispatchedTypes()).toEqual(['setNewVersion'])
    })

    // A mandatory release's popup used to come at once in the shell too, and its Reload restarted
    // the old bundle (2026-12-14). The updater shows it once the bundle is here.
    it('in the shell fetches the bundle first for a mandatory release too', async () => {
        mockCheckNow.mockReturnValue(true)
        await watchFires({ major: 1, minor: 5, patch: 0, isMandatory: true })
        expect(dispatchedTypes()).toEqual(['setNewVersion'])
    })

    it('in a browser shows the mandatory popup at once, as before', async () => {
        mockCheckNow.mockReturnValue(false)
        await watchFires({ major: 1, minor: 5, patch: 0, isMandatory: true })
        expect(dispatchedTypes()).toContain('showConfirmPopup')
    })

    it('in a browser shows the popup at once, as before', async () => {
        mockCheckNow.mockReturnValue(false)
        await watchFires({ major: 1, minor: 5, patch: 0 })
        expect(dispatchedTypes()).toContain('setShowOptionalVersionNotification')
    })
})
