import {
    APP_RELOAD_MARKER_MAX_AGE_MS,
    classifyBoot,
    getCapturedBoot,
    markAppReload,
    PAGE_LIFECYCLE_KEY,
    PENDING_APP_RELOAD_KEY,
    recordBootDiagnostics,
    resetBootDiagnosticsForTests,
    startBootDiagnostics,
} from './bootDiagnostics'

const createStorage = (initial = {}) => {
    const values = new Map(Object.entries(initial))
    return {
        getItem: key => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key),
        json: key => JSON.parse(values.get(key) || 'null'),
    }
}

const createTarget = (properties = {}) => {
    const listeners = {}
    return {
        ...properties,
        addEventListener: (type, fn) => (listeners[type] = [...(listeners[type] || []), fn]),
        removeEventListener: (type, fn) => (listeners[type] = (listeners[type] || []).filter(l => l !== fn)),
        dispatch: type => (listeners[type] || []).forEach(fn => fn()),
    }
}

const createPage = ({
    storage = createStorage(),
    navigationType = 'navigate',
    document: documentProperties = {},
} = {}) => {
    const windowObject = createTarget({
        localStorage: storage,
        performance: { getEntriesByType: () => [{ type: navigationType }] },
        matchMedia: () => ({ matches: false }),
        navigator: {},
    })
    const documentObject = createTarget({ visibilityState: 'visible', referrer: '', ...documentProperties })
    return { windowObject, documentObject, storage }
}

const NOW = 1_800_000_000_000
const lifecycle = { hidden: new Set(), visible: new Set() }
const subscriber = set => callback => {
    set.add(callback)
    return () => set.delete(callback)
}
const boot = (page, now = NOW) =>
    startBootDiagnostics({
        ...page,
        now: () => now,
        inShell: () => false,
        onPageHidden: subscriber(lifecycle.hidden),
        onPageVisible: subscriber(lifecycle.visible),
    })

beforeEach(() => {
    resetBootDiagnosticsForTests()
    lifecycle.hidden.clear()
    lifecycle.visible.clear()
})

describe('startBootDiagnostics', () => {
    it('classifies a boot right after a deliberate app reload and consumes the marker', () => {
        const storage = createStorage()
        markAppReload('version-change', { windowObject: { localStorage: storage }, now: () => NOW - 3000 })

        boot(createPage({ storage, navigationType: 'reload' }))

        expect(getCapturedBoot().reason).toBe('app-reload:version-change')
        expect(storage.getItem(PENDING_APP_RELOAD_KEY)).toBeNull()
    })

    it('ignores a stale app reload marker', () => {
        const storage = createStorage({
            [PENDING_APP_RELOAD_KEY]: JSON.stringify({
                reason: 'daily-lifecycle',
                at: NOW - APP_RELOAD_MARKER_MAX_AGE_MS - 1,
            }),
        })

        boot(createPage({ storage, navigationType: 'reload' }))

        expect(getCapturedBoot().reason).toBe('user-reload')
    })

    it('recognises a page the browser discarded in the background', () => {
        boot(createPage({ document: { wasDiscarded: true } }))
        expect(getCapturedBoot().reason).toBe('os-discarded')
    })

    it('recognises a cold start after the previous page was last seen hidden', () => {
        const storage = createStorage({
            [PAGE_LIFECYCLE_KEY]: JSON.stringify({ visibleAt: NOW - 60_000, hiddenAt: NOW - 45_000 }),
        })

        boot(createPage({ storage }))

        expect(getCapturedBoot()).toMatchObject({
            reason: 'cold-start-after-background',
            hiddenForMs: 45_000,
            previousPageEndedHidden: true,
        })
    })

    it('tracks this page visibility for the next boot', () => {
        const page = createPage()
        boot(page)
        expect(page.storage.json(PAGE_LIFECYCLE_KEY).visibleAt).toBe(NOW)

        lifecycle.hidden.forEach(callback => callback())
        expect(page.storage.json(PAGE_LIFECYCLE_KEY).hiddenAt).toBe(NOW)

        resetBootDiagnosticsForTests()
        boot(createPage({ storage: page.storage }), NOW + 10_000)
        expect(getCapturedBoot().reason).toBe('cold-start-after-background')
    })

    it('treats a page that was visible last as a fresh start', () => {
        const storage = createStorage({
            [PAGE_LIFECYCLE_KEY]: JSON.stringify({ visibleAt: NOW - 1000, hiddenAt: NOW - 5000 }),
        })
        boot(createPage({ storage }))
        expect(getCapturedBoot().reason).toBe('fresh-start')
    })
})

describe('classifyBoot', () => {
    it('ranks an app reload over every other signal', () => {
        expect(classifyBoot({ appReloadReason: 'stale-shell', wasDiscarded: true, navigationType: 'reload' })).toBe(
            'app-reload:stale-shell'
        )
        expect(classifyBoot({ navigationType: 'back_forward' })).toBe('back-forward')
    })
})

describe('recordBootDiagnostics', () => {
    it('records the boot once with the lifecycle facts only', () => {
        const storage = createStorage({
            [PAGE_LIFECYCLE_KEY]: JSON.stringify({ visibleAt: NOW - 60_000, hiddenAt: NOW - 45_000 }),
        })
        boot(createPage({ storage }))
        const record = jest.fn()

        expect(recordBootDiagnostics('user-1', record)).toBe(true)
        expect(recordBootDiagnostics('user-1', record)).toBe(false)

        expect(record).toHaveBeenCalledTimes(1)
        expect(record).toHaveBeenCalledWith('boot', {
            userId: 'user-1',
            reason: 'cold-start-after-background',
            elapsedMs: 45_000,
            errorCode: 'navigate',
            detail: 'mode=browser nav=navigate discarded=0 endedHidden=1 visibility=visible',
        })
    })

    it('records nothing before the boot was captured or without a user', () => {
        const record = jest.fn()
        expect(recordBootDiagnostics('user-1', record)).toBe(false)
        boot(createPage())
        expect(recordBootDiagnostics('', record)).toBe(false)
        expect(record).not.toHaveBeenCalled()
    })
})
