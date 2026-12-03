// Chat cards on WhatsApp (AT-3209), end to end through the webhook: a tap is queued as the label of
// the stored card, not as the text WhatsApp sent; a tap on a card that is no longer open is answered
// with a notice and queues nothing. Twilio and Firestore are doubles.

const mockDocs = new Map()

function mockSnapshot(path) {
    const data = mockDocs.get(path)
    return { id: path.split('/').pop(), ref: mockDocRef(path), exists: data !== undefined, data: () => data }
}

function mockDocRef(path) {
    return {
        path,
        get: async () => mockSnapshot(path),
        set: async data => mockDocs.set(path, data),
        update: async data => mockDocs.set(path, { ...(mockDocs.get(path) || {}), ...data }),
    }
}

function mockQuery(path, state = { filters: [], order: 'asc', max: Infinity }) {
    const depth = path.split('/').length + 1
    return {
        where: (field, op, value) => mockQuery(path, { ...state, filters: [...state.filters, { field, op, value }] }),
        orderBy: (field, order = 'asc') => mockQuery(path, { ...state, order }),
        limit: max => mockQuery(path, { ...state, max }),
        get: async () => {
            const docs = [...mockDocs.entries()]
                .filter(([docPath]) => docPath.startsWith(`${path}/`) && docPath.split('/').length === depth)
                .filter(([, data]) =>
                    state.filters.every(({ field, op, value }) =>
                        op === '==' ? data[field] === value : op === '>' ? data[field] > value : true
                    )
                )
                .sort(([, a], [, b]) => (state.order === 'desc' ? -1 : 1) * ((a.created || 0) - (b.created || 0)))
                .slice(0, state.max)
                .map(([docPath]) => mockSnapshot(docPath))
            return { docs, empty: docs.length === 0 }
        },
    }
}

const mockDb = {
    doc: path => mockDocRef(path),
    collection: path => mockQuery(path),
    getAll: async (...refs) => refs.map(ref => mockSnapshot(ref.path)),
    runTransaction: async operation =>
        operation({
            get: ref => ref.get(),
            set: (ref, data) => mockDocs.set(ref.path, data),
            update: (ref, data) => mockDocs.set(ref.path, { ...(mockDocs.get(ref.path) || {}), ...data }),
        }),
}

jest.mock('firebase-admin', () => ({ firestore: jest.fn(() => mockDb) }))
jest.mock('firebase-admin/firestore', () => ({
    FieldValue: { increment: jest.fn(value => value) },
    Timestamp: { now: jest.fn(() => ({ seconds: 0, nanoseconds: 0 })) },
}))

const mockSend = jest.fn(async () => ({ success: true }))
jest.mock('../Services/TwilioWhatsAppService', () =>
    jest.fn().mockImplementation(() => ({
        validateWebhookSignature: jest.fn(() => true),
        sendWhatsAppMessage: mockSend,
        fetchMessageBySid: jest.fn(),
    }))
)
jest.mock('./whatsAppVoiceTranscription', () => ({ transcribeWhatsAppVoiceMessage: jest.fn() }))
jest.mock('../envFunctionsHelper', () => ({ getEnvFunctions: jest.fn(() => ({})) }))
// goldHelper loads firebase-functions -> jose (ESM); not exercised here.
jest.mock('../Gold/goldHelper', () => ({ deductGold: jest.fn(async () => ({ success: true })) }))
jest.mock('../Users/usersFirestore', () => ({ getUserData: jest.fn() }))
jest.mock('../Firestore/assistantsFirestore', () => ({ getDefaultAssistantData: jest.fn(async () => null) }))
jest.mock('./whatsAppFileExtraction', () => ({ extractTextFromWhatsAppFile: jest.fn() }))

const { getUserData } = require('../Users/usersFirestore')
const { validateChatUi } = require('../Assistant/chatUi/chatUiCatalog')
const { buildChatCardPayload } = require('./whatsAppChatCards')
const { handleIncomingWhatsAppMessage } = require('./whatsAppIncomingHandler')

const CHAT = 'BotChat20261203user1'
const COMMENTS = `chatComments/p1/topics/${CHAT}/comments`
const card = validateChatUi(
    {
        fallbackText: 'Send the invoice? Yes, send it / Not yet',
        components: [
            { id: 'root', component: 'Column', children: ['yes', 'no'] },
            { id: 'yes', component: 'Button', child: 'yesText', action: { event: { name: 'reply' } } },
            { id: 'yesText', component: 'Text', text: 'Yes, send it' },
            { id: 'no', component: 'Button', child: 'noText', action: { event: { name: 'reply' } } },
            { id: 'noText', component: 'Text', text: 'Not yet' },
        ],
    },
    { surfaceId: 'card_call_1' }
).ui

const webhook = body => {
    const res = { status: jest.fn(() => res), send: jest.fn() }
    return {
        res,
        run: () =>
            handleIncomingWhatsAppMessage(
                {
                    method: 'POST',
                    headers: { 'x-twilio-signature': 'signed' },
                    body: { From: 'whatsapp:+491700000001', NumMedia: '0', ...body },
                },
                res
            ),
    }
}
const tapOn = (optionIndex, extra = {}) => ({
    MessageSid: `SMtap${optionIndex}`,
    Body: 'Yes, send it',
    ButtonText: 'Yes, send it',
    ButtonPayload: buildChatCardPayload({ chatId: CHAT, commentId: 'answer1', surfaceId: 'card_call_1', optionIndex }),
    ...extra,
})
const queued = sid => mockDocs.get(`whatsAppInboundQueue/user1/items/${sid}`)

beforeEach(() => {
    mockDocs.clear()
    mockSend.mockClear()
    mockDocs.set('users/user1', { phone: '+491700000001' })
    mockDocs.set('projects/p1', { assistantId: 'anna' })
    mockDocs.set('assistants/globalProject/items/anna', { uid: 'anna' })
    mockDocs.set(`${COMMENTS}/answer1`, { created: 200, fromAssistant: true, commentText: 'Send it?', ui: card })
    getUserData.mockResolvedValue({ defaultProjectId: 'p1', language: 'en', timezone: 0 })
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

test('a tap is queued as the stored label, not as the text WhatsApp sent', async () => {
    const { run, res } = webhook(tapOn(1))
    await run()

    expect(res.status).toHaveBeenCalledWith(200)
    expect(queued('SMtap1')).toEqual(
        expect.objectContaining({ messageText: 'Not yet', storedMessageText: 'Not yet', status: 'pending' })
    )
    expect(mockSend).not.toHaveBeenCalled()
})

test('a tap on an answered card gets a notice and queues nothing', async () => {
    mockDocs.set(`${COMMENTS}/reply`, { created: 300, fromAssistant: false, commentText: 'Yes, send it' })
    const { run } = webhook(tapOn(0))
    await run()

    expect(queued('SMtap0')).toBeUndefined()
    expect(mockSend).toHaveBeenCalledWith(
        'whatsapp:+491700000001',
        'You already answered this question. Write a message if you want to change your answer.'
    )
})

test('an ordinary message is queued as typed', async () => {
    const { run } = webhook({ MessageSid: 'SMtext', Body: 'What else is open today?' })
    await run()

    expect(queued('SMtext')).toEqual(expect.objectContaining({ messageText: 'What else is open today?' }))
})
