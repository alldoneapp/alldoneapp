'use strict'

// AT-3193: the emailFollowUpSecondGen callable. Acts only as request.auth.uid, on that user's own
// follow-up documents and on email tasks that user can read and whose mailbox is that user's own.
//
// Actions
//   get_settings       -> { delayBusinessDays, default, min, max }
//   update_settings    { delayBusinessDays }  validated (integer MIN..MAX), stored on
//                      users/{uid}.emailFollowUpSettings, then every follow-up still WAITING is
//                      re-planned from its send date with the new delay (decided with Karsten
//                      2026-12-01). Kept as they are: follow-ups with a date the user set for that
//                      thread (manualDueAt), and follow-ups already in Today (surfaced) or finished.
//   expect_reply       { projectId, taskId }  manual override for an email task: wait for a reply to
//                      the newest email the user sent in its thread, even where the classifier did not.
//   stop_waiting       { followUpId } or { projectId, taskId }  manual override the other way.

const {
    EMAIL_FOLLOW_UP_DELAY_DEFAULT,
    EMAIL_FOLLOW_UP_DELAY_MAX,
    EMAIL_FOLLOW_UP_DELAY_MIN,
    EMAIL_FOLLOW_UP_SETTINGS_FIELD,
    computeFollowUpDue,
    getUserFollowUpDelayBusinessDays,
    parseFollowUpDelayInput,
} = require('./followUpSchedule')
const followUps = require('./sentEmailFollowUps')

const MAX_RECOMPUTED = 300

function serviceError(code, message) {
    const error = new Error(message)
    error.code = code
    return error
}

function trim(value) {
    return typeof value === 'string' ? value.trim() : ''
}

function getDefaultServiceDeps() {
    const runnerDeps = followUps.defaultDeps()
    return {
        ...runnerDeps,
        processFollowUp: args => followUps.processFollowUp({ deps: runnerDeps, ...args }),
        registerFollowUp: args => followUps.registerSentEmailFollowUp({ db: runnerDeps.db, ...args }),
        listEmailConnections: userData =>
            require('../../Integrations/providerConnections').listEmailConnections(userData),
        isProjectMember: async (projectId, userId) => {
            const { isProjectMemberData } = require('../../shared/privacyAccess')
            const snapshot = await runnerDeps.db.doc(`projects/${projectId}`).get()
            return snapshot.exists && isProjectMemberData(snapshot.data(), userId)
        },
    }
}

/**
 * Re-plans every WAITING follow-up of the user from its send date with `delayBusinessDays`.
 * Returns counts. The runner moves each task's reminder date on its next tick (or now, `apply`).
 */
async function recomputePendingFollowUps({ deps, userId, userData, delayBusinessDays, now }) {
    const snapshot = await deps.db
        .collection(`users/${userId}/${followUps.FOLLOW_UP_COLLECTION}`)
        .where('status', '==', followUps.STATUS_WAITING)
        .limit(MAX_RECOMPUTED)
        .get()
    const result = { recomputed: 0, keptManual: 0, unchanged: 0, ids: [] }
    for (const doc of snapshot.docs) {
        const changed = await deps.db.runTransaction(async transaction => {
            const fresh = await transaction.get(doc.ref)
            const data = fresh.exists ? fresh.data() || {} : null
            if (!data || data.status !== followUps.STATUS_WAITING) return 'unchanged'
            if (data.manualDueAt) return 'manual'
            const { dueAt } = computeFollowUpDue({ sentAt: data.sentAt, delayBusinessDays, userData })
            if (dueAt === Number(data.dueAt) && data.delayBusinessDays === delayBusinessDays) return 'unchanged'
            transaction.update(doc.ref, {
                delayBusinessDays,
                autoDueAt: dueAt,
                dueAt,
                nextCheckAt: now,
                updatedAt: now,
            })
            return 'recomputed'
        })
        if (changed === 'recomputed') {
            result.recomputed += 1
            result.ids.push(doc.id)
        } else if (changed === 'manual') result.keptManual += 1
        else result.unchanged += 1
    }
    return result
}

