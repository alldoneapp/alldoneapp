'use strict'

const mockSend = jest.fn()
const mockSaveRecord = jest.fn()
const mockStoreMessage = jest.fn()
const mockGetAssistant = jest.fn()

jest.mock('./emailReplyService', () => ({ sendAnnaEmailReply: (...args) => mockSend(...args) }))
jest.mock('./emailReplyRecords', () => ({ saveEmailReplyRecord: (...args) => mockSaveRecord(...args) }))
jest.mock('./emailDailyTopic', () => ({ storeEmailAssistantMessageInTopic: (...args) => mockStoreMessage(...args) }))
jest.mock('../Assistant/assistantHelper', () => ({ getAssistantForChat: (...args) => mockGetAssistant(...args) }))

const { normalizeEmailReplyRoute, sendEmailResultNotice } = require('./emailResultNotice')

const route = {
    toEmail: 'Owner <owner@example.com>',
    fromEmail: 'anna@alldoneapp.com',
    subject: 'Re: Artefakt',
    inReplyTo: '<in@x>',
    references: '<first@x> <in@x>',
    projectId: 'project-1',
    chatId: 'chat-1',
    assistantId: 'anna',
}
const send = overrides => sendEmailResultNotice({ userId: 'user-1', route, text: '✅ Fertig.', ...overrides })

describe('emailResultNotice', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockSend.mockResolvedValue({ success: true, messageId: '<out@x>' })
        mockSaveRecord.mockResolvedValue(undefined)
        mockStoreMessage.mockResolvedValue('comment-1')
        mockGetAssistant.mockResolvedValue({ uid: 'anna', emailSignature: 'Gruß, Anna' })
    })

    test('answers in the thread of the mail, to the sender alone', async () => {
        expect(await send()).toEqual({ success: true, messageId: '<out@x>' })
        expect(mockSend).toHaveBeenCalledWith({
            toEmail: 'owner@example.com',
            fromEmail: 'anna@alldoneapp.com',
            subject: 'Re: Artefakt',
            replyText: '✅ Fertig.',
            inReplyTo: '<in@x>',
            references: '<first@x> <in@x>',
            emailSignature: 'Gruß, Anna',
        })
    })

    test('remembers the mail as Anna’s own text and puts it into the email topic', async () => {
        await send()
        expect(mockSaveRecord).toHaveBeenCalledWith({
            userId: 'user-1',
            senderEmail: 'owner@example.com',
            outboundMessageId: '<out@x>',
            replyText: '✅ Fertig.\nGruß, Anna',
        })
        expect(mockStoreMessage).toHaveBeenCalledWith(
            'project-1',
            'chat-1',
            'anna',
            '✅ Fertig.',
            'user-1',
            expect.objectContaining({ status: 'completed', messageId: '<out@x>' })
        )
    })

    test('does not repeat a result the email topic already shows', async () => {
        await send({ heldBy: [{ projectId: 'project-1', objectId: 'chat-1' }] })
        expect(mockSend).toHaveBeenCalledTimes(1)
        expect(mockStoreMessage).not.toHaveBeenCalled()
    })

    test('never throws, and records nothing for a mail that did not go out', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => {})
        mockSend.mockRejectedValue(new Error('provider down'))
        expect(await send()).toEqual({ success: false, reason: 'provider down' })
        expect(mockSaveRecord).not.toHaveBeenCalled()
        expect(mockStoreMessage).not.toHaveBeenCalled()
        error.mockRestore()
    })

    test('a failed record does not turn a sent mail into a failure', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        mockSaveRecord.mockRejectedValue(new Error('no'))
        expect((await send()).success).toBe(true)
        warn.mockRestore()
    })

    test('sends nothing without a complete route', async () => {
        expect((await send({ route: { ...route, toEmail: '' } })).success).toBe(false)
        expect((await send({ route: null })).success).toBe(false)
        expect(mockSend).not.toHaveBeenCalled()
    })

    test('takes only complete message ids into the headers', () => {
        const normalized = normalizeEmailReplyRoute({
            ...route,
            subject: 'Re: A\r\nBcc: x@example.com',
            inReplyTo: 'synthetic-id',
            references: '<a@x>\r\nBcc: x@example.com <b@x>',
        })
        expect(normalized).toMatchObject({
            subject: 'Re: A Bcc: x@example.com',
            inReplyTo: '',
            references: '<a@x> <b@x>',
        })
    })
})
