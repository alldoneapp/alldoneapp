'use strict'

// A card under a comment written with `add_chat_comment` (AT-3209): the MCP side of `show_ui`, and the
// same option for an assistant that posts into a topic. `show_ui` attaches a card to the answer a run
// is writing; an MCP client writes no answer, so its card rides on the comment it posts instead
// (docs/claude/mcp.md, "Chat cards over MCP").
//
// The card goes through exactly the code `show_ui` uses (`buildStoredChatCard`): the catalog
// validator, the access check of every object it shows (as the person the call acts for) and the
// preparation of its actions with server-written host wording. A personal action (mailbox, calendar,
// daily plan) is therefore owner-only here too: its owner is the person the call acts for.
//
// What differs is who the card belongs to. An assistant's card sits on the assistant's comment, as
// with show_ui. An MCP client's comment is the USER's own comment (creatorId = the user, plus the MCP
// actor marker), which a client could also write; so the card carries the server's own stamp,
// `ui.author = { via: 'mcp', viaClient?, uid }`. firestore.rules refuses `ui` in every client write,
// so a card with that stamp can only have come from here. The app shows a card on a comment that is not
// an assistant's only with it (isMcpWrittenChatCard in shared/mcpActor.js, MessageItemBody.js), and
// chatUiActionCallable.js accepts a press on it.

const crypto = require('crypto')

const { buildMcpActorMarker, isMcpActor, isMcpWrittenChatCard } = require('../../shared/mcpActor')

// The Gmail labeling run is steered by the email it labels and nobody watches it: it posts text.
const GMAIL_LABEL_FOLLOW_UP_ORIGIN = 'gmail_label_follow_up'

const newSurfaceId = () => `card_${crypto.randomBytes(8).toString('hex')}`

const refusal = (message, errors) => ({
    success: false,
    error: message,
    ...(errors?.length ? { errors: errors.slice(0, 12) } : {}),
    hint: 'Fix the card and call add_chat_comment again, or post the comment without ui. Nothing was posted.',
})

/**
 * Builds the card of a comment, before anything is written.
 *
 *   buildCommentCard({ db, input, userId, projectId, assistantId, authorChannelFields, toolRuntimeContext })
 *     → { ui, surfaceId }            the card to store as the comment's `ui`
 *     → { refused: toolResult }      an invalid card: the call fails and posts nothing, so it can be fixed
 *     → { notice }                   no card here (kill switch, Gmail run); the comment is posted without it
 *
 * `userId` is the person the call acts for (the MCP user, or the person an assistant works for).
 * `assistantId` is null over MCP; `authorChannelFields` is the MCP actor marker of the comment.
 */
async function buildCommentCard({
    db,
    input,
    userId,
    projectId,
    assistantId = null,
    authorChannelFields = {},
    toolRuntimeContext = {},
    // Only from the server's own tool (Tasks/dayPlanTools.js), never from the call's arguments.
    dayPlanSelection = null,
    deps = {},
}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { refused: refusal('ui must be an object: { fallbackText, components, dataModel? }.') }
    }
    if (toolRuntimeContext?.gmailContext?.origin === GMAIL_LABEL_FOLLOW_UP_ORIGIN) {
        return { notice: { shown: false, reason: 'not_in_email_runs' } }
    }
    // The app shows a card only on an assistant's comment or on one an MCP client wrote.
    const mcp = !assistantId && isMcpActor(authorChannelFields)
    if (!assistantId && !mcp) return { notice: { shown: false, reason: 'not_shown_on_this_comment' } }
    const { areChatCardsOnFor, buildStoredChatCard } = require('./chatUiTool')
    const cardsOn = await (deps.areChatCardsOnFor || areChatCardsOnFor)(db, userId)
    if (!cardsOn) return { notice: { shown: false, reason: 'cards_switched_off' } }

    const surfaceId = newSurfaceId()
    const built = await (deps.buildStoredChatCard || buildStoredChatCard)({
        db,
        input,
        surfaceId,
        runtime: {
            requestUserId: userId,
            projectId,
            objectType: 'topics',
            objectId: null,
            assistantId: assistantId || null,
            ...(dayPlanSelection ? { dayPlanSelection } : {}),
        },
        ...(deps.assertObjectAccess ? { assertObjectAccess: deps.assertObjectAccess } : {}),
        ...(deps.assertArtifactVersionExists ? { assertArtifactVersionExists: deps.assertArtifactVersionExists } : {}),
        ...(deps.actionDeps ? { actionDeps: deps.actionDeps } : {}),
    })
    if (!built.ok) return { refused: refusal(built.message, built.errors) }

    const ui = {
        ...built.ui,
        toolCallId: assistantId ? toolRuntimeContext?.currentToolCallId || null : null,
        assistantId: assistantId || null,
        ...(mcp ? { author: { ...buildMcpActorMarker(authorChannelFields.viaClient), uid: userId } } : {}),
        createdAt: Date.now(),
    }
    return { ui, surfaceId }
}

// The check of that stamp is shared with the app (shared/mcpActor.js).
module.exports = { buildCommentCard, isMcpCommentCard: isMcpWrittenChatCard }
