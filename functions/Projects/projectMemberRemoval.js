'use strict'

/**
 * Removing a member from a project is a server operation (AT-3189 follow-up,
 * `removeProjectMemberSecondGen`, `getProjectMemberRemovalStatusSecondGen`).
 *
 * Until then the browser batch-wrote the removal itself (project `userIds`, the removed user's
 * membership arrays, workstreams, other members' workflows, force reloads, even default projects
 * for the removed user) and closed the dialog as soon as that batch landed. Everything that
 * actually revokes what membership granted, and the optional content deletion, ran afterwards in
 * onUpdateProjectSecondGen, without retries and without anybody waiting for it. Now:
 *
 * - One transaction authorizes the caller (a current member; deleting content only for the member
 *   themselves or the project creator, with an explicit confirmation flag), drops the member from
 *   `userIds`, and creates `projectMemberRemovals/{operationId}`. Access ends at that commit.
 * - The rest runs in fixed, idempotent steps (STEPS). Each finished step is recorded on the
 *   operation. A lease (LEASE_MS, longer than the function timeout) makes sure only one invocation
 *   works on an operation at a time; a crashed or timed-out attempt is picked up again once its
 *   lease expires, by the client polling or calling again with the same operationId, or by
 *   `resumeProjectMemberRemovalsSecondGen` (MAX_AUTOMATIC_ATTEMPTS).
 * - The operation is `completed` only after every step, including the content cleanup, finished.
 *   The client shows success only then; `running` is "still working", `failed` an actual failure
 *   that the caller can retry (the membership is already gone at that point, a retry finishes the
 *   cleanup).
 * - The project write carries `memberRemoval.operationId`. firestore.rules does not let a client
 *   write `memberRemoval` (or remove anybody from `userIds`) at all, so onUpdateProject can trust
 *   that marker and skips its own cleanup for this removal: no cleanup runs twice.
 *
 * Account deletion (Users/deleteUserAccount.js) is a different operation: the account owner leaves
 * every shared project with a content-deleting request and onUpdateProject cleans up. It does not
 * go through here.
 */

const { canDeleteMemberContent } = require('../Users/memberRemovalRequest')
const { getUserProjectCleanupUpdate, getWorkflowCleanupUpdate } = require('../Users/deleteUserAccount')

const OPERATIONS_COLLECTION = 'projectMemberRemovals'
const STATUS = { RUNNING: 'running', COMPLETED: 'completed', FAILED: 'failed' }
// Longer than the 540 s timeout of the functions that run an operation, so a live attempt never
// loses its lease; a crashed one is resumable after this.
const LEASE_MS = 10 * 60 * 1000
const MAX_AUTOMATIC_ATTEMPTS = 5
const STEPS = ['memberProfile', 'workstreams', 'memberWorkflows', 'content', 'reloads']
const OPERATION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/
const DEFAULT_PROJECT_NAMES = { private: 'Private life', work: 'Work' }

class ProjectMemberRemovalError extends Error {
    constructor(code, reason, message) {
        super(message || reason)
        this.code = code
        this.reason = reason
    }
}

const fail = (code, reason, message) => {
    throw new ProjectMemberRemovalError(code, reason, message)
}

const listOf = value => (Array.isArray(value) ? value : [])
const isNotFound = error => error?.code === 5 || error?.code === 'not-found'

function requireId(value, name) {
    if (typeof value !== 'string' || !value.trim() || value.includes('/')) {
        fail('invalid-argument', 'invalid_request', `${name} is required`)
    }
    return value.trim()
}

function parseRequest(data = {}) {
    const projectId = requireId(data.projectId, 'projectId')
    const userId = requireId(data.userId, 'userId')
    const operationId = typeof data.operationId === 'string' ? data.operationId : ''
    if (!OPERATION_ID_PATTERN.test(operationId)) fail('invalid-argument', 'invalid_request', 'operationId is invalid')
    if (data.deleteContent !== undefined && typeof data.deleteContent !== 'boolean') {
        fail('invalid-argument', 'invalid_request', 'deleteContent must be a boolean')
    }
    const deleteContent = data.deleteContent === true
    // Irreversible: the dialog's second step sends this. Without it nothing is deleted.
    if (deleteContent && data.confirmDeletion !== true) {
        fail('invalid-argument', 'confirmation_required', 'Deleting content needs an explicit confirmation')
    }
    return { projectId, userId, operationId, deleteContent }
}

