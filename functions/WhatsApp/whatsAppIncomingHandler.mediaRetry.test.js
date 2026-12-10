jest.mock('firebase-admin', () => ({
    firestore: jest.fn(),
    storage: jest.fn(),
}))

jest.mock('../Services/TwilioWhatsAppService', () => jest.fn())
jest.mock('./whatsAppVoiceTranscription', () => ({ transcribeWhatsAppVoiceMessage: jest.fn() }))
jest.mock('../envFunctionsHelper', () => ({ getEnvFunctions: jest.fn(() => ({})) }))
jest.mock('../Gold/goldHelper', () => ({ deductGold: jest.fn() }))
jest.mock('../Users/usersFirestore', () => ({ getUserData: jest.fn() }))
jest.mock('../Firestore/assistantsFirestore', () => ({ getDefaultAssistantData: jest.fn() }))
jest.mock('./whatsAppFileExtraction', () => ({ extractTextFromWhatsAppFile: jest.fn() }))
jest.mock('./whatsAppReplyContext', () => ({ resolveWhatsAppReplyContext: jest.fn() }))
jest.mock('./whatsAppChatCardReplies', () => ({ resolveInboundChatCardReply: jest.fn() }))

const {
    __private__: { fetchTwilioMediaWithRetry, buildFailedMediaNotice, isRetryableTwilioMediaStatus },
} = require('./whatsAppIncomingHandler')

describe('whatsAppIncomingHandler media retry & failure notice', () => {
    test('retries transient Twilio 404 and succeeds when media becomes available', async () => {
        const okResponse = { ok: true, status: 200, statusText: 'OK' }
        const fetchImpl = jest
            .fn()
            .mockResolvedValueOnce({ ok: false, status: 404, statusText: 'Not Found' })
            .mockResolvedValueOnce(okResponse)
        const delayFn = jest.fn().mockResolvedValue()

        const result = await fetchTwilioMediaWithRetry('https://api.twilio.com/media/1', 'creds', {
            fetchImpl,
            retryDelaysMs: [10, 20],
            delayFn,
        })

        expect(result).toBe(okResponse)
        expect(fetchImpl).toHaveBeenCalledTimes(2)
        expect(delayFn).toHaveBeenCalledTimes(1)
        expect(delayFn).toHaveBeenCalledWith(10)
    })

    test('retries network errors and throws after exhausting retry budget', async () => {
        const fetchImpl = jest.fn().mockRejectedValue(new Error('ECONNRESET'))
        const delayFn = jest.fn().mockResolvedValue()

        await expect(
            fetchTwilioMediaWithRetry('https://api.twilio.com/media/1', 'creds', {
                fetchImpl,
                retryDelaysMs: [10, 20],
                delayFn,
            })
        ).rejects.toThrow('ECONNRESET')

        expect(fetchImpl).toHaveBeenCalledTimes(3)
        expect(delayFn).toHaveBeenCalledTimes(2)
    })

    test('does not retry non-retryable HTTP statuses like 403', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden' })
        const delayFn = jest.fn().mockResolvedValue()

        await expect(
            fetchTwilioMediaWithRetry('https://api.twilio.com/media/1', 'creds', {
                fetchImpl,
                retryDelaysMs: [10, 20],
                delayFn,
            })
        ).rejects.toThrow('Failed to download media: 403 Forbidden')

        expect(fetchImpl).toHaveBeenCalledTimes(1)
        expect(delayFn).not.toHaveBeenCalled()
    })

    test('classifies retryable statuses accurately', () => {
        expect(isRetryableTwilioMediaStatus(404)).toBe(true)
        expect(isRetryableTwilioMediaStatus(408)).toBe(true)
        expect(isRetryableTwilioMediaStatus(429)).toBe(true)
        expect(isRetryableTwilioMediaStatus(500)).toBe(true)
        expect(isRetryableTwilioMediaStatus(503)).toBe(true)
        expect(isRetryableTwilioMediaStatus(400)).toBe(false)
        expect(isRetryableTwilioMediaStatus(401)).toBe(false)
        expect(isRetryableTwilioMediaStatus(403)).toBe(false)
    })

    test('builds a clear failure notice when media downloads fail alongside caption text', () => {
        expect(buildFailedMediaNotice([])).toBe('')
        expect(
            buildFailedMediaNotice([
                {
                    index: 0,
                    contentType: 'application/pdf',
                    fileName: '',
                    error: 'Failed to download media: 404 Not Found',
                },
            ])
        ).toBe(
            '[1 attachment (application/pdf) failed to download from WhatsApp. Do not substitute an earlier file; ask the user to resend it.]'
        )
        expect(
            buildFailedMediaNotice([
                { index: 0, contentType: 'application/pdf', fileName: 'invoice.pdf', error: '404' },
                { index: 1, contentType: 'image/jpeg', fileName: '', error: '500' },
            ])
        ).toBe(
            '[2 attachments (invoice.pdf, image/jpeg) failed to download from WhatsApp. Do not substitute an earlier file; ask the user to resend it.]'
        )
    })
})
