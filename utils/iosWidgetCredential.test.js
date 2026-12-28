import { ensureIosWidgetCredential } from './iosWidgetCredential'

jest.mock('./backends/firestore', () => ({ mintIosWidgetToken: jest.fn() }))

const ENDPOINT = 'https://europe-west1-alldonealeph.cloudfunctions.net/iosWidgetTasks'
const createPlugin = stored => ({
    getCredential: jest.fn(async () => ({ installationId: 'installation-1', ...stored })),
    setCredential: jest.fn(async () => undefined),
})

describe('iOS widget credential', () => {
    it('keeps the stored credential of the same user', async () => {
        const plugin = createPlugin({ userId: 'u1', token: 'token', endpointUrl: ENDPOINT })
        const mintToken = jest.fn()
        await expect(ensureIosWidgetCredential('u1', { plugin, mintToken })).resolves.toBe(true)
        expect(mintToken).not.toHaveBeenCalled()
    })

    it.each([
        ['another user', { userId: 'u0', token: 'old', endpointUrl: ENDPOINT }],
        ['a token the server refused (the widget removed it)', {}],
        ['a foreign endpoint', { userId: 'u1', token: 'old', endpointUrl: 'https://attacker.test/iosWidgetTasks' }],
        [
            "the share extension's endpoint",
            { userId: 'u1', token: 'old', endpointUrl: ENDPOINT.replace('iosWidgetTasks', 'iosShareTask') },
        ],
    ])('stores a new credential in place of %s', async (_name, stored) => {
        const plugin = createPlugin(stored)
        const mintToken = jest.fn(async () => ({ token: 'new', endpointUrl: ENDPOINT }))
        await expect(ensureIosWidgetCredential('u1', { plugin, mintToken })).resolves.toBe(true)
        expect(mintToken).toHaveBeenCalledWith('installation-1')
        expect(plugin.setCredential).toHaveBeenCalledWith({
            installationId: 'installation-1',
            userId: 'u1',
            token: 'new',
            endpointUrl: ENDPOINT,
        })
    })

    it('stores nothing once a logout has invalidated the request', async () => {
        const { invalidateIosWidgetCredentialProvisioning } = require('./CapacitorShell')
        const plugin = createPlugin({})
        const mintToken = jest.fn(async () => {
            invalidateIosWidgetCredentialProvisioning()
            return { token: 'new', endpointUrl: ENDPOINT }
        })
        await expect(ensureIosWidgetCredential('u1', { plugin, mintToken })).resolves.toBe(false)
        expect(plugin.setCredential).not.toHaveBeenCalled()
    })

    it('does nothing in a browser or an app built before the widget', async () => {
        await expect(ensureIosWidgetCredential('u1')).resolves.toBe(false)
    })
})
