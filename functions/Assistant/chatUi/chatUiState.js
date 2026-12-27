'use strict'

// A chat card's outcome (AT-3209, catalog v1): `uiState` on the assistant's answer comment, a map
// keyed by the card's `surfaceId`, written only by the server (chatUiActionCallable.js, and
// `recordChatCardAnswer` for channels such as WhatsApp). The first answer wins, in a transaction;
// afterwards the card is read-only for every viewer and after every reload.
//
// One entry:
//   { status: 'answered' | 'running' | 'done' | 'failed', componentId, kind: 'reply' | 'action' | 'reject',
//     label, value?, action?, result?: { text, … }, error?, undo?, undone?, by: { uid, name }, at,
//     replyMessageId?, claimId? }
//
// `running` is a claim while an action runs; a claim older than RUNNING_STALE_MS (a crashed
// function) or a `failed` action may be pressed again. A send cannot happen twice anyway: Gmail
// deletes a draft once it is sent, so a second press finds no draft.
//
// The model sees the outcome through its history (`chatCardHistoryText`): its answer, then
// "[Card: <fallbackText>]" and "[<name> chose: <label>]" or "[<name> ran: <action> → <result>]".

const { CHAT_UI_CATALOG_ID, ID_PATTERN } = require('./chatUiCatalog')

const RUNNING_STALE_MS = 10 * 60 * 1000
const MAX_TOOL_CARDS = 8
const FINAL_STATUSES = new Set(['answered', 'done'])

const cleanText = (value, max) =>
    String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)

const isCard = card =>
    !!card &&
    typeof card === 'object' &&
    card.catalogId === CHAT_UI_CATALOG_ID &&
    card.surface?.createSurface?.catalogId === CHAT_UI_CATALOG_ID &&
    Array.isArray(card.surface.createSurface.components)

/** Every card on an answer, in the order the app draws them: the tool cards, then the model's own. */
function cardsOfComment(comment) {
    const toolCards = Array.isArray(comment?.toolCards) ? comment.toolCards.slice(0, MAX_TOOL_CARDS) : []
    return [...toolCards, comment?.ui].filter(isCard)
}

/** The card with this surface id on the answer, from `ui` or `toolCards`, or null. */
function findChatCard(comment, surfaceId) {
    if (typeof surfaceId !== 'string' || !ID_PATTERN.test(surfaceId)) return null
    return cardsOfComment(comment).find(card => card.surface.createSurface.surfaceId === surfaceId) || null
}

const surfaceIdOf = card => card?.surface?.createSurface?.surfaceId || ''

function stateOf(comment, surfaceId) {
    const state = comment?.uiState?.[surfaceId]
    return state && typeof state === 'object' ? state : null
}

/** May a new answer or press claim this card, given its current state? */
function isClaimable(state, now = Date.now()) {
    if (!state) return true
    if (FINAL_STATUSES.has(state.status)) return false
    if (state.status === 'running') return now - Number(state.at || 0) > RUNNING_STALE_MS
    return true // failed: may be pressed again
}

const uiStateField = surfaceId => `uiState.${surfaceId}`

/**
 * Records an answer (a picked option, a reply button, a submitted form) on a card, first answer
 * wins. Shared with the WhatsApp tap path, which calls it after the merge:
 *
 *   recordChatCardAnswer({ db, commentRef, surfaceId, uid, value, label, componentId?, name?, extra? })
 *     → { recorded: true, state }   the answer is now the card's outcome
 *     → { recorded: false, state }  somebody answered first (or an action ran); `state` is theirs
 *
 * Throws when the comment or the card does not exist. `name` is the answerer's display name as the
 * card shows it ("Answered by <name>"); without it the stored name is read from `users/{uid}`.
 */
async function recordChatCardAnswer({
    db,
    commentRef,
    surfaceId,
    uid,
    value = null,
    label,
    componentId = null,
    name = null,
    kind = 'reply',
    extra = {},
    now = Date.now(),
}) {
    const answerLabel = cleanText(label, 500)
    if (!db || !commentRef || !uid || !answerLabel) throw new Error('commentRef, uid and label are required')
    const answererName = name || (await readDisplayName(db, uid))
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(commentRef)
        if (!snapshot.exists) throw new Error('The answer this card belongs to no longer exists.')
        const comment = snapshot.data() || {}
        if (!findChatCard(comment, surfaceId)) throw new Error('This card does not exist.')
        const current = stateOf(comment, surfaceId)
        if (!isClaimable(current, now)) return { recorded: false, state: current }
        const state = {
            status: 'answered',
            kind,
            componentId,
            label: answerLabel,
            ...(value !== null && value !== undefined ? { value: cleanText(value, 500) } : {}),
            by: { uid, name: answererName },
            at: now,
            ...extra,
        }
        transaction.update(commentRef, { [uiStateField(surfaceId)]: state })
        return { recorded: true, state }
    })
}

