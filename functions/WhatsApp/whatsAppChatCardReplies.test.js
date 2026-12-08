jest.mock('firebase-admin', () => ({ firestore: jest.fn(() => ({})) }))

const { validateChatUi } = require('../Assistant/chatUi/chatUiCatalog')
const {
    getChatCardTapNotice,
    readChatCardPayloadFromWebhook,
    resolveInboundChatCardReply,
    resolveWhatsAppCardTap,
} = require('./whatsAppChatCardReplies')
const { buildChatCardPayload } = require('./whatsAppChatCards')

// A small Firestore double over a flat map of document paths: doc().get(), a collection query with
// where('created', '>', n) / orderBy('created') / limit(n), and the transaction `recordChatCardAnswer`
// runs (get, then update with dotted field paths), the only shapes the module uses.
function makeDb(docs = {}) {
    const reads = []
    const snapshotOf = (path, data) => ({ id: path.split('/').pop(), exists: data !== undefined, data: () => data })
    const query = (collectionPath, state = { filters: [], order: 'asc', max: Infinity }) => ({
        where: (field, op, value) =>
            query(collectionPath, { ...state, filters: [...state.filters, { field, op, value }] }),
        orderBy: (field, order = 'asc') => query(collectionPath, { ...state, order }),
        limit: max => query(collectionPath, { ...state, max }),
        get: async () => {
            reads.push(collectionPath)
            const rows = Object.entries(docs)
                .filter(
                    ([path]) =>
                        path.startsWith(`${collectionPath}/`) &&
                        path.split('/').length === collectionPath.split('/').length + 1
                )
                .filter(([, data]) =>
                    state.filters.every(({ field, op, value }) => (op === '>' ? data[field] > value : true))
                )
                .sort(([, a], [, b]) => (state.order === 'desc' ? b.created - a.created : a.created - b.created))
                .slice(0, state.max)
            return { docs: rows.map(([path, data]) => snapshotOf(path, data)) }
        },
    })
    const applyUpdate = (path, update) => {
        const next = JSON.parse(JSON.stringify(docs[path] || {}))
        for (const [key, value] of Object.entries(update)) {
            const parts = key.split('.')
            let target = next
            parts.slice(0, -1).forEach(part => {
                target[part] = target[part] && typeof target[part] === 'object' ? target[part] : {}
                target = target[part]
            })
            target[parts[parts.length - 1]] = value
        }
        docs[path] = next
    }
    const doc = path => ({
        path,
        get: async () => {
            reads.push(path)
            return snapshotOf(path, docs[path])
        },
    })
    return {
        reads,
        docs,
        doc,
        collection: path => query(path),
        runTransaction: async fn =>
            fn({ get: ref => ref.get(), update: (ref, update) => applyUpdate(ref.path, update) }),
    }
}

const card = validateChatUi(
    {
        fallbackText: 'Send the invoice? Yes, send it / Not yet',
        components: [
            { id: 'root', component: 'Card', child: 'col' },
            { id: 'col', component: 'Column', children: ['q', 'yes', 'no'] },
            { id: 'q', component: 'Text', text: 'Send the invoice?' },
            { id: 'yes', component: 'Button', child: 'yesText', action: { event: { name: 'reply' } } },
            { id: 'yesText', component: 'Text', text: 'Yes, send it' },
            { id: 'no', component: 'Button', child: 'noText', action: { event: { name: 'reply' } } },
            { id: 'noText', component: 'Text', text: 'Not yet' },
        ],
    },
    { surfaceId: 'card_call_1' }
).ui

const USER = 'user1'
const CHAT = 'BotChat20261203user1'
const COMMENTS = `chatComments/p1/topics/${CHAT}/comments`
const CARD_PATH = `${COMMENTS}/answer1`
const user = { defaultProjectId: 'p1', language: 'de', timezone: 0 }

const threadWith = (...later) => ({
    [`${COMMENTS}/question`]: { created: 100, fromAssistant: false, commentText: 'Send the invoice to ACME' },
    [CARD_PATH]: { created: 200, fromAssistant: true, commentText: 'Ready. Shall I send it?', ui: card },
    ...Object.fromEntries(
        later.map((comment, index) => [`${COMMENTS}/later${index}`, { created: 300 + index, ...comment }])
    ),
})

