'use strict'

// AT-3193: follow-up reminders for sent emails that wait for a reply (decided with Karsten 2026-12-01).
// Read docs/claude/email.md "Sent emails that wait for a reply" before changing this.
//
// One state document per Gmail thread: users/{uid}/emailFollowUps/{threadKey} (server-owned,
// owner-readable; the key is emailThreadIdentity's thread key). It never leaves the owner: the ask,
// the recipients and the verdicts live here, not on the task.
//
// Life cycle
//   register (labeling sync: the classifier says the user's sent email clearly asks for a reply, or the
//   user pressed "Expect reply")  -> status 'waiting', due = sent + N business days (user timezone)
//   runner (5-minute Gmail poll tick, per doc lease):
//     1. no task yet: the thread's email task becomes the reminder (reused if it is the owner's,
//        reopened if done) or one private task is created in the thread's project. Its reminder date
//        (dueDate) is the follow-up date, so nothing is in Today before that day.
//     2. due (or an incoming mail in the thread hinted at a reply): re-read the Gmail thread. A
//        substantive human reply after the relevant sent email -> 'cleared'. Otherwise, once due ->
//        'surfaced': one comment with recipient, outstanding ask and email link on the task, which is
//        in Today by its date. A Gmail or model failure is retried with backoff and never read as
//        silence.
//     3. 'surfaced' keeps watching for a late reply for LATE_REPLY_WINDOW_MS; a late substantive reply
//        clears only the automated follow-up (see releaseFollowUpTask).
//   The user's own changes win: changing the task's reminder date is the per-thread date override
//   (manualDueAt), completing or deleting the task stops the waiting.
// Nothing here sends, drafts or modifies email.

const crypto = require('crypto')
const admin = require('firebase-admin')
const { getEmailIdentity, hashParts } = require('../../Email/emailThreadIdentity')
const {
    computeFollowUpDue,
    formatLocalDate,
    getLocalDayStart,
    getUserFollowUpDelayBusinessDays,
} = require('./followUpSchedule')
const {
    classifyReplyByHeaders,
    assessReplyWithModel,
    extractAddress,
    isSubstantiveVerdict,
} = require('./replyAssessment')

const FOLLOW_UP_COLLECTION = 'emailFollowUps'
const STATUS_WAITING = 'waiting'
const STATUS_SURFACED = 'surfaced'
const STATUS_CLEARED = 'cleared'
const STATUS_STOPPED = 'stopped'
const ACTIVE_STATUSES = new Set([STATUS_WAITING, STATUS_SURFACED])

const LEASE_MS = 3 * 60 * 1000
const RETRY_BACKOFF_MS = [5, 15, 60, 180, 360].map(minutes => minutes * 60 * 1000)
const LATE_REPLY_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const LATE_REPLY_WINDOW_MS = 21 * 24 * 60 * 60 * 1000
const MAX_FOLLOW_UPS_PER_TICK = 10
const MAX_MODEL_ASSESSMENTS_PER_CHECK = 5
const GOLD_SOURCE_EMAIL_FOLLOW_UP_CHECK = 'email_follow_up_check'
const SKIPPED_REPLY_LABELS = ['SENT', 'DRAFT', 'TRASH', 'SPAM']

const TEXTS = {
    en: {
        taskName: (who, ask) => `Follow up with ${who}: ${ask}`,
        defaultAsk: subject => (subject ? `reply to "${subject}"` : 'reply to your email'),
        description: (subject, date, url) =>
            `Waiting for a reply to your email "${subject}" sent on ${date}.\nEmail: ${url}`,
        surfaced: (who, subject, date, ask, url) =>
            `No reply yet from ${who} to your email "${subject}" (${date}). Still open: ${ask}\nEmail: ${url}`,
        cleared: who => `${who} replied. The follow-up reminder for this email is cleared.`,
        recipientFallback: 'the recipient',
    },
    de: {
        taskName: (who, ask) => `Nachfassen bei ${who}: ${ask}`,
        defaultAsk: subject => (subject ? `Antwort auf „${subject}“` : 'Antwort auf deine E-Mail'),
        description: (subject, date, url) =>
            `Wartet auf eine Antwort auf deine E-Mail „${subject}“ vom ${date}.\nE-Mail: ${url}`,
        surfaced: (who, subject, date, ask, url) =>
            `Noch keine Antwort von ${who} auf deine E-Mail „${subject}“ (${date}). Offen: ${ask}\nE-Mail: ${url}`,
        cleared: who => `${who} hat geantwortet. Die Nachfass-Erinnerung für diese E-Mail ist erledigt.`,
        recipientFallback: 'dem Empfänger',
    },
    es: {
        taskName: (who, ask) => `Hacer seguimiento con ${who}: ${ask}`,
        defaultAsk: subject => (subject ? `respuesta a "${subject}"` : 'respuesta a tu correo'),
        description: (subject, date, url) =>
            `Esperando respuesta a tu correo "${subject}" enviado el ${date}.\nCorreo: ${url}`,
        surfaced: (who, subject, date, ask, url) =>
            `Aún no hay respuesta de ${who} a tu correo "${subject}" (${date}). Pendiente: ${ask}\nCorreo: ${url}`,
        cleared: who => `${who} respondió. El recordatorio de seguimiento de este correo está resuelto.`,
        recipientFallback: 'el destinatario',
    },
}

