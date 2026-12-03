// Session content for chat cards on WhatsApp (AT-3209): created once per shape and cached, sent with
// its variables, and forgotten when Twilio no longer knows the SID. Twilio and Firestore are doubles.
const mockMessagesCreate = jest.fn()
const mockContentsCreate = jest.fn()
const mockContentRemove = jest.fn(async () => true)
const mockContents = jest.fn(() => ({ remove: mockContentRemove }))
mockContents.create = mockContentsCreate

const mockStore = new Map()
const mockDocRef = id => ({
    get: jest.fn(async () => ({ exists: mockStore.has(id), data: () => mockStore.get(id) })),
    create: jest.fn(async data => {
        if (mockStore.has(id)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 })
        mockStore.set(id, data)
    }),
    delete: jest.fn(async () => mockStore.delete(id)),
})
const mockCollection = jest.fn(() => ({ doc: mockDocRef }))

jest.mock('firebase-admin', () => ({
    app: jest.fn(() => ({ options: { projectId: 'alldonealeph' } })),
    firestore: jest.fn(() => ({ collection: mockCollection })),
}))

jest.mock('../envFunctionsHelper', () => ({
    getEnvFunctions: jest.fn(() => ({
        TWILIO_ACCOUNT_SID: 'sid',
        TWILIO_AUTH_TOKEN: 'token',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+10000000000',
    })),
}))

jest.mock('twilio', () =>
    jest.fn(() => ({
        messages: { create: mockMessagesCreate },
        content: { v1: { contents: mockContents } },
    }))
)

const TwilioWhatsAppService = require('./TwilioWhatsAppService')
const { SESSION_CONTENT_COLLECTION, resetSessionContentCacheForTests } = TwilioWhatsAppService.__private__
const { buildQuickReplyContent } = require('../WhatsApp/whatsAppChatCards')

describe('session content for chat cards', () => {
    const { key, definition } = buildQuickReplyContent(2)

    beforeEach(() => {
        jest.clearAllMocks()
        mockStore.clear()
        resetSessionContentCacheForTests()
        mockContentsCreate.mockResolvedValue({ sid: 'HXnew' })
        mockMessagesCreate.mockResolvedValue({ sid: 'SMcard', status: 'queued' })
        jest.spyOn(console, 'log').mockImplementation(() => {})
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        jest.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => jest.restoreAllMocks())

    test('creates a shape once, stores it, and reuses it from memory and from Firestore', async () => {
        const service = new TwilioWhatsAppService()
        await expect(service.getSessionContentSid(key, definition)).resolves.toBe('HXnew')
        await expect(service.getSessionContentSid(key, definition)).resolves.toBe('HXnew')

        expect(mockContentsCreate).toHaveBeenCalledTimes(1)
        expect(mockContentsCreate).toHaveBeenCalledWith(definition)
        expect(mockCollection).toHaveBeenCalledWith(SESSION_CONTENT_COLLECTION)
        expect(mockStore.get(key)).toEqual(
            expect.objectContaining({ contentSid: 'HXnew', friendlyName: 'alldone_chat_card_v1_quick_reply_2' })
        )

        // Another instance (empty memory) finds it in Firestore.
        resetSessionContentCacheForTests()
        await expect(new TwilioWhatsAppService().getSessionContentSid(key, definition)).resolves.toBe('HXnew')
        expect(mockContentsCreate).toHaveBeenCalledTimes(1)
    })

    test('when another instance stored the shape first, its content wins and this one is removed', async () => {
        const service = new TwilioWhatsAppService()
        const ref = mockDocRef(key)
        // The first read sees nothing; by the time this instance stores, the other one has.
        mockCollection.mockReturnValueOnce({
            doc: () => ({
                ...ref,
                get: jest
                    .fn()
                    .mockResolvedValueOnce({ exists: false, data: () => undefined })
                    .mockResolvedValueOnce({ exists: true, data: () => ({ contentSid: 'HXwinner' }) }),
                create: jest.fn(async () => {
                    throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 })
                }),
            }),
        })

        await expect(service.getSessionContentSid(key, definition)).resolves.toBe('HXwinner')
        expect(mockContents).toHaveBeenCalledWith('HXnew')
        expect(mockContentRemove).toHaveBeenCalledTimes(1)
        await expect(service.getSessionContentSid(key, definition)).resolves.toBe('HXwinner')
    })

    test('throws when the Content API gives no content, so the caller sends text', async () => {
        mockContentsCreate.mockResolvedValueOnce({})
        await expect(new TwilioWhatsAppService().getSessionContentSid(key, definition)).rejects.toThrow(
            'Content API returned no content SID'
        )
        mockContentsCreate.mockRejectedValueOnce(new Error('Content API down'))
        await expect(new TwilioWhatsAppService().getSessionContentSid(key, definition)).rejects.toThrow(
            'Content API down'
        )
        await expect(new TwilioWhatsAppService().getSessionContentSid('../x', definition)).rejects.toThrow(
            'Invalid session content key'
        )
    })

    test('sends content with its variables as JSON inside the session', async () => {
        const service = new TwilioWhatsAppService()
        await expect(
            service.sendWhatsAppContentMessage(
                '+491700000001',
                'HXshape',
                { 1: 'Send it?', 2: 'Yes' },
                { contentKey: key }
            )
        ).resolves.toEqual(expect.objectContaining({ success: true, sid: 'SMcard' }))
        expect(mockMessagesCreate).toHaveBeenCalledWith({
            from: 'whatsapp:+10000000000',
            to: 'whatsapp:+491700000001',
            contentSid: 'HXshape',
            contentVariables: JSON.stringify({ 1: 'Send it?', 2: 'Yes' }),
        })
    })

    test('an invalid content SID (21655) is forgotten, so the next card creates the shape again', async () => {
        const service = new TwilioWhatsAppService()
        await service.getSessionContentSid(key, definition)
        mockMessagesCreate.mockRejectedValueOnce(
            Object.assign(new Error('The ContentSid is Invalid'), { code: 21655, status: 400 })
        )

        await expect(
            service.sendWhatsAppContentMessage('+491700000001', 'HXnew', { 1: 'x' }, { contentKey: key })
        ).resolves.toEqual(expect.objectContaining({ success: false, code: 21655 }))
        expect(mockStore.has(key)).toBe(false)

        mockContentsCreate.mockResolvedValueOnce({ sid: 'HXagain' })
        await expect(service.getSessionContentSid(key, definition)).resolves.toBe('HXagain')
    })

    test('another failure keeps the cached shape', async () => {
        const service = new TwilioWhatsAppService()
        await service.getSessionContentSid(key, definition)
        mockMessagesCreate.mockRejectedValueOnce(Object.assign(new Error('Too many requests'), { status: 429 }))

        await expect(
            service.sendWhatsAppContentMessage('+491700000001', 'HXnew', { 1: 'x' }, { contentKey: key })
        ).resolves.toEqual(expect.objectContaining({ success: false }))
        expect(mockStore.get(key)?.contentSid).toBe('HXnew')
    })
})