// Mirrors KickUserConfirmPopup's "last user" check: the client deletes the project instead. In a
// guide the template's creator and the administrator do not count.
function isLastRealMember(project = {}, userId, administratorId = '') {
    const ignored = new Set([userId])
    if (project.parentTemplateId) {
        if (project.creatorId) ignored.add(project.creatorId)
        if (project.templateCreatorId) ignored.add(project.templateCreatorId)
        if (administratorId) ignored.add(administratorId)
    }
    return listOf(project.userIds).filter(id => !ignored.has(id)).length === 0
}

const millis = value => {
    if (typeof value === 'number') return value
    if (value && typeof value.toMillis === 'function') return value.toMillis()
    return 0
}

function toStatusView(operationId, op = {}) {
    return {
        operationId,
        projectId: op.projectId,
        userId: op.userId,
        deleteContent: op.deleteContent === true,
        status: op.status,
        completedSteps: listOf(op.completedSteps),
        totalSteps: STEPS.length,
        attempts: op.attempts || 0,
        error: op.status === STATUS.FAILED ? { reason: op.errorReason || 'cleanup_failed' } : null,
        // A failed operation is always retryable: the membership is gone, every step is idempotent.
        retryable: op.status === STATUS.FAILED,
        completedAt: op.completedAt || null,
    }
}

function sameRequest(op, actorId, request) {
    return (
        op.actorId === actorId &&
        op.projectId === request.projectId &&
        op.userId === request.userId &&
        (op.deleteContent === true) === request.deleteContent
    )
}

const leaseIsLive = (op, now) => op.status === STATUS.RUNNING && millis(op.leaseExpiresAt) > now

function claimUpdate(op, leaseId, now) {
    return {
        status: STATUS.RUNNING,
        leaseId,
        leaseExpiresAt: now + LEASE_MS,
        attempts: (op.attempts || 0) + 1,
        updatedAt: now,
        errorReason: null,
        errorMessage: null,
    }
}

async function readAdministratorId(db, transaction) {
    const ref = db.doc('roles/administrator')
    const snapshot = transaction ? await transaction.get(ref) : await ref.get()
    const userId = snapshot.exists ? snapshot.data()?.userId : ''
    return typeof userId === 'string' ? userId : ''
}

/**
 * Starts the removal or takes over an existing operation with the same id.
 * @returns {{ action: 'run'|'wait'|'done', op: object, leaseId?: string }}
 */
async function startOrClaim(db, actorId, request, deps) {
    const { FieldValue } = deps
    const now = deps.now()
    const leaseId = deps.newLeaseId()
    const opRef = db.doc(`${OPERATIONS_COLLECTION}/${request.operationId}`)
    const projectRef = db.doc(`projects/${request.projectId}`)

    return db.runTransaction(async transaction => {
        const [opSnapshot, projectSnapshot, administratorId] = await Promise.all([
            transaction.get(opRef),
            transaction.get(projectRef),
            readAdministratorId(db, transaction),
        ])

        if (opSnapshot.exists) {
            const op = opSnapshot.data() || {}
            // An operation id belongs to one request of one caller; reusing it for anything else
            // must neither reveal nor resume someone else's operation.
            if (!sameRequest(op, actorId, request)) fail('already-exists', 'operation_mismatch')
            if (op.status === STATUS.COMPLETED) return { action: 'done', op }
            if (leaseIsLive(op, now)) return { action: 'wait', op }
            const update = claimUpdate(op, leaseId, now)
            transaction.update(opRef, update)
            return { action: 'run', op: { ...op, ...update }, leaseId }
        }

        if (!projectSnapshot.exists) fail('not-found', 'project_not_found')
        const project = projectSnapshot.data() || {}
        const members = listOf(project.userIds)
        if (!members.includes(actorId)) fail('permission-denied', 'not_a_member')
        if (!members.includes(request.userId)) fail('failed-precondition', 'already_removed')
        if (isLastRealMember(project, request.userId, administratorId)) fail('failed-precondition', 'last_member')
        if (request.deleteContent && !canDeleteMemberContent(project, actorId, request.userId)) {
            fail('permission-denied', 'delete_not_allowed')
        }

        const projectUpdate = {
            userIds: FieldValue.arrayRemove(request.userId),
            [`usersData.${request.userId}`]: FieldValue.delete(),
            // onUpdateProject sees the operationId and leaves the cleanup to this operation.
            memberRemoval: {
                userId: request.userId,
                actorId,
                deleteContent: request.deleteContent,
                requestedAt: now,
                operationId: request.operationId,
            },
        }
        // A template whose creator leaves goes to the administrator (as the client did).
        if (project.templateCreatorId && project.templateCreatorId === request.userId && administratorId) {
            projectUpdate.templateCreatorId = administratorId
        }
        transaction.update(projectRef, projectUpdate)

        const op = {
            operationId: request.operationId,
            projectId: request.projectId,
            userId: request.userId,
            actorId,
            deleteContent: request.deleteContent,
            formerMemberIds: members,
            completedSteps: [],
            createdAt: now,
            completedAt: null,
            ...claimUpdate({ attempts: 0 }, leaseId, now),
        }
        transaction.set(opRef, op)
        return { action: 'run', op, leaseId }
    })
}

