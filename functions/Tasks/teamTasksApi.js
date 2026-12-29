'use strict'

// POST /api/team/tasks (hosting rewrite → teamTasks, europe-west1)
//
// alldone.team turns something of its own into a task of the alldone.app account that is linked to
// the alldone.team account; today a viewer's comment on a Story Builder video (AM-1363). The call
// is signed like the Gold webhook (MenubarApp/alldoneTeamSignature.js), so only alldone.team's
// servers can make it, and the account is found as for the Roadmap Creator's source.
//
// Body: { action: 'status' }
//     | { action: 'create', account: { appAccountId?, email? }, requestId, name, description? }
//   status → { success: true }
//   create → { success: true, taskId, projectId, url }
// Errors: { success: false, error: CODE } — see ERRORS.
//
// The task starts in the account's default project and is then moved to the project it fits, like a
// task shared from the iPhone (persistSharedTask). The app opens a task only under its current
// project, so the answer waits for that move and names where the task ended up.
// `requestId` is idempotent per account.

const admin = require('firebase-admin')

const { getEnvFunctions } = require('../envFunctionsHelper')
const { getAlldoneTeamSigningSecrets, verifyWebhookSignature } = require('../MenubarApp/alldoneTeamSignature')
const { findUserIdByVerifiedEmail } = require('../shared/verifiedAccountEmail')
const { hashValue } = require('../IosShareExtension/iosDeviceToken')
const { findAccount, readAccountRef } = require('../Roadmap/roadmapSourceApi').__private__

const REQUESTS_COLLECTION = 'teamTaskRequests'
const MAX_TASK_NAME_LENGTH = 500
const MAX_DESCRIPTION_LENGTH = 10000
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/
// Longer than the function runs, so a claim that old belongs to a run that died.
const REQUEST_CLAIM_TIMEOUT_MS = 2 * 60 * 1000
// alldone.team waits 20 seconds for the whole answer.
const ROUTING_WAIT_MS = 12 * 1000
const ROUTING_POLL_MS = 500

const ERRORS = {
    METHOD_NOT_ALLOWED: 405,
    SIGNING_NOT_CONFIGURED: 503,
    INVALID_SIGNATURE: 401,
    INVALID_ACTION: 400,
    INVALID_ACCOUNT: 400,
    INVALID_REQUEST_ID: 400,
    INVALID_TASK: 400,
    ACCOUNT_NOT_FOUND: 404,
    IN_PROGRESS: 409,
    INTERNAL_ERROR: 500,
}

function sendError(res, code) {
    res.status(ERRORS[code]).json({ success: false, error: code })
}

function readTask(body) {
    const text = value => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '')
    const name = text(body.name)
    const description = text(body.description)
    if (!name || name.length > MAX_TASK_NAME_LENGTH || description.length > MAX_DESCRIPTION_LENGTH) return null
    return { name, description }
}

function defaultDeps() {
    return {
        db: admin.firestore(),
        env: getEnvFunctions(),
        findUserIdByEmail: email => findUserIdByVerifiedEmail(email),
        persistTask: options => require('../IosShareExtension/iosShareExtension').persistSharedTask(options),
        baseUrl: () => require('../Utils/HelperFunctionsCloud').getBaseUrl(),
        wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    }
}

// The project the task is in once onCreateTask has picked one (taskProjectRouting.js). It settles
// the decision on the source task first and moves the task after that, under the same id. The move
// deletes the source task and usually takes less than one poll, so a missing source task is the
// normal sign of it: then the task is in another of the account's projects.
async function waitForProject(db, { taskId, projectId }, projectIds, wait) {
    const taskIn = id => db.doc(`items/${id}/tasks/${taskId}`)
    const others = (Array.isArray(projectIds) ? projectIds : []).filter(id => id && id !== projectId)
    for (let waited = 0; waited < ROUTING_WAIT_MS; waited += ROUTING_POLL_MS) {
        const source = await taskIn(projectId).get()
        if (source.exists) {
            if (['kept', 'failed'].includes(source.data()?.projectRouting?.status)) return projectId
        } else if (others.length > 0) {
            const moved = (await db.getAll(...others.map(taskIn))).findIndex(doc => doc.exists)
            if (moved >= 0) return others[moved]
        }
        await wait(ROUTING_POLL_MS)
    }
    return projectId
}