function getTexts(userData = {}) {
    const language = String(userData.language || userData.appLanguage || 'en')
        .slice(0, 2)
        .toLowerCase()
    return TEXTS[language] || TEXTS.en
}

function trim(value) {
    return typeof value === 'string' ? value.trim() : ''
}

function getFollowUpRef(db, userId, followUpId) {
    return db.doc(`users/${userId}/${FOLLOW_UP_COLLECTION}/${followUpId}`)
}

function getThreadIdentity(userId, { gmailEmail, threadId, messageId }) {
    const identity = getEmailIdentity(userId, { provider: 'google', gmailEmail, threadId, messageId })
    return identity && identity.threadId ? identity : null
}

function getFollowUpTaskId(followUpId) {
    return `emailFollowUp_${String(followUpId).slice(0, 32)}`
}

function buildGmailMessageUrl(gmailEmail = '', messageId = '') {
    const authUser = encodeURIComponent(trim(gmailEmail))
    return `https://mail.google.com/mail/?authuser=${authUser}#all/${encodeURIComponent(messageId)}`
}

function parseRecipients(normalizedMessage = {}, ownerEmail = '') {
    const { parseEmailHeaderAddresses } = require('../gmailMessageParser')
    const owner = trim(ownerEmail).toLowerCase()
    const seen = new Set()
    return parseEmailHeaderAddresses(normalizedMessage.to || '')
        .map(entry => ({
            name: trim(entry.displayName || entry.name).slice(0, 120),
            email: trim(entry.email).toLowerCase(),
        }))
        .filter(entry => entry.email && entry.email !== owner && !seen.has(entry.email) && seen.add(entry.email))
        .slice(0, 10)
}

function describeRecipients(recipients = [], texts = TEXTS.en) {
    if (!Array.isArray(recipients) || recipients.length === 0) return texts.recipientFallback
    const names = recipients.map(entry => entry.name || entry.email)
    return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ')
}

function truncate(value, max) {
    const text = String(value || '')
    return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function toMillis(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (value && typeof value.toMillis === 'function') return value.toMillis()
    return 0
}

function isTaskDone(task = {}) {
    return task.done === true || task.inDone === true
}

const REFERENCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/

/**
 * AT-3212: the reminder task the "… replied" comment is about, stored on that comment so the chat
 * can link it. Taken from the follow-up's own record (`data.task`), never from text; null when the
 * record does not name exactly one task.
 */
function buildReminderTaskReference(task) {
    const projectId = trim(task?.projectId)
    const taskId = trim(task?.taskId)
    if (!REFERENCE_ID_PATTERN.test(projectId) || !REFERENCE_ID_PATTERN.test(taskId)) return null
    return { projectId, taskId }
}

// ---------------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------------

/**
 * Starts (or moves on) the waiting for one sent email. Idempotent per message: a retried sync or a
 * second "Expect reply" for the same email changes nothing. A newer sent email in the same thread that
 * asks again becomes the relevant one (replies are judged after it) and keeps the thread's one task.
 */
async function registerSentEmailFollowUp({
    db = admin.firestore(),
    userId,
    userData = {},
    gmailEmail,
    connectionKey,
    connectionProjectId = '',
    preferredProjectId = '',
    normalizedMessage = {},
    outstandingAsk = '',
    source = 'classifier',
    now = Date.now(),
}) {
    const identity = getThreadIdentity(userId, {
        gmailEmail,
        threadId: normalizedMessage.threadId,
        messageId: normalizedMessage.messageId,
    })
    if (!identity || !trim(connectionKey)) return { status: 'skipped', reason: 'no_thread' }
    const followUpId = identity.key
    const sentAt = Number(normalizedMessage.internalDate) || Date.parse(normalizedMessage.date) || now
    const delayBusinessDays = getUserFollowUpDelayBusinessDays(userData)
    const { dueAt } = computeFollowUpDue({ sentAt, delayBusinessDays, userData })
    const ref = getFollowUpRef(db, userId, followUpId)

    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        const existing = snapshot.exists ? snapshot.data() || {} : null
        const knownMessageIds = Array.isArray(existing?.messageIds) ? existing.messageIds : []
        if (knownMessageIds.includes(identity.messageId)) {
            return { status: 'duplicate', followUpId }
        }
        // An older sent email processed late never replaces the newer one being waited on.
        if (existing && Number(existing.sentAt) > sentAt) {
            transaction.update(ref, { messageIds: [...knownMessageIds, identity.messageId], updatedAt: now })
            return { status: 'older_message', followUpId }
        }
        const keepTask = existing?.task && ACTIVE_STATUSES.has(existing.status) ? existing.task : null
        const record = {
            ownerId: userId,
            provider: 'google',
            gmailEmail: identity.email,
            connectionKey: trim(connectionKey),
            connectionProjectId: trim(connectionProjectId),
            preferredProjectId: trim(preferredProjectId) || trim(existing?.preferredProjectId),
            threadId: identity.threadId,
            messageId: identity.messageId,
            messageIds: [...knownMessageIds, identity.messageId].slice(-20),
            sentAt,
            subject: truncate(trim(normalizedMessage.subject), 300),
            recipients: parseRecipients(normalizedMessage, identity.email),
            outstandingAsk: truncate(trim(outstandingAsk), 240),
            webUrl: buildGmailMessageUrl(identity.email, identity.messageId),
            source,
            status: STATUS_WAITING,
            delayBusinessDays,
            autoDueAt: dueAt,
            dueAt,
            manualDueAt: null,
            // A thread without its task gets one on the next tick; with one, the runner moves the
            // task's reminder to the new date.
            nextCheckAt: now,
            replyHintAt: null,
            task: keepTask,
            appliedDueAt: keepTask ? (existing.appliedDueAt ?? null) : null,
            surfacedAt: null,
            clearedBy: null,
            stoppedReason: null,
            checkAttempts: 0,
            lastCheckError: null,
            lastCheckAt: existing?.lastCheckAt || null,
            assessedReplies: existing?.assessedReplies || {},
            leaseId: null,
            leaseUntil: 0,
            createdAt: existing?.createdAt || now,
            updatedAt: now,
        }
        transaction.set(ref, record)
        return { status: existing ? 'updated' : 'created', followUpId, dueAt }
    })
}

