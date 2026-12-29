import keepIosWatchCredential, { ensureIosWatchCredential } from './iosWatchCredential'

jest.mock('./backends/firestore', () => ({ mintIosWidgetToken: jest.fn() }))

const ENDPOINT = 'https://europe-west1-alldonealeph.cloudfunctions.net/iosWidgetTasks'

// The native side: remembers the token and reports changes.
const createPlugin = stored => {
    const listeners = []
    const remove = jest.fn()
    const credential = { installationId: 'watch-installation', isWatchAppInstalled: true, ...stored }
    return {
        credential,
        remove,
        emitChange: () => listeners.forEach(listener => listener({})),
        getCredential: jest.fn(async () => ({ ...credential })),
        setCredential: jest.fn(async value => void Object.assign(credential, value)),
        addListener: jest.fn((name, listener) => {
            listeners.push(listener)
            return Promise.resolve({ remove })
        }),
    }
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('Apple Watch credential', () => {
    it('stores a token for the installation ID of the watch', async () => {
        const plugin = createPlugin()
        const mintToken = jest.fn(async () => ({ token: 'new', endpointUrl: ENDPOINT }))
        await expect(ensureIosWatchCredential('u1', { plugin, mintToken })).resolves.toBe(true)
        expect(mintToken).toHaveBeenCalledWith('watch-installation')
        expect(plugin.setCredential).toHaveBeenCalledWith({
            installationId: 'watch-installation',
            userId: 'u1',
            token: 'new',
            endpointUrl: ENDPOINT,
        })
    })

    it('fetches no token without the watch app, but does once it is installed', async () => {
        const plugin = createPlugin({ isWatchAppInstalled: false })
        const mintToken = jest.fn(async () => ({ token: 'new', endpointUrl: ENDPOINT }))
        const stop = keepIosWatchCredential('u1', { plugin, mintToken })
        await flush()
        expect(mintToken).not.toHaveBeenCalled()

        plugin.credential.isWatchAppInstalled = true
        plugin.emitChange()
        await flush()
        expect(plugin.credential.token).toBe('new')

        // Another change with a valid token fetches nothing.
        plugin.emitChange()
        await flush()
        expect(mintToken).toHaveBeenCalledTimes(1)

        // The server refused it: the native side drops it and reports a change.
        plugin.credential.token = ''
        plugin.emitChange()
        await flush()
        expect(mintToken).toHaveBeenCalledTimes(2)

        stop()
        await flush()
        expect(plugin.remove).toHaveBeenCalled()
        plugin.credential.token = ''
        plugin.emitChange()
        await flush()
        expect(mintToken).toHaveBeenCalledTimes(2)
    })

    it('stores nothing once a logout has invalidated the request', async () => {
        const { invalidateIosWatchCredentialProvisioning } = require('./CapacitorShell')
        const plugin = createPlugin()
        const mintToken = jest.fn(async () => {
            invalidateIosWatchCredentialProvisioning()
            return { token: 'new', endpointUrl: ENDPOINT }
        })
        await expect(ensureIosWatchCredential('u1', { plugin, mintToken })).resolves.toBe(false)
        expect(plugin.setCredential).not.toHaveBeenCalled()
    })

    it('does nothing in a browser or an app built before the watch app', async () => {
        await expect(ensureIosWatchCredential('u1')).resolves.toBe(false)
        expect(keepIosWatchCredential('u1')).toBeUndefined()
    })
})
