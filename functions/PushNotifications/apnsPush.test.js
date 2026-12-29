jest.mock('firebase-admin', () => ({ firestore: jest.fn() }))
const mockEnv = jest.fn(() => ({}))
jest.mock('../envFunctionsHelper', () => ({ getEnvFunctions: () => mockEnv() }))

const { createDb } = require('./testFirestore')
const { sendIosPush } = require('./apnsPush')

const MESSAGE = { title: 'Project', subtitle: 'Task', body: 'Anna: done', link: 'https://x/y', threadId: 'p1/t1' }
const devices = () =>
    createDb({
        'iosPushTokens/a': { userId: 'u1', token: 'aa', sandbox: false },
        'iosPushTokens/b': { userId: 'u1', token: 'bb', sandbox: true },
        'iosPushTokens/c': { userId: 'u2', token: 'cc', sandbox: false },
    })
const getCredentials = () => ({ keyId: 'k', teamId: 't', privateKey: 'p' })

describe('sendIosPush', () => {
    beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => {}))
    afterEach(() => jest.restoreAllMocks())

    it('shows the message on every device of the user, and carries the link', async () => {
        const send = jest.fn(async () => ({ status: 200, reason: '' }))
        await sendIosPush(devices(), 'u1', MESSAGE, { send, getCredentials })
        expect(send.mock.calls.map(([device]) => device)).toEqual([
            { token: 'aa', sandbox: false },
            { token: 'bb', sandbox: true },
        ])
        expect(send.mock.calls[0][1]).toEqual({
            aps: {
                alert: { title: 'Project', subtitle: 'Task', body: 'Anna: done' },
                sound: 'default',
                'thread-id': 'p1/t1',
            },
            link: 'https://x/y',
        })
    })

    it('forgets a phone that no longer has the app, and keeps one Apple could not serve', async () => {
        const crypto = require('crypto')
        const idOf = token => crypto.createHash('sha256').update(token).digest('hex')
        const db = createDb({
            [`iosPushTokens/${idOf('aa')}`]: { userId: 'u1', token: 'aa' },
            [`iosPushTokens/${idOf('bb')}`]: { userId: 'u1', token: 'bb' },
        })
        const send = async ({ token }) =>
            token === 'aa' ? { status: 410, reason: 'Unregistered' } : { status: 503, reason: 'ServiceUnavailable' }
        await sendIosPush(db, 'u1', MESSAGE, { send, getCredentials })
        expect([...db.store.values()].map(({ token }) => token)).toEqual(['bb'])
    })

    it('still serves the other phones when one fails, and never throws', async () => {
        const send = jest.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ status: 200 })
        await sendIosPush(devices(), 'u1', MESSAGE, { send, getCredentials })
        expect(send).toHaveBeenCalledTimes(2)
    })

    it('sends nothing without the APNs key', async () => {
        const send = jest.fn()
        await sendIosPush(devices(), 'u1', MESSAGE, { send })
        expect(send).not.toHaveBeenCalled()
        expect(console.warn).toHaveBeenCalledTimes(1)
    })
})