/**
 * Incoming mail in a thread that waits for a reply: check it on the next tick instead of on the due
 * date, so a quick answer clears the reminder before it reaches Today. Never judges the mail itself.
 */
async function noteIncomingThreadMessage({
    db = admin.firestore(),
    userId,
    gmailEmail,
    threadId,
    messageId,
    now = Date.now(),
}) {
    const identity = getThreadIdentity(userId, { gmailEmail, threadId, messageId })
    if (!identity) return false
    const ref = getFollowUpRef(db, userId, identity.key)
    const snapshot = await ref.get()
    if (!snapshot.exists) return false
    const data = snapshot.data() || {}
    if (!ACTIVE_STATUSES.has(data.status)) return false
    await ref.update({ nextCheckAt: now, replyHintAt: now, updatedAt: now })
    return true
}

// ---------------------------------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------------------------------

function defaultDeps() {
    const db = admin.firestore()
    let taskServicePromise = null
    const getTaskService = () => {
        if (!taskServicePromise) {
            taskServicePromise = (async () => {
                const { TaskService } = require('../../shared/TaskService')
                const moment = require('moment')
                const service = new TaskService({
                    database: db,
                    moment,
                    idGenerator: () => db.collection('_').doc().id,
                    enableFeeds: true,
                    enableValidation: true,
                    isCloudFunction: true,
                })
                await service.initialize()
                return service
            })()
        }
        return taskServicePromise
    }
    return {
        db,
        now: () => Date.now(),
        createLeaseId: () => crypto.randomUUID(),
        loadUserData: async userId => {
            const snapshot = await db.doc(`users/${userId}`).get()
            return snapshot.exists ? snapshot.data() || {} : {}
        },
        loadTask: async (projectId, taskId) => {
            const snapshot = await db.doc(`items/${projectId}/tasks/${taskId}`).get()
            return snapshot.exists ? { ...snapshot.data(), id: taskId } : null
        },
        resolveThreadTask: async ({ identity, projectIds }) => {
            const { resolveEmailThreadTask } = require('../../Email/emailThreadTaskStore')
            return resolveEmailThreadTask({ database: db, identity, projectIds, includeAmbiguity: true })
        },
        pickMemberProjectId: (userId, candidates) =>
            require('../../Email/emailLine/emailLineService').pickMemberProjectId(db, userId, candidates),
        createTask: async ({
            userId,
            userData,
            projectId,
            taskId,
            name,
            description,
            dueDate,
            gmailData,
            registerThread,
        }) => {
            const { getAccessibleProjectIdsFromUserData } = require('../../shared/privacyAccess')
            const service = await getTaskService()
            const result = await service.createAndPersistTask(
                {
                    taskId,
                    name,
                    description,
                    userId,
                    projectId,
                    dueDate,
                    isPrivate: true,
                    feedUser: { uid: userId, id: userId, ...userData },
                    gmailData,
                },
                { userId, projectId },
                registerThread
                    ? { emailThread: { userId, projectIds: getAccessibleProjectIdsFromUserData(userData) } }
                    : {}
            )
            if (result?.success === false) throw new Error(result?.message || 'Follow-up task creation failed')
            return {
                taskId: result?.taskId || result?.id || result?.task?.id || taskId,
                projectId: result?.projectId || projectId,
                existing: !!result?.existing,
                task: result?.task || null,
            }
        },
        updateTaskDueDate: async ({ userId, userData, projectId, task, dueDate }) => {
            const service = await getTaskService()
            await service.updateAndPersistTask(
                {
                    taskId: task.id,
                    projectId,
                    currentTask: task,
                    dueDate,
                    feedUser: { uid: userId, id: userId, ...userData },
                },
                { userId, projectId }
            )
        },
        completeTask: async ({ userId, userData, projectId, task }) => {
            const service = await getTaskService()
            await service.updateAndPersistTask(
                {
                    taskId: task.id,
                    projectId,
                    currentTask: task,
                    completed: true,
                    feedUser: { uid: userId, id: userId, ...userData },
                },
                { userId, projectId }
            )
        },
        reopenTask: ({ userId, userData, projectId, taskId }) =>
            require('../../Tasks/doneTaskReactivation').reactivateDoneTaskForAssistantWork({
                db,
                projectId,
                taskId,
                actorUserId: userId,
                editorName: userData?.displayName || '',
                toOpen: true,
                reason: 'email_follow_up',
            }),
        setTaskMarker: ({ projectId, taskId, marker }) =>
            db.doc(`items/${projectId}/tasks/${taskId}`).update({
                emailFollowUp: marker ? marker : admin.firestore.FieldValue.delete(),
            }),
        addTaskComment: async ({
            userId,
            userData,
            projectId,
            taskId,
            commentId,
            text,
            emailFollowUpReminder = null,
        }) => {
            const { TaskCommentService } = require('../../shared/TaskCommentService')
            const service = new TaskCommentService({ database: db })
            return service.addComment({
                projectId,
                taskId,
                commentId,
                comment: text,
                emailFollowUpReminder,
                actor: { uid: userId, displayName: userData?.displayName || 'Email', fromAssistant: false },
                fromAssistant: false,
                silent: true,
                suppressAssistantReply: true,
            })
        },
        fetchThread: ({ userId, connectionKey, threadId }) =>
            require('../../Email/emailLine/gmailEmailLine').withGmailClient(userId, connectionKey, gmail =>
                gmail.users.threads.get({ userId: 'me', id: threadId, format: 'full' })
            ),
        assessReply: args => assessReplyWithModel(args),
        getGoldBalance: async userId => {
            const snapshot = await db.doc(`users/${userId}`).get()
            return Number(snapshot.data()?.gold) || 0
        },
        chargeGold: async (userId, amount, context) => {
            const { deductGold } = require('../../Gold/goldHelper')
            return deductGold(userId, amount, context)
        },
        goldForUsage: (usage, modelKey) => {
            const { calculateGoldCostFromTokens } = require('../../Assistant/assistantModelRuntime')
            return Math.max(1, calculateGoldCostFromTokens(usage?.totalTokens || 0, modelKey))
        },
    }
}

