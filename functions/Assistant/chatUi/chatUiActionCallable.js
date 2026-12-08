'use strict'

// `chatUiActionSecondGen` (AT-3209, catalog v1): the one way a press on a chat card reaches the
// server. The browser sends only WHERE it pressed — `{ projectId, objectType, objectId, commentId,
// surfaceId, componentId, values? }` — never what to do: the action, its fixed arguments and the
// host wording are read from the stored card, which only the server writes (firestore.rules refuses
// `ui`, `uiState` and `toolCards` from a client, and assistant comments are not client-writable at
// all). `values` carries only what the person chose on the card: the option of a ChoicePicker, the
// fields of a Form, Approve or Reject on a ConfirmCard.
//
// Who may press (Karsten's decision, 2026-12-03): ANY member who can read the chat. The action itself
// still checks object access as the presser, and an action in somebody's own mailbox, calendar or
// daily plan runs only for that person (chatUiActions.js).
//
// Every press is recorded in the answer's `uiState` (chatUiState.js) in a transaction, so the first
// answer wins and a retried press runs nothing twice. A reply is only recorded here; the browser then
// posts the returned text as the person's own message under the returned id, so it appears once
// even when the post is retried (commitCommentOnce skips an id that exists). No assistant turn is
// started by an action; its outcome reaches the model through the history.

const crypto = require('crypto')

const {
    FIRESTORE_ID_PATTERN,
    ID_PATTERN,
    REPLY_ACTION,
    DATE_KEY_PATTERN,
    CREATE_TASK_FORM_FIELDS,
} = require('./chatUiCatalog')
const {
    findChatCard,
    isClaimable,
    readDisplayName,
    recordChatCardAnswer,
    stateOf,
    uiStateField,
} = require('./chatUiState')
const {
    ACTION_DEFINITIONS,
    ChatCardActionError,
    failOnlyOwner,
    runHostAction,
    undoHostAction,
} = require('./chatUiActions')
const { isMcpCommentCard } = require('./chatUiCommentCard')

// The comment collections under chatComments/{projectId}/ a card may be pressed in. Not 'users': its
// access check is project membership alone (shared/privacyAccess.js), too loose for actions.
const CHAT_TYPES = new Set(['tasks', 'topics', 'notes', 'goals', 'contacts', 'skills', 'assistants', 'artifacts'])
// What a view may call a collection: topic chats are 'chats' in the client's views (ChatDetailedView).
const CHAT_TYPE_ALIASES = { chats: 'topics' }
const GLOBAL_PROJECT_ID = 'globalProject'
const MAX_VALUES_BYTES = 8192
const MAX_REPLY_LENGTH = 2000

// `reason` is what the app shows, in the reader's language (ChatCardActionError, chatUiActions.js).
const fail = (code, message, reason, vars) => {
    throw new ChatCardActionError(code, message, reason, vars)
}

const cleanText = (value, max) =>
    String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)

const newId = () => crypto.randomBytes(10).toString('hex')

function normalizeRequest(data) {
    if (!data || typeof data !== 'object') fail('invalid-argument', 'A request is required.', 'badRequest')
    const { projectId, objectId, commentId, surfaceId, componentId, values } = data
    const objectType = CHAT_TYPE_ALIASES[data.objectType] || data.objectType
    for (const [key, value] of Object.entries({ projectId, objectId, commentId })) {
        if (typeof value !== 'string' || !FIRESTORE_ID_PATTERN.test(value))
            fail('invalid-argument', `${key} is invalid.`, 'badRequest')
    }
    if (!CHAT_TYPES.has(objectType)) fail('invalid-argument', 'objectType is invalid.', 'badRequest')
    for (const [key, value] of Object.entries({ surfaceId, componentId })) {
        if (typeof value !== 'string' || !ID_PATTERN.test(value))
            fail('invalid-argument', `${key} is invalid.`, 'badRequest')
    }
    if (values !== undefined && values !== null) {
        if (typeof values !== 'object' || Array.isArray(values))
            fail('invalid-argument', 'values must be an object.', 'badRequest')
        if (Buffer.byteLength(JSON.stringify(values)) > MAX_VALUES_BYTES)
            fail('invalid-argument', 'values are too large.', 'badRequest')
    }
    return { projectId, objectType, objectId, commentId, surfaceId, componentId, values: values || {} }
}

async function assistantExists(db, projectId, assistantId) {
    if (typeof assistantId !== 'string' || !assistantId) return false
    const [own, global] = await Promise.all([
        db.doc(`assistants/${projectId}/items/${assistantId}`).get(),
        db.doc(`assistants/${GLOBAL_PROJECT_ID}/items/${assistantId}`).get(),
    ])
    return own.exists || global.exists
}

