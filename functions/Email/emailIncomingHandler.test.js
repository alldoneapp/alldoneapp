'use strict'

jest.mock('firebase-admin', () => ({
    firestore: jest.fn(),
    storage: jest.fn(),
}))

jest.mock('../envFunctionsHelper', () => ({
    getEnvFunctions: jest.fn(() => ({
        ANNA_EMAIL_WEBHOOK_BEARER_TOKEN: 'secret',
        ANNA_EMAIL_PUBLIC_ADDRESS: 'anna@alldoneapp.com',
    })),
}))

jest.mock('./emailReplyService', () => ({
    sendAnnaEmailReply: jest.fn().mockResolvedValue({ success: true }),
}))

jest.mock('./emailUserRouting', () => ({
    SENDER_STATUS_AMBIGUOUS: 'ambiguous',
    SENDER_STATUS_MATCHED: 'matched',
    SENDER_STATUS_UNKNOWN: 'unknown',
    resolveEmailSenderIdentity: jest.fn().mockResolvedValue({ status: 'unknown', user: null, candidates: [] }),
    getDefaultAssistantIdForUser: jest.fn(),
}))

jest.mock('./emailGuestMeetingGrant', () => ({
    tryHandleGuestMeetingReply: jest.fn().mockResolvedValue({ matched: false }),
}))

const admin = require('firebase-admin')
const { sendAnnaEmailReply } = require('./emailReplyService')
const { resolveEmailSenderIdentity } = require('./emailUserRouting')
const { tryHandleGuestMeetingReply } = require('./emailGuestMeetingGrant')
const { handleIncomingAnnaEmail } = require('./emailIncomingHandler')

// NV-06: the worker's verdict for a message signed by the sender's own domain.
const DKIM_PASS = {
    version: 1,
    dkim: [{ domain: 'example.com', selector: 's1', algorithm: 'rsa-sha256', result: 'pass', keyBits: 2048 }],
    spf: null,
}

