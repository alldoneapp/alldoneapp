// Cards the SERVER attaches to an assistant's answer from a tool's result (AT-3209), next to `ui`,
// the one card the model writes itself with `show_ui`. Users: `create_artifact` / `update_artifact`
// (a live preview of the version the call wrote, functions/Artifacts/artifactChatCards.js), and the
// fixed cards for tasks, calendar events and email drafts (chatUiResultCards.js).
//
// Contract (docs/claude/artifacts.md, "Artifacts in chats"):
// - The answer comment carries `toolCards`: an array of cards in call order, at most MAX_TOOL_CARDS,
//   each the shape `show_ui` stores (`{ version, catalogId, fallbackText, surface, toolCallId,
//   assistantId, createdAt }`) plus `source: { tool, toolCallId }`. One card per tool call: a second
//   card for the same call replaces the first (same surfaceId). `ui` is never touched.
// - It is written through the answer's own write chain (`toolRuntimeContext.onToolCard`, set by
//   storeChunks with createToolCardCollector), so it never lands before the comment exists and is
//   never overwritten by a later text update.
// - Same rules as `show_ui`: only runs that write an answer comment, never WhatsApp, phone or email
//   runs (their reader sees text only, so the tool result keeps the link for the text), and the kill
//   switch `chatUiSettings/rollout` applies.
// - Every card passes the catalog validator, and its host actions (a Done or Send button) are
//   prepared by the same code as on a `show_ui` card (`buildStoredChatCard`, chatUiTool.js), so the
//   card stores `actions` with the host wording and `chatUiActionSecondGen` can run them. A card is an
//   extra: attaching one never throws and never fails the tool call; the caller reads `attached` to
//   decide what to tell the model.

const { buildStoredChatCard, isChatUiOfferedForRun } = require('./chatUiTool')

const MAX_TOOL_CARDS = 8
const TOOL_CARDS_FIELD = 'toolCards'

let surfaceSequence = 0

const slug = value =>
    String(value)
        .replace(/[^A-Za-z0-9_]/g, '_')
        .slice(0, 48)

// One surface per tool call, distinct from `show_ui`'s `card_…`, so `uiState` (keyed by surfaceId)
// can address every card of an answer.
function toolCardSurfaceId(toolCallId) {
    return `tool_${slug(toolCallId || `${Date.now()}_${++surfaceSequence}`)}`
}

const surfaceIdOf = card => card?.surface?.createSurface?.surfaceId || null

/**
 * The `onToolCard` hook storeChunks puts on the run. `writeUpdate` is the answer's queueCommentUpdate.
 * Keeps the cards in call order, replaces a card of the same surface, refuses a ninth. Every write
 * carries the whole list, so the last write in the chain always holds all of them.
 * Resolves to true when the card was stored, false when the list is full.
 */
function createToolCardCollector(writeUpdate, { max = MAX_TOOL_CARDS } = {}) {
    let cards = []
    return async card => {
        const surfaceId = surfaceIdOf(card)
        if (!surfaceId) return false
        const index = cards.findIndex(existing => surfaceIdOf(existing) === surfaceId)
        if (index === -1 && cards.length >= max) return false
        cards = index === -1 ? [...cards, card] : cards.map((existing, at) => (at === index ? card : existing))
        await writeUpdate({ [TOOL_CARDS_FIELD]: cards })
        return true
    }
}

/** Would a card attached now be shown? Needs the answer's hook, and the rules of `show_ui`. */
async function isToolCardEnabledForRun({ db, toolRuntimeContext }) {
    const runtime = toolRuntimeContext || {}
    if (typeof runtime.onToolCard !== 'function' || !runtime.assistantCommentId) return false
    return isChatUiOfferedForRun({ db, toolRuntimeContext: runtime })
}

/**
 * Attaches one card to the answer this tool call belongs to.
 *
 *   attachToolCard(runtime, { tool, toolCallId, fallbackText, components, dataModel }, { db })
 *
 * - `runtime`: the tool's runtime context (needs `onToolCard`, `assistantCommentId`, `requestUserId`,
 *   `projectId`, `objectType`, `objectId`; `channel` / `whatsAppRunGuard` refuse it).
 * - `tool`: the tool's name, stored as `source.tool`.
 * - `toolCallId`: defaults to `runtime.currentToolCallId` (set per call by the chat stream).
 * - `fallbackText`, `components`, `dataModel`: a card in the catalog of chatUiCatalog.js. The caller
 *   is the server, not the model: it only shows objects its own call just read or wrote for
 *   `requestUserId`, and the viewer's own access is checked again when the card is drawn. Host
 *   actions are prepared as on a `show_ui` card (`actionDeps` is injectable for tests); an action
 *   that cannot be offered (a done task, a missing draft) makes the card `invalid`.
 *
 * Resolves to `{ attached: true, surfaceId }` or `{ attached: false, reason, errors? }` with reason
 * `not_shown_here` (no answer comment, another channel, kill switch), `invalid`, `full` or `error`.
 */
async function attachToolCard(
    runtime,
    { tool, toolCallId, fallbackText, components, dataModel } = {},
    { db, actionDeps } = {}
) {
    try {
        if (typeof tool !== 'string' || !tool.trim()) {
            return { attached: false, reason: 'invalid', errors: ['tool is required.'] }
        }
        const database = db || require('firebase-admin').firestore()
        if (!(await isToolCardEnabledForRun({ db: database, toolRuntimeContext: runtime }))) {
            return { attached: false, reason: 'not_shown_here' }
        }
        const callId = (toolCallId === undefined ? runtime.currentToolCallId : toolCallId) || null
        const surfaceId = toolCardSurfaceId(callId)
        const result = await buildStoredChatCard({
            db: database,
            input: { fallbackText, components, dataModel },
            surfaceId,
            runtime,
            checkObjects: false,
            actionDeps,
        })
        if (!result.ok) {
            console.warn('[chat ui] tool card is not valid', { tool, errors: result.errors.slice(0, 5) })
            return { attached: false, reason: 'invalid', errors: result.errors }
        }
        const card = {
            ...result.ui,
            toolCallId: callId,
            assistantId: runtime.assistantId || null,
            createdAt: Date.now(),
            source: { tool, toolCallId: callId },
        }
        const stored = await runtime.onToolCard(card)
        return stored === false ? { attached: false, reason: 'full' } : { attached: true, surfaceId }
    } catch (error) {
        console.warn('[chat ui] tool card not attached', { tool, error: error?.message })
        return { attached: false, reason: 'error' }
    }
}

module.exports = {
    MAX_TOOL_CARDS,
    TOOL_CARDS_FIELD,
    attachToolCard,
    createToolCardCollector,
    isToolCardEnabledForRun,
    toolCardSurfaceId,
}