async function claimFollowUp(db, ref, { leaseId, now, force }) {
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        if (!snapshot.exists) return null
        const data = snapshot.data() || {}
        if (!ACTIVE_STATUSES.has(data.status)) return null
        if (Number(data.leaseUntil) > now) return null
        const nextCheckAt =
            data.nextCheckAt === null || data.nextCheckAt === undefined ? null : Number(data.nextCheckAt)
        if (!force && (nextCheckAt === null || nextCheckAt > now)) return null
        transaction.update(ref, { leaseId, leaseUntil: now + LEASE_MS })
        return data
    })
}

// Writes the outcome only while this run still holds the lease; a run that lost it (took longer than
// LEASE_MS and another run took over) writes nothing.
async function releaseFollowUp(db, ref, { leaseId, patch, now }) {
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        if (!snapshot.exists) return false
        const data = snapshot.data() || {}
        if (data.leaseId !== leaseId) return false
        transaction.update(ref, { ...patch, leaseId: null, leaseUntil: 0, updatedAt: now })
        return true
    })
}

function buildRetryPatch(data, error, now) {
    const attempts = (Number(data.checkAttempts) || 0) + 1
    const delay = RETRY_BACKOFF_MS[Math.min(attempts - 1, RETRY_BACKOFF_MS.length - 1)]
    return {
        checkAttempts: attempts,
        lastCheckError: truncate(error?.code || error?.message || 'unknown', 200),
        lastCheckAt: now,
        nextCheckAt: now + delay,
    }
}

function getEffectiveDueAt(data) {
    return Number(data.manualDueAt) || Number(data.dueAt) || 0
}

function buildTaskContent(data, userData) {
    const texts = getTexts(userData)
    const who = describeRecipients(data.recipients, texts)
    const ask = trim(data.outstandingAsk) || texts.defaultAsk(trim(data.subject))
    const date = formatLocalDate(data.sentAt, userData)
    return {
        name: truncate(texts.taskName(who, ask), 250),
        description: texts.description(trim(data.subject) || '-', date, data.webUrl),
        who,
        ask,
        date,
    }
}

/**
 * Makes the thread's email task the reminder. Returns the `task` record stored on the follow-up:
 * { projectId, taskId, mode: 'created' | 'reused' | 'reopened', previousDueDate } plus appliedDueAt.
 */