// RFC 6901, as the client reads `{ "@path": "/…" }` bindings (chatUiModel.js).
function resolveText(value, dataModel) {
    let resolved = value
    if (value && typeof value === 'object' && typeof value['@path'] === 'string') {
        resolved = value['@path']
            .slice(1)
            .split('/')
            .map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
            .reduce((node, key) => (node !== null && typeof node === 'object' ? node[key] : undefined), dataModel || {})
    }
    if (typeof resolved === 'string') return resolved
    if (typeof resolved === 'number' || typeof resolved === 'boolean') return String(resolved)
    return ''
}

// The values of a submitted Form, checked against the stored field list: required fields, dates,
// options, and projects and people the presser may name. Returns the values by field name and the
// lines of the reply ("Label: value").
async function readFormValues({ db, deps, uid, form, values, chatProjectId }) {
    const submitted = values.fields && typeof values.fields === 'object' ? values.fields : {}
    const fields = {}
    const lines = []
    const projectField = form.fields.find(field => field.kind === 'project')
    for (const field of form.fields) {
        const raw = submitted[field.name]
        const text = typeof raw === 'string' ? raw.trim() : ''
        if (!text) {
            if (field.required)
                fail('invalid-argument', `${field.label} is required.`, 'fieldRequired', { field: field.label })
            continue
        }
        let display = text
        if (field.kind === 'text') {
            const max = field.name === 'description' ? 2000 : 500
            if (text.length > max)
                fail('invalid-argument', `${field.label} is too long.`, 'fieldTooLong', { field: field.label })
        } else if (field.kind === 'date') {
            if (!DATE_KEY_PATTERN.test(text))
                fail('invalid-argument', `${field.label} must be a date.`, 'fieldDate', { field: field.label })
        } else if (field.kind === 'select') {
            const option = field.options.find(candidate => candidate.value === text)
            if (!option)
                fail('invalid-argument', `${field.label}: pick one of the options.`, 'fieldOption', {
                    field: field.label,
                })
            display = option.label
        } else if (field.kind === 'project') {
            if (!FIRESTORE_ID_PATTERN.test(text))
                fail('invalid-argument', `${field.label} is invalid.`, 'fieldInvalid', { field: field.label })
            try {
                await deps.assertProjectAccess(db, uid, text)
            } catch (_) {
                fail('permission-denied', `${field.label}: you are not a member of that project.`, 'fieldProject', {
                    field: field.label,
                })
            }
            const project = await db.doc(`projects/${text}`).get()
            display = cleanText(project.exists ? project.data()?.name : '', 80) || text
        } else if (field.kind === 'assignee') {
            const projectId =
                (projectField &&
                    typeof submitted[projectField.name] === 'string' &&
                    submitted[projectField.name].trim()) ||
                chatProjectId
            const project = await db.doc(`projects/${projectId}`).get()
            const members = project.exists && Array.isArray(project.data()?.userIds) ? project.data().userIds : []
            if (!FIRESTORE_ID_PATTERN.test(text) || !members.includes(text)) {
                fail('invalid-argument', `${field.label}: pick a member of the project.`, 'fieldMember', {
                    field: field.label,
                })
            }
            display = await readDisplayName(db, text)
        }
        fields[field.name] = text
        lines.push(`${cleanText(field.label, 60)}: ${display}`)
    }
    return { fields, lines }
}

const defaultDeps = () => ({
    assertObjectAccess: (...args) => require('../../shared/privacyAccess').assertObjectAccess(...args),
    assertProjectAccess: (...args) => require('../../shared/privacyAccess').assertProjectAccess(...args),
    runHostAction,
    undoHostAction,
})

const replyOf = (state, uid) =>
    state?.kind === 'reply' && state.by?.uid === uid && state.replyMessageId
        ? { text: state.replyText || state.label, messageId: state.replyMessageId }
        : null

const answerResponse = ({ recorded, state }, uid) => ({
    ok: true,
    status: state?.status || null,
    state,
    alreadyAnswered: !recorded,
    reply: replyOf(state, uid),
})

/**
 * Handles one press. `uid` is `request.auth.uid`; `data` is the request body. Throws
 * ChatCardActionError (`code` maps to an HttpsError code) or returns
 * `{ ok, status, state, alreadyAnswered, reply: { text, messageId } | null }`.
 */
