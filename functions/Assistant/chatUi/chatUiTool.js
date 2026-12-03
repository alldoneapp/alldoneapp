// `show_ui`: an assistant attaches one card to its answer in an Alldone chat (generative UI,
// AT-3209). The card is validated against the catalog (chatUiCatalog.js) and stored on the
// assistant's own answer comment as `ui`, through the same write chain as the answer text
// (`toolRuntimeContext.onShowUi`, set by the chat stream in assistantHelper.js). Assistant comments
// are written by the server and firestore.rules refuses a client update to a comment the caller did
// not write, so the card is server-owned and has exactly the audience of the answer it sits under.
//
// It is offered to everyone (since 2026-12-03, after the spike), but only in runs that write an
// answer comment (the executor needs its hook), and never on phone, WhatsApp call or email runs, whose
// reader would see the text alone; WhatsApp text runs send the choices as WhatsApp buttons or a list
// (see isWhatsAppTextRun). The server-only document `chatUiSettings/rollout` (no client
// rule, so only the console or the Admin SDK can change it) is the kill switch: `{ enabled: false }`
// switches cards off for everyone except the people in `userIds`, so they can still be tested while
// off. Without the document, cards are on. There is no Tools Access toggle (an assistant only decides
// how its answer looks, like the wiki tools and `load_skill`), and no MCP tool: an MCP client writes
// no assistant answer to attach a card to. Its parity is `ui` on `add_chat_comment`, built by the same
// buildStoredChatCard (chatUiCommentCard.js, docs/claude/mcp.md "Chat cards over MCP").

const { objectReferencesOf, validateChatUi } = require('./chatUiCatalog')
const { CHAT_UI_TOOL_NAME, showUiSchema } = require('./chatUiContract')

const ROLLOUT_DOC_PATH = 'chatUiSettings/rollout'
const ROLLOUT_CACHE_MS = 60 * 1000
const NON_APP_CHANNELS = new Set(['whatsapp', 'whatsapp_call', 'phone_call', 'browser_call', 'email', 'gmail'])

const DEFAULT_ROLLOUT = Object.freeze({ enabled: true, userIds: [] })

let rolloutCache = { loadedAt: 0, settings: null, pending: null }

function parseRollout(data) {
    return {
        // Only an explicit `false` switches cards off; a missing or malformed field keeps the default.
        enabled: data?.enabled !== false,
        userIds: Array.isArray(data?.userIds) ? data.userIds.filter(id => typeof id === 'string') : [],
    }
}

async function getRolloutSettings(db) {
    const now = Date.now()
    if (rolloutCache.settings && now - rolloutCache.loadedAt < ROLLOUT_CACHE_MS) return rolloutCache.settings
    if (!rolloutCache.pending) {
        rolloutCache.pending = db
            .doc(ROLLOUT_DOC_PATH)
            .get()
            .then(doc => {
                const settings = parseRollout(doc.exists === false ? null : doc.data())
                rolloutCache = { loadedAt: Date.now(), settings, pending: null }
                return settings
            })
            .catch(error => {
                // An unreadable switch leaves cards at their default (on) and is read again next time.
                rolloutCache = { ...rolloutCache, pending: null }
                console.warn('[chat ui] rollout settings unreadable', { error: error?.message })
                return DEFAULT_ROLLOUT
            })
    }
    return rolloutCache.pending
}

// A WhatsApp text run (WhatsApp/whatsAppAssistantBridge.js) writes its answer comment only when it is
// done, so it holds the card itself (`onShowUi`, set before the request) and stores it with the answer;
// the choices then go out as WhatsApp buttons or a list (WhatsApp/whatsAppChatCards.js). Other runs
// under the WhatsApp guard (delegated ones) have no hook.
const isWhatsAppTextRun = runtime => runtime.sourceChannel === 'whatsapp' && typeof runtime.onShowUi === 'function'

/**
 * May this run be OFFERED the tool? Decided when the model request is built, which in the chat
 * stream happens before the answer comment and its hook exist (assistantNormalTalk_optimized.js
 * awaits interactWithChatStream, then storeBotAnswerStream sets `onShowUi`), so it cannot ask for
 * the hook. A run without its chat or person is never offered the tool.
 */
async function isChatUiOfferedForRun({ db, toolRuntimeContext }) {
    const runtime = toolRuntimeContext || {}
    if (!runtime.requestUserId || !runtime.projectId || !runtime.objectType || !runtime.objectId) return false
    if (runtime.whatsAppRunGuard && !isWhatsAppTextRun(runtime)) return false
    if (runtime.channel && NON_APP_CHANNELS.has(String(runtime.channel))) return false
    return areChatCardsOnFor(db, runtime.requestUserId)
}

/** The kill switch alone: are cards on for this person (`chatUiSettings/rollout`)? */
async function areChatCardsOnFor(db, userId) {
    const { enabled, userIds } = await getRolloutSettings(db)
    return enabled || (!!userId && userIds.includes(userId))
}

/**
 * May this call RUN? Tool calls execute while the answer is being written, so the answer comment
 * and its hook must be there; a run that has none (another consumer of the stream) gets a refusal
 * and answers in text.
 */