async function ensureFollowUpTask({ deps, userId, userData, followUpId, data }) {
    const { getAccessibleProjectIdsFromUserData } = require('../../shared/privacyAccess')
    const identity = getThreadIdentity(userId, data)
    const projectIds = getAccessibleProjectIdsFromUserData(userData)
    const deterministicTaskId = getFollowUpTaskId(followUpId)
    const marker = { id: followUpId, ownerId: userId, status: data.status || STATUS_WAITING }
    const dueAt = getEffectiveDueAt(data)

    const adopt = async selected => {
        let task = selected.task
        const createdByUs = selected.taskId === deterministicTaskId
        let mode = createdByUs ? 'created' : 'reused'
        const wasDone = isTaskDone(task)
        if (wasDone) {
            await deps.reopenTask({ userId, userData, projectId: selected.projectId, taskId: selected.taskId })
            task = (await deps.loadTask(selected.projectId, selected.taskId)) || task
            if (!createdByUs) mode = 'reopened'
        }
        const previousDueDate = Number(task.dueDate) || null
        // Never postpone work that is already due earlier: such a task is in front of the user anyway.
        const moveDueDate = wasDone || !previousDueDate || previousDueDate > dueAt
        if (moveDueDate && previousDueDate !== dueAt) {
            await deps.updateTaskDueDate({
                userId,
                userData,
                projectId: selected.projectId,
                task: { ...task, id: selected.taskId },
                dueDate: dueAt,
            })
        }
        await deps.setTaskMarker({ projectId: selected.projectId, taskId: selected.taskId, marker })
        return {
            task: { projectId: selected.projectId, taskId: selected.taskId, mode, previousDueDate },
            appliedDueAt: moveDueDate ? dueAt : null,
        }
    }

    const selected = await deps.resolveThreadTask({ identity, projectIds })
    if (selected && !selected.ambiguous && selected.task?.userId === userId) return adopt(selected)

    const projectId = await deps.pickMemberProjectId(userId, [
        data.preferredProjectId,
        data.connectionProjectId,
        userData.defaultProjectId,
    ])
    if (!projectId) {
        const error = new Error('NO_PROJECT_ACCESS')
        error.code = 'NO_PROJECT_ACCESS'
        throw error
    }
    // Registered as the thread's task only when the thread has none. Next to someone else's task or
    // an ambiguous thread it carries no threadId, so it cannot make the thread (more) ambiguous.
    const registerThread = !selected
    const content = buildTaskContent(data, userData)
    const gmailData = {
        origin: 'gmail_label_follow_up',
        sentEmailFollowUp: true,
        direction: 'outgoing',
        provider: 'google',
        accountUserId: userId,
        gmailEmail: data.gmailEmail,
        connectionId: data.connectionKey,
        projectId: data.connectionProjectId || '',
        taskProjectId: projectId,
        messageId: data.messageId,
        messageIds: [data.messageId],
        ...(registerThread ? { threadId: data.threadId } : {}),
        receivedAt: Number(data.sentAt) || 0,
        webUrl: data.webUrl,
        // Completing a follow-up must never archive the user's own sent mail.
        archiveOnComplete: false,
        archiveStatus: null,
    }
    const created = await deps.createTask({
        userId,
        userData,
        projectId,
        taskId: deterministicTaskId,
        name: content.name,
        description: content.description,
        dueDate: dueAt,
        gmailData,
        registerThread,
    })
    if (created.existing) {
        // A thread task appeared concurrently (labeling run, "Create task" click): use it instead.
        const raced = await deps.resolveThreadTask({ identity, projectIds })
        if (raced && !raced.ambiguous && raced.task?.userId === userId) return adopt(raced)
        throw new Error('Email thread task changed; retry')
    }
    await deps.setTaskMarker({ projectId: created.projectId, taskId: created.taskId, marker })
    return {
        task: { projectId: created.projectId, taskId: created.taskId, mode: 'created', previousDueDate: null },
        appliedDueAt: dueAt,
    }
}

/**
 * Hands the task back when the waiting ends (a reply cleared it, or the user stopped it):
 * - a task created only for the follow-up is completed, unless the user changed its date or a reply
 *   now owes an answer (messageData.needsReply);
 * - a reopened task goes back to done under the same condition;
 * - a reused task is NEVER completed: only the marker goes, and the reminder date returns to what it
 *   was if it still is the follow-up date.
 */
async function releaseFollowUpTask({ deps, userId, userData, data, comment = '' }) {
    if (!data.task?.taskId) return { action: 'none' }
    const { projectId, taskId, mode, previousDueDate } = data.task
    const task = await deps.loadTask(projectId, taskId)
    if (!task) return { action: 'task_missing' }
    if (task.emailFollowUp?.id) await deps.setTaskMarker({ projectId, taskId, marker: null })
    if (isTaskDone(task)) return { action: 'already_done' }
    const untouched = data.appliedDueAt != null && Number(task.dueDate) === Number(data.appliedDueAt)
    if (comment) {
        await deps.addTaskComment({
            userId,
            userData,
            projectId,
            taskId,
            commentId: `emailFollowUpCleared_${hashParts([data.messageId, comment]).slice(0, 24)}`,
            text: comment,
            // AT-3212: the chat shows "Open follow-up reminder" under this comment.
            emailFollowUpReminder: buildReminderTaskReference(data.task),
        })
    }
    if ((mode === 'created' || mode === 'reopened') && untouched && task.messageData?.needsReply !== true) {
        try {
            await deps.completeTask({ userId, userData, projectId, task })
            return { action: 'completed' }
        } catch (error) {
            // The waiting still ends; an open task is the safe side (the user completes it).
            console.warn('[emailFollowUp] Could not complete the follow-up task', { taskId, error: error?.message })
            return { action: 'complete_failed' }
        }
    }
    if (mode === 'reused' && untouched && previousDueDate && previousDueDate !== Number(task.dueDate)) {
        await deps.updateTaskDueDate({ userId, userData, projectId, task, dueDate: previousDueDate })
        return { action: 'restored_due_date' }
    }
    return { action: 'marker_removed' }
}