// Keeps the lease and records a finished step, unless another attempt took the operation over.
async function recordStep(db, operationId, leaseId, step, deps) {
    const opRef = db.doc(`${OPERATIONS_COLLECTION}/${operationId}`)
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(opRef)
        const op = snapshot.data() || {}
        if (!snapshot.exists || op.leaseId !== leaseId) fail('aborted', 'lease_lost')
        const now = deps.now()
        transaction.update(opRef, {
            completedSteps: [...new Set([...listOf(op.completedSteps), step])],
            leaseExpiresAt: now + LEASE_MS,
            updatedAt: now,
        })
    })
}

async function finish(db, operationId, leaseId, update, deps) {
    const opRef = db.doc(`${OPERATIONS_COLLECTION}/${operationId}`)
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(opRef)
        const op = snapshot.data() || {}
        if (!snapshot.exists || op.leaseId !== leaseId) return { ...op, leaseLost: true }
        const next = { ...update, leaseId: null, leaseExpiresAt: null, updatedAt: deps.now() }
        transaction.update(opRef, next)
        return { ...op, ...next }
    })
}

// ----- steps -------------------------------------------------------------------------------------

function activeProjectIds(user = {}) {
    const excluded = new Set([
        ...listOf(user.archivedProjectIds),
        ...listOf(user.templateProjectIds),
        ...listOf(user.guideProjectIds),
    ])
    return listOf(user.projectIds).filter(id => !excluded.has(id))
}

// Server version of the client's selectAndSetNewDefaultProject: the user's oldest own active project.
async function pickDefaultProjectId(db, userId, candidateIds) {
    if (candidateIds.length === 0) return ''
    const snapshots = await db.getAll(...candidateIds.map(id => db.doc(`projects/${id}`)))
    const owned = snapshots
        .filter(snapshot => snapshot.exists)
        .map(snapshot => ({ id: snapshot.id, data: snapshot.data() || {} }))
        .filter(
            ({ data }) =>
                data.creatorId === userId &&
                !data.isTemplate &&
                !data.parentTemplateId &&
                listOf(data.userIds).includes(userId)
        )
        .sort((a, b) => (a.data.created || 0) - (b.data.created || 0))
    return owned.length > 0 ? owned[0].id : ''
}

function timezoneOf(user, deps) {
    const zone = typeof user.preferredTimezone === 'string' ? user.preferredTimezone.trim() : ''
    return zone && deps.isValidTimezone(zone) ? zone : 'UTC'
}

