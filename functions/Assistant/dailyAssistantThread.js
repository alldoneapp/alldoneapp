'use strict'

// Lightweight daily assistant thread resolver & creator shared across Assistant Mode,
// WhatsApp, voice calls, heartbeats, Mac App, direct email, result mirrors, and system
// notices (AT-3225). Deliberately free of `assistantHelper.js` / `delegatedTasksContext.js`
// so webhook entry points (`whatsAppIncomingMessage`, `whatsAppIncomingCall`,
// `phoneIncomingCall`) stay light on cold start (`assistantModelRuntime.test.js`).

const { getUserLocalDateContext, getUserLocalDayBounds } = require('./contextTimestampHelper')
const { buildObjectAccessProjection } = require('../shared/objectAccessProjection')
const { getAnnaHistoryWindow } = require('./annaHistoryWindow')

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value)
const fail = (code, message) => {
    const error = new Error(message)
    error.code = code
    throw error
}

const conversationId = (userId, dateKey) => (dateKey ? `AnnaChat${dateKey}${userId}` : `anna_${userId}`)
const isAnnaChatId = (chatId, userId) =>
    validId(userId) &&
    (chatId === conversationId(userId) ||
        (typeof chatId === 'string' && new RegExp(`^AnnaChat[0-9]{8}${userId}$`).test(chatId)))

// AT-2903: the project's own assistant is the one flagged as its default, otherwise
// its configured `project.assistantId` when that assistant still exists in the
// project or the global pool. Null means "no assistant of its own": the caller
// then lets the user's default assistant answer in that project's context.
async function findProjectAssistantId(db, projectId, project = null) {
    if (!validId(projectId)) return null
    const flagged = await db.collection(`assistants/${projectId}/items`).where('isDefault', '==', true).limit(1).get()
    const first = flagged.docs?.[0]
    if (first && validId(first.id)) return first.id
    const projectData = project || (await db.doc(`projects/${projectId}`).get()).data() || {}
    const configured = typeof projectData.assistantId === 'string' ? projectData.assistantId.trim() : ''
    if (!validId(configured)) return null
    const [own, global] = await db.getAll(
        db.doc(`assistants/${projectId}/items/${configured}`),
        db.doc(`assistants/globalProject/items/${configured}`)
    )
    return own.exists || global.exists ? configured : null
}

/**
 * Single authoritative default-assistant resolver shared by Assistant Mode, WhatsApp,
 * voice calls, Mac App, heartbeats, email and system notices (AT-3225).
 * Priority: flagged project default (`isDefault == true`) -> valid `project.assistantId`
 * -> valid `user.defaultAssistantId` -> first assistant in project -> global default.
 */
async function resolveDefaultAssistantId(db, user, projectId) {
    if (!validId(projectId)) return null
    const projectAssistantId = await findProjectAssistantId(db, projectId)
    if (validId(projectAssistantId)) return projectAssistantId

    const assistantExists = async candidateId => {
        if (!validId(candidateId)) return false
        const [own, global] = await db.getAll(
            db.doc(`assistants/${projectId}/items/${candidateId}`),
            db.doc(`assistants/globalProject/items/${candidateId}`)
        )
        return own.exists || global.exists
    }

    const userDefaultId = typeof user?.defaultAssistantId === 'string' ? user.defaultAssistantId.trim() : ''
    if (validId(userDefaultId) && (await assistantExists(userDefaultId))) return userDefaultId

    try {
        const firstInProject = await db.collection(`assistants/${projectId}/items`).limit(1).get()
        const firstDoc = firstInProject.docs?.[0]
        if (firstDoc && validId(firstDoc.id)) return firstDoc.id
    } catch (error) {
        console.warn('Anna conversation: project assistant fallback failed', { projectId, error: error.message })
    }

    try {
        const globalDefaultSnapshot = await db
            .collection('assistants/globalProject/items')
            .where('isDefault', '==', true)
            .limit(1)
            .get()
        const globalDoc = globalDefaultSnapshot.docs?.[0]
        if (globalDoc && validId(globalDoc.id)) return globalDoc.id
    } catch (error) {
        console.warn('Anna conversation: global default assistant fallback failed', {
            projectId,
            error: error.message,
        })
    }

    return null
}