/**
 * Re-reads the Gmail thread and judges every message after the relevant sent email that a person
 * other than the user sent. Throws when Gmail cannot be read (the caller retries). Returns
 * { substantive: { messageId, verdict, from } | null, assessedReplies, unknown }.
 */
async function checkThreadForReply({ deps, userId, data, chargeProjectId }) {
    const response = await deps.fetchThread({ userId, connectionKey: data.connectionKey, threadId: data.threadId })
    const messages = Array.isArray(response?.data?.messages) ? response.data.messages : []
    const { normalizeGmailMessage } = require('../gmailMessageParser')
    const owner = trim(data.gmailEmail).toLowerCase()
    const sentAt = Number(data.sentAt) || 0
    const sentRaw = messages.find(message => message.id === data.messageId)
    const sentEmail = sentRaw ? normalizeGmailMessage(sentRaw, 3000) : { subject: data.subject }
    const candidates = messages
        .filter(message => {
            const labelIds = Array.isArray(message.labelIds) ? message.labelIds : []
            if (SKIPPED_REPLY_LABELS.some(label => labelIds.includes(label))) return false
            if (Number(message.internalDate) <= sentAt) return false
            const from = (message.payload?.headers || []).find(header => String(header.name).toLowerCase() === 'from')
            return extractAddress(from?.value || '') !== owner
        })
        .sort((a, b) => Number(a.internalDate) - Number(b.internalDate))

    const assessedReplies = { ...(data.assessedReplies || {}) }
    let modelCalls = 0
    let unknown = false
    for (const message of candidates) {
        let entry = assessedReplies[message.id]
        if (!entry?.verdict) {
            const headerVerdict = classifyReplyByHeaders(message)
            const normalized = normalizeGmailMessage(message, 6000)
            if (headerVerdict) {
                entry = {
                    verdict: headerVerdict,
                    by: 'rules',
                    from: truncate(normalized.from, 200),
                    at: Number(message.internalDate),
                }
            } else {
                if (modelCalls >= MAX_MODEL_ASSESSMENTS_PER_CHECK) {
                    unknown = true
                    break
                }
                if ((await deps.getGoldBalance(userId)) < 1) {
                    const error = new Error('insufficient_gold')
                    error.code = 'insufficient_gold'
                    throw error
                }
                modelCalls += 1
                const result = await deps.assessReply({
                    outstandingAsk: data.outstandingAsk || data.subject,
                    sentEmail,
                    reply: normalized,
                    modelKey: data.modelKey || null,
                })
                if (result?.usage?.totalTokens) {
                    const amount = deps.goldForUsage(result.usage, result.modelKey)
                    const charged = await deps.chargeGold(userId, amount, {
                        source: GOLD_SOURCE_EMAIL_FOLLOW_UP_CHECK,
                        projectId: chargeProjectId || data.connectionProjectId || '',
                        objectId: message.id,
                        channel: 'gmail',
                        model: result.modelKey || '',
                    })
                    if (!charged?.success) console.warn('[emailFollowUp] Reply check Gold deduction failed', { userId })
                }
                if (!result?.verdict) {
                    // No usable answer: unknown, retried later. Never read as "no reply".
                    unknown = true
                    continue
                }
                entry = {
                    verdict: result.verdict,
                    by: 'model',
                    from: truncate(normalized.from, 200),
                    at: Number(message.internalDate),
                }
            }
            assessedReplies[message.id] = entry
        }
        if (isSubstantiveVerdict(entry.verdict)) {
            return { substantive: { messageId: message.id, ...entry }, assessedReplies, unknown: false }
        }
    }
    return { substantive: null, assessedReplies, unknown }
}

