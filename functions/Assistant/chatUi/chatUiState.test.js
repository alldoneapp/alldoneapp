const { createFakeFirestore } = require('../../Tests/fakeFirestore')
const { CHAT_UI_CATALOG_ID } = require('./chatUiCatalog')
const {
    RUNNING_STALE_MS,
    appendChatCardHistory,
    cardsOfComment,
    chatCardHistoryText,
    findChatCard,
    isClaimable,
    recordChatCardAnswer,
} = require('./chatUiState')

const COMMENT_PATH = 'chatComments/P1/topics/C1/comments/A1'

const storedCard = (surfaceId, fallbackText = 'Which project? Alldone or Privat', extra = {}) => ({
    version: 1,
    catalogId: CHAT_UI_CATALOG_ID,
    fallbackText,
    surface: {
        version: '1.0',
        createSurface: {
            surfaceId,
            catalogId: CHAT_UI_CATALOG_ID,
            components: [{ id: 'root', component: 'Text', text: 'x' }],
        },
    },
    toolCallId: 'call1',
    assistantId: 'anna',
    createdAt: 1,
    ...extra,
})

const answer = (extra = {}) => ({
    commentText: 'Here are your projects.',
    fromAssistant: true,
    creatorId: 'anna',
    ui: storedCard('card_1'),
    ...extra,
})

describe('finding cards on an answer', () => {
    test('tool cards first, then the model’s own; malformed ones are skipped', () => {
        const comment = answer({
            toolCards: [storedCard('tool_a'), { catalogId: 'other' }, storedCard('tool_b')],
        })
        expect(cardsOfComment(comment).map(card => card.surface.createSurface.surfaceId)).toEqual([
            'tool_a',
            'tool_b',
            'card_1',
        ])
        expect(findChatCard(comment, 'tool_b').surface.createSurface.surfaceId).toBe('tool_b')
        expect(findChatCard(comment, 'missing')).toBeNull()
        // A surface id is used as a field path, so only plain ids are looked up.
        expect(findChatCard(comment, 'card_1.x')).toBeNull()
        expect(findChatCard(comment, null)).toBeNull()
    })

    test('at most 8 tool cards count', () => {
        const toolCards = Array.from({ length: 10 }, (_, index) => storedCard(`tool_${index}`))
        expect(cardsOfComment({ toolCards })).toHaveLength(8)
        expect(findChatCard({ toolCards }, 'tool_9')).toBeNull()
    })
})

describe('isClaimable', () => {
    test('free, failed and stale running cards may be pressed; answered and done ones not', () => {
        const now = 10 * RUNNING_STALE_MS
        expect(isClaimable(null, now)).toBe(true)
        expect(isClaimable({ status: 'failed' }, now)).toBe(true)
        expect(isClaimable({ status: 'answered' }, now)).toBe(false)
        expect(isClaimable({ status: 'done' }, now)).toBe(false)
        expect(isClaimable({ status: 'running', at: now - 1000 }, now)).toBe(false)
        expect(isClaimable({ status: 'running', at: now - RUNNING_STALE_MS - 1 }, now)).toBe(true)
    })
})

