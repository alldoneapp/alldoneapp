jest.mock('firebase-admin', () => {
    let docs = new Map()
    const clone = value => JSON.parse(JSON.stringify(value))
    const doc = path => ({ path })
    const write = (path, data, merge = false) => docs.set(path, merge ? { ...(docs.get(path) || {}), ...data } : data)
    return {
        firestore: jest.fn(() => ({
            doc,
            runTransaction: async callback =>
                callback({
                    get: async ref => ({ exists: docs.has(ref.path), data: () => clone(docs.get(ref.path) || {}) }),
                    set: (ref, data, options) => write(ref.path, data, options?.merge),
                    update: (ref, data) => write(ref.path, data, true),
                    delete: ref => docs.delete(ref.path),
                }),
        })),
        __mock: {
            reset: () => {
                docs = new Map()
            },
            get: path => docs.get(path),
        },
    }
})

const admin = require('firebase-admin')
const {
    consumeRoutingToken,
    createCallSessionWithLease,
    createDirectCallSessionWithLease,
    finalizeCallSession,
    renewCallRoute,
} = require('./whatsAppCallSessions')

describe('WhatsApp call sessions', () => {
    beforeEach(() => admin.__mock.reset())

    test.each(['phone_call', 'whatsapp_call', 'browser_call'])(
        'freezes GPT-Live metadata for every new %s session',
        async channel => {
            const args = {
                sessionId: 'call-1',
                twilioCallSid: 'call-1',
                routingToken: 'route',
                routingSecret: 'secret',
                routeExpiresAt: Date.now() + 60000,
                leaseExpiresAt: Date.now() + 600000,
                userId: 'user-1',
                projectId: 'project-1',
                assistantId: 'assistant-1',
                chatId: 'chat-1',
                channel,
                realtimeModel: 'ignored-legacy-override',
            }
            const create = channel === 'browser_call' ? createDirectCallSessionWithLease : createCallSessionWithLease
            await create(args)
            expect(admin.__mock.get('whatsAppCallSessions/call-1')).toMatchObject({
                voiceProvider: 'gpt-live',
                voiceModel: 'gpt-live-1.1',
                realtimeModel: null,
                voiceBilledGold: 0,
                voiceGoldPerMinute: 40,
            })
        }
    )

    test('enforces a per-user lease and consumes routing tokens once', async () => {
        const base = {
            routingSecret: 'route-secret',
            routeExpiresAt: Date.now() + 60000,
            leaseExpiresAt: Date.now() + 600000,
            userId: 'user-1',
            projectId: 'project-1',
            assistantId: 'assistant-1',
            chatId: 'chat-1',
        }
        expect(
            await createCallSessionWithLease({
                ...base,
                sessionId: 'call-1',
                twilioCallSid: 'call-1',
                routingToken: 'route-1',
            })
        ).toEqual(expect.objectContaining({ success: true }))
        expect(admin.__mock.get('whatsAppCallSessions/call-1')).toEqual(
            expect.objectContaining({ channel: 'whatsapp_call' })
        )
        expect(
            await createCallSessionWithLease({
                ...base,
                sessionId: 'call-1',
                twilioCallSid: 'call-1',
                routingToken: 'route-1',
            })
        ).toEqual(expect.objectContaining({ success: true, duplicate: true }))
        expect(
            await createCallSessionWithLease({
                ...base,
                sessionId: 'call-2',
                twilioCallSid: 'call-2',
                routingToken: 'route-2',
            })
        ).toEqual(expect.objectContaining({ success: false, reason: 'active_call' }))

        expect(
            await consumeRoutingToken({
                routingToken: 'route-1',
                routingSecret: 'route-secret',
                openAiCallId: 'openai-1',
            })
        ).toEqual(expect.objectContaining({ success: true, sessionId: 'call-1' }))
        expect(
            await consumeRoutingToken({
                routingToken: 'route-1',
                routingSecret: 'route-secret',
                openAiCallId: 'openai-1',
            })
        ).toEqual(expect.objectContaining({ success: true, duplicate: true, sessionId: 'call-1' }))
        expect(
            await consumeRoutingToken({
                routingToken: 'route-1',
                routingSecret: 'route-secret',
                openAiCallId: 'openai-2',
            })
        ).toEqual(expect.objectContaining({ success: false, reason: 'replayed_route' }))

        await finalizeCallSession('call-1', 'completed', 'completed')
        expect(admin.__mock.get('whatsAppCallLocks/user-1')).toBeUndefined()
        expect(
            await consumeRoutingToken({
                routingToken: 'route-1',
                routingSecret: 'route-secret',
                openAiCallId: 'openai-1',
            })
        ).toEqual(expect.objectContaining({ success: false, reason: 'invalid_route' }))
    })

    test('rejects expired routing tokens', async () => {
        await createCallSessionWithLease({
            sessionId: 'call-1',
            twilioCallSid: 'call-1',
            routingToken: 'route-1',
            routingSecret: 'route-secret',
            routeExpiresAt: Date.now() - 1,
            leaseExpiresAt: Date.now() + 600000,
            userId: 'user-1',
            projectId: 'project-1',
            assistantId: 'assistant-1',
            chatId: 'chat-1',
        })
        expect(
            await consumeRoutingToken({
                routingToken: 'route-1',
                routingSecret: 'route-secret',
                openAiCallId: 'openai-1',
            })
        ).toEqual(expect.objectContaining({ success: false, reason: 'expired_route' }))
    })

    describe('a second attempt to reach OpenAI', () => {
        const routingSecret = 'route-secret'
        const renew = () =>
            renewCallRoute({
                sessionId: 'call-1',
                routingToken: 'route-2',
                routingSecret,
                routeExpiresAt: Date.now() + 60000,
            })
        const consume = (routingToken, openAiCallId) =>
            consumeRoutingToken({ routingToken, routingSecret, openAiCallId })

        beforeEach(() =>
            createCallSessionWithLease({
                sessionId: 'call-1',
                twilioCallSid: 'call-1',
                routingToken: 'route-1',
                routingSecret,
                routeExpiresAt: Date.now() + 60000,
                leaseExpiresAt: Date.now() + 600000,
                userId: 'user-1',
                projectId: 'project-1',
                assistantId: 'assistant-1',
                chatId: 'chat-1',
                callerVerification: { verified: true, attestation: 'phone-pin' },
            })
        )

        test('replaces the route, so that a late webhook of the first attempt cannot take the call', async () => {
            expect(await renew()).toBe(true)
            expect(await consume('route-1', 'openai-1')).toMatchObject({ success: false, reason: 'invalid_route' })
            expect(await consume('route-2', 'openai-2')).toMatchObject({
                success: true,
                sessionId: 'call-1',
                session: { callerVerified: true, callerAttestation: 'phone-pin' },
            })
        })

        test('happens only once', async () => {
            expect(await renew()).toBe(true)
            expect(await renew()).toBe(false)
        })

        test('does not happen after the webhook picked the call up or the call ended', async () => {
            await consume('route-1', 'openai-1')
            expect(await renew()).toBe(false)
            await finalizeCallSession('call-1', 'twilio_completed')
            expect(await renew()).toBe(false)
            expect(admin.__mock.get('whatsAppCallLocks/user-1')).toBeUndefined()
        })

        test('leaves nothing behind when the call ends during it', async () => {
            await renew()
            await finalizeCallSession('call-1', 'twilio_completed')
            expect(admin.__mock.get('whatsAppCallLocks/user-1')).toBeUndefined()
            expect(await consume('route-2', 'openai-2')).toMatchObject({ success: false, reason: 'invalid_route' })
        })
    })

    test('creates direct browser sessions under the same per-user lease', async () => {
        const base = {
            leaseExpiresAt: Date.now() + 600000,
            sessionExpiresAt: Date.now() + 600000,
            userId: 'user-1',
            projectId: 'project-1',
            assistantId: 'assistant-1',
            chatId: 'chat-1',
            language: 'English',
            channel: 'browser_call',
        }

        expect(await createDirectCallSessionWithLease({ ...base, sessionId: 'browser-1' })).toEqual(
            expect.objectContaining({ success: true })
        )
        expect(admin.__mock.get('whatsAppCallSessions/browser-1')).toEqual(
            expect.objectContaining({ channel: 'browser_call', status: 'browser_connecting' })
        )
        expect(await createDirectCallSessionWithLease({ ...base, sessionId: 'browser-2' })).toEqual(
            expect.objectContaining({ success: false, reason: 'active_call' })
        )

        await finalizeCallSession('browser-1', 'completed', 'completed')
        expect(await createDirectCallSessionWithLease({ ...base, sessionId: 'browser-2' })).toEqual(
            expect.objectContaining({ success: true })
        )
    })
})