async function isChatUiEnabledForRun({ db, toolRuntimeContext }) {
    const runtime = toolRuntimeContext || {}
    if (typeof runtime.onShowUi !== 'function' || !(runtime.assistantCommentId || isWhatsAppTextRun(runtime))) {
        return false
    }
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
 * Validates a card and turns it into what is stored on an answer: the A2UI surface, plus the host
 * wording of every action it carries (`actions`, chatUiActions.js). The one way to build a stored
 * card, for `show_ui` and for any card the server attaches itself (`toolCards`), so both are held to
 * the same catalog and checks:
 *
 *   buildStoredChatCard({ db, input: { fallbackText, components, dataModel? }, surfaceId, runtime })
 *     → { ok: true, ui }  (without toolCallId / assistantId / createdAt, which the caller adds)
 *     → { ok: false, message, errors }
 *
 * `runtime.requestUserId` is the person the run acts for: objects must be readable by them, and a
 * personal action (mailbox, calendar, daily plan) is theirs alone. `assertObjectAccess` and the
 * action deps are injectable for tests.
 *
 * `checkObjects: false` skips the object check and nothing else: a server-attached tool card shows
 * only what its own call just wrote for `requestUserId` (chatUiToolCards.js). Its actions are still
 * prepared here, so the callable finds their host wording exactly as on a `show_ui` card.
 */
async function buildStoredChatCard({
    db,
    input,
    surfaceId,
    runtime = {},
    checkObjects = true,
    assertObjectAccess,
    assertArtifactVersionExists,
    actionDeps,
}) {
    const result = validateChatUi(input, { surfaceId })
    if (!result.ok) return { ok: false, message: 'The card is not valid.', errors: result.errors }

    // An ObjectCard or ObjectList must point at objects the person this run acts for may read, so a
    // guessed id fails here (and the model can fix it) instead of rendering an empty card. The
    // viewer's own access is checked again when the card is drawn.
    const objectErrors = []
    const references = checkObjects ? objectReferencesOf(result.ui) : []
    const assertAccess =
        references.length && (assertObjectAccess || require('../../shared/privacyAccess').assertObjectAccess)
    const assertVersion =
        references.length &&
        (assertArtifactVersionExists || require('../../Artifacts/artifactChatCards').assertArtifactVersionExists)
    for (const reference of references) {
        try {
            await assertAccess(db, runtime.requestUserId, reference.projectId, reference.objectType, reference.objectId)
            // A pinned artifact version (AT-3209 artifacts in chats) must exist too.
            if (reference.versionId) await assertVersion(db, reference)
        } catch (error) {
            objectErrors.push(
                `${reference.id}: ${reference.objectType} "${reference.objectId}" in project "${reference.projectId}" ` +
                    `cannot be shown (${error?.message || 'not accessible'}). Use an exact id from a tool result.`
            )
        }
    }
    if (objectErrors.length) {
        return { ok: false, message: 'The card refers to objects that cannot be shown.', errors: objectErrors }
    }

    const { prepareChatCardActions } = require('./chatUiActions')
    const prepared = await prepareChatCardActions({ db, ui: result.ui, runtime, deps: actionDeps })
    if (!prepared.ok) {
        return { ok: false, message: 'The card has actions that cannot be offered.', errors: prepared.errors }
    }
    const ui = Object.keys(prepared.actions).length ? { ...result.ui, actions: prepared.actions } : result.ui
    return { ok: true, ui }
}

/**
 * Validates and stores a card. `assertObjectAccess` is injected so tests need no Firestore double
 * of the whole privacy module; it is the same check the callables use.
 */
async function executeShowUi({
    db,
    toolArgs,
    toolRuntimeContext,
    assertObjectAccess,
    assertArtifactVersionExists,
    actionDeps,
}) {
    const runtime = toolRuntimeContext || {}
    if (typeof runtime.onShowUi !== 'function') {
        return toolError('Cards cannot be shown in this conversation. Answer in text.')
    }
    const surfaceId = `card_${String(runtime.currentToolCallId || Date.now())
        .replace(/[^A-Za-z0-9_]/g, '_')
        .slice(0, 48)}`
    const built = await buildStoredChatCard({
        db,
        input: toolArgs,
        surfaceId,
        runtime,
        assertObjectAccess,
        assertArtifactVersionExists,
        actionDeps,
    })
    if (!built.ok) return toolError(built.message, built.errors)

    const ui = {
        ...built.ui,
        toolCallId: runtime.currentToolCallId || null,
        assistantId: runtime.assistantId || null,
        createdAt: Date.now(),
    }
    await runtime.onShowUi(ui)
    // No catalog id here: it is a URL, and a model that sees a URL in a tool result tends to paste
    // it into its answer (seen 2026-12-03: the answer ended with the catalog link as a link chip).
    return {
        success: true,
        shown: true,
        message:
            'The card is shown under your answer. Still write your text answer; do not repeat the options as a list ' +
            'unless they matter for reading without the card.',
    }
}

function resetChatUiRolloutCacheForTests() {
    rolloutCache = { loadedAt: 0, settings: null, pending: null }
}

module.exports = {
    CHAT_UI_TOOL_NAME,
    ROLLOUT_DOC_PATH,
    areChatCardsOnFor,
    buildStoredChatCard,
    executeShowUi,
    getChatUiToolNamesForRun,
    isChatUiEnabledForRun,
    isChatUiOfferedForRun,
    resetChatUiRolloutCacheForTests,
    showUiSchema,
}
