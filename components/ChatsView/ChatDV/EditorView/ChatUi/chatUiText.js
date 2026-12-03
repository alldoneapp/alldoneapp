import { translate } from '../../../../../i18n/TranslationService'
import { CHAT_UI_CATALOG_ID } from './chatUiModel'
import { readToolCards } from './chatUiToolCards'

// Chat cards outside the thread (AT-3209, docs/claude/assistant-models-and-tools.md "Cards outside
// the thread"). Only the thread draws an answer's cards; the previews of an answer elsewhere in the
// app (the unread previews and Chats > Unread, the last comment on My Day, Anna's activity) show text.
// This is the app's copy of functions/Assistant/chatUi/chatUiText.js (functions cannot share app
// code), with the same rules:
// - the model's card (`ui`): its `fallbackText` is model-written like the answer text, for everyone;
// - a tool card (`toolCards`): its `fallbackText` names an object read with the asker's access, so it
//   is shown only to the person the run worked for (`assistantRun.requestUserId`);
// - nothing to show but cards: "Sent a card" in the reader's language.

const MAX_FALLBACK_LENGTH = 2000

const isCard = card =>
    !!card &&
    typeof card === 'object' &&
    card.catalogId === CHAT_UI_CATALOG_ID &&
    card.surface?.createSurface?.catalogId === CHAT_UI_CATALOG_ID &&
    Array.isArray(card.surface.createSurface.components)

const cleanBlock = value =>
    String(value ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, MAX_FALLBACK_LENGTH)

const comparable = value =>
    String(value ?? '')
        .toLowerCase()
        .replace(/[\s*_`#>]+/g, ' ')
        .trim()

/** Did the run that wrote this answer work for `viewerId`? */
export const isChatAnswerOwner = (comment, viewerId) => !!viewerId && comment?.assistantRun?.requestUserId === viewerId

const modelCardsOf = comment => (isCard(comment?.ui) ? [comment.ui] : [])
const toolCardsOf = comment => readToolCards(comment?.toolCards).filter(isCard)

/** Does the answer carry a card at all? */
export const hasChatCards = comment => modelCardsOf(comment).length > 0 || toolCardsOf(comment).length > 0

/** The fallback texts `viewerId` may read, the model's card first. */
export function chatCardFallbackLines(comment, viewerId) {
    const cards = [...modelCardsOf(comment), ...(isChatAnswerOwner(comment, viewerId) ? toolCardsOf(comment) : [])]
    return cards.map(card => cleanBlock(card.fallbackText)).filter(Boolean)
}

/**
 * The comment's text for a preview: the text first and whole, then each card fallback it does not
 * already say. A comment without cards comes back as its `commentText`, untouched (also when that is
 * not a string, which callers read as "not loaded").
 */
export function commentTextWithCards(comment, viewerId) {
    if (!hasChatCards(comment)) return comment?.commentText
    const base = typeof comment.commentText === 'string' ? comment.commentText.trim() : ''
    const seen = comparable(base)
    const lines = []
    chatCardFallbackLines(comment, viewerId).forEach(line => {
        const key = comparable(line)
        if (!key || seen.includes(key) || lines.some(existing => comparable(existing) === key)) return
        lines.push(line)
    })
    const parts = [base, ...lines].filter(Boolean)
    return parts.length > 0 ? parts.join('\n\n') : translate('chat_ui_preview_card')
}
