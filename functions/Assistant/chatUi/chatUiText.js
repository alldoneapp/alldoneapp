'use strict'

// Chat cards outside the thread (AT-3209, docs/claude/assistant-models-and-tools.md "Cards outside
// the thread"). An assistant answer can carry `ui` (the model's card from show_ui), `toolCards`
// (cards the server attached from tool results) and `uiState` (their outcomes). Only the app's
// thread draws them; every other surface that shows the answer (push notifications, the chat's and
// the parent object's last-comment preview, the search digest, get_chats, ask_assistant, the
// menubar) reads text. This module turns the cards into that text, so the surfaces agree.
//
// Who may read what:
// - The model's card: its `fallbackText` is written by the model, like the answer text, and the
//   card shows the same to every reader of the thread, so every reader may see it.
// - A tool card: its `fallbackText` names an object the tool read or wrote with the access of the
//   person the run worked for (an artifact's title, later a task, an event, a Gmail draft). In the
//   thread the card reads the object again with the VIEWER's access and shows "Not available" to
//   a reader who may not open it. So its text goes only to that person (`OWNER`), never to a
//   surface other members read (`MEMBERS`).
// - An outcome of a personal action (mailbox, calendar, daily plan): the host wording and the
//   result name the draft, event or plan, so a reader other than the owner gets generic words
//   (`outcomeText(..., { personalDetails: false })` in chatUiState.js).
//
// The owner is the person the run worked for: `assistantRun.requestUserId` on the answer, or the
// caller's own `requestUserId` while the answer is written. Unknown means `MEMBERS`.

const { cardsOfComment, outcomeText, stateOf, surfaceIdOf } = require('./chatUiState')

const OWNER = 'owner'
const MEMBERS = 'members'
// What a shared preview says when the answer is a card and nothing of it may be shown there.
const CARD_PLACEHOLDER_TEXT = 'Sent a card'
const MAX_FALLBACK_LENGTH = 2000

const cleanText = (value, max) =>
    String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)

// Keeps line breaks (a fallback is often a short list), drops the rest of the noise.
const cleanBlock = (value, max = MAX_FALLBACK_LENGTH) =>
    String(value ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, max)

// For "does the text already say this?": case, whitespace and markdown marks do not count.
const comparable = value =>
    String(value ?? '')
        .toLowerCase()
        .replace(/[\s*_`#>]+/g, ' ')
        .trim()

/** The person the run that wrote this answer worked for, or null. */
function chatAnswerOwnerId(comment) {
    const owner = comment?.assistantRun?.requestUserId
    return typeof owner === 'string' && owner ? owner : null
}

/**
 * OWNER when every reader of a surface is the owner (a push to the owner alone, a chat private to
 * them, the owner's own get_chats), else MEMBERS. `readerIds` may hold FEED_PUBLIC_FOR_ALL (0),
 * which is never the owner.
 */
function chatCardAudience({ ownerId, readerIds } = {}) {
    const readers = (Array.isArray(readerIds) ? readerIds : [readerIds]).filter(
        id => id !== undefined && id !== null && id !== ''
    )
    if (!ownerId || readers.length === 0) return MEMBERS
    return readers.every(id => id === ownerId) ? OWNER : MEMBERS
}

/** The cards in reading order for text: the model's own first, then the tool cards. */
function cardsForText(comment) {
    const cards = cardsOfComment(comment)
    const modelCards = cards.filter(card => card === comment?.ui)
    const toolCards = cards.filter(card => card !== comment?.ui)
    return [
        ...modelCards.map(card => ({ card, fromTool: false })),
        ...toolCards.map(card => ({ card, fromTool: true })),
    ]
}

/** The fallback texts this audience may read, model card first. Empty when there is no card. */
function chatCardFallbackLines(comment, { audience = MEMBERS } = {}) {
    return cardsForText(comment)
        .filter(({ fromTool }) => !fromTool || audience === OWNER)
        .map(({ card }) => cleanBlock(card.fallbackText))
        .filter(Boolean)
}

/**
 * The answer as text for a surface outside the thread: the answer text first and whole, then each
 * fallback text it does not already contain. With nothing to show but cards, `placeholder` (pass
 * CARD_PLACEHOLDER_TEXT for previews and notifications). An answer without cards comes back as is.
 */
function chatCommentTextWithCards(text, comment, { audience = MEMBERS, placeholder = '', separator = '\n\n' } = {}) {
    const base = typeof text === 'string' ? text : ''
    const cards = cardsForText(comment)
    if (cards.length === 0) return base
    const trimmed = base.trim()
    const seen = comparable(trimmed)
    const lines = []
    for (const line of chatCardFallbackLines(comment, { audience })) {
        const key = comparable(line)
        if (!key || seen.includes(key) || lines.some(existing => comparable(existing) === key)) continue
        lines.push(line)
    }
    const parts = [trimmed, ...lines].filter(Boolean)
    if (parts.length === 0) return placeholder
    return parts.join(separator)
}

/**
 * A stored comment's text with its cards, for a surface read by `readerIds` (one viewer, or the
 * chat's `isPublicFor` for a shared surface such as the search digest). The owner comes from the
 * comment. Same options as chatCommentTextWithCards.
 */
function chatCommentTextForReaders(comment, readerIds, options = {}) {
    const audience = chatCardAudience({ ownerId: chatAnswerOwnerId(comment), readerIds })
    return chatCommentTextWithCards(comment?.commentText, comment, { ...options, audience })
}

/**
 * The cards of an answer for a reader who gets data rather than a rendering (get_chats over MCP
 * and for assistants):
 *   [{ kind: 'card', text, outcome? }, { kind: 'toolCard', tool, text?, outcome?, hidden? }]
 * `hidden: true` marks a tool card whose content only the owner may read; it carries no text and no
 * outcome. Empty when the answer has no card.
 */
function chatCardsForReader(comment, { audience = MEMBERS } = {}) {
    return cardsForText(comment).map(({ card, fromTool }) => {
        const entry = fromTool ? { kind: 'toolCard', tool: cleanText(card.source?.tool, 80) || null } : { kind: 'card' }
        if (fromTool && audience !== OWNER) return { ...entry, hidden: true }
        const text = cleanBlock(card.fallbackText)
        if (text) entry.text = text
        const state = stateOf(comment, surfaceIdOf(card))
        const spec = state?.componentId ? card.actions?.[state.componentId] : null
        const outcome = outcomeText(state, spec, { personalDetails: audience === OWNER })
        if (outcome) entry.outcome = outcome
        return entry
    })
}

module.exports = {
    CARD_PLACEHOLDER_TEXT,
    MEMBERS,
    OWNER,
    chatAnswerOwnerId,
    chatCardAudience,
    chatCardFallbackLines,
    chatCardsForReader,
    chatCommentTextForReaders,
    chatCommentTextWithCards,
}