async function runChatCardAction({ db, uid, data, deps, now = Date.now }) {
    if (!uid) fail('permission-denied', 'Sign in to answer the card.', 'signIn')
    const resolved = { ...defaultDeps(), ...(deps || {}) }
    const request = normalizeRequest(data)
    const { projectId, objectType, objectId, commentId, surfaceId, componentId, values } = request

    try {
        await resolved.assertObjectAccess(db, uid, projectId, objectType, objectId)
    } catch (_) {
        fail('permission-denied', 'You cannot read this chat.', 'noChatAccess')
    }

    const commentRef = db.doc(`chatComments/${projectId}/${objectType}/${objectId}/comments/${commentId}`)
    const snapshot = await commentRef.get()
    if (!snapshot.exists) fail('not-found', 'This answer no longer exists.', 'answerGone')
    const comment = snapshot.data() || {}
    // Cards live on an assistant's answer, which only the server writes, or on a comment an MCP client
    // posted with a card: the user's own comment, whose `ui` carries the server's stamp
    // (chatUiCommentCard.js; firestore.rules refuses `ui` from every client). Such a comment has only
    // that one card.
    const fromAssistant = comment.fromAssistant === true && (await assistantExists(db, projectId, comment.creatorId))
    if (!fromAssistant && !isMcpCommentCard(comment.ui, comment)) {
        fail('failed-precondition', 'Only an assistant’s answer carries cards.', 'cardGone')
    }
    const card = findChatCard(fromAssistant ? comment : { ui: comment.ui }, surfaceId)
    if (!card) fail('not-found', 'This card no longer exists.', 'cardGone')
    const createSurface = card.surface.createSurface
    const component = createSurface.components.find(candidate => candidate?.id === componentId)
    if (!component) fail('not-found', 'This part of the card no longer exists.', 'cardGone')

    const name = await readDisplayName(db, uid)
    const replyAnswer = async ({ label, value = null, replyText = null }) =>
        answerResponse(
            await recordChatCardAnswer({
                db,
                commentRef,
                surfaceId,
                uid,
                name,
                value,
                label,
                componentId,
                now: now(),
                extra: {
                    replyMessageId: newId(),
                    ...(replyText ? { replyText: replyText.slice(0, MAX_REPLY_LENGTH) } : {}),
                },
            }),
            uid
        )

    // The follow-up Undo of an action that offered one (an applied daily plan).
    if (values.undo === true) {
        return undoAction({ db, deps: resolved, commentRef, surfaceId, card, componentId, uid, name, now })
    }

    switch (component.component) {
        case 'ChoicePicker': {
            const option = component.options.find(candidate => candidate.value === values.value)
            if (!option) fail('invalid-argument', 'Pick one of the card’s options.', 'pickOption')
            return replyAnswer({ label: option.label, value: option.value })
        }
        case 'Button': {
            if (component.action?.event?.name === REPLY_ACTION) {
                const labelComponent = createSurface.components.find(candidate => candidate?.id === component.child)
                const label = cleanText(resolveText(labelComponent?.text, createSurface.dataModel), 500)
                if (!label) fail('failed-precondition', 'This button has no label.', 'cannotPress')
                return replyAnswer({ label })
            }
            return hostAction({ db, deps: resolved, commentRef, request, card, component, uid, name, now })
        }
        case 'ConfirmCard': {
            if (values.decision === 'reject') {
                const spec = card.actions?.[componentId]
                assertMayPress(spec, uid)
                return answerResponse(
                    await recordChatCardAnswer({
                        db,
                        commentRef,
                        surfaceId,
                        uid,
                        name,
                        componentId,
                        kind: 'reject',
                        label: spec?.host?.text || component.text,
                        now: now(),
                    }),
                    uid
                )
            }
            if (values.decision !== 'approve') fail('invalid-argument', 'Approve or reject.', 'approveOrReject')
            return hostAction({ db, deps: resolved, commentRef, request, card, component, uid, name, now })
        }
        case 'Form': {
            const form = await readFormValues({
                db,
                deps: resolved,
                uid,
                form: component,
                values,
                chatProjectId: projectId,
            })
            if (!form.lines.length) fail('invalid-argument', 'Fill in the form first.', 'formEmpty')
            const actionName = component.action?.event?.name || REPLY_ACTION
            if (actionName === REPLY_ACTION) {
                return replyAnswer({ label: form.lines.join('; '), replyText: form.lines.join('\n') })
            }
            // createTask: the fields fill the stored draft; the presser's own project choice is checked.
            const overrides = {}
            for (const key of Object.keys(CREATE_TASK_FORM_FIELDS)) {
                if (form.fields[key]) overrides[key] = form.fields[key]
            }
            return hostAction({
                db,
                deps: resolved,
                commentRef,
                request,
                card,
                component,
                uid,
                name,
                now,
                contextOverrides: overrides,
            })
        }
        default:
            fail('invalid-argument', 'This part of the card cannot be pressed.', 'cannotPress')
    }
}

