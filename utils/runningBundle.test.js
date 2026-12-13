import {
    checkRunningBundleIsDeployed,
    getMainBundlePath,
    RUNNING_BUNDLE_CURRENT,
    RUNNING_BUNDLE_STALE,
    RUNNING_BUNDLE_UNKNOWN,
} from './runningBundle'

const pageWith = src => ({ scripts: [{ src: 'https://my.alldone.app/vendor.js' }, { src }] })
const hosting = (html, ok = true) => jest.fn(() => Promise.resolve({ ok, text: () => Promise.resolve(html) }))
const notInShell = () => false

const RUNNING = 'https://my.alldone.app/static/js/main.aaa111.js'
const INDEX_SAME = '<script defer src="/static/js/main.aaa111.js"></script>'
const INDEX_NEWER = '<script defer src="/static/js/main.bbb222.js"></script>'

describe('getMainBundlePath', () => {
    it('extracts the hashed main bundle from a URL or an HTML document', () => {
        expect(getMainBundlePath(RUNNING)).toBe('/static/js/main.aaa111.js')
        expect(getMainBundlePath(INDEX_NEWER)).toBe('/static/js/main.bbb222.js')
        expect(getMainBundlePath('<html></html>')).toBeNull()
    })
})

describe('checkRunningBundleIsDeployed', () => {
    it('is current when hosting serves the running main bundle', async () => {
        const fetchImpl = hosting(INDEX_SAME)
        const result = await checkRunningBundleIsDeployed({
            documentObject: pageWith(RUNNING),
            fetchImpl,
            inShell: notInShell,
        })
        expect(result).toBe(RUNNING_BUNDLE_CURRENT)
        expect(fetchImpl.mock.calls[0][1]).toEqual({ cache: 'no-store' })
    })

    it('is stale when hosting serves a different main bundle', async () => {
        const result = await checkRunningBundleIsDeployed({
            documentObject: pageWith(RUNNING),
            fetchImpl: hosting(INDEX_NEWER),
            inShell: notInShell,
        })
        expect(result).toBe(RUNNING_BUNDLE_STALE)
    })

    it('is unknown when hosting cannot be reached or answers badly', async () => {
        const offline = jest.fn(() => Promise.reject(new TypeError('Failed to fetch')))
        expect(
            await checkRunningBundleIsDeployed({
                documentObject: pageWith(RUNNING),
                fetchImpl: offline,
                inShell: notInShell,
            })
        ).toBe(RUNNING_BUNDLE_UNKNOWN)
        expect(
            await checkRunningBundleIsDeployed({
                documentObject: pageWith(RUNNING),
                fetchImpl: hosting('', false),
                inShell: notInShell,
            })
        ).toBe(RUNNING_BUNDLE_UNKNOWN)
    })

    it('is unknown when hosting does not answer in time', async () => {
        const never = jest.fn(() => new Promise(() => {}))
        const result = await checkRunningBundleIsDeployed({
            documentObject: pageWith(RUNNING),
            fetchImpl: never,
            inShell: notInShell,
            timeoutMs: 5,
        })
        expect(result).toBe(RUNNING_BUNDLE_UNKNOWN)
    })

    it('is unknown when the running bundle cannot be identified', async () => {
        const result = await checkRunningBundleIsDeployed({
            documentObject: { scripts: [] },
            fetchImpl: hosting(INDEX_SAME),
            inShell: notInShell,
        })
        expect(result).toBe(RUNNING_BUNDLE_UNKNOWN)
    })

    it('is current inside the native shell, where a reload boots the same local files', async () => {
        const fetchImpl = hosting(INDEX_NEWER)
        const result = await checkRunningBundleIsDeployed({
            documentObject: pageWith(RUNNING),
            fetchImpl,
            inShell: () => true,
        })
        expect(result).toBe(RUNNING_BUNDLE_CURRENT)
        expect(fetchImpl).not.toHaveBeenCalled()
    })
})
