import { chatCardFallbackLines, commentTextWithCards, hasChatCards, isChatAnswerOwner } from './chatUiText'

jest.mock('../../../../../i18n/TranslationService', () => ({ translate: key => `t:${key}` }))

const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
const card = (surfaceId, fallbackText, extra = {}) => ({
    catalogId: CATALOG,
    fallbackText,
    surface: { createSurface: { surfaceId, catalogId: CATALOG, components: [{ id: 'root', component: 'Text' }] } },
    ...extra,
})
const artifact = card('tool_a', 'Salary plan 2027: https://my.alldone.app/projects/P/artifacts/A', {
    source: { tool: 'create_artifact' },
})
const answer = extra => ({
    commentText: '',
    fromAssistant: true,
    assistantRun: { requestUserId: 'karsten' },
    ...extra,
})

describe('chat cards as preview text (AT-3209)', () => {
    it('leaves a comment without cards exactly as it is', () => {
        expect(commentTextWithCards({ commentText: 'Hello' }, 'karsten')).toBe('Hello')
        expect(commentTextWithCards({ commentText: '' }, 'karsten')).toBe('')
        // Not a string means "not loaded" to the previews; that must survive.
        expect(commentTextWithCards({}, 'karsten')).toBeUndefined()
        expect(commentTextWithCards({ commentText: 'x', ui: { catalogId: 'other' } }, 'karsten')).toBe('x')
        expect(hasChatCards({ commentText: 'x' })).toBe(false)
    })

    it('a card-only answer reads as the card’s fallback text, for everyone', () => {
        const comment = answer({ ui: card('card_1', 'Which project? Alldone or Privat') })
        expect(commentTextWithCards(comment, 'karsten')).toBe('Which project? Alldone or Privat')
        expect(commentTextWithCards(comment, 'tina')).toBe('Which project? Alldone or Privat')
    })

    it('keeps the text first and adds only what it does not already say', () => {
        const comment = answer({ commentText: 'Here are your projects.', ui: card('card_1', 'Alldone (12 open)') })
        expect(commentTextWithCards(comment, 'tina')).toBe('Here are your projects.\n\nAlldone (12 open)')
        const repeated = answer({
            commentText: '**Which project?** Alldone or Privat',
            ui: card('c', 'Which project? Alldone or Privat'),
        })
        expect(commentTextWithCards(repeated, 'tina')).toBe('**Which project?** Alldone or Privat')
    })

    it('shows a tool card only to the person the run worked for', () => {
        const comment = answer({ ui: card('card_1', 'Shall I share it?'), toolCards: [artifact] })
        expect(isChatAnswerOwner(comment, 'karsten')).toBe(true)
        expect(chatCardFallbackLines(comment, 'karsten')).toEqual([
            'Shall I share it?',
            'Salary plan 2027: https://my.alldone.app/projects/P/artifacts/A',
        ])
        expect(chatCardFallbackLines(comment, 'tina')).toEqual(['Shall I share it?'])
        expect(chatCardFallbackLines(comment, null)).toEqual(['Shall I share it?'])
        expect(isChatAnswerOwner({ toolCards: [artifact] }, 'karsten')).toBe(false)
    })

    it('says "Sent a card" in the reader’s language when nothing else may be shown', () => {
        const comment = answer({ toolCards: [artifact] })
        expect(commentTextWithCards(comment, 'tina')).toBe('t:chat_ui_preview_card')
        expect(commentTextWithCards(comment, 'karsten')).toBe(
            'Salary plan 2027: https://my.alldone.app/projects/P/artifacts/A'
        )
        expect(commentTextWithCards({ ...comment, commentText: 'I made the plan.' }, 'tina')).toBe('I made the plan.')
    })
})