// The daily thread is named after the assistant that answers in it (AT-2903 follow-up), e.g.
// "Alldone CTO <> Karsten 29 Oct 2026" in a project with its own assistant. "Anna" stays the
// fallback for an assistant without a readable name.
const DEFAULT_ASSISTANT_NAME = 'Anna'
const buildAnnaChatTitle = (assistantName, userName, dateLabel) =>
    `${assistantName || DEFAULT_ASSISTANT_NAME} <> ${userName || 'User'} ${dateLabel}`

async function findAssistantDisplayName(db, assistantId, projectIds) {
    if (!validId(assistantId)) return DEFAULT_ASSISTANT_NAME
    const paths = [...new Set([...projectIds.filter(validId), 'globalProject'])].map(
        projectId => `assistants/${projectId}/items/${assistantId}`
    )
    try {
        const snapshots = await db.getAll(...paths.map(path => db.doc(path)))
        for (const snapshot of snapshots) {
            const name = snapshot.exists ? snapshot.data()?.displayName : null
            if (typeof name === 'string' && name.trim()) return name.trim().slice(0, 80)
        }
    } catch (error) {
        console.warn('Anna conversation: assistant name lookup failed', { assistantId, error: error.message })
    }
    return DEFAULT_ASSISTANT_NAME
}

// Only a title this code wrote may be renamed: the one recorded at creation, or the fixed
// "Anna <> …" title that threads created before `annaAutoTitle` existed carry. A title the
// user changed matches neither and is never touched.
const isGeneratedAnnaTitle = (chat, userName, dateLabel) =>
    typeof chat.title === 'string' &&
    (chat.title === chat.annaAutoTitle ||
        (chat.annaAutoTitle == null && chat.title === buildAnnaChatTitle(DEFAULT_ASSISTANT_NAME, userName, dateLabel)))

const isUnavailableProject = (user, projectId) =>
    ['archivedProjectIds', 'templateProjectIds', 'guideProjectIds'].some(
        field => Array.isArray(user[field]) && user[field].includes(projectId)
    )