async function readDisplayName(db, uid) {
    try {
        const snapshot = await db.doc(`users/${uid}`).get()
        const data = snapshot.exists ? snapshot.data() || {} : {}
        return cleanText(data.displayName || data.name || '', 60) || 'Someone'
    } catch (_) {
        return 'Someone'
    }
}

// ---------------------------------------------------------------------------------------------
// What the model reads in its history.

// What a personal action (somebody's own mailbox, calendar or daily plan) is called for a reader who
// is not its owner (chatUiText.js): the host wording and the result name the real draft, event or
// plan, so they stay with the owner.
const PERSONAL_ACTION_WORDING = {
    sendEmailDraft: 'send an email',
    archiveEmail: 'archive an email',
    createCalendarEvent: 'create a calendar event',
    applyDailyPlan: 'apply today’s plan',
    undoDailyPlan: 'undo today’s plan',
    applyDayPlan: 'apply day plan suggestions',
}

/**
 * One outcome in words, without brackets: "Tina chose: Alldone", "Tina ran: <host wording> →
 * <result>". `personalDetails: false` words a personal action generically ("Tina ran: send an
 * email → done"), for readers other than the card's owner.
 */
function outcomeText(state, actionSpec, { personalDetails = true } = {}) {
    if (!state) return ''
    const name = cleanText(state.by?.name, 60) || 'Someone'
    const label = cleanText(state.label, 200)
    const generic =
        !personalDetails && actionSpec?.personal
            ? PERSONAL_ACTION_WORDING[actionSpec.name || state.action] || 'an action in their own account'
            : null
    if (state.kind === 'reply') return `${name} chose: ${label}`
    if (state.kind === 'reject') return `${name} rejected: ${generic || label}`
    const action = generic || cleanText(actionSpec?.host?.text || label || state.action, 200)
    if (state.status === 'running') return `${name} started: ${action}`
    if (state.status === 'failed')
        return generic
            ? `${name} ran: ${action} → failed`
            : `${name} ran: ${action} → failed: ${cleanText(state.error, 200)}`
    const result = generic ? 'done' : cleanText(state.result?.text || 'done', 200)
    const undone = state.undone ? ` (${cleanText(state.undone.by?.name, 60) || 'someone'} undid it)` : ''
    return `${name} ran: ${action} → ${result}${undone}`
}

function outcomeLine(state, actionSpec) {
    const text = outcomeText(state, actionSpec)
    return text ? `[${text}]` : ''
}

/**
 * The cards on an assistant answer and their outcomes, as lines for the model's history:
 * "[Card: …]" per card, then the outcome if there is one. Empty when the answer has no card.
 */
function chatCardHistoryText(comment) {
    const lines = []
    for (const card of cardsOfComment(comment)) {
        const fallback = cleanText(card.fallbackText, 600)
        if (fallback) lines.push(`[Card: ${fallback}]`)
        const state = stateOf(comment, surfaceIdOf(card))
        const line = outcomeLine(state, state?.componentId ? card.actions?.[state.componentId] : null)
        if (line) lines.push(line)
    }
    return lines.join('\n')
}

/** An assistant turn's text with its cards appended; the answer text always stays first and whole. */
function appendChatCardHistory(text, comment) {
    const cards = chatCardHistoryText(comment)
    if (!cards) return text
    const base = typeof text === 'string' ? text : ''
    return base ? `${base}\n\n${cards}` : cards
}

module.exports = {
    FINAL_STATUSES,
    MAX_TOOL_CARDS,
    RUNNING_STALE_MS,
    appendChatCardHistory,
    cardsOfComment,
    chatCardHistoryText,
    findChatCard,
    isClaimable,
    outcomeText,
    readDisplayName,
    recordChatCardAnswer,
    stateOf,
    surfaceIdOf,
    uiStateField,
}
