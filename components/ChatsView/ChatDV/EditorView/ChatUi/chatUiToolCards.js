// Server-attached cards on an assistant answer (AT-3209, docs/claude/artifacts.md "Artifacts in
// chats"): `comment.toolCards` is a list of cards of the same shape as `comment.ui`, each written by
// a tool call (functions/Assistant/chatUi/chatUiToolCards.js), in call order. The answer draws them
// first, then the card the model chose with show_ui. `comment.uiState` (a map by surfaceId, written
// only by the server) is passed through to every card.

import { sameChatUi } from './chatUiModel'

// The server keeps at most this many; a longer list (an edited document) is cut, never drawn whole.
export const MAX_TOOL_CARDS = 8

const surfaceIdOf = card => card?.surface?.createSurface?.surfaceId

/** The cards worth handing to ChatUiCard: objects with a surface, at most MAX_TOOL_CARDS. */
export function readToolCards(toolCards) {
    if (!Array.isArray(toolCards)) return []
    return toolCards
        .filter(card => !!card && typeof card === 'object' && typeof surfaceIdOf(card) === 'string')
        .slice(0, MAX_TOOL_CARDS)
}

/** A stable React key: the surface id is unique within one answer (one per tool call). */
export const toolCardKey = (card, index) => `${surfaceIdOf(card) || 'card'}:${index}`

// Each snapshot builds new arrays; a card itself is immutable once stored (a new one for the same
// call replaces it with a new createdAt), so comparing the cards like `ui` is enough.
export const sameToolCards = (a, b) => {
    if (a === b) return true
    const left = Array.isArray(a) ? a : []
    const right = Array.isArray(b) ? b : []
    return left.length === right.length && left.every((card, index) => sameChatUi(card, right[index]))
}

// Small, server-written maps: a structural compare costs less than re-rendering the answer.
export const sameUiState = (a, b) => {
    if (a === b) return true
    if (!a || !b) return !a && !b
    try {
        return JSON.stringify(a) === JSON.stringify(b)
    } catch (_) {
        return false
    }
}