// The pointer lives in an owner-only document; project collaborators can read user profiles.
// `projectId` selects the project the conversation continues in (AT-2903). Without it,
// or when it names the default project, the behaviour is unchanged.
// Background channels (WhatsApp, calls, heartbeats, Mac app, direct email, mirrors, notices)
// call this same entry point with `updatePointer: false` so every channel shares the one daily
// `AnnaChat{YYYYMMDD}{uid}` thread without hijacking the user's active project selection in
// Assistant Mode (AT-3225).
async function ensureAnnaConversation({
    db,
    userId,
    resolveAssistantId = null,
    resolveProjectAssistantId = (user, projectId) => findProjectAssistantId(db, projectId),
    projectId: requestedProjectId = null,
    assistantId: explicitAssistantId = null,
    userData = null,
    updatePointer = true,
    keepExistingAssistant = false,
    includeStatus = false,
    now = Date.now(),
}) {
    if (!validId(userId)) fail('unauthenticated', 'Sign in to talk with Anna.')
    let user = userData && typeof userData === 'object' ? userData : null
    if (!user || (!validId(user.defaultProjectId) && !validId(requestedProjectId))) {
        const userDoc = await db.doc(`users/${userId}`).get()
        if (!userDoc.exists) fail('not-found', 'Your alldone account could not be loaded.')
        user = userDoc.data()
    }
    const defaultProjectId = user.defaultProjectId
    if (!validId(defaultProjectId) && !validId(requestedProjectId))
        fail('failed-precondition', 'Choose a default project in alldone first.')
    if (requestedProjectId != null && !validId(requestedProjectId))
        fail('invalid-argument', 'The selected project is invalid.')
    const targetProjectId = requestedProjectId || defaultProjectId
    const otherProject = validId(defaultProjectId) && targetProjectId !== defaultProjectId
    if (otherProject && isUnavailableProject(user, targetProjectId))
        fail('failed-precondition', 'This project is not available for your assistant chat.')
    const effectiveResolveAssistantId =
        typeof resolveAssistantId === 'function'
            ? resolveAssistantId
            : (u, pid) => resolveDefaultAssistantId(db, u, pid)
    let assistantId = otherProject ? await resolveProjectAssistantId(user, targetProjectId) : null
    // A project without its own assistant is answered by the default assistant (or caller fallback).
    if (!validId(assistantId)) {
        if (validId(explicitAssistantId) && !otherProject && typeof resolveAssistantId !== 'function') {
            assistantId = explicitAssistantId
        } else {
            assistantId = await effectiveResolveAssistantId(user, defaultProjectId || targetProjectId)
            if (!validId(assistantId) && validId(explicitAssistantId)) assistantId = explicitAssistantId
        }
    }
    if (!validId(assistantId)) fail('failed-precondition', 'Your default assistant is not available.')
    const { dateKey, dateLabel } = getUserLocalDateContext(user, now)
    const title = buildAnnaChatTitle(
        await findAssistantDisplayName(db, assistantId, [targetProjectId, defaultProjectId]),
        user.displayName,
        dateLabel
    )
    const pointerRef = db.doc(`users/${userId}/private/annaConversation`)
    return db.runTransaction(async transaction => {
        const projectId = targetProjectId
        if (!validId(projectId)) fail('failed-precondition', 'The Anna conversation reference is invalid.')
        const projectRef = db.doc(`projects/${projectId}`)
        const chatId = conversationId(userId, dateKey)
        const chatRef = db.doc(`chatObjects/${projectId}/chats/${chatId}`)
        const registry = `users/${userId}/private/annaConversation/threads`
        const registryRef = db.doc(`${registry}/${projectId}__${chatId}`)
        const [pointer, projectDoc, chatDoc, registryDoc] = await transaction.getAll(
            pointerRef,
            projectRef,
            chatRef,
            registryRef
        )
        const members = projectDoc.data()?.userIds || []
        if (!members.includes(userId))
            fail(
                'permission-denied',
                otherProject
                    ? 'You are no longer a member of this project.'
                    : 'Your Anna conversation project is no longer accessible.'
            )
        let conversation
        let resolvedAssistantId = assistantId
        const isNew = !chatDoc.exists
        if (chatDoc.exists) {
            const chat = chatDoc.data()
            if (chat.annaOwnerId !== userId || chat.creatorId !== userId || chat.type !== 'topics')
                fail('failed-precondition', 'This conversation does not belong to you.')
            // Keep today's thread while following the project's current default assistant,
            // and keep its generated title naming that assistant. When a secondary assistant
            // (e.g. a non-default heartbeat) writes into the project's daily thread, preserve
            // the thread's existing assistantId.
            const changes = {}
            if (keepExistingAssistant && validId(chat.assistantId)) {
                resolvedAssistantId = chat.assistantId
            } else if (chat.assistantId !== assistantId) {
                changes.assistantId = assistantId
            }
            if (chat.isAssistantEnabled !== true) changes.isAssistantEnabled = true
            if (
                (!keepExistingAssistant || resolvedAssistantId === assistantId) &&
                chat.title !== title &&
                isGeneratedAnnaTitle(chat, user.displayName, dateLabel)
            ) {
                changes.title = title
                changes.annaAutoTitle = title
            }
            if (Object.keys(changes).length) transaction.update(chatRef, changes)
            conversation = { ...chat, ...changes }
        } else {
            const chat = {
                id: chatId,
                title,
                annaAutoTitle: title,
                annaDateKey: dateKey,
                annaPreviousThread: pointer.exists
                    ? { projectId: pointer.data().projectId, chatId: pointer.data().chatId || conversationId(userId) }
                    : null,
                type: 'topics',
                annaOwnerId: userId,
                creatorId: userId,
                members: [userId],
                usersFollowing: [userId],
                isPublicFor: [0],
                created: now,
                lastEditionDate: now,
                lastEditorId: userId,
                commentsData: null,
                hasStar: '#ffffff',
                assistantId,
                isAssistantEnabled: true,
                stickyData: { days: 0, stickyEndDate: 0 },
            }
            conversation = {
                ...chat,
                ...buildObjectAccessProjection(chat, members, null, 'usersFollowing'),
            }
            transaction.create(chatRef, conversation)
            transaction.set(db.doc(`followers/${projectId}/topics/${chatId}`), { usersFollowing: [userId] })
            transaction.set(
                db.doc(`usersFollowing/${projectId}/entries/${userId}`),
                { topics: { [chatId]: true } },
                { merge: true }
            )
        }
        const reference = { projectId, chatId, assistantId: resolvedAssistantId, dateKey }
        const registryEntry = { ...reference, created: conversation.created }
        const matches = (snapshot, values) =>
            snapshot.exists && Object.entries(values).every(([key, value]) => snapshot.data()[key] === value)
        if (!matches(registryDoc, registryEntry)) transaction.set(registryRef, registryEntry, { merge: true })
        // Preserve the old permanent conversation as historical content, without widening its visibility.
        if (
            pointer.exists &&
            pointer.data().projectId &&
            (!pointer.data().chatId || pointer.data().chatId === conversationId(userId))
        ) {
            transaction.set(
                db.doc(`${registry}/${pointer.data().projectId}__${conversationId(userId)}`),
                {
                    projectId: pointer.data().projectId,
                    chatId: conversationId(userId),
                    created: 0,
                    dateKey: '',
                },
                { merge: true }
            )
        }
        const shouldUpdatePointer = updatePointer || !pointer.exists || pointer.data()?.projectId === projectId
        if (shouldUpdatePointer && !matches(pointer, reference)) transaction.set(pointerRef, reference, { merge: true })
        const response = {
            ...reference,
            conversation: { ...conversation, id: chatId, projectId },
            isPublicFor: chatDoc.exists ? chatDoc.data().isPublicFor : [0],
            nextRolloverAt: getUserLocalDayBounds(user, now).endOfDay + 1,
        }
        return includeStatus ? { ...response, isNew } : response
    })
}

