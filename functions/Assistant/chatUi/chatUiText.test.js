const { CHAT_UI_CATALOG_ID } = require('./chatUiCatalog')
const {
    CARD_PLACEHOLDER_TEXT,
    MEMBERS,
    OWNER,
    chatAnswerOwnerId,
    chatCardAudience,
    chatCardFallbackLines,
    chatCardsForReader,
    chatCommentTextWithCards,
} = require('./chatUiText')

const storedCard = (surfaceId, fallbackText, extra = {}) => ({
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

const artifactCard = (surfaceId = 'tool_call_a') =>
    storedCard(surfaceId, 'Salary plan 2027: https://my.alldone.app/projects/P1/artifacts/A1', {
        source: { tool: 'create_artifact', toolCallId: 'call_a' },
    })

const answer = (extra = {}) => ({
    commentText: '',
    fromAssistant: true,
    creatorId: 'anna',
    assistantRun: { kind: 'chat', runId: 'run1', requestUserId: 'karsten', status: 'completed' },
    ...extra,
})

describe('who reads a surface', () => {
    test('the owner is the person the run worked for', () => {
        expect(chatAnswerOwnerId(answer())).toBe('karsten')
        expect(chatAnswerOwnerId({ assistantRun: { requestUserId: '' } })).toBeNull()
        expect(chatAnswerOwnerId({})).toBeNull()
        expect(chatAnswerOwnerId(null)).toBeNull()
    })

    test('OWNER only when every reader is the owner', () => {
        expect(chatCardAudience({ ownerId: 'karsten', readerIds: ['karsten'] })).toBe(OWNER)
        expect(chatCardAudience({ ownerId: 'karsten', readerIds: 'karsten' })).toBe(OWNER)
        expect(chatCardAudience({ ownerId: 'karsten', readerIds: ['karsten', 'karsten'] })).toBe(OWNER)
        expect(chatCardAudience({ ownerId: 'karsten', readerIds: ['karsten', 'tina'] })).toBe(MEMBERS)
        // A chat public for the project (FEED_PUBLIC_FOR_ALL) is read by every member.
        expect(chatCardAudience({ ownerId: 'karsten', readerIds: [0] })).toBe(MEMBERS)
        expect(chatCardAudience({ ownerId: 'karsten', readerIds: [] })).toBe(MEMBERS)
        expect(chatCardAudience({ ownerId: null, readerIds: ['karsten'] })).toBe(MEMBERS)
        expect(chatCardAudience()).toBe(MEMBERS)
    })
})

describe('the answer as text', () => {
    test('an answer without cards comes back unchanged', () => {
        expect(chatCommentTextWithCards('Hello', answer())).toBe('Hello')
        expect(chatCommentTextWithCards('', answer(), { placeholder: CARD_PLACEHOLDER_TEXT })).toBe('')
        expect(chatCommentTextWithCards(undefined, {})).toBe('')
    })

    test('a card-only answer reads as the card’s fallback text', () => {
        const comment = answer({ ui: storedCard('card_1', 'Which project? Alldone or Privat') })
        expect(chatCommentTextWithCards('', comment)).toBe('Which project? Alldone or Privat')
        expect(chatCommentTextWithCards('  \n ', comment)).toBe('Which project? Alldone or Privat')
    })

    test('the text stays first; a card that adds content follows it', () => {
        const comment = answer({ ui: storedCard('card_1', 'Alldone (12 open)\nPrivat (3 open)') })
        expect(chatCommentTextWithCards('Here are your projects.', comment)).toBe(
            'Here are your projects.\n\nAlldone (12 open)\nPrivat (3 open)'
        )
        expect(chatCommentTextWithCards('Here are your projects.', comment, { separator: ' ' })).toBe(
            'Here are your projects. Alldone (12 open)\nPrivat (3 open)'
        )
    })

    test('a fallback the text already says is not repeated (case, spacing and markdown aside)', () => {
        const comment = answer({ ui: storedCard('card_1', 'Which project? Alldone or Privat') })
        expect(chatCommentTextWithCards('**Which project?**  Alldone or   privat', comment)).toBe(
            '**Which project?**  Alldone or   privat'
        )
    })

    test('the model’s card comes before the tool cards for the owner; members never get a tool card', () => {
        const comment = answer({
            commentText: '',
            ui: storedCard('card_1', 'Shall I share it with Tina?'),
            toolCards: [artifactCard()],
        })
        expect(chatCardFallbackLines(comment, { audience: OWNER })).toEqual([
            'Shall I share it with Tina?',
            'Salary plan 2027: https://my.alldone.app/projects/P1/artifacts/A1',
        ])
        expect(chatCardFallbackLines(comment, { audience: MEMBERS })).toEqual(['Shall I share it with Tina?'])
        // The default is the careful one.
        expect(chatCardFallbackLines(comment)).toEqual(['Shall I share it with Tina?'])
    })

    test('a tool card alone gives members the placeholder, never the object’s title', () => {
        const comment = answer({ toolCards: [artifactCard()] })
        expect(chatCommentTextWithCards('', comment, { audience: MEMBERS, placeholder: CARD_PLACEHOLDER_TEXT })).toBe(
            CARD_PLACEHOLDER_TEXT
        )
        expect(chatCommentTextWithCards('', comment, { audience: MEMBERS })).toBe('')
        expect(chatCommentTextWithCards('I made the plan.', comment, { audience: MEMBERS })).toBe('I made the plan.')
        expect(chatCommentTextWithCards('', comment, { audience: OWNER, placeholder: CARD_PLACEHOLDER_TEXT })).toBe(
            'Salary plan 2027: https://my.alldone.app/projects/P1/artifacts/A1'
        )
    })

    test('two cards with the same fallback are said once; malformed cards are ignored', () => {
        const comment = answer({
            ui: storedCard('card_1', 'Done.'),
            toolCards: [storedCard('tool_a', 'done.', { source: { tool: 'create_task' } }), { catalogId: 'x' }],
        })
        expect(chatCommentTextWithCards('', comment, { audience: OWNER })).toBe('Done.')
    })
})

describe('the cards as data (get_chats)', () => {
    const comment = answer({
        commentText: 'Here is the draft.',
        ui: storedCard('card_1', 'Send “Offer” to anna@example.com?', {
            actions: {
                send: {
                    name: 'sendEmailDraft',
                    personal: true,
                    ownerUserId: 'karsten',
                    host: { kind: 'sendEmailDraft', text: 'Send the email “Offer” to anna@example.com' },
                },
            },
        }),
        toolCards: [artifactCard()],
        uiState: {
            card_1: {
                status: 'done',
                kind: 'action',
                componentId: 'send',
                action: 'sendEmailDraft',
                label: 'Send the email “Offer” to anna@example.com',
                result: { text: 'Sent “Offer”' },
                by: { uid: 'karsten', name: 'Karsten' },
                at: 1,
            },
        },
    })

    test('the owner reads every card, with the outcome in the history’s words', () => {
        expect(chatCardsForReader(comment, { audience: OWNER })).toEqual([
            {
                kind: 'card',
                text: 'Send “Offer” to anna@example.com?',
                outcome: 'Karsten ran: Send the email “Offer” to anna@example.com → Sent “Offer”',
            },
            {
                kind: 'toolCard',
                tool: 'create_artifact',
                text: 'Salary plan 2027: https://my.alldone.app/projects/P1/artifacts/A1',
            },
        ])
    })

    test('another member gets a personal action in generic words and no tool card content', () => {
        expect(chatCardsForReader(comment, { audience: MEMBERS })).toEqual([
            {
                kind: 'card',
                text: 'Send “Offer” to anna@example.com?',
                outcome: 'Karsten ran: send an email → done',
            },
            { kind: 'toolCard', tool: 'create_artifact', hidden: true },
        ])
    })

    test('a reply, a rejection and a failure', () => {
        const card = storedCard('card_1', 'Which project?', {
            actions: {
                ok: { name: 'createCalendarEvent', personal: true, host: { text: 'Create the event “1:1 Tina”' } },
            },
        })
        expect(
            chatCardsForReader(
                answer({
                    ui: card,
                    uiState: { card_1: { status: 'answered', kind: 'reply', label: 'Alldone', by: { name: 'Tina' } } },
                }),
                { audience: MEMBERS }
            )[0].outcome
        ).toBe('Tina chose: Alldone')
        const rejected = {
            status: 'answered',
            kind: 'reject',
            componentId: 'ok',
            label: 'Create the event “1:1 Tina”',
            by: { name: 'Karsten' },
        }
        expect(
            chatCardsForReader(answer({ ui: card, uiState: { card_1: rejected } }), { audience: OWNER })[0].outcome
        ).toBe('Karsten rejected: Create the event “1:1 Tina”')
        expect(
            chatCardsForReader(answer({ ui: card, uiState: { card_1: rejected } }), { audience: MEMBERS })[0].outcome
        ).toBe('Karsten rejected: create a calendar event')
        const failed = {
            ...rejected,
            kind: 'action',
            status: 'failed',
            error: 'Calendar of karsten@example.com is gone',
        }
        expect(
            chatCardsForReader(answer({ ui: card, uiState: { card_1: failed } }), { audience: MEMBERS })[0].outcome
        ).toBe('Karsten ran: create a calendar event → failed')
        expect(
            chatCardsForReader(answer({ ui: card, uiState: { card_1: failed } }), { audience: OWNER })[0].outcome
        ).toBe('Karsten ran: Create the event “1:1 Tina” → failed: Calendar of karsten@example.com is gone')
    })

    test('no cards, no entries', () => {
        expect(chatCardsForReader(answer({ commentText: 'Hi' }))).toEqual([])
    })
})
