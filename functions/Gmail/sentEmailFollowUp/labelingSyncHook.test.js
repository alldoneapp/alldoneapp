'use strict'

// AT-3193: how the Gmail labeling sync hands sent and incoming mail to the follow-up module.

jest.mock('firebase-admin', () => {
    const firestore = jest.fn(() => ({ marker: 'db' }))
    firestore.FieldValue = { delete: jest.fn(), serverTimestamp: jest.fn() }
    firestore.Timestamp = { now: jest.fn(() => ({ toMillis: () => 0 })) }
    return { firestore, initializeApp: jest.fn(), apps: [] }
})
jest.mock('googleapis', () => ({ google: { gmail: jest.fn(), auth: { OAuth2: jest.fn() } } }))
jest.mock('./sentEmailFollowUps', () => ({
    registerSentEmailFollowUp: jest.fn(async () => ({ status: 'created' })),
    noteIncomingThreadMessage: jest.fn(async () => true),
    runSentEmailFollowUps: jest.fn(async () => ({ due: 0 })),
}))

const followUps = require('./sentEmailFollowUps')
const { trackSentEmailFollowUp, runSentEmailFollowUpsOnPollTick } = require('../serverSideGmailLabelingSync')

const base = {
    userId: 'u1',
    userData: { timezone: 'Europe/Berlin' },
    gmailEmail: 'me@example.com',
    connectionKey: 'email_google_x',
    connectionProjectId: 'p-default',
    normalizedMessage: { messageId: 'm1', threadId: 't1', internalDate: 1 },
}

beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('AT-3193 labeling sync hook', () => {
    test('a sent email the classifier says asks for a reply starts waiting in the label’s project', async () => {
        await trackSentEmailFollowUp({
            ...base,
            direction: 'outgoing',
            selectedDefinition: { sourceProjectId: 'p-label' },
            classifierResult: { expectsReply: true, outstandingAsk: 'Confirm the date' },
        })
        expect(followUps.registerSentEmailFollowUp).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'u1',
                connectionKey: 'email_google_x',
                preferredProjectId: 'p-label',
                outstandingAsk: 'Confirm the date',
                source: 'classifier',
            })
        )
    })

    test('FYIs, thank-yous and ambiguous sent mail are not tracked', async () => {
        await trackSentEmailFollowUp({ ...base, direction: 'outgoing', classifierResult: { expectsReply: false } })
        await trackSentEmailFollowUp({ ...base, direction: 'outgoing', classifierResult: {} })
        expect(followUps.registerSentEmailFollowUp).not.toHaveBeenCalled()
    })

    test('incoming mail only hints the thread for an early check', async () => {
        await trackSentEmailFollowUp({ ...base, direction: 'incoming', classifierResult: { expectsReply: true } })
        expect(followUps.registerSentEmailFollowUp).not.toHaveBeenCalled()
        expect(followUps.noteIncomingThreadMessage).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'u1', threadId: 't1', gmailEmail: 'me@example.com' })
        )
    })

    test('a failure never fails the labeling of the email', async () => {
        followUps.registerSentEmailFollowUp.mockRejectedValueOnce(new Error('firestore down'))
        await expect(
            trackSentEmailFollowUp({
                ...base,
                direction: 'outgoing',
                classifierResult: { expectsReply: true, outstandingAsk: 'x' },
            })
        ).resolves.toBeNull()
        followUps.runSentEmailFollowUps.mockRejectedValueOnce(new Error('boom'))
        await expect(
            runSentEmailFollowUpsOnPollTick('u1', 'email_google_x', { gmailEmail: 'me@example.com' })
        ).resolves.toBeNull()
    })
})