const tap = (optionIndex, extra = {}) => ({
    Body: 'Yes, send it',
    ButtonText: 'Yes, send it',
    ButtonPayload: buildChatCardPayload({ chatId: CHAT, commentId: 'answer1', surfaceId: 'card_call_1', optionIndex }),
    ...extra,
})

beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('resolveWhatsAppCardTap', () => {
    const resolve = (db, extra = {}) =>
        resolveWhatsAppCardTap({
            db,
            commentPath: CARD_PATH,
            surfaceId: 'card_call_1',
            optionIndex: 1,
            uid: USER,
            ...extra,
        })

    test('reads the label from the stored card', async () => {
        await expect(resolve(makeDb(threadWith()))).resolves.toEqual({
            ok: true,
            label: 'Not yet',
            optionIndex: 1,
            surfaceId: 'card_call_1',
            commentPath: CARD_PATH,
        })
    })

    test('records the answer, so a second tap or a tap on a card answered in the app starts no run', async () => {
        const db = makeDb(threadWith())
        await expect(resolve(db)).resolves.toEqual(expect.objectContaining({ ok: true, label: 'Not yet' }))
        expect(db.docs[CARD_PATH].uiState.card_call_1).toEqual(
            expect.objectContaining({
                status: 'answered',
                kind: 'reply',
                label: 'Not yet',
                value: '1',
                channel: 'whatsapp',
                by: expect.objectContaining({ uid: USER }),
            })
        )
        await expect(resolve(db, { optionIndex: 0 })).resolves.toEqual({ ok: false, reason: 'answered' })
    })

    test('a later message that is not an answer leaves the card open', async () => {
        const db = makeDb(
            threadWith(
                { fromAssistant: false, commentText: 'What is in it?' },
                { fromAssistant: true, commentText: 'Two items.' }
            )
        )
        await expect(resolve(db)).resolves.toMatchObject({ ok: true, label: 'Not yet' })
    })

    test('a later message with one of its labels means it was answered', async () => {
        const db = makeDb(threadWith({ fromAssistant: false, commentText: ' yes, SEND it ' }))
        await expect(resolve(db)).resolves.toEqual({ ok: false, reason: 'answered' })
    })

    test('a newer card in the thread makes it outdated', async () => {
        const db = makeDb(threadWith({ fromAssistant: true, commentText: 'And now?', ui: card }))
        await expect(resolve(db)).resolves.toEqual({ ok: false, reason: 'outdated' })
    })

    test('a replaced card (another surface) is outdated; a wrong index or comment is refused', async () => {
        const db = makeDb(threadWith())
        await expect(resolve(db, { surfaceId: 'card_call_0' })).resolves.toEqual({ ok: false, reason: 'outdated' })
        await expect(resolve(db, { optionIndex: 2 })).resolves.toEqual({ ok: false, reason: 'invalid_option' })
        await expect(resolve(db, { commentPath: `${COMMENTS}/question` })).resolves.toEqual({
            ok: false,
            reason: 'not_found',
        })
        await expect(resolve(db, { commentPath: `${COMMENTS}/missing` })).resolves.toEqual({
            ok: false,
            reason: 'not_found',
        })
    })

    test('only a chat comment path is read', async () => {
        const db = makeDb(threadWith())
        await expect(resolve(db, { commentPath: 'users/user1' })).resolves.toEqual({ ok: false, reason: 'not_found' })
        await expect(resolve(db, { uid: '' })).resolves.toEqual({ ok: false, reason: 'not_found' })
        expect(db.reads).toEqual([])
    })
})