// Ids are reserved on the operation first, so a retry after a crash finds the projects it already
// created instead of creating a second pair.
async function reserveDefaultProjectIds(db, op, leaseId, deps) {
    const ids = { private: deps.newProjectId(db), work: deps.newProjectId(db) }
    const opRef = db.doc(`${OPERATIONS_COLLECTION}/${op.operationId}`)
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(opRef)
        const current = snapshot.data() || {}
        if (current.leaseId !== leaseId) fail('aborted', 'lease_lost')
        if (current.defaultProjectIds?.private && current.defaultProjectIds?.work) return current.defaultProjectIds
        transaction.update(opRef, { defaultProjectIds: ids })
        return ids
    })
}

// The client used to try this for the removed user (createDefaultProject), which the rules refuse
// for anyone but that user, so removing someone from their only active project always failed.
async function createDefaultProjects(db, op, ids, user, deps) {
    const { FieldValue } = deps
    const existing = await db.getAll(db.doc(`projects/${ids.private}`), db.doc(`projects/${ids.work}`))
    // Written in one batch: both exist means an earlier attempt already created them.
    if (existing.every(snapshot => snapshot.exists)) return []

    const { buildProjectDocument, buildMainWorkstream, PROJECT_COLORS } = deps.projectBuilders()
    const now = deps.now()
    const timezone = timezoneOf(user, deps)
    const batch = db.batch()
    const created = []
    ;[
        [ids.private, DEFAULT_PROJECT_NAMES.private],
        [ids.work, DEFAULT_PROJECT_NAMES.work],
    ].forEach(([projectId, name]) => {
        const project = buildProjectDocument({
            userId: op.userId,
            name,
            description: '',
            color: PROJECT_COLORS[0],
            timezone,
            now,
            contactStatusEntries: [],
            actor: null,
        })
        delete project.contactStatuses
        delete project.createdVia
        batch.set(db.doc(`projects/${projectId}`), project)
        batch.set(
            db.doc(`projectsWorkstreams/${projectId}/workstreams/ws@default`),
            buildMainWorkstream(projectId, op.userId, now)
        )
        created.push({ projectId, project })
    })
    batch.update(db.doc(`users/${op.userId}`), {
        projectIds: FieldValue.arrayUnion(ids.private, ids.work),
        defaultProjectId: ids.private,
    })
    await batch.commit()

    for (const { projectId, project } of created) {
        await deps.writeProjectCreatedFeed({
            db,
            projectId,
            project: { ...project, id: projectId },
            userId: op.userId,
            context: {},
        })
    }
    return created.map(item => item.projectId)
}

// The removed user's own document: membership arrays and per-project maps, the default project.
async function memberProfileStep(db, op, leaseId, deps) {
    const { FieldValue } = deps
    const userRef = db.doc(`users/${op.userId}`)
    const snapshot = await userRef.get()
    if (!snapshot.exists) return { skipped: 'user_missing' }
    const user = snapshot.data() || {}

    const update = getUserProjectCleanupUpdate(user, op.projectId, FieldValue)
    const otherActive = activeProjectIds(user).filter(id => id !== op.projectId)
    const lastActiveProject = activeProjectIds(user).includes(op.projectId) && otherActive.length === 0
    // Decided once, before the user document changes: reserving the ids records the decision on the
    // operation, so a retry after the update below still creates the projects.
    let defaultProjectIds = op.defaultProjectIds?.private && op.defaultProjectIds?.work ? op.defaultProjectIds : null
    if (!defaultProjectIds && lastActiveProject)
        defaultProjectIds = await reserveDefaultProjectIds(db, op, leaseId, deps)

    if (!defaultProjectIds && user.defaultProjectId === op.projectId) {
        update.defaultProjectId = await pickDefaultProjectId(db, op.userId, otherActive)
    }
    await userRef.update(update).catch(error => {
        if (!isNotFound(error)) throw error
    })

    if (defaultProjectIds) {
        const created = await createDefaultProjects(db, op, defaultProjectIds, user, deps)
        return { defaultProjectsCreated: created }
    }
    return { defaultProjectId: update.defaultProjectId }
}

async function workstreamsStep(db, op, leaseId, deps) {
    const snapshot = await db
        .collection(`projectsWorkstreams/${op.projectId}/workstreams`)
        .where('userIds', 'array-contains', op.userId)
        .get()
    await Promise.all(snapshot.docs.map(doc => doc.ref.update({ userIds: deps.FieldValue.arrayRemove(op.userId) })))
    return { workstreams: snapshot.docs.length }
}