async function ensureDailyAssistantThread(options = {}) {
    return ensureAnnaConversation({
        updatePointer: false,
        ...options,
        includeStatus: true,
    })
}

// This index is owner-readable. Always validate the original project/chat before returning content.
async function listAnnaConversations({ db, userId, before = null, limit = 3, recentOnly = false, now = Date.now() }) {
    const registry = db.collection(`users/${userId}/private/annaConversation/threads`)
    const window =
        recentOnly && !before ? getAnnaHistoryWindow((await db.doc(`users/${userId}`).get()).data(), now) : null
    let query = db
        .collection(`users/${userId}/private/annaConversation/threads`)
        .orderBy('created', 'desc')
        .orderBy('__name__', 'desc')
    if (before && Number.isFinite(before.created)) {
        if (validId(before.id)) query = query.startAfter(before.created, before.id)
        else if (before.id == null) query = query.startAfter(before.created)
    }
    if (window) {
        query = query.where('created', '>=', window.start).where('created', '<', window.end)
        // A project change can create more than one thread in the same day.
        limit = 100
    }
    const snapshot = await query.limit(limit).get()
    const references = snapshot.docs
        .map(entry => entry.data())
        .filter(ref => validId(ref.projectId) && isAnnaChatId(ref.chatId, userId))
    // One bounded batch, including each project only once, instead of one
    // cross-region round trip for every historical day.
    const paths = [
        ...new Set(
            references.flatMap(ref => [`projects/${ref.projectId}`, `chatObjects/${ref.projectId}/chats/${ref.chatId}`])
        ),
    ]
    const documents = paths.length ? await db.getAll(...paths.map(path => db.doc(path))) : []
    const byPath = new Map(paths.map((path, index) => [path, documents[index]]))
    const threads = []
    for (const ref of references) {
        const project = byPath.get(`projects/${ref.projectId}`)
        const chat = byPath.get(`chatObjects/${ref.projectId}/chats/${ref.chatId}`)
        if (
            !project.data()?.userIds?.includes(userId) ||
            chat.data()?.annaOwnerId !== userId ||
            chat.data()?.creatorId !== userId
        )
            continue
        threads.push({
            projectId: ref.projectId,
            chatId: ref.chatId,
            created: ref.created,
            dateKey: ref.dateKey || '',
            assistantId: chat.data().assistantId,
        })
    }
    const last = snapshot.docs[snapshot.docs.length - 1]
    let nextBefore = snapshot.docs.length === limit ? { created: last.data().created, id: last.id } : null
    if (window && !nextBefore) {
        const earlier = await registry.where('created', '<', window.start).limit(1).get()
        if (earlier.docs.length) nextBefore = { created: window.start }
    }
    return {
        threads,
        nextBefore,
    }
}

module.exports = {
    conversationId,
    isAnnaChatId,
    findProjectAssistantId,
    resolveDefaultAssistantId,
    ensureAnnaConversation,
    ensureDailyAssistantThread,
    listAnnaConversations,
}