describe('reading a tap from the webhook', () => {
    test('quick reply, list row and interactive data', () => {
        const payload = tap(0).ButtonPayload
        const expected = { chatId: CHAT, commentId: 'answer1', surfaceId: 'card_call_1', optionIndex: 0 }
        expect(readChatCardPayloadFromWebhook({ ButtonPayload: payload })).toEqual(expected)
        expect(readChatCardPayloadFromWebhook({ ListId: payload, ListTitle: 'Yes' })).toEqual(expected)
        expect(
            readChatCardPayloadFromWebhook({
                InteractiveData: JSON.stringify({ type: 'list_reply', list_reply: { id: payload } }),
            })
        ).toEqual(expected)
    })

    test('an ordinary message or another template button is not a card tap', () => {
        expect(readChatCardPayloadFromWebhook({ Body: 'Hello' })).toBeNull()
        expect(readChatCardPayloadFromWebhook({ ButtonPayload: 'reminder_snooze', ButtonText: 'Snooze' })).toBeNull()
        expect(readChatCardPayloadFromWebhook({ Body: tap(0).ButtonPayload })).toBeNull()
    })

    test('a payload that looks like ours but does not parse is flagged', () => {
        expect(readChatCardPayloadFromWebhook({ ButtonPayload: 'ac1:BotChat:../../x:1' })).toEqual({ invalid: true })
    })
})