// Other members' workflow steps reviewed by the removed member go; "added by" them is blanked.
async function memberWorkflowsStep(db, op, leaseId, deps) {
    const snapshot = await db.collection('users').where('projectIds', 'array-contains', op.projectId).get()
    const writes = []
    snapshot.docs.forEach(doc => {
        if (doc.id === op.userId) return
        const update = getWorkflowCleanupUpdate(doc.data() || {}, op.projectId, op.userId, deps.FieldValue)
        if (Object.keys(update).length > 0) writes.push(doc.ref.update(update))
    })
    await Promise.all(writes)
    return { members: writes.length }
}

async function contentStep(db, op, leaseId, deps) {
    const snapshot = await db.doc(`projects/${op.projectId}`).get()
    // A project deleted meanwhile has its own recursive cleanup (onDeleteProject).
    if (!snapshot.exists) return { skipped: 'project_deleted' }
    const project = { ...(snapshot.data() || {}), id: op.projectId }
    await deps.cleanupContent({
        projectId: op.projectId,
        userId: op.userId,
        actorId: op.actorId,
        deleteContent: op.deleteContent === true,
        project,
    })
    return { deleteContent: op.deleteContent === true }
}

// Everyone who saw the project reloads once the cleanup is done; the removed member loses it from
// their app. The caller's own dialog reports the result itself instead of being reloaded away.
async function reloadsStep(db, op, leaseId, deps) {
    const targets = listOf(op.formerMemberIds).filter(id => id !== op.actorId)
    await Promise.all(
        targets.map(uid => db.doc(`userForceReloads/${uid}`).set({ reload: true, projectId: op.projectId }))
    )
    return { reloaded: targets.length }
}

const STEP_HANDLERS = {
    memberProfile: memberProfileStep,
    workstreams: workstreamsStep,
    memberWorkflows: memberWorkflowsStep,
    content: contentStep,
    reloads: reloadsStep,
}

async function runSteps(db, op, leaseId, deps) {
    const done = new Set(listOf(op.completedSteps))
    for (const step of STEPS) {
        if (done.has(step)) continue
        await STEP_HANDLERS[step](db, op, leaseId, deps)
        await recordStep(db, op.operationId, leaseId, step, deps)
        done.add(step)
    }
}

async function execute(db, op, leaseId, deps) {
    try {
        await runSteps(db, op, leaseId, deps)
        const finished = await finish(
            db,
            op.operationId,
            leaseId,
            { status: STATUS.COMPLETED, completedAt: deps.now(), completedSteps: [...STEPS] },
            deps
        )
        deps.log('info', 'completed', { operationId: op.operationId, projectId: op.projectId })
        return finished
    } catch (error) {
        if (error instanceof ProjectMemberRemovalError && error.reason === 'lease_lost') {
            // Another attempt owns the operation now; report what it says.
            const snapshot = await db.doc(`${OPERATIONS_COLLECTION}/${op.operationId}`).get()
            return snapshot.data() || op
        }
        deps.log('error', 'step failed', {
            operationId: op.operationId,
            projectId: op.projectId,
            attempts: op.attempts,
            error: error?.message,
        })
        return finish(
            db,
            op.operationId,
            leaseId,
            {
                status: STATUS.FAILED,
                errorReason: 'cleanup_failed',
                errorMessage: String(error?.message || error).slice(0, 500),
                failedAt: deps.now(),
            },
            deps
        )
    }
}

function defaultDeps(overrides = {}) {
    const deps = {
        now: () => Date.now(),
        newLeaseId: () => require('crypto').randomUUID(),
        newProjectId: db => db.collection('projects').doc().id,
        isValidTimezone: zone => !!require('moment-timezone').tz.zone(zone),
        projectBuilders: () => require('../MCP/mcpWorkspaceSetupTools'),
        writeProjectCreatedFeed: params => require('../Feeds/workspaceChangeFeeds').writeProjectCreatedFeed(params),
        cleanupContent: async ({ projectId, userId, actorId, deleteContent, project }) => {
            const admin = require('firebase-admin')
            const {
                removeUserDataFromProject,
                revokeMemberAccessFromProject,
            } = require('../Users/onKickUserFromProject')
            if (deleteContent) return removeUserDataFromProject(projectId, userId, admin, admin)
            return revokeMemberAccessFromProject(projectId, userId, { actorId, project }, admin)
        },
        log: (level, message, details) =>
            (level === 'error' ? console.error : console.log)(`[projectMemberRemoval] ${message}`, details),
        ...overrides,
    }
    if (!deps.FieldValue) deps.FieldValue = require('firebase-admin/firestore').FieldValue
    return deps
}