async function advanceFollowUp({ deps, userId, followUpId, data, now }) {
    const userData = await deps.loadUserData(userId)
    let state = { ...data }
    const patch = {}

    // 1. The reminder task.
    if (!state.task?.taskId) {
        const ensured = await ensureFollowUpTask({ deps, userId, userData, followUpId, data: state })
        patch.task = ensured.task
        patch.appliedDueAt = ensured.appliedDueAt
        state = { ...state, ...patch }
    }
    const task = await deps.loadTask(state.task.projectId, state.task.taskId)
    if (!task) {
        return { ...patch, status: STATUS_STOPPED, stoppedReason: 'task_deleted', nextCheckAt: null }
    }
    if (isTaskDone(task)) {
        // The user completed the reminder: that is "stop waiting".
        return { ...patch, status: STATUS_STOPPED, stoppedReason: 'task_done', nextCheckAt: null }
    }

    // 2. The date: the user's own reminder date wins (per-thread override); otherwise keep the task on
    // the follow-up date (registration of a newer email or a changed delay moves it).
    const appliedDueAt = state.appliedDueAt == null ? null : Number(state.appliedDueAt)
    const taskDueDate = Number(task.dueDate) || 0
    if (appliedDueAt !== null && taskDueDate !== appliedDueAt && taskDueDate !== Number(state.manualDueAt)) {
        patch.manualDueAt = taskDueDate
        state.manualDueAt = taskDueDate
    } else if (!state.manualDueAt && appliedDueAt !== null && appliedDueAt !== Number(state.dueAt)) {
        await deps.updateTaskDueDate({
            userId,
            userData,
            projectId: state.task.projectId,
            task,
            dueDate: Number(state.dueAt),
        })
        patch.appliedDueAt = Number(state.dueAt)
    }
    const effectiveDueAt = getEffectiveDueAt(state)
    const dueCheckAt = getLocalDayStart(effectiveDueAt, userData)
    const isDue = now >= dueCheckAt
    if (!isDue && !state.replyHintAt) {
        return { ...patch, nextCheckAt: dueCheckAt }
    }

    // 3. Ask Gmail. Failures throw and are retried by the caller.
    const check = await checkThreadForReply({ deps, userId, data: state, chargeProjectId: state.task.projectId })
    patch.assessedReplies = check.assessedReplies
    patch.lastCheckAt = now
    patch.replyHintAt = null
    if (check.substantive) {
        const texts = getTexts(userData)
        const who = check.substantive.from
            ? check.substantive.from.replace(/\s*<[^>]*>\s*$/, '')
            : texts.recipientFallback
        const released = await releaseFollowUpTask({
            deps,
            userId,
            userData,
            data: { ...state, ...patch },
            comment: texts.cleared(who || texts.recipientFallback),
        })
        return {
            ...patch,
            status: STATUS_CLEARED,
            clearedBy: {
                messageId: check.substantive.messageId,
                verdict: check.substantive.verdict,
                at: now,
                late: state.status === STATUS_SURFACED,
                taskAction: released.action,
            },
            nextCheckAt: null,
            checkAttempts: 0,
            lastCheckError: null,
        }
    }
    if (check.unknown) {
        const error = new Error('reply_assessment_unknown')
        error.code = 'reply_assessment_unknown'
        error.partialPatch = patch
        throw error
    }
    if (!isDue) {
        return { ...patch, nextCheckAt: dueCheckAt, checkAttempts: 0, lastCheckError: null }
    }
    if (state.status === STATUS_WAITING) {
        const content = buildTaskContent(state, userData)
        const texts = getTexts(userData)
        await deps.addTaskComment({
            userId,
            userData,
            projectId: state.task.projectId,
            taskId: state.task.taskId,
            // One per sent email: a retried or concurrent surfacing writes the same comment.
            commentId: `emailFollowUp_${hashParts([followUpId, state.messageId]).slice(0, 24)}`,
            text: texts.surfaced(content.who, trim(state.subject) || '-', content.date, content.ask, state.webUrl),
        })
        await deps.setTaskMarker({
            projectId: state.task.projectId,
            taskId: state.task.taskId,
            marker: { id: followUpId, ownerId: userId, status: STATUS_SURFACED },
        })
        patch.status = STATUS_SURFACED
        patch.surfacedAt = now
    }
    const watchUntil = effectiveDueAt + LATE_REPLY_WINDOW_MS
    return {
        ...patch,
        nextCheckAt: now + LATE_REPLY_CHECK_INTERVAL_MS <= watchUntil ? now + LATE_REPLY_CHECK_INTERVAL_MS : null,
        checkAttempts: 0,
        lastCheckError: null,
    }
}

function isPermanentError(error) {
    return error?.code === 'NO_PROJECT_ACCESS'
}

function isThreadGone(error) {
    return error?.code === 404 || error?.response?.status === 404
}

/**
 * Processes one follow-up under its lease. `force` skips the due check of nextCheckAt (used right
 * after a user action); the lease still prevents two concurrent runs.
 */
async function processFollowUp({ deps = defaultDeps(), userId, followUpId, force = false }) {
    const now = deps.now()
    const ref = getFollowUpRef(deps.db, userId, followUpId)
    const leaseId = deps.createLeaseId()
    const data = await claimFollowUp(deps.db, ref, { leaseId, now, force })
    if (!data) return { followUpId, status: 'skipped' }
    let patch
    try {
        patch = await advanceFollowUp({ deps, userId, followUpId, data, now })
    } catch (error) {
        if (isPermanentError(error)) {
            patch = { status: STATUS_STOPPED, stoppedReason: 'no_project_access', nextCheckAt: null }
        } else if (isThreadGone(error)) {
            patch = { status: STATUS_STOPPED, stoppedReason: 'thread_missing', nextCheckAt: null }
        } else {
            console.warn('[emailFollowUp] Follow-up check failed; will retry', {
                userId,
                followUpId,
                error: error?.code || error?.message,
            })
            patch = { ...(error?.partialPatch || {}), ...buildRetryPatch(data, error, now) }
        }
    }
    await releaseFollowUp(deps.db, ref, { leaseId, patch, now: deps.now() })
    return { followUpId, status: patch.status || data.status, patch }
}