async function createTask({ db, persistTask, wait, account, requestId, task }) {
    const now = Date.now()
    const requestRef = db.doc(`${REQUESTS_COLLECTION}/${hashValue(`${account.userId}:${requestId}`)}`)
    const claim = await db.runTransaction(async transaction => {
        const requestDoc = await transaction.get(requestRef)
        const existing = requestDoc.exists ? requestDoc.data() || {} : null
        if (existing?.status === 'complete') return { result: existing.result }
        if (existing?.status === 'processing' && now - Number(existing.startedAt || 0) < REQUEST_CLAIM_TIMEOUT_MS) {
            return { processing: true }
        }
        transaction.set(requestRef, { userId: account.userId, status: 'processing', startedAt: now, updatedAt: now })
        return {}
    })
    if (claim.result) return claim.result
    if (claim.processing) return null

    try {
        const created = await persistTask({
            db,
            userId: account.userId,
            userData: account.userData,
            taskName: task.name,
            description: task.description,
            now,
            source: 'alldone_team',
        })
        const projectId = await waitForProject(db, created, account.userData.projectIds, wait).catch(
            () => created.projectId
        )
        const result = { taskId: created.taskId, projectId }
        await requestRef.set({ status: 'complete', result, updatedAt: Date.now() }, { merge: true })
        return result
    } catch (error) {
        await requestRef.set({ status: 'failed', updatedAt: Date.now() }, { merge: true })
        throw error
    }
}

async function handleTeamTasks(req, res, deps = null) {
    res.set('Cache-Control', 'no-store')
    if (req.method !== 'POST') return sendError(res, 'METHOD_NOT_ALLOWED')

    const { db, env, findUserIdByEmail, persistTask, baseUrl, wait } = deps || defaultDeps()
    const candidateSecrets = getAlldoneTeamSigningSecrets(env)
    if (candidateSecrets.length === 0) {
        console.error('teamTasks: no signing secret configured')
        return sendError(res, 'SIGNING_NOT_CONFIGURED')
    }
    const signatureCheck = verifyWebhookSignature(req, candidateSecrets, 'teamTasks')
    if (!signatureCheck.valid) {
        console.warn('teamTasks: signature rejected', { reason: signatureCheck.error })
        return sendError(res, 'INVALID_SIGNATURE')
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {}
    if (body.action === 'status') return res.status(200).json({ success: true })
    if (body.action !== 'create') return sendError(res, 'INVALID_ACTION')

    const accountRef = readAccountRef(body.account)
    if (!accountRef) return sendError(res, 'INVALID_ACCOUNT')
    if (typeof body.requestId !== 'string' || !REQUEST_ID_PATTERN.test(body.requestId)) {
        return sendError(res, 'INVALID_REQUEST_ID')
    }
    const task = readTask(body)
    if (!task) return sendError(res, 'INVALID_TASK')

    try {
        const account = await findAccount(db, accountRef, findUserIdByEmail)
        if (!account) return sendError(res, 'ACCOUNT_NOT_FOUND')
        const result = await createTask({ db, persistTask, wait, account, requestId: body.requestId, task })
        if (!result) return sendError(res, 'IN_PROGRESS')
        const url = `${baseUrl()}/projects/${result.projectId}/tasks/${result.taskId}/chat`
        return res.status(200).json({ success: true, ...result, url })
    } catch (error) {
        // Never the task's text: it is somebody's comment.
        console.error('teamTasks: request failed', { error: error.message })
        return sendError(res, 'INTERNAL_ERROR')
    }
}

module.exports = { handleTeamTasks }