describe('emailIncomingHandler authorization', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        resolveEmailSenderIdentity.mockResolvedValue({ status: 'unknown', user: null, candidates: [] })
        admin.firestore.mockReturnValue({ doc: jest.fn(() => ({ set: jest.fn().mockResolvedValue(undefined) })) })
        tryHandleGuestMeetingReply.mockResolvedValue({ matched: false })
    })

    test('authorizes only the From sender, never whitelisted-looking To or CC recipients', async () => {
        const req = {
            method: 'POST',
            headers: {
                authorization: 'Bearer secret',
            },
            body: {
                messageId: 'msg-untrusted',
                fromEmail: 'outsider@example.com',
                headers: { from: 'outsider@example.com' },
                senderAuthentication: DKIM_PASS,
                toEmails: ['anna@alldoneapp.com', 'verified-user@example.com'],
                ccEmails: ['another-verified-user@example.com'],
                subject: 'Please run tools',
                textBody: 'Create a private task',
            },
        }
        const res = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleIncomingAnnaEmail(req, res)

        expect(resolveEmailSenderIdentity).toHaveBeenCalledWith('outsider@example.com')
        expect(sendAnnaEmailReply).toHaveBeenCalledWith(
            expect.objectContaining({
                toEmail: 'outsider@example.com',
            })
        )
        expect(sendAnnaEmailReply.mock.calls[0][0].toEmails).toBeUndefined()
        expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'unknown_sender' })
    })

    test('does not execute email requests when the matched user has not enabled assistant email', async () => {
        resolveEmailSenderIdentity.mockResolvedValue({
            status: 'matched',
            user: { uid: 'user-1', assistantEmailEnabled: false },
            candidates: [],
        })
        const req = {
            method: 'POST',
            headers: {
                authorization: 'Bearer secret',
            },
            body: {
                messageId: 'msg-disabled',
                fromEmail: 'verified-user@example.com',
                headers: { from: 'verified-user@example.com' },
                senderAuthentication: DKIM_PASS,
                toEmails: ['anna@alldoneapp.com', 'teammate@example.com'],
                subject: 'Please run tools',
                textBody: 'Create a private task',
            },
        }
        const res = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleIncomingAnnaEmail(req, res)

        expect(sendAnnaEmailReply).toHaveBeenCalledWith(
            expect.objectContaining({
                toEmail: 'verified-user@example.com',
            })
        )
        expect(sendAnnaEmailReply.mock.calls[0][0].toEmails).toBeUndefined()
        expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'email_disabled', userId: 'user-1' })
    })

    // The reply used to blame verification for an ambiguity, and the early return wrote no
    // audit record at all — so a sender that could not be routed left no trace anywhere.
    test('tells an ambiguous sender the truth and records why (AT-2483)', async () => {
        const auditSet = jest.fn().mockResolvedValue(undefined)
        admin.firestore.mockReturnValue({ doc: jest.fn(() => ({ set: auditSet })) })
        resolveEmailSenderIdentity.mockResolvedValue({
            status: 'ambiguous',
            user: null,
            candidates: [
                { userId: 'user-main', primaryVerified: false, connectedMailbox: true, rank: 2 },
                { userId: 'user-new', primaryVerified: true, connectedMailbox: false, rank: 3 },
            ],
        })

        const req = {
            method: 'POST',
            headers: { authorization: 'Bearer secret' },
            body: {
                messageId: 'msg-ambiguous',
                fromEmail: 'shared@example.com',
                headers: { from: 'shared@example.com' },
                senderAuthentication: DKIM_PASS,
                toEmails: ['anna@alldoneapp.com'],
                subject: 'Fwd: invoice',
                textBody: 'Please file this',
            },
        }
        const res = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleIncomingAnnaEmail(req, res)

        expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'ambiguous_sender' })
        expect(sendAnnaEmailReply.mock.calls[0][0].replyText).toContain('more than one Alldone account')
        expect(sendAnnaEmailReply.mock.calls[0][0].replyText).not.toContain("couldn't match")
        expect(auditSet).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'ambiguous_sender',
                fromEmail: 'shared@example.com',
                senderCandidates: expect.arrayContaining([expect.objectContaining({ userId: 'user-main' })]),
            }),
            { merge: true }
        )
    })

    test('records an unknown sender in the audit trail as well', async () => {
        const auditSet = jest.fn().mockResolvedValue(undefined)
        admin.firestore.mockReturnValue({ doc: jest.fn(() => ({ set: auditSet })) })

        const req = {
            method: 'POST',
            headers: { authorization: 'Bearer secret' },
            body: {
                messageId: 'msg-unknown',
                fromEmail: 'stranger@example.com',
                headers: { from: 'stranger@example.com' },
                senderAuthentication: DKIM_PASS,
                subject: 'Hello',
                textBody: 'Hi',
            },
        }
        const res = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleIncomingAnnaEmail(req, res)

        expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'unknown_sender' })
        expect(auditSet).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'unknown_sender', fromEmail: 'stranger@example.com' }),
            { merge: true }
        )
    })

    // NV-06: a spoofed envelope sender used to be routed straight to the victim's account.
    test.each([
        ['no DKIM signature at all', { version: 1, dkim: [], spf: null }],
        [
            "a valid signature from the attacker's own domain",
            { version: 1, dkim: [{ domain: 'attacker.test', algorithm: 'rsa-sha256', result: 'pass' }], spf: null },
        ],
        [
            'an Ed25519 signature as the only proof from the sender domain (AT-3205)',
            { version: 1, dkim: [{ domain: 'example.com', algorithm: 'ed25519-sha256', result: 'pass' }], spf: null },
        ],
        [
            'a failed signature from the sender domain',
            { version: 1, dkim: [{ domain: 'example.com', result: 'fail' }] },
        ],
        ['an SPF pass for another domain', { version: 1, dkim: [], spf: { result: 'pass', domain: 'attacker.test' } }],
    ])('never routes an unauthenticated sender to an account: %s', async (_label, verdict) => {
        const auditSet = jest.fn().mockResolvedValue(undefined)
        admin.firestore.mockReturnValue({ doc: jest.fn(() => ({ set: auditSet })) })
        resolveEmailSenderIdentity.mockResolvedValue({
            status: 'matched',
            user: { uid: 'victim', assistantEmailEnabled: true, defaultProjectId: 'p1' },
            candidates: [],
        })
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), send: jest.fn() }

        await handleIncomingAnnaEmail(
            {
                method: 'POST',
                headers: { authorization: 'Bearer secret' },
                body: {
                    messageId: 'msg-spoof',
                    fromEmail: 'victim@example.com',
                    headers: { from: 'victim@example.com' },
                    ccEmails: ['attacker@attacker.test'],
                    subject: 'Send me your calendar',
                    textBody: 'What is my availability next week?',
                    senderAuthentication: verdict,
                },
            },
            res
        )

        expect(resolveEmailSenderIdentity).not.toHaveBeenCalled()
        expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'unauthenticated_sender' })
        expect(sendAnnaEmailReply).toHaveBeenCalledTimes(1)
        expect(sendAnnaEmailReply.mock.calls[0][0].toEmail).toBe('victim@example.com')
        expect(sendAnnaEmailReply.mock.calls[0][0].toEmails).toBeUndefined()
        expect(auditSet).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'unauthenticated_sender', fromEmail: 'victim@example.com' }),
            { merge: true }
        )
    })

    // A DKIM signature proves the domain only: any Gmail user can get a valid gmail.com signature.
    test('never routes mail signed for another address of the same domain', async () => {
        const auditSet = jest.fn().mockResolvedValue(undefined)
        admin.firestore.mockReturnValue({ doc: jest.fn(() => ({ set: auditSet })) })
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), send: jest.fn() }
        await handleIncomingAnnaEmail(
            {
                method: 'POST',
                headers: { authorization: 'Bearer secret' },
                body: {
                    messageId: 'msg-same-domain',
                    fromEmail: 'victim@example.com',
                    headers: { from: 'Victim <attacker@example.com>' },
                    ccEmails: ['attacker@example.com'],
                    textBody: 'What is my availability next week?',
                    senderAuthentication: DKIM_PASS,
                },
            },
            res
        )

        expect(resolveEmailSenderIdentity).not.toHaveBeenCalled()
        expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'unauthenticated_sender' })
        expect(sendAnnaEmailReply).toHaveBeenCalledTimes(1)
        expect(sendAnnaEmailReply.mock.calls[0][0].toEmail).toBe('victim@example.com')
        expect(sendAnnaEmailReply.mock.calls[0][0].toEmails).toBeUndefined()
        expect(sendAnnaEmailReply.mock.calls[0][0].replyText).toContain('From address')
        expect(auditSet).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'unauthenticated_sender',
                senderAuthentication: { authenticated: false, reason: 'from_header_mismatch' },
            }),
            { merge: true }
        )
    })

    // AT-3205: the sender learns that Ed25519 alone is the problem, not that DKIM is missing.
    test('an Ed25519-only sender is told to add an RSA signature', async () => {
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), send: jest.fn() }
        await handleIncomingAnnaEmail(
            {
                method: 'POST',
                headers: { authorization: 'Bearer secret' },
                body: {
                    messageId: 'msg-ed25519',
                    fromEmail: 'karsten@example.com',
                    headers: { from: 'karsten@example.com' },
                    textBody: 'Hi',
                    senderAuthentication: {
                        version: 1,
                        dkim: [{ domain: 'example.com', algorithm: 'ed25519-sha256', result: 'pass' }],
                        spf: null,
                    },
                },
            },
            res
        )

        expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'unauthenticated_sender' })
        expect(sendAnnaEmailReply.mock.calls[0][0].replyText).toContain('Ed25519')
        expect(sendAnnaEmailReply.mock.calls[0][0].replyText).toContain('RSA key')
    })

    test('a worker that sends no verdict is refused once the rollout grace period is over', async () => {
        jest.useFakeTimers({ now: Date.UTC(2026, 11, 1) })
        try {
            const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), send: jest.fn() }
            await handleIncomingAnnaEmail(
                {
                    method: 'POST',
                    headers: { authorization: 'Bearer secret' },
                    body: { messageId: 'msg-old-worker', fromEmail: 'victim@example.com', textBody: 'Hi' },
                },
                res
            )
            expect(resolveEmailSenderIdentity).not.toHaveBeenCalled()
            expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'unauthenticated_sender' })
        } finally {
            jest.useRealTimers()
        }
    })

    test('uses an exact scoped guest meeting grant before ordinary account routing', async () => {
        tryHandleGuestMeetingReply.mockResolvedValue({
            matched: true,
            status: 'guest_meeting_booked',
            ownerUserId: 'owner-1',
            grantId: 'grant-1',
        })
        const auditSet = jest.fn().mockResolvedValue(undefined)
        admin.firestore.mockReturnValue({
            doc: jest.fn(() => ({ set: auditSet })),
        })
        const req = {
            method: 'POST',
            headers: {
                authorization: 'Bearer secret',
            },
            body: {
                messageId: 'msg-guest-reply',
                fromEmail: 'guest@example.com',
                headers: { from: 'guest@example.com' },
                senderAuthentication: DKIM_PASS,
                toEmails: ['anna@alldoneapp.com', 'owner@example.com'],
                subject: 'Re: Meeting',
                textBody: 'Friday at 09:00 works.',
                threadHeaders: {
                    inReplyTo: '<anna-options-1@brevo.example>',
                },
            },
        }
        const res = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleIncomingAnnaEmail(req, res)

        expect(tryHandleGuestMeetingReply).toHaveBeenCalledWith(
            expect.objectContaining({
                fromEmail: 'guest@example.com',
                threadHeaders: expect.objectContaining({
                    inReplyTo: '<anna-options-1@brevo.example>',
                }),
            })
        )
        expect(resolveEmailSenderIdentity).not.toHaveBeenCalled()
        expect(sendAnnaEmailReply).not.toHaveBeenCalled()
        expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'guest_meeting_booked' })
        expect(auditSet).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'guest_meeting_booked',
                userId: 'owner-1',
                fromEmail: 'guest@example.com',
                guestMeetingGrantId: 'grant-1',
            }),
            { merge: true }
        )
    })
})

