const { createDb } = require('./testFirestore')
const {
    registerIosPushToken,
    unregisterIosPushToken,
    getIosPushTokens,
    deleteIosPushTokensOfUser,
} = require('./iosPushTokens')

const TOKEN = 'ab'.repeat(32)
const request = (uid, data = { token: TOKEN, sandbox: true }) => ({ auth: uid ? { uid } : null, data })

describe('iOS push tokens', () => {
    it('belong to the account that registered last on the phone', async () => {
        const db = createDb()
        await registerIosPushToken(db, request('u1'))
        await registerIosPushToken(db, request('u2', { token: TOKEN.toUpperCase() }))
        expect(await getIosPushTokens(db, 'u1')).toEqual([])
        expect(await getIosPushTokens(db, 'u2')).toEqual([expect.objectContaining({ token: TOKEN, sandbox: false })])
    })

    it('are only removed by their own account', async () => {
        const db = createDb()
        await registerIosPushToken(db, request('u1'))
        await unregisterIosPushToken(db, request('u2'))
        expect(db.store.size).toBe(1)
        await unregisterIosPushToken(db, request('u1'))
        expect(db.store.size).toBe(0)
    })

    it('go with a deleted account', async () => {
        const db = createDb()
        await registerIosPushToken(db, request('u1'))
        await registerIosPushToken(db, request('u2', { token: 'cd'.repeat(32) }))
        await deleteIosPushTokensOfUser(db, 'u1')
        expect([...db.store.values()].map(({ userId }) => userId)).toEqual(['u2'])
    })

    it.each([
        ['nobody', request(null), 'unauthenticated'],
        ['something that is no token', request('u1', { token: '../users/u2' }), 'invalid-argument'],
        ['no data', request('u1', null), 'invalid-argument'],
    ])('refuse %s', async (_name, bad, code) => {
        await expect(registerIosPushToken(createDb(), bad)).rejects.toMatchObject({ code })
    })
})
