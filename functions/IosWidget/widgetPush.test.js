'use strict'

const crypto = require('crypto')

const { createProviderToken, refreshWidgetsOnAssistantMessage } = require('./widgetPush')
const { createDb } = require('./testFirestore')

const USER = 'user-1'
const chat = (amount, lastCommentOwnerId = 'anna', overrides = {}) => ({
    annaOwnerId: USER,
    commentsData: { amount, lastComment: 'Hi', lastCommentOwnerId },
    ...overrides,
})
const token = (overrides = {}) => ({ userId: USER, revoked: false, pushToken: 'aa', ...overrides })

async function notify(before, after, { answer = { status: 200, reason: '' }, credentials = {} } = {}) {
    const db = createDb({
        'iosWidgetTokens/phone': token(),
        'iosWidgetTokens/debug': token({ pushToken: 'bb', pushSandbox: true }),
        'iosWidgetTokens/silent': token({ pushToken: null }),
        'iosWidgetTokens/signedOut': token({ pushToken: 'cc', revoked: true }),
        'iosWidgetTokens/someoneElse': token({ pushToken: 'dd', userId: 'other' }),
    })
    const send = jest.fn(async () => answer)
    await refreshWidgetsOnAssistantMessage(before, after, { db, send, getCredentials: () => credentials })
    return { db, sent: send.mock.calls.map(([target]) => target) }
}

describe('iOS widget push', () => {
    it("refreshes the widgets on all of the user's devices when their assistant writes", async () => {
        const { sent } = await notify(chat(1, USER), chat(2))
        expect(sent).toEqual([
            { pushToken: 'aa', sandbox: false },
            { pushToken: 'bb', sandbox: true },
        ])
    })

    it("stays silent for the user's own messages, other chats, other changes and without an APNs key", async () => {
        expect((await notify(chat(1), chat(2, USER))).sent).toEqual([])
        expect((await notify(chat(2), { ...chat(2), title: 'New' })).sent).toEqual([])
        expect((await notify(chat(1), chat(2, 'anna', { annaOwnerId: undefined }))).sent).toEqual([])
        expect((await notify(chat(1), chat(2), { credentials: null })).sent).toEqual([])
    })

    it('forgets a device Apple no longer knows, and only then', async () => {
        const gone = await notify(chat(1), chat(2), { answer: { status: 410, reason: 'Unregistered' } })
        expect(gone.db.store.get('iosWidgetTokens/phone').pushToken).toBeNull()
        const busy = await notify(chat(1), chat(2), { answer: { status: 429, reason: 'TooManyRequests' } })
        expect(busy.db.store.get('iosWidgetTokens/phone').pushToken).toBe('aa')
    })

    it('signs the provider token as Apple expects', () => {
        const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
        const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })
        const [header, claims, signature] = createProviderToken(
            { keyId: 'K', teamId: 'T', privateKey: pem },
            5000
        ).split('.')
        const decode = part => JSON.parse(Buffer.from(part, 'base64url').toString())
        expect([decode(header), decode(claims)]).toEqual([
            { alg: 'ES256', kid: 'K' },
            { iss: 'T', iat: 5 },
        ])
        const valid = crypto.verify(
            'sha256',
            Buffer.from(`${header}.${claims}`),
            { key: publicKey, dsaEncoding: 'ieee-p1363' },
            Buffer.from(signature, 'base64url')
        )
        expect(valid).toBe(true)
    })
})