async function updateSettings({ deps, userId, data }) {
    const delayBusinessDays = parseFollowUpDelayInput(data?.delayBusinessDays)
    if (delayBusinessDays === null) {
        throw serviceError(
            'invalid-argument',
            `delayBusinessDays must be a whole number from ${EMAIL_FOLLOW_UP_DELAY_MIN} to ${EMAIL_FOLLOW_UP_DELAY_MAX}`
        )
    }
    const now = deps.now()
    await deps.db
        .doc(`users/${userId}`)
        .set({ [EMAIL_FOLLOW_UP_SETTINGS_FIELD]: { delayBusinessDays, updatedAt: now } }, { merge: true })
    const userData = await deps.loadUserData(userId)
    const recompute = await recomputePendingFollowUps({ deps, userId, userData, delayBusinessDays, now })
    // Move the task reminders right away; anything that fails here is picked up by the next tick.
    for (const followUpId of recompute.ids.slice(0, 25)) {
        try {
            await deps.processFollowUp({ userId, followUpId, force: true })
        } catch (error) {
            console.warn('[emailFollowUp] Immediate re-plan failed; the poll tick retries', { userId, followUpId })
        }
    }
    return {
        delayBusinessDays,
        recomputed: recompute.recomputed,
        keptManual: recompute.keptManual,
        unchanged: recompute.unchanged,
    }
}

async function loadOwnEmailTask({ deps, userId, projectId, taskId }) {
    if (!trim(projectId) || !trim(taskId)) throw serviceError('invalid-argument', 'projectId and taskId are required')
    if (!(await deps.isProjectMember(projectId, userId)))
        throw serviceError('permission-denied', 'No access to this task')
    const task = await deps.loadTask(projectId, taskId)
    const { canAccessObject } = require('../../shared/privacyAccess')
    if (!task || !canAccessObject(task, userId)) throw serviceError('permission-denied', 'No access to this task')
    const gmailData = task.gmailData || {}
    const provider = trim(gmailData.provider) || 'google'
    if (provider !== 'google' || !trim(gmailData.threadId || (gmailData.threadIds || [])[0])) {
        throw serviceError('failed-precondition', 'Only Gmail email tasks with a thread can wait for a reply')
    }
    // The mailbox must be the caller's own: a task another member created from their mailbox is not.
    if (trim(gmailData.accountUserId) && trim(gmailData.accountUserId) !== userId) {
        throw serviceError('permission-denied', 'This email belongs to another mailbox')
    }
    return { task, gmailData }
}

function findOwnConnection(deps, userData, gmailEmail) {
    const address = trim(gmailEmail).toLowerCase()
    return (
        deps
            .listEmailConnections(userData)
            .find(
                connection =>
                    connection.provider === 'google' && trim(connection.emailAddress).toLowerCase() === address
            ) || null
    )
}

async function expectReply({ deps, userId, data }) {
    const { task, gmailData } = await loadOwnEmailTask({
        deps,
        userId,
        projectId: data?.projectId,
        taskId: data?.taskId,
    })
    const userData = await deps.loadUserData(userId)
    const connection = findOwnConnection(deps, userData, gmailData.gmailEmail)
    if (!connection) throw serviceError('permission-denied', 'This email belongs to a mailbox you have not connected')
    const threadId = trim(gmailData.threadId || (gmailData.threadIds || [])[0])
    let response
    try {
        response = await deps.fetchThread({ userId, connectionKey: connection.connectionId, threadId })
    } catch (error) {
        throw serviceError('unavailable', 'Gmail could not be reached. Please try again.')
    }
    const { normalizeGmailMessage } = require('../gmailMessageParser')
    const sent = (response?.data?.messages || [])
        .filter(message => (message.labelIds || []).includes('SENT') && !(message.labelIds || []).includes('DRAFT'))
        .sort((a, b) => Number(b.internalDate) - Number(a.internalDate))[0]
    if (!sent) throw serviceError('failed-precondition', 'You have not sent an email in this thread yet')
    const normalized = normalizeGmailMessage(sent, 2000)
    const registered = await deps.registerFollowUp({
        userId,
        userData,
        gmailEmail: connection.emailAddress,
        connectionKey: connection.connectionId,
        connectionProjectId: connection.defaultProjectId || '',
        preferredProjectId: data.projectId,
        normalizedMessage: normalized,
        outstandingAsk: '',
        source: 'manual',
        now: deps.now(),
    })
    if (!registered?.followUpId) throw serviceError('failed-precondition', 'This email cannot wait for a reply')
    // A repeated press for the same email: make sure a stopped follow-up starts again.
    if (registered.status === 'duplicate') {
        await deps.db.runTransaction(async transaction => {
            const ref = followUps.getFollowUpRef(deps.db, userId, registered.followUpId)
            const snapshot = await transaction.get(ref)
            const current = snapshot.exists ? snapshot.data() || {} : null
            if (current && !followUps.ACTIVE_STATUSES.has(current.status)) {
                transaction.update(ref, {
                    status: followUps.STATUS_WAITING,
                    stoppedReason: null,
                    clearedBy: null,
                    task: null,
                    appliedDueAt: null,
                    manualDueAt: null,
                    nextCheckAt: deps.now(),
                    updatedAt: deps.now(),
                })
            }
        })
    }
    await deps.processFollowUp({ userId, followUpId: registered.followUpId, force: true })
    const snapshot = await followUps.getFollowUpRef(deps.db, userId, registered.followUpId).get()
    const state = snapshot.data() || {}
    return {
        followUpId: registered.followUpId,
        status: state.status || followUps.STATUS_WAITING,
        dueAt: Number(state.manualDueAt) || Number(state.dueAt) || null,
        taskId: state.task?.taskId || task.id,
    }
}

