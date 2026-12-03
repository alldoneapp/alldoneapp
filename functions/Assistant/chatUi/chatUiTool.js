// `show_ui`: an assistant attaches one card to its answer in an Alldone chat (generative UI spike,
// AT-3209). The card is validated against the catalog (chatUiCatalog.js) and stored on the
// assistant's own answer comment as `ui`, through the same write chain as the answer text
// (`toolRuntimeContext.onShowUi`, set by the chat stream in assistantHelper.js). Assistant comments
// are written by the server and firestore.rules refuses a client update to a comment the caller did
// not write, so the card is server-owned and has exactly the audience of the answer it sits under.
//
// It is a spike: the tool is offered only to people on the allowlist in the server-only document
// `chatUiSettings/rollout` (`{ userIds: [...] }`, no client rule, so only the console or the Admin
// SDK can change it), only in runs that write an answer comment (the executor needs its hook), and
// never on WhatsApp, phone or email runs, whose reader would see the text alone. It has no Tools
// Access key and is not offered over MCP yet (see the proposal note linked from AT-3209: phase 1
// wires both).

const { CHAT_UI_CATALOG_ID, objectReferencesOf, validateChatUi } = require('./chatUiCatalog')
const { CHAT_UI_TOOL_NAME, showUiSchema } = require('./chatUiContract')

const ROLLOUT_DOC_PATH = 'chatUiSettings/rollout'
const ROLLOUT_CACHE_MS = 60 * 1000
const NON_APP_CHANNELS = new Set(['whatsapp', 'whatsapp_call', 'phone_call', 'browser_call', 'email', 'gmail'])

let rolloutCache = { loadedAt: 0, userIds: null, pending: null }

async function getRolloutUserIds(db) {
    const now = Date.now()
    if (rolloutCache.userIds && now - rolloutCache.loadedAt < ROLLOUT_CACHE_MS) return rolloutCache.userIds
    if (!rolloutCache.pending) {
        rolloutCache.pending = db
            .doc(ROLLOUT_DOC_PATH)
            .get()
            .then(doc => {
                const userIds = Array.isArray(doc.data()?.userIds)
                    ? doc.data().userIds.filter(id => typeof id === 'string')
                    : []
                rolloutCache = { loadedAt: Date.now(), userIds, pending: null }
                return userIds
            })
            .catch(error => {
                rolloutCache = { ...rolloutCache, pending: null }
                console.warn('[chat ui] rollout list unreadable', { error: error?.message })
                return []
            })
    }
    return rolloutCache.pending
}

/**
 * May this run be OFFERED the tool? Decided when the model request is built, which in the chat
 * stream happens before the answer comment and its hook exist (assistantNormalTalk_optimized.js
 * awaits interactWithChatStream, then storeBotAnswerStream sets `onShowUi`), so it cannot ask for
 * the hook. Fails closed.
 */
async function isChatUiOfferedForRun({ db, toolRuntimeContext }) {
    const runtime = toolRuntimeContext || {}
    if (!runtime.requestUserId || !runtime.projectId || !runtime.objectType || !runtime.objectId) return false
    if (runtime.whatsAppRunGuard) return false
    if (runtime.channel && NON_APP_CHANNELS.has(String(runtime.channel))) return false
    const userIds = await getRolloutUserIds(db)
    return userIds.includes(runtime.requestUserId)
}

/**
 * May this call RUN? Tool calls execute while the answer is being written, so the answer comment
 * and its hook must be there; a run that has none (another consumer of the stream) gets a refusal
 * and answers in text.
 */
async function isChatUiEnabledForRun({ db, toolRuntimeContext }) {
    const runtime = toolRuntimeContext || {}
    if (typeof runtime.onShowUi !== 'function' || !runtime.assistantCommentId) return false
    return isChatUiOfferedForRun({ db, toolRuntimeContext })
}

async function getChatUiToolNamesForRun({ db, toolRuntimeContext }) {
    return (await isChatUiOfferedForRun({ db, toolRuntimeContext })) ? [CHAT_UI_TOOL_NAME] : []
}

const toolError = (message, errors) => ({
    success: false,
    error: message,
    ...(errors?.length ? { errors: errors.slice(0, 12) } : {}),
    hint: 'Fix the card and call show_ui again, or answer in text only.',
})

/**
 * Validates and stores a card. `assertObjectAccess` is injected so tests need no Firestore double
 * of the whole privacy module; it is the same check the callables use.
 */
async function executeShowUi({
    db,
    toolArgs,
    toolRuntimeContext,
    assertObjectAccess = require('../../shared/privacyAccess').assertObjectAccess,
}) {
    const runtime = toolRuntimeContext || {}
    if (typeof runtime.onShowUi !== 'function') {
        return toolError('Cards cannot be shown in this conversation. Answer in text.')
    }
    const surfaceId = `card_${String(runtime.currentToolCallId || Date.now())
        .replace(/[^A-Za-z0-9_]/g, '_')
        .slice(0, 48)}`
    const result = validateChatUi(toolArgs, { surfaceId })
    if (!result.ok) return toolError('The card is not valid.', result.errors)

    // An ObjectCard must point at an object the person this run acts for may read, so a guessed id
    // fails here (and the model can fix it) instead of rendering an empty card. The viewer's own
    // access is checked again when the card is drawn.
    const objectErrors = []
    for (const reference of objectReferencesOf(result.ui)) {
        try {
            await assertObjectAccess(
                db,
                runtime.requestUserId,
                reference.projectId,
                reference.objectType,
                reference.objectId
            )
        } catch (error) {
            objectErrors.push(
                `${reference.id}: ${reference.objectType} "${reference.objectId}" in project "${reference.projectId}" ` +
                    `cannot be shown (${error?.message || 'not accessible'}). Use an exact id from a tool result.`
            )
        }
    }
    if (objectErrors.length) return toolError('The card refers to objects that cannot be shown.', objectErrors)

    const ui = {
        ...result.ui,
        toolCallId: runtime.currentToolCallId || null,
        assistantId: runtime.assistantId || null,
        createdAt: Date.now(),
    }
    await runtime.onShowUi(ui)
    return {
        success: true,
        shown: true,
        catalogId: CHAT_UI_CATALOG_ID,
        message:
            'The card is shown under your answer. Still write your text answer; do not repeat the options as a list ' +
            'unless they matter for reading without the card.',
    }
}

function resetChatUiRolloutCacheForTests() {
    rolloutCache = { loadedAt: 0, userIds: null, pending: null }
}

module.exports = {
    CHAT_UI_TOOL_NAME,
    ROLLOUT_DOC_PATH,
    executeShowUi,
    getChatUiToolNamesForRun,
    isChatUiEnabledForRun,
    isChatUiOfferedForRun,
    resetChatUiRolloutCacheForTests,
    showUiSchema,
}