describe('recordChatCardAnswer', () => {
    const setup = (comment = answer()) => {
        const db = createFakeFirestore({
            [COMMENT_PATH]: comment,
            'users/u1': { displayName: 'Karsten' },
            'users/u2': { displayName: 'Tina' },
        })
        return { db, commentRef: db.doc(COMMENT_PATH) }
    }

    test('records the first answer, server-side, with who, what and when', async () => {
        const { db, commentRef } = setup()
        const result = await recordChatCardAnswer({
            db,
            commentRef,
            surfaceId: 'card_1',
            uid: 'u1',
            value: 'p1',
            label: 'Alldone',
            componentId: 'pick',
            now: 1234,
        })

        expect(result).toEqual({
            recorded: true,
            state: {
                status: 'answered',
                kind: 'reply',
                componentId: 'pick',
                label: 'Alldone',
                value: 'p1',
                by: { uid: 'u1', name: 'Karsten' },
                at: 1234,
            },
        })
        const stored = (await commentRef.get()).data()
        expect(stored.uiState.card_1).toEqual(result.state)
        // The answer text is untouched.
        expect(stored.commentText).toBe('Here are your projects.')
    })

    test('the first answer wins: a later one gets the stored outcome back', async () => {
        const { db, commentRef } = setup()
        await recordChatCardAnswer({ db, commentRef, surfaceId: 'card_1', uid: 'u1', label: 'Alldone', now: 1 })
        const second = await recordChatCardAnswer({
            db,
            commentRef,
            surfaceId: 'card_1',
            uid: 'u2',
            label: 'Privat',
            now: 2,
        })

        expect(second.recorded).toBe(false)
        expect(second.state).toEqual(expect.objectContaining({ label: 'Alldone', by: { uid: 'u1', name: 'Karsten' } }))
        expect((await commentRef.get()).data().uiState.card_1.label).toBe('Alldone')
    })

    test('answers a tool card by its own surface id, next to the model’s card', async () => {
        const { db, commentRef } = setup(answer({ toolCards: [storedCard('tool_a')] }))
        await recordChatCardAnswer({ db, commentRef, surfaceId: 'tool_a', uid: 'u2', label: 'Yes', name: 'T.' })
        const stored = (await commentRef.get()).data().uiState
        expect(Object.keys(stored)).toEqual(['tool_a'])
        expect(stored.tool_a.by).toEqual({ uid: 'u2', name: 'T.' })
    })

    test('refuses a card or an answer that does not exist, and an empty label', async () => {
        const { db, commentRef } = setup()
        await expect(
            recordChatCardAnswer({ db, commentRef, surfaceId: 'nope', uid: 'u1', label: 'x' })
        ).rejects.toThrow(/card does not exist/)
        await expect(
            recordChatCardAnswer({
                db,
                commentRef: db.doc('chatComments/P1/topics/C1/comments/missing'),
                surfaceId: 'card_1',
                uid: 'u1',
                label: 'x',
            })
        ).rejects.toThrow(/no longer exists/)
        await expect(
            recordChatCardAnswer({ db, commentRef, surfaceId: 'card_1', uid: 'u1', label: '   ' })
        ).rejects.toThrow(/required/)
    })
})

describe('what the model reads', () => {
    test('the answer, the card and who chose what', () => {
        const comment = answer({
            uiState: { card_1: { status: 'answered', kind: 'reply', label: 'Alldone', by: { name: 'Karsten' } } },
        })
        expect(appendChatCardHistory('Here are your projects.', comment)).toBe(
            'Here are your projects.\n\n[Card: Which project? Alldone or Privat]\n[Karsten chose: Alldone]'
        )
    })

    test('an action outcome uses the server’s host wording, not the model’s label', () => {
        const ui = storedCard('card_1', 'Send the reply to Anna? Send / Edit', {
            actions: {
                send: { name: 'sendEmailDraft', host: { text: 'Send the email "Re: Offer" to anna@example.com' } },
            },
        })
        const done = { status: 'done', kind: 'action', componentId: 'send', label: 'Yes!', by: { name: 'Karsten' } }
        expect(
            chatCardHistoryText(answer({ ui, uiState: { card_1: { ...done, result: { text: 'Sent "Re: Offer"' } } } }))
        ).toBe(
            '[Card: Send the reply to Anna? Send / Edit]\n' +
                '[Karsten ran: Send the email "Re: Offer" to anna@example.com → Sent "Re: Offer"]'
        )
        expect(
            chatCardHistoryText(
                answer({ ui, uiState: { card_1: { ...done, status: 'failed', error: 'Draft changed' } } })
            )
        ).toMatch(/\[Karsten ran: Send the email .* → failed: Draft changed\]/)
        expect(
            chatCardHistoryText(
                answer({
                    ui,
                    uiState: { card_1: { ...done, result: { text: 'Planned 3' }, undone: { by: { name: 'Tina' } } } },
                })
            )
        ).toMatch(/→ Planned 3 \(Tina undid it\)\]$/)
        expect(
            chatCardHistoryText(answer({ ui, uiState: { card_1: { ...done, kind: 'reject', status: 'answered' } } }))
        ).toMatch(/\[Karsten rejected: Yes!\]/)
    })

    test('a card nobody answered yet is still visible to the model, and an answer without cards is unchanged', () => {
        expect(appendChatCardHistory('Text', answer())).toBe('Text\n\n[Card: Which project? Alldone or Privat]')
        expect(appendChatCardHistory('Text', { commentText: 'Text' })).toBe('Text')
        expect(appendChatCardHistory('', answer())).toBe('[Card: Which project? Alldone or Privat]')
    })
})