describe('resolveInboundChatCardReply', () => {
    const inbound = (db, body, extra = {}) =>
        resolveInboundChatCardReply({ db, body, userId: USER, user, messageText: body.Body, ...extra })

    test('a tap becomes the stored label, whatever the tapped text says', async () => {
        const db = makeDb(threadWith())
        await expect(inbound(db, tap(1, { Body: 'Yes, send it', ButtonText: 'Yes, send it' }))).resolves.toEqual({
            ok: true,
            label: 'Not yet',
            source: 'tap',
        })
    })

    test('a tap naming somebody else’s chat is not read and gets the notice', async () => {
        const db = makeDb(threadWith())
        const foreign = buildChatCardPayload({
            chatId: 'BotChat20261203user2',
            commentId: 'answer1',
            surfaceId: 'card_call_1',
            optionIndex: 0,
        })
        await expect(inbound(db, { Body: 'Yes', ButtonPayload: foreign })).resolves.toEqual({
            ok: false,
            reason: 'outdated',
            notice: getChatCardTapNotice('outdated', 'de'),
        })
        // `BotChat…user1` with a longer id that merely ends in it is somebody else's chat too.
        const suffix = buildChatCardPayload({
            chatId: 'BotChat20261203xuser1',
            commentId: 'a',
            surfaceId: 's',
            optionIndex: 0,
        })
        await expect(inbound(db, { Body: 'Yes', ButtonPayload: suffix })).resolves.toMatchObject({ ok: false })
        expect(db.reads).toEqual([])
    })

    test('a tap on an answered or outdated card gets a notice in the person’s language', async () => {
        const answered = makeDb(threadWith({ fromAssistant: false, commentText: 'Not yet' }))
        await expect(inbound(answered, tap(0))).resolves.toEqual({
            ok: false,
            reason: 'answered',
            notice: 'Diese Frage hast du schon beantwortet. Schreib eine Nachricht, wenn du deine Antwort ändern möchtest.',
        })
        const outdated = makeDb(threadWith({ fromAssistant: true, ui: card }))
        await expect(inbound(outdated, tap(0), { user: { ...user, language: 'en' } })).resolves.toEqual({
            ok: false,
            reason: 'outdated',
            notice: 'That choice belongs to an earlier question, so I did not send it. Please answer the latest question or write your reply.',
        })
    })

    test('another button stays as typed, and only the names of its fields are logged', async () => {
        const db = makeDb(threadWith())
        const body = {
            Body: 'Confirm',
            ButtonText: 'Confirm',
            ButtonPayload: 'reminder-confirm-42',
            MessageType: 'button',
        }
        await expect(inbound(db, body)).resolves.toBeNull()
        expect(console.log).toHaveBeenCalledWith('WhatsApp chat card: interactive reply without a card payload', {
            userId: USER,
            interactiveFields: ['ButtonText', 'ButtonPayload', 'MessageType'],
        })
        expect(JSON.stringify(console.log.mock.calls)).not.toContain('reminder-confirm-42')
        expect(db.reads).toEqual([])
    })

    test('a tap whose lookup fails gets the notice, not a run', async () => {
        const db = makeDb(threadWith())
        db.doc = () => ({ get: async () => Promise.reject(new Error('unavailable')) })
        await expect(inbound(db, tap(0))).resolves.toMatchObject({ ok: false, reason: 'outdated' })
    })

    describe('a bare number answering the newest card of today’s topic', () => {
        const today = () => {
            jest.useFakeTimers()
            jest.setSystemTime(new Date('2026-12-03T10:00:00Z'))
        }
        afterEach(() => jest.useRealTimers())

        test('becomes that option’s label', async () => {
            today()
            const db = makeDb(threadWith())
            await expect(inbound(db, { Body: '2' })).resolves.toEqual({ ok: true, label: 'Not yet', source: 'number' })
            await expect(inbound(makeDb(threadWith()), { Body: ' 1. ' })).resolves.toEqual({
                ok: true,
                label: 'Yes, send it',
                source: 'number',
            })
            // The card is answered now (uiState): a further number stays as typed.
            await expect(inbound(db, { Body: '1' })).resolves.toBeNull()
        })

        test('stays as typed when it is out of range, comes with media, or the card is not the newest message', async () => {
            today()
            await expect(inbound(makeDb(threadWith()), { Body: '3' })).resolves.toBeNull()
            await expect(inbound(makeDb(threadWith()), { Body: '2' }, { hasMedia: true })).resolves.toBeNull()
            await expect(
                inbound(makeDb(threadWith({ fromAssistant: false, commentText: 'hm' })), { Body: '2' })
            ).resolves.toBeNull()
            await expect(inbound(makeDb(threadWith()), { Body: 'take 2' })).resolves.toBeNull()
        })

        test('stays as typed when the number is itself one of the labels', async () => {
            today()
            const numbers = validateChatUi(
                {
                    fallbackText: 'How many? 2 / 4',
                    components: [
                        {
                            id: 'root',
                            component: 'ChoicePicker',
                            options: [
                                { label: '2', value: '2' },
                                { label: '4', value: '4' },
                            ],
                        },
                    ],
                },
                { surfaceId: 'card_n' }
            ).ui
            const db = makeDb({
                [CARD_PATH]: { created: 200, fromAssistant: true, commentText: 'How many?', ui: numbers },
            })
            await expect(inbound(db, { Body: '2' })).resolves.toBeNull()
        })

        test('a failed lookup leaves the number alone', async () => {
            today()
            const db = makeDb(threadWith())
            db.collection = () => {
                throw new Error('unavailable')
            }
            await expect(inbound(db, { Body: '2' })).resolves.toBeNull()
        })

        test('resolves button taps and bare number replies on unified AnnaChat daily threads (AT-3225)', async () => {
            today()
            const annaChatId = `AnnaChat20261203${USER}`
            const annaCardPath = `chatComments/p1/topics/${annaChatId}/comments/answer1`
            const db = makeDb({
                [annaCardPath]: { created: 200, fromAssistant: true, commentText: 'Ready. Shall I send it?', ui: card },
            })
            const payload = buildChatCardPayload({
                chatId: annaChatId,
                commentId: 'answer1',
                surfaceId: 'card_call_1',
                optionIndex: 0,
            })
            expect(readChatCardPayloadFromWebhook({ ButtonPayload: payload })).toEqual({
                chatId: annaChatId,
                commentId: 'answer1',
                surfaceId: 'card_call_1',
                optionIndex: 0,
            })
            await expect(inbound(db, { ButtonPayload: payload, Body: 'Yes, send it' })).resolves.toEqual(
                expect.objectContaining({ ok: true, label: 'Yes, send it', source: 'tap' })
            )

            const numberDb = makeDb({
                [annaCardPath]: { created: 200, fromAssistant: true, commentText: 'Ready. Shall I send it?', ui: card },
            })
            await expect(inbound(numberDb, { Body: '2' })).resolves.toEqual(
                expect.objectContaining({ ok: true, label: 'Not yet', source: 'number' })
            )
        })
    })
})