/** One poll tick for one Gmail connection. Never throws. */
async function runSentEmailFollowUps({
    deps = defaultDeps(),
    userId,
    gmailEmail = '',
    limit = MAX_FOLLOW_UPS_PER_TICK,
}) {
    const summary = { due: 0, processed: 0, cleared: 0, surfaced: 0, retried: 0 }
    try {
        const now = deps.now()
        const snapshot = await deps.db
            .collection(`users/${userId}/${FOLLOW_UP_COLLECTION}`)
            .where('nextCheckAt', '<=', now)
            .orderBy('nextCheckAt')
            .limit(limit * 3)
            .get()
        const mailbox = trim(gmailEmail).toLowerCase()
        const due = snapshot.docs
            .filter(doc => typeof doc.data()?.nextCheckAt === 'number')
            .filter(doc => !mailbox || trim(doc.data()?.gmailEmail).toLowerCase() === mailbox)
            .slice(0, limit)
        summary.due = due.length
        for (const doc of due) {
            const result = await processFollowUp({ deps, userId, followUpId: doc.id })
            if (result.status === 'skipped') continue
            summary.processed += 1
            if (result.patch?.status === STATUS_CLEARED) summary.cleared += 1
            if (result.patch?.status === STATUS_SURFACED) summary.surfaced += 1
            if (result.patch?.lastCheckError) summary.retried += 1
        }
    } catch (error) {
        console.warn('[emailFollowUp] Follow-up run failed', { userId, error: error?.message })
    }
    return summary
}

// ---------------------------------------------------------------------------------------------------
// Task trigger: the user's changes to the reminder task
// ---------------------------------------------------------------------------------------------------

/**
 * Called from onUpdateTaskSecondGen. Cheap for every other update. The marker on the task is
 * member-writable, so it only ever points at the owner's own doc, and the doc must name this task.
 */
async function syncFollowUpOnTaskUpdate({
    db = admin.firestore(),
    projectId,
    taskId,
    before = {},
    after = {},
    now = Date.now(),
}) {
    const marker = after.emailFollowUp || before.emailFollowUp
    if (!marker?.id || !marker?.ownerId) return null
    const dueChanged = Number(before.dueDate) !== Number(after.dueDate)
    const doneChanged = isTaskDone(before) !== isTaskDone(after)
    if (!dueChanged && !doneChanged) return null
    const ref = getFollowUpRef(db, String(marker.ownerId), String(marker.id))
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        if (!snapshot.exists) return null
        const data = snapshot.data() || {}
        if (data.task?.projectId !== projectId || data.task?.taskId !== taskId) return null
        if (!ACTIVE_STATUSES.has(data.status)) return null
        // The runner changes the task itself while it holds the lease and stores the outcome.
        if (Number(data.leaseUntil) > now) return null
        // Trigger events can arrive late and out of order (e.g. the runner's own reopen of a done
        // task): decide on the task as it is now, not on the event's snapshot.
        const taskSnapshot = await transaction.get(db.doc(`items/${projectId}/tasks/${taskId}`))
        const current = taskSnapshot.exists ? taskSnapshot.data() || {} : null
        if (!current) return null
        if (isTaskDone(current)) {
            transaction.update(ref, {
                status: STATUS_STOPPED,
                stoppedReason: 'task_done',
                nextCheckAt: null,
                updatedAt: now,
            })
            return 'stopped'
        }
        const currentDue = Number(current.dueDate) || 0
        if (
            dueChanged &&
            currentDue &&
            currentDue !== Number(data.appliedDueAt) &&
            currentDue !== Number(data.manualDueAt)
        ) {
            // The runner re-plans the check for the new day on its next tick.
            transaction.update(ref, { manualDueAt: currentDue, nextCheckAt: now, updatedAt: now })
            return 'manual_due'
        }
        return null
    })
}

module.exports = {
    ACTIVE_STATUSES,
    FOLLOW_UP_COLLECTION,
    GOLD_SOURCE_EMAIL_FOLLOW_UP_CHECK,
    LATE_REPLY_CHECK_INTERVAL_MS,
    LATE_REPLY_WINDOW_MS,
    LEASE_MS,
    RETRY_BACKOFF_MS,
    STATUS_CLEARED,
    STATUS_STOPPED,
    STATUS_SURFACED,
    STATUS_WAITING,
    buildReminderTaskReference,
    buildTaskContent,
    checkThreadForReply,
    defaultDeps,
    ensureFollowUpTask,
    getFollowUpRef,
    getFollowUpTaskId,
    getThreadIdentity,
    noteIncomingThreadMessage,
    processFollowUp,
    registerSentEmailFollowUp,
    releaseFollowUpTask,
    runSentEmailFollowUps,
    syncFollowUpOnTaskUpdate,
}