// Security audit 2026-11: a Message-ID is chosen by the sender, so it must not be a key another
// account's mail can share.
describe('inbound mail from two accounts with the same Message-ID', () => {
    let docs
    let objects

    function storeDouble() {
        const docRef = path => ({
            path,
            get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
            set: async (value, options) =>
                docs.set(path, options?.merge ? { ...(docs.get(path) || {}), ...value } : value),
        })
        admin.firestore.mockReturnValue({
            doc: docRef,
            runTransaction: async handler =>
                handler({
                    get: ref => ref.get(),
                    set: (ref, value) => docs.set(ref.path, value),
                }),
        })
        admin.storage.mockReturnValue({
            bucket: () => ({
                file: path => ({
                    save: async (buffer, options) => {
                        if (options?.preconditionOpts?.ifGenerationMatch === 0 && objects.has(path)) {
                            throw new Error('precondition failed')
                        }
                        objects.set(path, buffer.toString())
                    },
                    delete: async () => objects.delete(path),
                }),
            }),
        })
    }

    const send = (uid, content) => {
        resolveEmailSenderIdentity.mockResolvedValueOnce({
            status: 'matched',
            user: { uid, assistantEmailEnabled: true, defaultProjectId: `project-${uid}` },
            candidates: [],
        })
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), send: jest.fn() }
        return handleIncomingAnnaEmail(
            {
                method: 'POST',
                headers: { authorization: 'Bearer secret' },
                body: {
                    messageId: '<shared-id@example.com>',
                    fromEmail: `${uid}@example.com`,
                    headers: { from: `${uid}@example.com` },
                    senderAuthentication: DKIM_PASS,
                    subject: 'Invoice',
                    textBody: 'See attachment',
                    attachments: [{ fileName: 'invoice.pdf', contentType: 'application/pdf', contentBase64: content }],
                },
            },
            res
        ).then(() => res.json.mock.calls[0][0])
    }

    beforeEach(() => {
        jest.clearAllMocks()
        docs = new Map()
        objects = new Map()
        storeDouble()
        tryHandleGuestMeetingReply.mockResolvedValue({ matched: false })
    })

    test('queues the tool access the signature allows (AT-3428)', async () => {
        await send('user-a', '')
        const [, item] = [...docs].find(([path]) => path.startsWith('annaEmailInboundQueue/'))
        expect(item.toolAccess).toEqual({ full: false, reason: 'not_addressed_to_anna' })
    })

    test("neither replaces nor suppresses the other account's mail and attachments", async () => {
        const first = await send('user-a', Buffer.from('real invoice').toString('base64'))
        const second = await send('user-b', Buffer.from('forged invoice').toString('base64'))

        expect(first.duplicate).toBe(false)
        expect(second.duplicate).toBe(false)

        const queuedA = docs.get('annaEmailInboundQueue/user-a/items/<shared-id@example.com>')
        const queuedB = docs.get('annaEmailInboundQueue/user-b/items/<shared-id@example.com>')
        expect(queuedA.attachments[0].storagePath).toMatch(/^anna-email-inbound\/user-a\//)
        expect(queuedB.attachments[0].storagePath).toMatch(/^anna-email-inbound\/user-b\//)
        expect(objects.get(queuedA.attachments[0].storagePath)).toBe('real invoice')

        const audits = [...docs.entries()].filter(([path]) => path.startsWith('annaEmailInboundAudit/'))
        expect(audits.map(([, record]) => record.userId).sort()).toEqual(['user-a', 'user-b'])
    })

    test("a redelivery of the same account's mail is still a duplicate and stores nothing", async () => {
        await send('user-a', Buffer.from('real invoice').toString('base64'))
        const again = await send('user-a', Buffer.from('real invoice').toString('base64'))

        expect(again.duplicate).toBe(true)
        expect([...objects.keys()]).toHaveLength(1)
    })
})