function assertMayPress(spec, uid) {
    if (!spec) fail('failed-precondition', 'This card’s action was not prepared. Ask the assistant again.', 'askAgain')
    if (ACTION_DEFINITIONS[spec.name]?.personal && spec.ownerUserId !== uid) failOnlyOwner(spec)
}

async function hostAction({ db, deps, commentRef, request, card, component, uid, name, now, contextOverrides = {} }) {
    const { surfaceId, componentId, projectId, objectType, objectId, commentId } = request
    const spec = card.actions?.[componentId]
    assertMayPress(spec, uid)
    const actionName = component.action?.event?.name
    if (spec.name !== actionName)
        fail('failed-precondition', 'This card’s action does not match. Ask the assistant again.', 'askAgain')
    const context = { ...(component.action.event.context || {}), ...contextOverrides }

    // Claim the card: the first press wins, a retry of the same press finds the claim.
    const claimId = newId()
    const claim = await db.runTransaction(async transaction => {
        const current = await transaction.get(commentRef)
        if (!current.exists) fail('not-found', 'This answer no longer exists.', 'answerGone')
        const state = stateOf(current.data(), surfaceId)
        if (!isClaimable(state, now())) return { claimed: false, state }
        const running = {
            status: 'running',
            kind: 'action',
            componentId,
            action: actionName,
            label: cleanText(spec.host?.text || actionName, 500),
            by: { uid, name },
            at: now(),
            claimId,
        }
        transaction.update(commentRef, { [uiStateField(surfaceId)]: running })
        return { claimed: true, state: running }
    })
    if (!claim.claimed)
        return { ok: true, status: claim.state?.status || null, state: claim.state, alreadyAnswered: true, reply: null }

    let final
    try {
        const requestKey = crypto
            .createHash('sha256')
            .update(`${projectId}/${objectType}/${objectId}/${commentId}/${surfaceId}`)
            .digest('hex')
            .slice(0, 32)
        const result = await deps.runHostAction({
            db,
            uid,
            name: actionName,
            context,
            spec,
            projectId,
            requestKey,
            // The chat the card is in: a workflow move asked for here is not announced here again.
            conversation: { projectId, objectType, objectId },
        })
        const { undo, ...rest } = result || {}
        final = {
            ...claim.state,
            status: 'done',
            result: { ...rest, text: cleanText(rest.text || 'Done', 300) },
            ...(undo ? { undo } : {}),
            at: now(),
        }
    } catch (error) {
        const known = error instanceof ChatCardActionError
        if (!known) console.error('[chat ui] action failed', { action: actionName, error: error?.message })
        // `error` stays English (get_chats, the model); the app shows `errorReason` in its reader's language.
        const reason = known ? error.reason : 'actionFailed'
        final = {
            ...claim.state,
            status: 'failed',
            error: known ? cleanText(error.message, 300) : 'The action failed. Try again.',
            ...(reason ? { errorReason: reason } : {}),
            ...(known && error.vars && Object.keys(error.vars).length ? { errorVars: error.vars } : {}),
            at: now(),
        }
    }
    delete final.claimId
    const written = await db.runTransaction(async transaction => {
        const current = await transaction.get(commentRef)
        const state = current.exists ? stateOf(current.data(), surfaceId) : null
        // A stale claim taken over by a later press is that press's to finish.
        if (!state || state.claimId !== claimId) return state
        transaction.update(commentRef, { [uiStateField(surfaceId)]: final })
        return final
    })
    return {
        ok: true,
        status: written?.status || final.status,
        state: written || final,
        alreadyAnswered: false,
        reply: null,
    }
}

async function undoAction({ db, deps, commentRef, surfaceId, card, componentId, uid, name, now }) {
    const snapshot = await commentRef.get()
    const state = stateOf(snapshot.data(), surfaceId)
    if (!state || state.status !== 'done' || state.componentId !== componentId || !state.undo) {
        fail('failed-precondition', 'There is nothing to undo.', 'nothingToUndo')
    }
    if (state.undone) return { ok: true, status: state.status, state, alreadyAnswered: true, reply: null }
    const spec = card.actions?.[componentId]
    await deps.undoHostAction({ db, uid, state, spec })
    const undone = { ...state, undone: { by: { uid, name }, at: now() } }
    await db.runTransaction(async transaction => {
        const current = await transaction.get(commentRef)
        const latest = stateOf(current.data(), surfaceId)
        if (latest && !latest.undone)
            transaction.update(commentRef, { [uiStateField(surfaceId)]: { ...latest, undone: undone.undone } })
    })
    return { ok: true, status: undone.status, state: undone, alreadyAnswered: false, reply: null }
}

module.exports = { CHAT_TYPES, normalizeRequest, readFormValues, resolveText, runChatCardAction }