async function stopWaiting({ deps, userId, data }) {
    let followUpId = trim(data?.followUpId)
    if (!followUpId) {
        const { task } = await loadOwnEmailTask({ deps, userId, projectId: data?.projectId, taskId: data?.taskId })
        followUpId = task.emailFollowUp?.ownerId === userId ? trim(task.emailFollowUp?.id) : ''
    }
    if (!followUpId || !/^[A-Za-z0-9_-]{1,128}$/.test(followUpId)) {
        throw serviceError('not-found', 'No follow-up is waiting for this email')
    }
    const ref = followUps.getFollowUpRef(deps.db, userId, followUpId)
    const leaseId = deps.createLeaseId()
    const now = deps.now()
    const claimed = await deps.db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        if (!snapshot.exists) return { missing: true }
        const current = snapshot.data() || {}
        if (!followUps.ACTIVE_STATUSES.has(current.status)) return { inactive: true, current }
        if (Number(current.leaseUntil) > now) return { busy: true }
        transaction.update(ref, { leaseId, leaseUntil: now + followUps.LEASE_MS })
        return { current }
    })
    if (claimed.missing) throw serviceError('not-found', 'No follow-up is waiting for this email')
    if (claimed.busy) throw serviceError('aborted', 'This follow-up is being checked right now. Try again in a moment.')
    if (claimed.inactive) return { followUpId, status: claimed.current.status }
    const userData = await deps.loadUserData(userId)
    let taskAction = 'none'
    try {
        taskAction = (await followUps.releaseFollowUpTask({ deps, userId, userData, data: claimed.current })).action
    } finally {
        await deps.db.runTransaction(async transaction => {
            const snapshot = await transaction.get(ref)
            if (!snapshot.exists || snapshot.data()?.leaseId !== leaseId) return
            transaction.update(ref, {
                status: followUps.STATUS_STOPPED,
                stoppedReason: 'user',
                nextCheckAt: null,
                leaseId: null,
                leaseUntil: 0,
                updatedAt: deps.now(),
            })
        })
    }
    return { followUpId, status: followUps.STATUS_STOPPED, taskAction }
}

async function executeEmailFollowUpAction({ actorUserId, data = {}, deps = null }) {
    if (!trim(actorUserId)) throw serviceError('permission-denied', 'Authentication required')
    const resolvedDeps = deps || getDefaultServiceDeps()
    switch (data?.action) {
        case 'get_settings': {
            const userData = await resolvedDeps.loadUserData(actorUserId)
            return {
                delayBusinessDays: getUserFollowUpDelayBusinessDays(userData),
                default: EMAIL_FOLLOW_UP_DELAY_DEFAULT,
                min: EMAIL_FOLLOW_UP_DELAY_MIN,
                max: EMAIL_FOLLOW_UP_DELAY_MAX,
            }
        }
        case 'update_settings':
            return updateSettings({ deps: resolvedDeps, userId: actorUserId, data })
        case 'expect_reply':
            return expectReply({ deps: resolvedDeps, userId: actorUserId, data })
        case 'stop_waiting':
            return stopWaiting({ deps: resolvedDeps, userId: actorUserId, data })
        default:
            throw serviceError('invalid-argument', 'Unknown action')
    }
}

module.exports = {
    executeEmailFollowUpAction,
    recomputePendingFollowUps,
}