/**
 * `removeProjectMemberSecondGen`: start a removal, or resume/report the operation with this id.
 * Idempotent per operationId; returns the operation's status view.
 */
async function removeProjectMember(db, actorId, data, overrides) {
    if (!actorId) fail('unauthenticated', 'unauthenticated')
    const deps = defaultDeps(overrides)
    const request = parseRequest(data)
    const claim = await startOrClaim(db, actorId, request, deps)
    if (claim.action !== 'run') return toStatusView(request.operationId, claim.op)
    deps.log('info', 'running', {
        operationId: request.operationId,
        projectId: request.projectId,
        attempt: claim.op.attempts,
        deleteContent: request.deleteContent,
    })
    const result = await execute(db, claim.op, claim.leaseId, deps)
    return toStatusView(request.operationId, result)
}

/** `getProjectMemberRemovalStatusSecondGen`: read-only, only for the operation's own caller. */
async function getProjectMemberRemovalStatus(db, actorId, data = {}) {
    if (!actorId) fail('unauthenticated', 'unauthenticated')
    const operationId = typeof data.operationId === 'string' ? data.operationId : ''
    if (!OPERATION_ID_PATTERN.test(operationId)) fail('invalid-argument', 'invalid_request')
    const snapshot = await db.doc(`${OPERATIONS_COLLECTION}/${operationId}`).get()
    const op = snapshot.exists ? snapshot.data() || {} : null
    if (!op || op.actorId !== actorId) fail('not-found', 'operation_not_found')
    const view = toStatusView(operationId, op)
    // A running operation whose lease ran out lost its worker; the next call resumes it.
    if (op.status === STATUS.RUNNING && !leaseIsLive(op, Date.now())) view.stalled = true
    return view
}

/**
 * `resumeProjectMemberRemovalsSecondGen`: nobody waits forever on a crashed attempt, even when the
 * caller closed the app. Picks up running operations with an expired lease and failed ones, up to
 * MAX_AUTOMATIC_ATTEMPTS each.
 */
async function resumeStalledOperations(db, overrides = {}) {
    const deps = defaultDeps(overrides)
    const limit = overrides.limit || 20
    const snapshot = await db
        .collection(OPERATIONS_COLLECTION)
        .where('status', 'in', [STATUS.RUNNING, STATUS.FAILED])
        .limit(200)
        .get()
    const now = deps.now()
    const candidates = snapshot.docs
        .map(doc => ({ id: doc.id, op: doc.data() || {} }))
        .filter(({ op }) => !leaseIsLive(op, now) && (op.attempts || 0) < MAX_AUTOMATIC_ATTEMPTS)
        .slice(0, limit)

    const results = []
    for (const { id, op } of candidates) {
        try {
            const view = await removeProjectMember(
                db,
                op.actorId,
                {
                    projectId: op.projectId,
                    userId: op.userId,
                    operationId: id,
                    deleteContent: op.deleteContent === true,
                    confirmDeletion: op.deleteContent === true,
                },
                overrides
            )
            results.push({ operationId: id, status: view.status })
        } catch (error) {
            deps.log('error', 'resume failed', { operationId: id, error: error?.message })
            results.push({ operationId: id, status: 'error' })
        }
    }
    return { scanned: snapshot.docs.length, resumed: results }
}

module.exports = {
    OPERATIONS_COLLECTION,
    STATUS,
    STEPS,
    LEASE_MS,
    MAX_AUTOMATIC_ATTEMPTS,
    ProjectMemberRemovalError,
    removeProjectMember,
    getProjectMemberRemovalStatus,
    resumeStalledOperations,
    isLastRealMember,
    parseRequest,
}
