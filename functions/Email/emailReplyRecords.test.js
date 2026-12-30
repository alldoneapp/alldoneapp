'use strict'

const mockDocs = new Map()
jest.mock('firebase-admin', () => {
    const refFor = path => ({
        path,
        get: async () => ({ exists: mockDocs.has(path), data: () => mockDocs.get(path) }),
        set: async data => void mockDocs.set(path, data),
    })
    return {
        firestore: () => ({
            doc: refFor,
            runTransaction: async handler =>
                handler({
                    get: ref => ref.get(),
                    update: (ref, patch) => mockDocs.set(ref.path, { ...mockDocs.get(ref.path), ...patch }),
                }),
        }),
    }
})

const {
    PENDING_ACTION_LIFETIME_MS,
    claimPendingEmailActions,
    findEmailReplyRecord,
    saveEmailReplyRecord,
} = require('./emailReplyRecords')

const action = { toolName: 'create_calendar_event', toolArgs: { attendees: [['a'], { email: 'b' }] }, summary: 'S' }
const owner = { userId: 'user-1', senderEmail: 'owner@example.com' }
const save = () =>
    saveEmailReplyRecord({ ...owner, outboundMessageId: '<Reply-1@brevo>', replyText: 'Hi', pendingActions: [action] })

describe('email reply records', () => {
    beforeEach(() => mockDocs.clear())

    test('finds the reply a mail answers, only for the same account and address', async () => {
        await save()
        expect(await findEmailReplyRecord({ ...owner, inReplyTo: '<reply-1@BREVO>' })).toMatchObject({
            replyText: 'Hi',
        })
        expect(await findEmailReplyRecord({ ...owner, inReplyTo: '<other@x>' })).toBeNull()
        expect(await findEmailReplyRecord({ ...owner, inReplyTo: '' })).toBeNull()
        expect(await findEmailReplyRecord({ ...owner, userId: 'user-2', inReplyTo: '<reply-1@brevo>' })).toBeNull()
        expect(
            await findEmailReplyRecord({ ...owner, senderEmail: 'eve@evil.test', inReplyTo: '<reply-1@brevo>' })
        ).toBeNull()
    })

    test('hands the prepared actions out exactly once', async () => {
        await save()
        const record = await findEmailReplyRecord({ ...owner, inReplyTo: '<reply-1@brevo>' })
        expect(await claimPendingEmailActions({ record, ...owner })).toEqual([action])
        expect(await claimPendingEmailActions({ record, ...owner })).toEqual([])
    })

    test('hands out nothing after three days', async () => {
        await save()
        const record = await findEmailReplyRecord({ ...owner, inReplyTo: '<reply-1@brevo>' })
        const now = Date.now() + PENDING_ACTION_LIFETIME_MS + 1
        expect(await claimPendingEmailActions({ record, ...owner, now })).toEqual([])
    })
})
