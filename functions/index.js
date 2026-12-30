'use strict'
// Runtime: Node 22, pinned by `runtime` in firebase.json and mirrored by
// engines.node in package.json. firebase-tools skips a function whose source
// hash is unchanged, and the runtime is not part of that hash, so moving the
// runtime alone deploys nothing - it needs a source change to land.
// CI selects exports and transitive local dependencies against the last verified
// deployment. Partial failures force reconciliation; runtime-only changes receive
// a generated source stamp. See ci/selectFunctionsDeployment.js and deployScope.sh.
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https')
const { setGlobalOptions } = require('firebase-functions/v2')
const { onSchedule } = require('firebase-functions/v2/scheduler')
const { onTaskDispatched } = require('firebase-functions/v2/tasks')
const { log } = require('firebase-functions/logger')
const {
    onDocumentCreated,
    onDocumentUpdated,
    onDocumentDeleted,
    onDocumentWritten,
} = require('firebase-functions/v2/firestore')

const admin = require('firebase-admin')
const firebaseConfig = require('./firebaseConfig.js')
const { PLAN_STATUS_PREMIUM } = require('./Payment/premiumHelper')
const { assertObjectAccess, verifyObjectAccessWithDocs } = require('./shared/privacyAccess')
const { VM_JOB_QUEUE_RATE_LIMITS, VM_JOB_WORKER_TIMEOUT_SECONDS } = require('./Assistant/vmJobConfig')
// Every function below that hosts an assistant prompt run derives its timeout from these, so the
// transport can never be shorter than the run it is asked to carry. See assistantRunLimits.test.js.
const {
    ASSISTANT_PROMPT_FUNCTION_TIMEOUT_SECONDS,
    HEARTBEAT_FUNCTION_TIMEOUT_SECONDS,
    SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
    WRITING_FUNCTION_TIMEOUT_SECONDS,
    WHATSAPP_FUNCTION_TIMEOUT_SECONDS,
} = require('./Assistant/assistantRunLimits')
const { Timestamp } = require('firebase-admin/firestore')
const { completeOnDemandAssistantTaskAfterRun } = require('./Assistant/generatedAssistantTaskCompletion')

function getDeploymentProjectId() {
    if (process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT) {
        return process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT
    }
    try {
        return process.env.FIREBASE_CONFIG ? JSON.parse(process.env.FIREBASE_CONFIG).projectId : null
    } catch (_) {
        return null
    }
}

const ADMIN_SDK_RUNTIME_SERVICE_ACCOUNTS = {
    alldonestaging: 'firebase-adminsdk-9idaq@alldonestaging.iam.gserviceaccount.com',
    alldonealeph: 'firebase-adminsdk-mpg7p@alldonealeph.iam.gserviceaccount.com',
}
const adminSdkRuntimeServiceAccount = ADMIN_SDK_RUNTIME_SERVICE_ACCOUNTS[getDeploymentProjectId()]
setGlobalOptions({
    region: 'europe-west1',
    ...(adminSdkRuntimeServiceAccount ? { serviceAccount: adminSdkRuntimeServiceAccount } : {}),
})

// No function keeps a warm instance. Fourteen of them did until 2026-09-02 (EUR 123/month, half of
// it on staging); the last two, the assistant entry points, were dropped by decision the same day.
// Cold-start latency is the price; measure it from the request logs before ever adding one back.

// Helper function to get the correct base URL based on environment
function getBaseUrl() {
    if (process.env.FUNCTIONS_EMULATOR) {
        return 'http://localhost:5000'
    }

    // Prefer deriving environment from the Functions runtime project ID
    let projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT
    if (!projectId) {
        try {
            const cfg = process.env.FIREBASE_CONFIG ? JSON.parse(process.env.FIREBASE_CONFIG) : null
            if (cfg && cfg.projectId) projectId = cfg.projectId
        } catch (_) {}
    }
    if (!projectId) {
        try {
            const admin = require('firebase-admin')
            projectId = (admin.app() && admin.app().options && admin.app().options.projectId) || undefined
        } catch (_) {}
    }

    if (projectId === 'alldonealeph') {
        return 'https://my.alldone.app'
    }
    if (projectId === 'alldonestaging') {
        return 'https://mystaging.alldone.app'
    }

    return 'https://my.alldone.app'
}

// Guard against duplicate initialization during Firebase CLI code analysis
try {
    admin.app()
} catch (e) {
    firebaseConfig.init(admin)
}

function getAccessibleProjectIdsFromUserData(userData = {}) {
    const allIds = new Set()
    ;['projectIds', 'guideProjectIds', 'templateProjectIds', 'archivedProjectIds'].forEach(key => {
        const ids = userData?.[key]
        if (!Array.isArray(ids)) return
        ids.forEach(id => {
            if (typeof id === 'string' && id.trim()) allIds.add(id.trim())
        })
    })
    return Array.from(allIds)
}

async function assertProjectAccess(userId, projectId) {
    const [userDoc, projectDoc] = await Promise.all([
        admin.firestore().doc(`users/${userId}`).get(),
        admin.firestore().doc(`projects/${projectId}`).get(),
    ])
    if (!userDoc.exists) throw new HttpsError('permission-denied', 'User not found')

    const projectUserIds =
        projectDoc.exists && Array.isArray(projectDoc.data()?.userIds) ? projectDoc.data().userIds : []
    if (!projectUserIds.includes(userId)) {
        throw new HttpsError('permission-denied', 'No access to project')
    }

    return userDoc.data() || {}
}

async function synchronizeAccessProjection(event, roleField, followerField, includeProjectId = false) {
    const { synchronizeObjectAccessProjection } = require('./shared/objectAccessProjection')
    return synchronizeObjectAccessProjection({
        db: admin.firestore(),
        documentSnapshot: event.data.after || event.data,
        projectId: event.params.projectId,
        roleField,
        followerField,
        includeProjectId,
    })
}

function accessProjectionOnly(event, additionalProjectionFields) {
    const { isAccessProjectionOnlyChange } = require('./shared/objectAccessProjection')
    return isAccessProjectionOnlyChange(
        event.data.before.data() || {},
        event.data.after.data() || {},
        additionalProjectionFields
    )
}

// A privacy change has to reach the object's stored activity (the Updates stores and its
// history), and a browser can only rewrite the part of it that it may read. The rest is
// reconciled here, from the object's own update. Never fails the trigger: the object update
// has already happened, and the reconcile converges on a retry or the next privacy change.
function reconcileFeedPrivacy(event, objectType) {
    const { reconcileObjectFeedPrivacyOnUpdate } = require('./Feeds/objectFeedPrivacy')
    const { projectId } = event.params
    const objectId = event.data.after.id
    return reconcileObjectFeedPrivacyOnUpdate({
        projectId,
        objectType,
        objectId,
        before: event.data.before.data() || {},
        after: event.data.after.data() || {},
    }).catch(error =>
        console.error('[feeds privacy] Could not reconcile the activity of a re-privatised object', {
            projectId,
            objectType,
            objectId,
            error: error.message,
        })
    )
}

// A project wiki page compiled from an object that has since been made private or deleted must not
// keep showing what it learned from it: the pages citing it are hidden until a rebuild has run.
// Never fails the trigger, for the same reason as reconcileFeedPrivacy above.
function invalidateKnowledgeSourcesOnUpdate(event, objectType) {
    const { invalidateKnowledgeSourcesOnUpdate: invalidate } = require('./KnowledgeBase/knowledgeSourceInvalidation')
    const { projectId } = event.params
    const objectId = event.data.after.id
    return invalidate({
        db: admin.firestore(),
        projectId,
        objectType,
        objectId,
        before: event.data.before.data() || {},
        after: event.data.after.data() || {},
    }).catch(error =>
        console.error('[knowledge base] Could not invalidate wiki pages of a re-privatised object', {
            projectId,
            objectType,
            objectId,
            error: error.message,
        })
    )
}

function invalidateKnowledgeSourcesOnDelete(event, objectType) {
    const { invalidateKnowledgeSourcesOnDelete: invalidate } = require('./KnowledgeBase/knowledgeSourceInvalidation')
    const { projectId } = event.params
    const objectId = event.data.id
    return invalidate({
        db: admin.firestore(),
        projectId,
        objectType,
        objectId,
        data: event.data.data() || {},
    }).catch(error =>
        console.error('[knowledge base] Could not invalidate wiki pages of a deleted object', {
            projectId,
            objectType,
            objectId,
            error: error.message,
        })
    )
}

// The same for a comment thread: a topic made private, or any thread whose chat object is deleted.
// The thread of a task, note, goal, contact or artifact turning private is handled by that object's
// trigger, through invalidateKnowledgeSourcesOnUpdate above.
function invalidateThreadSourceOnChatChange(event, change) {
    const {
        invalidateThreadSourceOnChatUpdate,
        invalidateThreadSourceOnChatDelete,
    } = require('./KnowledgeBase/knowledgeSourceInvalidation')
    const { projectId, chatId } = event.params
    const run =
        change === 'deleted'
            ? invalidateThreadSourceOnChatDelete({
                  db: admin.firestore(),
                  projectId,
                  chatId,
                  data: event.data.data() || {},
              })
            : invalidateThreadSourceOnChatUpdate({
                  db: admin.firestore(),
                  projectId,
                  chatId,
                  before: event.data.before.data() || {},
                  after: event.data.after.data() || {},
              })
    return run.catch(error =>
        console.error('[knowledge base] Could not invalidate wiki pages of a withdrawn thread', {
            projectId,
            chatId,
            change,
            error: error.message,
        })
    )
}

const ACCESS_PROJECTION_JOBS_COLLECTION = 'firestoreAccessProjectionJobs'
const ACCESS_PROJECTION_JOB_LEASE_MS = 6 * 60 * 1000
const ACCESS_PROJECTION_SCHEMA_MIGRATIONS_COLLECTION = 'firestoreAccessProjectionMigrations'
const ACCESS_PROJECTION_SCHEMA_VERSION = 2
const ACCESS_PROJECTION_SCHEMA_MIGRATION_BATCH_SIZE = 25
const ACCESS_PROJECTION_SCHEMA_MIGRATION_LEASE_MS = 9 * 60 * 1000

async function queueProjectAccessProjectionSync(db, projectId, projectUserIds, generation) {
    const { getInitialProjectionCursor } = require('./shared/objectAccessProjection')
    await db.doc(`${ACCESS_PROJECTION_JOBS_COLLECTION}/${projectId}`).set({
        projectId,
        projectUserIds: Array.isArray(projectUserIds) ? projectUserIds : [],
        generation,
        status: 'pending',
        cursor: getInitialProjectionCursor(),
        scanned: 0,
        updated: 0,
        queuedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    })
}

async function acquireAccessProjectionJob(db, jobRef, leaseId) {
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(jobRef)
        if (!snapshot.exists || snapshot.data()?.status !== 'pending') return null
        const job = snapshot.data() || {}
        transaction.update(jobRef, {
            status: 'processing',
            leaseId,
            leaseExpiresAt: Timestamp.fromMillis(Date.now() + ACCESS_PROJECTION_JOB_LEASE_MS),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        })
        return job
    })
}

async function releaseAccessProjectionJob(db, jobRef, leaseId, update) {
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(jobRef)
        if (!snapshot.exists || snapshot.data()?.leaseId !== leaseId) return false
        transaction.update(jobRef, {
            ...update,
            leaseId: admin.firestore.FieldValue.delete(),
            leaseExpiresAt: admin.firestore.FieldValue.delete(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        })
        return true
    })
}

exports.setDefaultProjectSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { DefaultProjectError, setDefaultProjectForUser } = require('./Users/defaultProject')
        try {
            return await setDefaultProjectForUser(admin.firestore(), request.auth.uid, request.data?.projectId)
        } catch (error) {
            if (error instanceof DefaultProjectError) throw new HttpsError(error.code, error.message)
            throw error
        }
    }
)

// AT-3137: the caller's own calendar tasks in a period, for the private meeting time statistics.
exports.getMeetingTimeStatsDataSecondGen = onCall(
    {
        timeoutSeconds: 60,
        // AT-3145: 256MiB ran out of memory in production (258-271 MiB, the week view on a fresh
        // instance, users with many projects) and the app showed "could not be loaded".
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'User must be authenticated')

        const { getMeetingStatsData, MeetingStatsDataError } = require('./MeetingReview/meetingStatsData')
        try {
            return await getMeetingStatsData(admin.firestore(), request.auth.uid, {
                fromMs: Number(request.data?.fromMs),
                toMs: Number(request.data?.toMs),
            })
        } catch (error) {
            if (error instanceof MeetingStatsDataError) throw new HttpsError(error.code, error.message)
            throw error
        }
    }
)

exports.copyProjectMoveChatSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')

        const { sourceProjectId, targetProjectId, objectType, objectId } = request.data || {}
        await Promise.all([
            assertProjectAccess(request.auth.uid, sourceProjectId),
            assertProjectAccess(request.auth.uid, targetProjectId),
        ])

        const { ProjectMoveChatError, copyProjectMoveChat } = require('./Chats/copyProjectMoveChat')
        try {
            return await copyProjectMoveChat({
                adminRef: admin,
                actorId: request.auth.uid,
                sourceProjectId,
                targetProjectId,
                objectType,
                objectId,
            })
        } catch (error) {
            if (error instanceof ProjectMoveChatError) throw new HttpsError(error.code, error.message)
            throw error
        }
    }
)

exports.copyFollowUpTaskChatSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')

        const { projectId, sourceTaskId, targetTaskId } = request.data || {}
        await assertProjectAccess(request.auth.uid, projectId)

        const { FollowUpTaskChatError, copyFollowUpTaskChat } = require('./Chats/copyFollowUpTaskChat')
        try {
            return await copyFollowUpTaskChat({
                adminRef: admin,
                actorId: request.auth.uid,
                projectId,
                sourceTaskId,
                targetTaskId,
            })
        } catch (error) {
            if (error instanceof FollowUpTaskChatError) throw new HttpsError(error.code, error.message)
            throw error
        }
    }
)

// Queue manual cross-project task moves so the project picker can close as soon
// as the server accepts the request. The task worker below owns the long-running
// task/subtask/chat/feed fan-out and retries independently of the browser.
exports.moveTaskToProjectSecondGen = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')

        const { sourceProjectId, targetProjectId, taskId } = request.data || {}
        if (!sourceProjectId || !targetProjectId || !taskId) {
            throw new HttpsError('invalid-argument', 'sourceProjectId, targetProjectId and taskId are required')
        }
        const database = admin.firestore()
        try {
            await Promise.all([
                assertObjectAccess(database, request.auth.uid, sourceProjectId, 'tasks', taskId),
                assertProjectAccess(request.auth.uid, targetProjectId),
            ])
        } catch (error) {
            throw new HttpsError('permission-denied', error.message)
        }

        const { enqueueManualTaskProjectMove } = require('./Tasks/manualTaskProjectMove')
        return enqueueManualTaskProjectMove({
            sourceProjectId,
            targetProjectId,
            taskId,
            actorId: request.auth.uid,
        })
    }
)

// AT-2572: every object exposed by the shared project picker uses the same
// authenticated, durable move contract. The callable marks the source before
// returning, so every mounted list can render progress immediately; the task
// object queue worker owns the cross-project fan-out after the browser goes away.
exports.moveObjectToProjectSecondGen = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')

        const { sourceProjectId, targetProjectId, objectType, objectId } = request.data || {}
        const { getProjectMoveCollectionType, normalizeProjectMoveType } = require('./shared/projectMoveContract')
        const normalizedType = normalizeProjectMoveType(objectType)
        if (!sourceProjectId || !targetProjectId || !normalizedType || !objectId) {
            throw new HttpsError('invalid-argument', 'A supported object type, project ids and object id are required')
        }
        const database = admin.firestore()
        try {
            await Promise.all([
                assertObjectAccess(
                    database,
                    request.auth.uid,
                    sourceProjectId,
                    getProjectMoveCollectionType(normalizedType),
                    objectId
                ),
                assertProjectAccess(request.auth.uid, targetProjectId),
            ])
        } catch (error) {
            throw new HttpsError('permission-denied', error.message)
        }

        const { enqueueManualObjectProjectMove } = require('./Objects/manualObjectProjectMove')
        return enqueueManualObjectProjectMove({
            sourceProjectId,
            targetProjectId,
            objectType: normalizedType,
            objectId,
            actorId: request.auth.uid,
        })
    }
)

exports.markChatNotificationsReadSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')

        const projectId = typeof request.data?.projectId === 'string' ? request.data.projectId.trim() : ''
        const chatId = typeof request.data?.chatId === 'string' ? request.data.chatId.trim() : ''
        if (!projectId) throw new HttpsError('invalid-argument', 'Project id is required')
        await assertProjectAccess(request.auth.uid, projectId)

        const { markChatNotificationsRead } = require('./Chats/markChatNotificationsRead')
        return markChatNotificationsRead({
            db: admin.firestore(),
            FieldValue: admin.firestore.FieldValue,
            userId: request.auth.uid,
            projectId,
            chatId: chatId || null,
            followedOnly: !chatId && request.data?.followedOnly === true,
        })
    }
)

async function executeCreateBotQuickTopicRequest(request) {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')

    const { projectId, chatId, assistantId, quickDateId, titlePrefix, isAssistantEnabled, autoTitle } =
        request.data || {}
    await assertProjectAccess(request.auth.uid, projectId)

    const { BotQuickTopicError, createBotQuickTopic } = require('./Chats/createBotQuickTopic')
    try {
        return await createBotQuickTopic({
            db: admin.firestore(),
            actorId: request.auth.uid,
            projectId,
            chatId,
            assistantId,
            quickDateId,
            titlePrefix,
            isAssistantEnabled: isAssistantEnabled === true,
            autoTitle: autoTitle === true,
        })
    } catch (error) {
        if (error instanceof BotQuickTopicError) throw new HttpsError(error.code, error.message)
        throw error
    }
}

exports.createBotQuickTopicSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => executeCreateBotQuickTopicRequest(request)
)

async function executeGetAnnaConversationRequest(request) {
    if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous')
        throw new HttpsError('unauthenticated', 'Sign in to talk with Anna.')
    const {
        ensureAnnaConversation,
        listAnnaConversations,
        resolveDefaultAssistantId,
    } = require('./Assistant/dailyAssistantThread')
    try {
        if (request.data?.historyOnly === true || (request.data?.before && typeof request.data.before === 'object'))
            return await listAnnaConversations({
                db: admin.firestore(),
                userId: request.auth.uid,
                before: request.data.before || null,
                recentOnly: request.data.recentOnly === true,
            })
        const requestedProjectId = request.data?.projectId
        const reference = await ensureAnnaConversation({
            db: admin.firestore(),
            userId: request.auth.uid,
            // AT-2903: the project chosen in the chat's project switcher.
            projectId: typeof requestedProjectId === 'string' && requestedProjectId ? requestedProjectId : null,
            resolveAssistantId: (user, projectId) => resolveDefaultAssistantId(admin.firestore(), user, projectId),
        })
        // New clients display today's conversation before fetching history.
        // Keep the combined response for already-deployed clients.
        if (request.data?.includeHistory === false) return reference
        return {
            ...reference,
            ...(await listAnnaConversations({ db: admin.firestore(), userId: request.auth.uid })),
        }
    } catch (error) {
        if (
            ['unauthenticated', 'not-found', 'failed-precondition', 'permission-denied', 'invalid-argument'].includes(
                error.code
            )
        )
            throw new HttpsError(error.code, error.message)
        throw error
    }
}

exports.getAnnaConversationSecondGen = onCall(
    { timeoutSeconds: 60, memory: '256MiB', region: 'europe-west1', cors: true },
    async request => executeGetAnnaConversationRequest(request)
)

exports.awardXpSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')
        const { projectId, userId, xpEarned, increaseProjectQuota } = request.data || {}
        const { awardUserXp, validateXpAward } = require('./Users/userXpService')
        try {
            validateXpAward({ projectId, userId, xpEarned, increaseProjectQuota })
        } catch (error) {
            throw new HttpsError('invalid-argument', error.message)
        }

        await assertProjectAccess(request.auth.uid, projectId)
        try {
            return await awardUserXp({
                db: admin.firestore(),
                // The modular statics (CLAUDE.md): the Functions emulator replaces admin.firestore and
                // drops its static FieldValue, which failed every XP award locally.
                FieldValue: require('firebase-admin/firestore').FieldValue,
                projectId,
                userId,
                xpEarned,
                increaseProjectQuota,
            })
        } catch (error) {
            if (error.message === 'XP recipient is not a project member') {
                throw new HttpsError('permission-denied', error.message)
            }
            if (error.message === 'Project not found' || error.message === 'User not found') {
                throw new HttpsError('not-found', error.message)
            }
            throw error
        }
    }
)

async function executeGetTypesenseScopedSearchCredentialsRequest(request) {
    if (!request.auth) throw new HttpsError('permission-denied', 'User must be authenticated')

    const {
        TypesenseSearchCredentialsError,
        createTypesenseScopedSearchCredentials,
    } = require('./Typesense/scopedSearchCredentials')

    try {
        return await createTypesenseScopedSearchCredentials({
            db: admin.firestore(),
            userId: request.auth.uid,
            isAnonymous: request.auth.token?.firebase?.sign_in_provider === 'anonymous',
        })
    } catch (error) {
        if (error instanceof TypesenseSearchCredentialsError) {
            throw new HttpsError(error.code, error.message)
        }
        throw error
    }
}

exports.getTypesenseScopedSearchCredentialsSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => executeGetTypesenseScopedSearchCredentialsRequest(request)
)

// Access check for account-level connection ids (email_… / calendar_…): the connection
// must belong to the caller. Returns { userData, connection }.
async function assertConnectionAccess(userId, connectionId) {
    const userDoc = await admin.firestore().doc(`users/${userId}`).get()
    if (!userDoc.exists) {
        throw new HttpsError('permission-denied', 'User not found')
    }

    const userData = userDoc.data() || {}
    const { getConnection } = require('./Integrations/providerConnections')
    const service = String(connectionId || '').startsWith('calendar_') ? 'calendar' : 'email'
    const connection = getConnection(userData, service, connectionId)
    if (!connection) {
        throw new HttpsError('permission-denied', 'No access to this connection')
    }

    return { userData, connection }
}

// Many callables accept either a legacy projectId or an account-level connectionId.
// Resolves the working key, runs the matching access check, and returns everything.
async function assertEmailLineAccess(userId, data = {}) {
    const connectionId = typeof data.connectionId === 'string' && data.connectionId.trim() ? data.connectionId : null
    const projectId = typeof data.projectId === 'string' && data.projectId.trim() ? data.projectId : null
    if (!connectionId && !projectId) {
        throw new HttpsError('invalid-argument', 'projectId or connectionId is required')
    }
    if (connectionId) {
        const { userData, connection } = await assertConnectionAccess(userId, connectionId)
        return { key: connectionId, userData, connection }
    }
    const userData = await assertProjectAccess(userId, projectId)
    return { key: projectId, userData, connection: null }
}

async function assertAdministrator(userId) {
    const administratorRoleDoc = await admin
        .firestore()
        .doc('roles/administrator')
        .get()
        .catch(() => null)

    const isAdministrator = administratorRoleDoc?.exists && administratorRoleDoc.data()?.userId === userId

    if (!isAdministrator) {
        throw new HttpsError('permission-denied', 'Administrator access required')
    }

    return true
}

function assertPremiumFeatureAccess(userData, featureName = 'This feature') {
    if (userData?.premium?.status !== PLAN_STATUS_PREMIUM) {
        throw new HttpsError('permission-denied', `${featureName} is available for premium users only`)
    }
}

// Read access to an assistant, or with { forWrite: true } the right to change it: a global catalog
// assistant may only be changed by the administrator (security audit 2026-11).
async function assertAssistantProjectAccess(userId, projectId, assistantId, options) {
    const { assertAssistantProjectAccess: assertAccess } = require('./Assistant/assistantProjectAccess')
    return assertAccess(admin.firestore(), userId, projectId, assistantId, options)
}

// MCP SERVER (defer ESM-only deps to runtime)

exports.mcpServer = onRequest(
    {
        timeoutSeconds: 300,
        memory: '1GiB',
        region: 'europe-west1',
        cors: {
            origin: true, // Allow all origins for debugging
            methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'],
            allowedHeaders: ['*'],
            credentials: false, // Must be false when allowing all origins
        },
    },
    async (req, res) => {
        // Reuse a singleton MCP server instance so SSE connections persist across invocations
        if (!global.__ALldoneMcpServer) {
            const imported = await import('./MCP/mcpServerSimple.js')
            const AlldoneSimpleMCPServer = imported.AlldoneSimpleMCPServer || imported.default?.AlldoneSimpleMCPServer
            if (!AlldoneSimpleMCPServer) {
                console.error('Failed to load AlldoneSimpleMCPServer export from mcpServerSimple.js')
                res.status(500).json({ error: 'Server initialization error from mcpServerSimple.js' })
                return
            }
            global.__ALldoneMcpServer = new AlldoneSimpleMCPServer()
        }
        await global.__ALldoneMcpServer.handleRequest(req, res)
    }
)

// Root-level OAuth metadata endpoints for MCP Inspector
// This function handles requests to https://domain/.well-known/oauth-*
exports.wellKnownOAuth = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['GET', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: false,
        },
    },
    async (req, res) => {
        console.log('Root OAuth metadata request:', req.path, req.url)

        const baseUrl = getBaseUrl()

        // Handle authorization server metadata
        if (req.path === '/.well-known/oauth-authorization-server' || req.url?.includes('oauth-authorization-server')) {
            res.json({
                issuer: baseUrl,
                authorization_endpoint: `${baseUrl}/authorize`,
                token_endpoint: `${baseUrl}/token`,
                registration_endpoint: `${baseUrl}/register`,
                scopes_supported: ['read', 'write', 'mcp:tools'],
                response_types_supported: ['code'],
                grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],
                subject_types_supported: ['public'],
                id_token_signing_alg_values_supported: ['RS256'],
                code_challenge_methods_supported: ['S256'],
                // MCP-specific guidance
                'x-mcp-recommended-flow': 'client_credentials',
                'x-mcp-auth-instructions': 'For MCP clients: Use client_credentials grant with api_key parameter',
            })
            return
        }

        // Handle protected resource metadata
        if (req.path === '/.well-known/oauth-protected-resource' || req.url?.includes('oauth-protected-resource')) {
            res.json({
                resource: baseUrl,
                authorization_servers: [baseUrl],
                scopes_supported: ['read', 'write', 'mcp:tools'],
                bearer_methods_supported: ['header'],
                resource_documentation: 'https://modelcontextprotocol.io',
            })
            return
        }

        res.status(404).json({ error: 'OAuth metadata endpoint not found' })
    }
)

// WORKAROUND: Root-level OAuth metadata for MCP Inspector bug
// See: https://github.com/modelcontextprotocol/typescript-sdk/issues/545
// The MCP Inspector incorrectly drops base paths when constructing OAuth metadata URLs
exports.oauthAuthorizationServer = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['GET', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: false,
        },
    },
    async (req, res) => {
        console.log('Root-level OAuth authorization server metadata request')

        const baseUrl = getBaseUrl()

        res.json({
            issuer: baseUrl,
            authorization_endpoint: `${baseUrl}/authorize`,
            token_endpoint: `${baseUrl}/token`,
            registration_endpoint: `${baseUrl}/register`,
            scopes_supported: ['read', 'write', 'mcp:tools'],
            response_types_supported: ['code'],
            grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],
            subject_types_supported: ['public'],
            id_token_signing_alg_values_supported: ['RS256'],
            code_challenge_methods_supported: ['S256'],
            // MCP-specific guidance
            'x-mcp-recommended-flow': 'client_credentials',
            'x-mcp-auth-instructions': 'For MCP clients: Use client_credentials grant with api_key parameter',
        })
    }
)

exports.oauthProtectedResource = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['GET', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: false,
        },
    },
    async (req, res) => {
        console.log('Root-level OAuth protected resource metadata request')

        const baseUrl = getBaseUrl()

        res.json({
            resource: `${baseUrl}/mcpServer`,
            authorization_servers: [`${baseUrl}/mcpServer`],
            scopes_supported: ['read', 'write', 'mcp:tools'],
            bearer_methods_supported: ['header'],
            resource_documentation: 'https://modelcontextprotocol.io',
        })
    }
)

// Out-of-scope bounce used by the app's "Open view in new window" button so an installed
// desktop PWA can hand the destination to a normal browser tab (AT-2345). It only 302s to an
// allowlisted Alldone URL — see functions/WebApp/openInBrowserTab.js for why it must live on
// a different origin than the hosting domain.
exports.openInBrowserTab = onRequest(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['GET', 'HEAD', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: false,
        },
    },
    (req, res) => {
        const { handleOpenInBrowserTab } = require('./WebApp/openInBrowserTab')
        handleOpenInBrowserTab(req, res)
    }
)

// Server-to-server: alldone-notes-collab-server asks whether a connection's Firebase user may read
// and write a note's Yjs room (security audit 2026-11). Guarded by NOTES_COLLAB_ACCESS_SECRET; see
// functions/Notes/notesCollabAccess.js.
let notesCollabAccessSecret
exports.notesCollabAccess = onRequest(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { createNotesCollabAccessHandler } = require('./Notes/notesCollabAccess')
        if (notesCollabAccessSecret === undefined) {
            const { getEnvFunctions } = require('./envFunctionsHelper')
            notesCollabAccessSecret = getEnvFunctions().NOTES_COLLAB_ACCESS_SECRET || ''
        }
        const handler = createNotesCollabAccessHandler({
            db: admin.firestore(),
            auth: admin.auth(),
            getSecret: () => notesCollabAccessSecret,
        })
        try {
            await handler(req, res)
        } catch (error) {
            console.error('[notesCollabAccess] failed', error?.message)
            if (!res.headersSent) res.status(503).json({ error: 'unavailable' })
        }
    }
)

// Serves artifact files on this function's own origin and on artifacts.alldone.app (public links),
// never the app's: an HTML artifact is code, and on my.alldone.app it would run with the viewer's
// session. The only Hosting rewrite to it is the separate artifacts site (hosting/artifacts/);
// never add one to the app's own site. See functions/Artifacts/serveArtifact.js.
exports.serveArtifact = onRequest(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleServeArtifactRequest } = require('./Artifacts/serveArtifact')
        await handleServeArtifactRequest(req, res)
    }
)

// Root-level OAuth endpoints that Claude Code expects
// These proxy/redirect to the actual MCP server endpoints

exports.authorize = onRequest(
    {
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['GET', 'POST', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: false,
        },
    },
    async (req, res) => {
        console.log('Root-level /authorize request - proxying to MCP server')
        console.log('Query params:', req.query)
        console.log('Headers:', req.headers)

        // Forward to the actual MCP server authorize endpoint
        const mcpServerUrl = `${getBaseUrl()}/mcpServer`

        // Build the target URL with all query parameters
        const targetUrl = new URL(`${mcpServerUrl}/authorize`)
        Object.entries(req.query).forEach(([key, value]) => {
            targetUrl.searchParams.set(key, value)
        })

        try {
            // Forward the request to the MCP server
            const response = await fetch(targetUrl.toString(), {
                method: req.method,
                headers: {
                    Accept: req.headers['accept'] || 'application/json',
                    'User-Agent': req.headers['user-agent'] || 'claude-oauth-proxy',
                    'Content-Type': req.headers['content-type'] || 'application/json',
                },
            })

            // Copy the response
            const responseText = await response.text()

            // Set the same headers
            res.status(response.status)
            response.headers.forEach((value, key) => {
                if (key !== 'content-encoding' && key !== 'transfer-encoding') {
                    res.set(key, value)
                }
            })

            // Send the response
            res.send(responseText)
        } catch (error) {
            console.error('Error proxying to MCP server authorize:', error)
            res.status(500).json({
                error: 'proxy_error',
                error_description: 'Failed to proxy request to MCP server',
                target_url: targetUrl.toString(),
            })
        }
    }
)

exports.token = onRequest(
    {
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['POST', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: false,
        },
    },
    async (req, res) => {
        console.log('Root-level /token request - proxying to MCP server')
        console.log('Body:', req.body)
        console.log('Headers:', req.headers)

        // Forward to the actual MCP server token endpoint
        const mcpServerUrl = `${getBaseUrl()}/mcpServer`

        try {
            const requestInit = {
                method: 'POST',
                headers: {
                    Accept: req.headers['accept'] || 'application/json',
                    'User-Agent': req.headers['user-agent'] || 'claude-oauth-proxy',
                    'Content-Type': req.headers['content-type'] || 'application/x-www-form-urlencoded',
                },
            }

            // Handle different content types
            if (req.headers['content-type']?.includes('application/json')) {
                requestInit.body = JSON.stringify(req.body)
            } else {
                // Convert body to URL-encoded format
                const params = new URLSearchParams()
                Object.entries(req.body || {}).forEach(([key, value]) => {
                    params.append(key, value)
                })
                requestInit.body = params.toString()
            }

            const response = await fetch(`${mcpServerUrl}/token`, requestInit)
            const responseText = await response.text()

            // Copy the response
            res.status(response.status)
            response.headers.forEach((value, key) => {
                if (key !== 'content-encoding' && key !== 'transfer-encoding') {
                    res.set(key, value)
                }
            })

            res.send(responseText)
        } catch (error) {
            console.error('Error proxying to MCP server token:', error)
            res.status(500).json({
                error: 'proxy_error',
                error_description: 'Failed to proxy request to MCP server',
            })
        }
    }
)

exports.register = onRequest(
    {
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['POST', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: false,
        },
    },
    async (req, res) => {
        console.log('Root-level /register request - proxying to MCP server')
        console.log('Body:', req.body)

        // Forward to the actual MCP server register endpoint
        const mcpServerUrl = `${getBaseUrl()}/mcpServer`

        try {
            const response = await fetch(`${mcpServerUrl}/register`, {
                method: 'POST',
                headers: {
                    Accept: req.headers['accept'] || 'application/json',
                    'User-Agent': req.headers['user-agent'] || 'claude-oauth-proxy',
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(req.body),
            })

            const responseText = await response.text()

            // Copy the response
            res.status(response.status)
            response.headers.forEach((value, key) => {
                if (key !== 'content-encoding' && key !== 'transfer-encoding') {
                    res.set(key, value)
                }
            })

            res.send(responseText)
        } catch (error) {
            console.error('Error proxying to MCP server register:', error)
            res.status(500).json({
                error: 'proxy_error',
                error_description: 'Failed to proxy request to MCP server',
            })
        }
    }
)

//PAYMENT AND PREMIUM

exports.updateCreditCardNumberSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (auth) {
            // The payer is always the caller (security audit 2026-11; Payment/subscriptionAccess.js).
            const { requireOwnPayer } = require('./Payment/subscriptionAccess')
            const userPayingId = requireOwnPayer(request)
            const { updateCreditCardNumber } = require('./Payment/SubscriptionsActions')
            return await updateCreditCardNumber(userPayingId, data?.urlOrigin)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.createCompanySubscriptionSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (auth) {
            const { resolveCompanySubscription } = require('./Payment/subscriptionAccess')
            const { createCompanySubscription } = require('./Payment/SubscriptionsActions')
            const { customerId, userId, userName, userEmail, selectedUserIds, companyData, paymentMethod, urlOrigin } =
                await resolveCompanySubscription(admin.firestore(), request)

            return await createCompanySubscription(
                customerId,
                userId,
                userName,
                userEmail,
                selectedUserIds,
                companyData,
                paymentMethod,
                urlOrigin
            )
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.removeUserFromSubscriptionSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { resolveSeatRemoval } = require('./Payment/subscriptionAccess')
            const { userPayingId, userId } = await resolveSeatRemoval(admin.firestore(), request)
            const { removePaidUsersFromSubscription } = require('./Payment/SubscriptionsActions')
            return await removePaidUsersFromSubscription(userPayingId, [userId])
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.addedPaidUsersToSubscriptionSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { resolvePaidSeatsToAdd } = require('./Payment/subscriptionAccess')
            const { userPayingId, paidAddedUserIds } = await resolvePaidSeatsToAdd(admin.firestore(), request)
            const { addedPaidUsersToSubscription } = require('./Payment/SubscriptionsActions')
            return await addedPaidUsersToSubscription(userPayingId, paidAddedUserIds)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.addedPaidUsersWhenActivateSubscriptionSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { resolvePaidSeatsToAdd } = require('./Payment/subscriptionAccess')
            const { userPayingId, paidAddedUserIds } = await resolvePaidSeatsToAdd(admin.firestore(), request)
            const { addedPaidUsersWhenActivateSubscription } = require('./Payment/SubscriptionsActions')
            return await addedPaidUsersWhenActivateSubscription(userPayingId, paidAddedUserIds)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.removePaidUsersFromSubscriptionSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { resolveSeatsToRemove } = require('./Payment/subscriptionAccess')
            const { userPayingId, removedUserIds } = await resolveSeatsToRemove(admin.firestore(), request)
            const { removePaidUsersFromSubscription } = require('./Payment/SubscriptionsActions')
            return await removePaidUsersFromSubscription(userPayingId, removedUserIds)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.addedUsersToSubscriptionSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { resolveNewSeats } = require('./Payment/subscriptionAccess')
            const { userPayingId, newAddedUserIds, newSelectedUserIds, urlOrigin } = resolveNewSeats(request)
            const { addedUsersToSubscription } = require('./Payment/SubscriptionsActions')
            return await addedUsersToSubscription(userPayingId, newAddedUserIds, urlOrigin, newSelectedUserIds)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.addedUsersWhenActivateSubscriptionSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { resolveNewSeats } = require('./Payment/subscriptionAccess')
            const { userPayingId, newAddedUserIds, newSelectedUserIds, urlOrigin } = resolveNewSeats(request)
            const { addedUsersWhenActivateSubscription } = require('./Payment/SubscriptionsActions')
            return await addedUsersWhenActivateSubscription(
                userPayingId,
                newAddedUserIds,
                urlOrigin,
                newSelectedUserIds
            )
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.cancelSubscriptionSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { requireOwnPayer } = require('./Payment/subscriptionAccess')
            const userPayingId = requireOwnPayer(request)
            const { cancelSubscription } = require('./Payment/CancelSubscriptions')
            await cancelSubscription(userPayingId)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.webhookSecondGen = onRequest(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { processPaymentStatus } = require('./Payment/WebhookHandlers')
        const { id } = req.body
        await processPaymentStatus(id, res)
    }
)

// STRIPE PREMIUM FUNCTIONS

exports.checkUserPremiumStatus = onCall(
    {
        timeoutSeconds: 30,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { checkUserPremiumStatus } = require('./Premium/stripePremiumChecker')
            // Create v1-compatible context object
            const context = { auth }
            return await checkUserPremiumStatus(data, context)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.createStripePortalSession = onCall(
    {
        timeoutSeconds: 30,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { createStripePortalSession } = require('./Premium/stripePremiumChecker')
            // Create v1-compatible context object
            const context = { auth }
            return await createStripePortalSession(data, context)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.addContactToBrevoMarketingList = onCall(
    {
        timeoutSeconds: 30,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (auth) {
            const {
                addContactToMarketingList,
                resolveMarketingSubscriptionRequest,
            } = require('./Brevo/addContactToMarketingList')
            // Security audit 2026-11: only the caller's own verified address is subscribed
            // (data.email is ignored), and Brevo's response is not handed back.
            await addContactToMarketingList(resolveMarketingSubscriptionRequest(request))
            return { success: true }
        } else {
            throw new HttpsError('permission-denied', 'Authentication required')
        }
    }
)

exports.ipRegistryLookup = onCall(
    {
        timeoutSeconds: 30,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (auth) {
            // `request.data` is ignored on purpose: only the caller's own address is looked up (NV-24).
            const { ipRegistryLookup } = require('./IpRegistry/ipRegistryLookup')
            return await ipRegistryLookup({ userId: auth.uid, rawRequest: request.rawRequest })
        } else {
            throw new HttpsError('permission-denied', 'Authentication required')
        }
    }
)

exports.connectGitlabRepo = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { connectGitlabRepo } = require('./Gitlab/gitlabConnect')
        return await connectGitlabRepo({
            userId: auth.uid,
            projectId: data && data.projectId,
            token: data && data.token,
            repoUrl: data && data.repoUrl,
            baseBranch: data && data.baseBranch,
        })
    }
)

exports.importAssistantSkillsFromRepo = onCall(
    {
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { importAssistantSkillsFromRepo } = require('./Assistant/assistantSkillsImport')
        try {
            return await importAssistantSkillsFromRepo({
                userId: auth.uid,
                projectId: data && data.projectId,
                repoUrl: data && data.repoUrl,
                ref: data && data.ref,
                jobId: data && data.jobId,
            })
        } catch (error) {
            if (error.code === 'permission-denied') throw new HttpsError('permission-denied', error.message)
            throw new HttpsError('invalid-argument', error.message)
        }
    }
)

// One bundled file per call: a skill bundle can reach 20 MB in total, which is
// well past the 10 MB callable request limit once base64-encoded, so the client
// streams the files one at a time.
exports.uploadAssistantSkillFile = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { uploadAssistantSkillFile } = require('./Assistant/assistantSkillUpload')
        try {
            return await uploadAssistantSkillFile({
                userId: auth.uid,
                projectId: data && data.projectId,
                skillId: data && data.skillId,
                version: data && data.version,
                relativePath: data && data.relativePath,
                contentBase64: data && data.contentBase64,
            })
        } catch (error) {
            if (error.code === 'permission-denied') throw new HttpsError('permission-denied', error.message)
            throw new HttpsError('invalid-argument', error.message)
        }
    }
)

exports.disconnectGitlabRepo = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { disconnectGitlabRepo } = require('./Gitlab/gitlabConnect')
        return await disconnectGitlabRepo({
            userId: auth.uid,
            projectId: data && data.projectId,
            clearProjectRepo: !!(data && data.clearProjectRepo),
        })
    }
)

exports.connectGithubRepo = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { connectGithubRepo } = require('./Github/githubConnect')
        return await connectGithubRepo({
            userId: auth.uid,
            projectId: data && data.projectId,
            token: data && data.token,
            repoUrl: data && data.repoUrl,
            baseBranch: data && data.baseBranch,
        })
    }
)

exports.disconnectGithubRepo = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { disconnectGithubRepo } = require('./Github/githubConnect')
        return await disconnectGithubRepo({
            userId: auth.uid,
            projectId: data && data.projectId,
            clearProjectRepo: !!(data && data.clearProjectRepo),
        })
    }
)

// Refresh a VM-created GitLab MR / GitHub PR status. Provider credentials stay in
// Cloud Functions; clients only receive the normalized status cached on the task.
exports.refreshTaskMergeStatus = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const projectId = data && data.projectId
        const taskId = data && data.taskId
        if (!projectId || !taskId) throw new HttpsError('invalid-argument', 'projectId and taskId are required')
        try {
            await assertObjectAccess(admin.firestore(), auth.uid, projectId, 'tasks', taskId)
        } catch (error) {
            throw new HttpsError('permission-denied', error.message)
        }
        const { refreshTaskMergeStatus } = require('./Repositories/mergeStatus')
        return refreshTaskMergeStatus({
            userId: auth.uid,
            projectId,
            taskId,
            force: !!(data && data.force),
        })
    }
)

// On-demand rebuild of a project's golden VM snapshot (repo + node_modules pre-baked).
exports.rebuildProjectVmGolden = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { rebuildProjectVmGolden } = require('./Assistant/vmGoldenRebuild')
        return await rebuildProjectVmGolden({
            userId: auth.uid,
            projectId: data && data.projectId,
        })
    }
)

// Project wiki settings (on/off, instructions, model, monthly Gold cap). The tree is server-written
// only, so this is the one way a client changes it. See KnowledgeBase/knowledgeBaseModel.js.
exports.setKnowledgeBaseSettings = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setKnowledgeBaseSettings } = require('./KnowledgeBase/knowledgeBaseSettings')
        return await setKnowledgeBaseSettings({
            userId: auth.uid,
            projectId: data && data.projectId,
            settings: data && data.settings,
        })
    }
)

exports.requestKnowledgeBaseRefresh = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { requestKnowledgeBaseRefresh } = require('./KnowledgeBase/knowledgeBaseSettings')
        return await requestKnowledgeBaseRefresh({
            userId: auth.uid,
            projectId: data && data.projectId,
        })
    }
)

// "Not relevant" on one entry of the wiki's news page (AT-3126, KnowledgeBase/knowledgeNewsScreening.js).
// Any project member may do it; the entry leaves the page and steers the next assessments.
exports.dismissKnowledgeNewsItem = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { dismissKnowledgeNewsItem } = require('./KnowledgeBase/knowledgeNewsScreening')
        return await dismissKnowledgeNewsItem({
            db: admin.firestore(),
            userId: auth.uid,
            projectId: data && data.projectId,
            itemId: data && data.itemId,
        })
    }
)

// Assistant profile (AT-3072): the private profile every assistant of the user reads, kept up to
// date every night. The tree is server-written only; these act on the caller's own profile. See
// AssistantProfile/assistantProfileModel.js.
exports.setAssistantProfileSettings = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setAssistantProfileSettings } = require('./AssistantProfile/assistantProfileSettings')
        return await setAssistantProfileSettings({ userId: auth.uid, settings: data && data.settings })
    }
)

exports.requestAssistantProfileRefresh = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { requestAssistantProfileRefresh } = require('./AssistantProfile/assistantProfileSettings')
        return await requestAssistantProfileRefresh({ userId: request.auth.uid })
    }
)

exports.restoreAssistantProfileRevision = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { restoreAssistantProfileRevision } = require('./AssistantProfile/assistantProfileSettings')
        return await restoreAssistantProfileRevision({ userId: auth.uid, revision: data && data.revision })
    }
)

// Every version of an artifact, and every byte of it, is written here and never by a client. The
// files arrive base64-encoded in the request, which is why an upload is capped at 20 MB.
exports.commitArtifactVersion = onCall(
    {
        timeoutSeconds: 300,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { commitArtifactVersion } = require('./Artifacts/artifactStore')
        return await commitArtifactVersion({
            userId: auth.uid,
            projectId: data && data.projectId,
            artifactId: (data && data.artifactId) || null,
            files: data && data.files,
            title: data && data.title,
            description: data && data.description,
            isPrivate: !!(data && data.isPrivate),
            changeSummary: data && data.changeSummary,
        })
    }
)

// "Save as artifact" on a chat or note attachment: the server copies the file it already stores,
// after checking that the URL is an attachment of this app carrying the file's own download token.
exports.saveAttachmentAsArtifact = onCall(
    {
        timeoutSeconds: 300,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { saveAttachmentAsArtifact } = require('./Artifacts/attachmentPromotion')
        return await saveAttachmentAsArtifact({
            userId: auth.uid,
            projectId: data && data.projectId,
            url: data && data.url,
            fileName: data && data.fileName,
        })
    }
)

// The uploaded files the Artifacts tab lists, found on the server instead of by browser listeners
// on whole collections (AT-2860). See Artifacts/linkedUploadsIndex.js.
exports.getProjectLinkedUploads = onCall(
    {
        timeoutSeconds: 120,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { getProjectLinkedUploads } = require('./Artifacts/linkedUploadsIndex')
        return await getProjectLinkedUploads({ userId: auth.uid, projectId: data && data.projectId })
    }
)

exports.restoreArtifactVersion = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { restoreArtifactVersion } = require('./Artifacts/artifactStore')
        return await restoreArtifactVersion({
            userId: auth.uid,
            projectId: data && data.projectId,
            artifactId: data && data.artifactId,
            versionId: data && data.versionId,
        })
    }
)

// "Live project data" on or off for a web artifact; only its owner may (artifactDataBridge.js).
exports.setArtifactDataAccess = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setArtifactDataAccess } = require('./Artifacts/artifactStore')
        return await setArtifactDataAccess({
            userId: auth.uid,
            projectId: data && data.projectId,
            artifactId: data && data.artifactId,
            enabled: data && data.enabled,
        })
    }
)

// The public link on, off, or changed ("enable" | "disable" | "change"); any member who can read
// the artifact may.
exports.setArtifactPublicLink = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setArtifactPublicLink } = require('./Artifacts/artifactStore')
        return await setArtifactPublicLink({
            userId: auth.uid,
            projectId: data && data.projectId,
            artifactId: data && data.artifactId,
            action: data && data.action,
        })
    }
)

// The old "Reset link": a new internal serve secret. No longer offered by the app; kept for
// clients that still show the button.
exports.resetArtifactLink = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { resetArtifactLink } = require('./Artifacts/artifactStore')
        return await resetArtifactLink({
            userId: auth.uid,
            projectId: data && data.projectId,
            artifactId: data && data.artifactId,
        })
    }
)

// Undo of a wiki correction from the page history. The assistant's undo_knowledge_correction tool
// runs the same function; see KnowledgeBase/knowledgeBaseAssistant.js.
// NV-17: a heartbeat runs as a member only after that member confirmed the assistant's current
// heartbeat configuration (Assistant/heartbeatOptIn.js).
exports.assistantHeartbeatOptIn = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { handleHeartbeatOptInRequest } = require('./Assistant/heartbeatOptIn')
        const { FieldValue } = require('firebase-admin/firestore')
        const result = await handleHeartbeatOptInRequest({
            db: admin.firestore(),
            userId: auth.uid,
            data,
            fieldValue: FieldValue,
        })
        if (!result.success) throw new HttpsError('failed-precondition', result.error)
        return result
    }
)

exports.undoKnowledgeCorrection = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { undoKnowledgeCorrection } = require('./KnowledgeBase/knowledgeBaseAssistant')
        const result = await undoKnowledgeCorrection({
            db: admin.firestore(),
            projectId: data && data.projectId,
            userId: auth.uid,
            correctionId: data && data.correctionId,
        })
        if (!result.success) throw new HttpsError('failed-precondition', result.error)
        return result
    }
)

exports.connectGcpProject = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { connectGcpProject } = require('./Gcp/gcpConnect')
        return await connectGcpProject({
            userId: auth.uid,
            projectId: data && data.projectId,
            serviceAccountKey: data && data.serviceAccountKey,
            gcpProjectId: data && data.gcpProjectId,
        })
    }
)

exports.disconnectGcpProject = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { disconnectGcpProject } = require('./Gcp/gcpConnect')
        return await disconnectGcpProject({
            userId: auth.uid,
            projectId: data && data.projectId,
        })
    }
)

exports.getVmSubscriptionStatus = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { getVmSubscriptionStatus } = require('./Assistant/vmSubscriptionAuth')
        return await getVmSubscriptionStatus({ userId: auth.uid })
    }
)

// Rage mode (components/RageMode): the player's owned weapons, highscore and raid progress, and
// the Gold weapon shop. The profile lives in a server-only collection; see functions/RageMode/rageModeProfile.js.
exports.getRageModeProfile = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { getRageModeProfile } = require('./RageMode/rageModeProfile')
        return await getRageModeProfile({ userId: auth.uid })
    }
)

exports.purchaseRageModeItem = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { purchaseRageModeItem } = require('./RageMode/rageModeProfile')
        return await purchaseRageModeItem({ userId: auth.uid, itemId: data && data.itemId })
    }
)

exports.submitRageModeScore = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { submitRageModeScore } = require('./RageMode/rageModeProfile')
        return await submitRageModeScore({
            userId: auth.uid,
            score: data && data.score,
            final: !(data && data.final === false),
        })
    }
)

// The global leaderboard (functions/RageMode/rageModeLeaderboard.js): the top five and the caller's
// rank, and the name the caller wants to appear under.
exports.getRageModeLeaderboard = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { getRageModeLeaderboard } = require('./RageMode/rageModeLeaderboard')
        return await getRageModeLeaderboard({ userId: auth.uid })
    }
)

exports.setRageModeName = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setRageModeName } = require('./RageMode/rageModeLeaderboard')
        return await setRageModeName({ userId: auth.uid, name: data && data.name })
    }
)

exports.saveRageModeProgress = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { saveRageModeProgress } = require('./RageMode/rageModeProfile')
        return await saveRageModeProgress({ userId: auth.uid, checkpoint: data ? data.checkpoint : undefined })
    }
)

exports.getVmAgentSettings = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { getVmAgentSettings } = require('./Assistant/vmAgentSettings')
        return await getVmAgentSettings({ userId: auth.uid })
    }
)

exports.setDefaultVmAgent = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setDefaultVmAgent } = require('./Assistant/vmAgentSettings')
        return await setDefaultVmAgent({ userId: auth.uid, agent: data && data.agent })
    }
)

// --- Browser tool approvals -------------------------------------------------------------------
// A sensitive browser action (login, upload, booking, payment, submit/publish, delete) is refused
// until the person who started the run answers here. `respondToBrowserApproval` is the ONLY way a
// grant is created — nothing on the model's side of the wire can produce one — and the ownership
// check lives in `respondToBrowserApproval` itself so the callable cannot forget it.
exports.listBrowserApprovalRequestsSecondGen = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { listPendingBrowserApprovals } = require('./Assistant/browser/browserApprovals')
        const admin = require('firebase-admin')
        const approvals = await listPendingBrowserApprovals(admin.firestore(), {
            userId: auth.uid,
            projectId: (data && data.projectId) || null,
        })
        return { approvals }
    }
)

exports.respondToBrowserApprovalSecondGen = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { respondToBrowserApproval } = require('./Assistant/browser/browserApprovals')
        const admin = require('firebase-admin')
        try {
            return await respondToBrowserApproval(admin.firestore(), {
                approvalId: data && data.approvalId,
                userId: auth.uid,
                action: data && data.action,
                scope: data && data.scope,
            })
        } catch (error) {
            throw new HttpsError('failed-precondition', error.message)
        }
    }
)

// A press on a chat card (AT-3209): the request names only where it pressed; the action, its
// arguments and its host wording come from the stored card (functions/Assistant/chatUi/).
exports.chatUiActionSecondGen = onCall(
    { timeoutSeconds: 120, memory: '512MiB', region: 'europe-west1', cors: true },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication required')
        const { runChatCardAction } = require('./Assistant/chatUi/chatUiActionCallable')
        const { ChatCardActionError } = require('./Assistant/chatUi/chatUiActions')
        try {
            return await runChatCardAction({ db: admin.firestore(), uid: request.auth.uid, data: request.data })
        } catch (error) {
            // `details.reason` is what the app shows, in the presser's language (chatUiErrors.js).
            if (error instanceof ChatCardActionError) {
                throw new HttpsError(
                    error.code,
                    error.message,
                    error.reason ? { reason: error.reason, vars: error.vars || {} } : undefined
                )
            }
            console.error('[chat ui] card press failed', { error: error?.message })
            throw new HttpsError('internal', 'The card could not be answered. Try again.', { reason: 'internal' })
        }
    }
)

exports.listActiveVmJobsSecondGen = onCall(
    { timeoutSeconds: 30, memory: '256MiB', region: 'europe-west1', cors: true },
    async request => {
        if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous')
            throw new HttpsError('unauthenticated', 'Sign in to view your VMs.')
        const { listActiveVmJobs } = require('./Assistant/vmWorkspace')
        return listActiveVmJobs({
            db: admin.firestore(),
            userId: request.auth.uid,
            selectedRunId: request.data?.selectedRunId,
        })
    }
)

// The browser workspace forwards each human gesture to the IAM-private browser worker.
exports.annaBrowserWorkspaceSecondGen = onCall(
    { timeoutSeconds: 60, memory: '256MiB', region: 'europe-west1', cors: true },
    async request => {
        if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous')
            throw new HttpsError('unauthenticated', 'Sign in to view the browser.')
        const { browserWorkspace } = require('./Assistant/browser/browserWorkspace')
        const { getEnvFunctions } = require('./envFunctionsHelper')
        try {
            return await browserWorkspace({
                db: admin.firestore(),
                env: getEnvFunctions(),
                userId: request.auth.uid,
                runId: request.data?.runId,
                action: request.data?.action,
                input: request.data?.input || {},
            })
        } catch (error) {
            throw new HttpsError(
                ['permission-denied', 'invalid-argument', 'failed-precondition'].includes(error.code)
                    ? error.code
                    : 'internal',
                error.message || 'The browser is unavailable.',
                error.details
            )
        }
    }
)

exports.browserTakeoverSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const admin = require('firebase-admin')
        const { getEnvFunctions } = require('./envFunctionsHelper')
        const { executeBrowserTakeover, finishBrowserTakeover } = require('./Assistant/browser/browserTakeover')
        try {
            if (data && (data.action === 'finish' || data.action === 'cancel')) {
                return await finishBrowserTakeover(admin.firestore(), {
                    approvalId: data.approvalId,
                    userId: auth.uid,
                    cancelled: data.action === 'cancel',
                })
            }
            return await executeBrowserTakeover({
                db: admin.firestore(),
                env: getEnvFunctions(),
                approvalId: data && data.approvalId,
                userId: auth.uid,
                action: data && data.action,
                input: (data && data.input) || {},
            })
        } catch (error) {
            const code = ['not_owner', 'not_login'].includes(error.reason) ? 'permission-denied' : 'failed-precondition'
            throw new HttpsError(code, error.message)
        }
    }
)

exports.setDefaultVmAgentReasoningEffort = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setDefaultVmAgentReasoningEffort } = require('./Assistant/vmAgentSettings')
        return await setDefaultVmAgentReasoningEffort({ userId: auth.uid, effort: data && data.effort })
    }
)

exports.setDefaultVmApprovalPolicy = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setDefaultVmApprovalPolicy } = require('./Assistant/vmAgentSettings')
        return await setDefaultVmApprovalPolicy({ userId: auth.uid, policy: data && data.policy })
    }
)

// security audit 2026-11 (NV-20): the assistant's memory about a user is private and lives in the
// server-only `assistantMemories` collection. These two callables are the only way a browser sees
// or changes it: the owner reads and edits their own, other project members read it only when the
// owner chose to share it (read-only). See functions/Assistant/userMemoryHelper.js.
const runAssistantMemoryCallable = async work => {
    try {
        return await work()
    } catch (error) {
        const { AssistantMemoryAccessError } = require('./Assistant/userMemoryHelper')
        if (error instanceof AssistantMemoryAccessError) throw new HttpsError(error.code, error.message)
        throw error
    }
}

exports.getAssistantMemorySecondGen = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { getAssistantMemoryForViewer } = require('./Assistant/userMemoryHelper')
        return await runAssistantMemoryCallable(() =>
            getAssistantMemoryForViewer({
                projectId: data && data.projectId,
                userId: data && data.userId,
                viewerId: auth.uid,
            })
        )
    }
)

exports.updateAssistantMemorySecondGen = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { updateOwnAssistantMemory } = require('./Assistant/userMemoryHelper')
        return await runAssistantMemoryCallable(() =>
            updateOwnAssistantMemory({
                projectId: data && data.projectId,
                userId: auth.uid,
                content: data ? data.content : undefined,
                shareWithProjectMembers: data ? data.shareWithProjectMembers : undefined,
            })
        )
    }
)

// AT-2221: per-agent default model family. `family: null` clears the default.
exports.setDefaultVmAgentModel = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setDefaultVmAgentModel } = require('./Assistant/vmAgentSettings')
        return await setDefaultVmAgentModel({
            userId: auth.uid,
            agent: data && data.agent,
            family: data && data.family !== undefined ? data.family : null,
        })
    }
)

// Live model families for the Settings picker. Separate from getVmAgentSettings so the UI can
// refresh the list (forceRefresh) without re-reading the user's saved preferences.
exports.getVmAgentModelOptions = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { getAllModelCatalogs } = require('./Assistant/vmAgentModelCatalog')
        return await getAllModelCatalogs({ forceRefresh: !!(data && data.forceRefresh) })
    }
)

exports.connectVmSubscription = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { connectVmSubscription } = require('./Assistant/vmSubscriptionAuth')
        return await connectVmSubscription({
            userId: auth.uid,
            provider: data && data.provider,
            credential: data && data.credential,
        })
    }
)

exports.disconnectVmSubscription = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { disconnectVmSubscription } = require('./Assistant/vmSubscriptionAuth')
        return await disconnectVmSubscription({ userId: auth.uid, provider: data && data.provider })
    }
)

exports.saveVmApiKey = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { saveVmApiKey } = require('./Assistant/vmApiKeyAuth')
        return await saveVmApiKey({
            userId: auth.uid,
            provider: data && data.provider,
            apiKey: data && data.apiKey,
        })
    }
)

exports.testVmApiKey = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { testVmApiKey } = require('./Assistant/vmApiKeyAuth')
        return await testVmApiKey({ userId: auth.uid, provider: data && data.provider })
    }
)

exports.removeVmApiKey = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { removeVmApiKey } = require('./Assistant/vmApiKeyAuth')
        return await removeVmApiKey({ userId: auth.uid, provider: data && data.provider })
    }
)

exports.setVmCredentialMode = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { setVmCredentialMode } = require('./Assistant/vmApiKeyAuth')
        return await setVmCredentialMode({
            userId: auth.uid,
            provider: data && data.provider,
            mode: data && data.mode,
        })
    }
)

exports.connectAssistantMcpServer = onCall(
    {
        timeoutSeconds: 60,
        // MCP SDK loading runs on top of the shared index.js cold-start footprint,
        // which can exceed 256MiB before tools/list completes.
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { connectAssistantMcpServer } = require('./MCP/mcpAssistantConnect')
        return await connectAssistantMcpServer({
            userId: auth.uid,
            projectId: data && data.projectId,
            assistantId: data && data.assistantId,
            server: data && data.server,
            secret: data && data.secret,
        })
    }
)

exports.disconnectAssistantMcpServer = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { disconnectAssistantMcpServer } = require('./MCP/mcpAssistantConnect')
        return await disconnectAssistantMcpServer({
            userId: auth.uid,
            projectId: data && data.projectId,
            assistantId: data && data.assistantId,
            serverId: data && data.serverId,
        })
    }
)

exports.acceptAssistantTemplateConflictsSecondGen = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const projectId = data && data.projectId
        const assistantId = data && data.assistantId
        if (!projectId || !assistantId || !Array.isArray(data.resolvedFields)) {
            throw new HttpsError('invalid-argument', 'projectId, assistantId and resolvedFields are required')
        }
        await assertProjectAccess(auth.uid, projectId)
        const assistantDoc = await admin.firestore().doc(`assistants/${projectId}/items/${assistantId}`).get()
        if (!assistantDoc.exists || !assistantDoc.data().copiedFromTemplateAssistantId) {
            throw new HttpsError('failed-precondition', 'Assistant is not linked to a template')
        }
        const { acceptTemplateConflicts } = require('./Assistants/templateSync')
        return acceptTemplateConflicts({
            userId: auth.uid,
            projectId,
            assistantId,
            acceptedFields: data.acceptedFields,
            resolvedFields: data.resolvedFields,
        })
    }
)

exports.beginMcpOAuth = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { beginMcpOAuth } = require('./MCP/mcpClientOAuth')
        return await beginMcpOAuth({
            userId: auth.uid,
            serverUrl: data && data.serverUrl,
            browserNonceHash: data && data.browserNonceHash,
        })
    }
)

exports.completeMcpOAuth = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')
        const { completeMcpOAuth } = require('./MCP/mcpClientOAuth')
        return await completeMcpOAuth({ userId: auth.uid, state: data && data.state })
    }
)

// Public redirect target for the MCP OAuth authorization-code flow. Reached via a
// hosting rewrite (/mcpClientOAuthCallback). Exchanges the code, then renders a tiny
// page that notifies the opener window and closes itself.
exports.mcpClientOAuthCallback = onRequest(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async (req, res) => {
        const state = (req.query && req.query.state) || ''
        const code = (req.query && req.query.code) || ''
        const oauthError = (req.query && req.query.error) || ''
        const renderPage = (ok, message) => {
            // Request data is escaped for HTML and for the script; see Utils/oauthCallbackPage.js.
            const { sendOpenerMessagePage, escapeHtml, boundedMessage } = require('./Utils/oauthCallbackPage')
            sendOpenerMessagePage(
                res,
                { type: 'mcp_oauth_complete', state: boundedMessage(state), ok },
                {
                    bodyHtml:
                        `<p>${ok ? 'Authorization complete. You can close this window.' : 'Authorization failed.'}</p>` +
                        `<p style="color:#888">${escapeHtml(boundedMessage(message))}</p>`,
                    closeDelayMs: 800,
                }
            )
        }
        // NV-23: the browser-binding cookie has done its job either way.
        require('./Utils/oauthBrowserBinding').clearBindingCookie(res, '/mcpClientOAuthCallback')
        if (oauthError) return renderPage(false, oauthError)
        if (!state || !code) return renderPage(false, 'Missing code or state')
        try {
            const { exchangeMcpOAuthCode } = require('./MCP/mcpClientOAuth')
            await exchangeMcpOAuthCode({ code, state, request: req })
            return renderPage(true, '')
        } catch (err) {
            return renderPage(false, (err && err.message) || 'Token exchange failed')
        }
    }
)

exports.giphyRandomGif = onCall(
    {
        timeoutSeconds: 30,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { giphyRandomGif } = require('./Giphy/giphyRandomGif')
            return await giphyRandomGif(data)
        } else {
            throw new HttpsError('permission-denied', 'Authentication required')
        }
    }
)

// "Enrich profile" on a contact (replaces the Apify LinkedIn scraper). Hosts a full assistant
// prompt run inside the contact's chat, so it carries the prompt-run timeout and the per-request run
// lock: a laptop that sleeps mid-run makes the browser replay the identical POST on wake, and without
// the lock that replay would post a second request comment, charge the fee twice and run twice.
exports.enrichContactProfileSecondGen = onCall(
    {
        timeoutSeconds: ASSISTANT_PROMPT_FUNCTION_TIMEOUT_SECONDS,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const functionEntryTime = Date.now()
        const { data, auth } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'Authentication required')
        }
        const userId = auth.uid
        const projectId = typeof data?.projectId === 'string' ? data.projectId.trim() : ''
        const contactId = typeof data?.contactId === 'string' ? data.contactId.trim() : ''
        const assistantId = typeof data?.assistantId === 'string' ? data.assistantId.trim() : ''
        const requestId = typeof data?.requestId === 'string' ? data.requestId.trim() : ''
        const objectType = 'contacts'
        if (!projectId || !contactId || !requestId) {
            throw new HttpsError('invalid-argument', 'projectId, contactId and requestId are required')
        }
        try {
            await assertObjectAccess(admin.firestore(), userId, projectId, objectType, contactId)
        } catch (error) {
            console.warn('enrichContactProfileSecondGen: access denied', {
                userId,
                projectId,
                contactId,
                error: error.message,
            })
            throw new HttpsError('permission-denied', 'No access to the requested contact')
        }

        const {
            acquireAssistantRunLock,
            completeAssistantRunLock,
            failAssistantRunLock,
        } = require('./Assistant/assistantRunIdempotency')
        // The client-generated requestId doubles as the id of the request comment, so a replayed
        // request keys the same lock and lands on the same comment.
        const messageId = requestId
        const assistantRunLock = await acquireAssistantRunLock(admin.firestore(), {
            userId,
            messageId,
            projectId,
            objectType,
            objectId: contactId,
            assistantId,
        })
        if (!assistantRunLock.acquired) {
            console.warn('enrichContactProfileSecondGen: duplicate enrichment run skipped', {
                userId,
                messageId,
                projectId,
                contactId,
                lockId: assistantRunLock.lockId,
                reason: assistantRunLock.reason,
            })
            return {
                success: true,
                duplicate: true,
                status: assistantRunLock.reason,
                messageId,
            }
        }

        try {
            const { startContactProfileEnrichment } = require('./Contacts/contactProfileEnrichment')
            const result = await startContactProfileEnrichment({
                userId,
                projectId,
                contactId,
                assistantId,
                requestId,
                functionEntryTime,
            })
            await completeAssistantRunLock(assistantRunLock.lockRef)
            return result
        } catch (error) {
            await failAssistantRunLock(assistantRunLock.lockRef, error)
            console.error('enrichContactProfileSecondGen: enrichment failed', {
                userId,
                projectId,
                contactId,
                error: error.message,
            })
            throw new HttpsError('internal', error.message || 'Contact enrichment failed')
        }
    }
)

exports.linkStripeAccount = onCall(
    {
        timeoutSeconds: 30,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { linkStripeAccount } = require('./Premium/stripePremiumChecker')
            // Create v1-compatible context object
            const context = { auth }
            return await linkStripeAccount(data, context)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.handleStripeWebhook = onRequest(
    {
        timeoutSeconds: 30,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleStripeWebhook } = require('./Premium/stripePremiumChecker')
        return await handleStripeWebhook(req, res)
    }
)

// Apple In-App Purchases (iOS Capacitor shell) — purchase lifecycle events
// from RevenueCat. Grants premium status and Gold packs; see
// Premium/revenueCatWebhook.js for the contract.
exports.handleRevenueCatWebhook = onRequest(
    {
        timeoutSeconds: 30,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleRevenueCatWebhook } = require('./Premium/revenueCatWebhook')
        return await handleRevenueCatWebhook(req, res)
    }
)

exports.dailyPremiumStatusCheck = onSchedule(
    {
        schedule: '0 2 * * *',
        timeZone: 'UTC',
        memory: '1GiB',
        region: 'europe-west1',
    },
    async context => {
        const { dailyPremiumStatusCheck } = require('./Premium/stripePremiumChecker')
        return await dailyPremiumStatusCheck(context)
    }
)

exports.webhook = onRequest(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { processPaymentStatus } = require('./Payment/WebhookHandlers')
        const { id } = req.body
        await processPaymentStatus(id, res, process.env.GCLOUD_PROJECT)
    }
)

// updateMollieSubscription was a callable that sent any caller-chosen update to any Mollie
// subscription; nothing in the app called it (security audit 2026-11). Subscription changes go
// through the payer-bound callables above.

exports.sendMonthlyInvoiceSecondGen = onRequest(
    {
        timeoutSeconds: 540,
        // Invoice PDFs render with headless Chromium, which needs more than 256MB
        memory: '1GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { processMontlyPaymentStatus } = require('./Payment/WebhookHandlers')
        const { id } = req.body
        await processMontlyPaymentStatus(id, res)
    }
)

exports.sendMonthlyInvoice = onRequest(
    {
        timeoutSeconds: 540,
        // Invoice PDFs render with headless Chromium, which needs more than 256MB
        memory: '1GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { processMontlyPaymentStatus } = require('./Payment/WebhookHandlers')
        const { id } = req.body
        await processMontlyPaymentStatus(id, res)
    }
)

// "At 00:00 on day-of-month 1."
exports.resetUserFreePlanSecondGen = onSchedule(
    {
        schedule: '0 0 1 * *',
        timeZone: 'Europe/Berlin',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '1GiB',
    },
    async event => {
        const { resetUserFreePlan } = require('./Payment/SubscriptionsActions')
        await resetUserFreePlan()
        const admin = require('firebase-admin')
        const { resetWarningsAndQuotas } = require('./Payment/QuotaWarnings')
        await resetWarningsAndQuotas(admin)
        log('Server Time', { hour: new Date().getHours(), minute: new Date().getMinutes() })
    }
)

//ALGOLIA

// Unlocks a locked goal in a guide: charges the 80 Gold and stores the lock key in one transaction
// (AT-2978; Guides/unlockGuideGoal.js). The browser can no longer write the key itself.
exports.unlockGuideGoalSecondGen = onCall(
    { timeoutSeconds: 60, memory: '256MiB', region: 'europe-west1', cors: true },
    async request => {
        const { unlockGuideGoal, UnlockGoalError } = require('./Guides/unlockGuideGoal')
        const { projectId, goalId } = request.data || {}
        let result
        try {
            result = await unlockGuideGoal({ db: admin.firestore(), callerId: request.auth?.uid, projectId, goalId })
        } catch (error) {
            if (error instanceof UnlockGoalError) throw new HttpsError(error.code, error.message)
            throw error
        }
        if (result.success && !result.alreadyUnlocked) {
            try {
                const { proccessAlgoliaRecordsWhenUnlockGoal } = require('./AlgoliaGlobalSearchHelper')
                await proccessAlgoliaRecordsWhenUnlockGoal(projectId, goalId, admin)
            } catch (error) {
                console.error('unlockGuideGoalSecondGen: search records not updated', {
                    projectId,
                    goalId,
                    error: error?.message,
                })
            }
        }
        return {
            success: !!result.success,
            alreadyUnlocked: !!result.alreadyUnlocked,
            message: result.message,
            newBalance: result.newBalance,
            unlockedFor: result.unlockedFor,
        }
    }
)

exports.proccessAlgoliaRecordsWhenUnlockGoalSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')
        const admin = require('firebase-admin')
        const { proccessAlgoliaRecordsWhenUnlockGoal } = require('./AlgoliaGlobalSearchHelper')
        const { reindexUnlockedGoalForUser, UnlockGoalReindexError } = require('./Goals/unlockGoalReindex')
        try {
            await reindexUnlockedGoalForUser({
                db: admin.firestore(),
                userId: auth.uid,
                projectId: data?.projectId,
                goalId: data?.goalId,
                reindex: (projectId, goalId) => proccessAlgoliaRecordsWhenUnlockGoal(projectId, goalId, admin),
            })
        } catch (error) {
            if (error instanceof UnlockGoalReindexError) throw new HttpsError(error.code, error.message)
            throw error
        }
    }
)

// "Every Day at 00:00." — deactivates projects nobody opened in 30 days. Since the
// Typesense migration (Phase 4) it only flips projects.active; search records are kept
// in both stores (Typesense keeps everything by design, and Algolia is only a rollback
// target until Phase 5 removes it).
exports.checkAndRemoveProjectsWithoutActivityFromAlgoliaSecondGen = onSchedule(
    {
        schedule: '0 0 * * *',
        timeZone: 'UTC',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '512MiB',
    },
    async event => {
        const { checkAndRemoveProjectsWithoutActivityFromAlgolia } = require('./AlgoliaGlobalSearchHelper')
        await checkAndRemoveProjectsWithoutActivityFromAlgolia()
    }
)

//TEMPLATE AND COMMUNITY PROJECTS

// Accepting an invitation, joining a project shared with link, joining a guide and starting a
// template's guide. A non-member cannot write a project's userIds under firestore.rules, so the
// right to join is checked and the membership written here (Projects/joinProject.js).
exports.joinProjectSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { handleJoinProjectRequest } = require('./Projects/joinProject')
        return await handleJoinProjectRequest(admin.firestore(), request)
    }
)

// AT-3189 follow-up: removing a member (kick or "Leave project"), optionally deleting their content,
// runs entirely here with a tracked operation (Projects/projectMemberRemoval.js). The client keeps
// its dialog in a progress state until the operation reports `completed`.
function toProjectMemberRemovalHttpsError(error) {
    const { ProjectMemberRemovalError } = require('./Projects/projectMemberRemoval')
    if (error instanceof ProjectMemberRemovalError) {
        return new HttpsError(error.code, error.message, { reason: error.reason })
    }
    return error
}

exports.removeProjectMemberSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')
        const { removeProjectMember } = require('./Projects/projectMemberRemoval')
        try {
            return await removeProjectMember(admin.firestore(), request.auth.uid, request.data || {})
        } catch (error) {
            throw toProjectMemberRemovalHttpsError(error)
        }
    }
)

exports.getProjectMemberRemovalStatusSecondGen = onCall(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication is required')
        const { getProjectMemberRemovalStatus } = require('./Projects/projectMemberRemoval')
        try {
            return await getProjectMemberRemovalStatus(admin.firestore(), request.auth.uid, request.data || {})
        } catch (error) {
            throw toProjectMemberRemovalHttpsError(error)
        }
    }
)

// Finishes member removals whose attempt crashed or failed, also when nobody is waiting any more.
exports.resumeProjectMemberRemovalsSecondGen = onSchedule(
    {
        schedule: 'every 5 minutes',
        timeZone: 'UTC',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { resumeStalledOperations } = require('./Projects/projectMemberRemoval')
        const result = await resumeStalledOperations(admin.firestore())
        if (result.resumed.length > 0) console.log('[projectMemberRemoval] resumed', result)
    }
)

exports.sendUserJoinsToGuideEmailSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (auth) {
            const admin = require('firebase-admin')
            const SendInBlueManager = require('./SendInBlueManager')
            const { inProductionEnvironment } = require('./Utils/HelperFunctionsCloud.js')

            const { resolveGuideJoinEmailRequest } = require('./Templates/guideJoinEmail')
            // Security audit 2026-11: the joining user is the caller, who must be a member of the
            // guide; the recipients are the template's creator and the administrator, derived here.
            const { usersToReceiveEmailIds, guideId, newUserId } = await resolveGuideJoinEmailRequest(
                admin.firestore(),
                request
            )
            const inProduction = inProductionEnvironment()

            return inProduction
                ? await SendInBlueManager.sendNewUserJoinToGuideEmail(admin, guideId, newUserId, usersToReceiveEmailIds)
                : null
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.copyTemplateObjectsSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '2GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')
        const admin = require('firebase-admin')
        const { resolveTemplateCopyRequest } = require('./Templates/templateCopyAccess')
        const { copyDataFromTemplateToGuide } = require('./Templates/TemplatesHelper')
        const { runWithFeedsState } = require('./GlobalState/globalState')

        // Security audit 2026-11: template, creator, guide and user are derived from stored
        // documents and request.auth.uid, never taken from the request (templateCopyAccess.js).
        const copy = await resolveTemplateCopyRequest(admin.firestore(), request)
        // The copy loads feed state and reads it again after long awaits; concurrent copies in this
        // process must not read each other's feed creator, project or members (globalState.js).
        await runWithFeedsState(() =>
            copyDataFromTemplateToGuide(
                admin,
                admin,
                copy.templateId,
                copy.creatorId,
                copy.guideId,
                copy.userId,
                copy.userName,
                copy.userPhotoUrl,
                copy.dateMiddleOfDay,
                copy.dateNow,
                copy.unlockedTemplate,
                copy.isNewGuide,
                copy.globalAssistantIds
            )
        )
    }
)

// "Every Day at 00:00."
exports.updateTemplatesObjectsDatesSecondGen = onSchedule(
    {
        schedule: '0 0 * * *',
        timeZone: 'Europe/Berlin',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '512MiB',
    },
    async event => {
        const admin = require('firebase-admin')
        const { updateTemplatesObjectsDates } = require('./Templates/TemplatesObjectDates')
        await updateTemplatesObjectsDates(admin)
    }
)

//NOTES HISTORY

// "Every Day at 00:00."
exports.checkIfEditedNotesNeedBeCopiedSecondGen = onSchedule(
    {
        schedule: '0 0 * * *',
        timeZone: 'Europe/Berlin',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '2GiB',
    },
    async event => {
        const admin = require('firebase-admin')
        const { processEditedNotesForRevisionHistory } = require('./NotesRevisionHistory')
        await processEditedNotesForRevisionHistory(admin)
    }
)

// "Every Day at 00:00."
exports.checkIfDeletedNotesNeedBeCleanedSecondGen = onSchedule(
    {
        schedule: '0 0 * * *',
        timeZone: 'Europe/Berlin',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '2GiB',
    },
    async event => {
        const admin = require('firebase-admin')
        const { processRevisionHistoryForDeletedNotes } = require('./NotesRevisionHistory')
        await processRevisionHistoryForDeletedNotes(admin)
    }
)

//GOLD

// Retired (AT-2978): Gold rewards are granted by the server from the task and comment triggers
// (Gold/serverGoldRewards.js). Kept as a no-op so app versions still open in a tab get an answer
// instead of an error until they reload; it pays nothing, so it can no longer be called in a loop.
exports.earnGoldSecondGen = onCall(
    {
        timeoutSeconds: 10,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')
        return { success: false, message: 'Gold rewards are granted by the server' }
    }
)

// MCP Apps views in the assistant chat: the view's HTML and the server tools it may call, with the
// person's own MCP access. The frame itself never holds a token (MCP/mcpAppViews.js).
exports.mcpAppSecondGen = onCall(
    { timeoutSeconds: 90, memory: '512MiB', region: 'europe-west1', cors: true },
    async request => {
        const { handleMcpAppRequest, createMcpAppDeps, McpAppError } = require('./MCP/mcpAppViews')
        try {
            return await handleMcpAppRequest(
                { uid: request.auth?.uid || null, data: request.data || {} },
                createMcpAppDeps(admin)
            )
        } catch (error) {
            if (error instanceof McpAppError) throw new HttpsError(error.code, error.message, error.details)
            // A reconnect is an ordinary connect, whose own errors (no permission, server unreachable)
            // are already meant for the person.
            if (error instanceof HttpsError) throw error
            console.error('mcpAppSecondGen failed', error?.message)
            throw new HttpsError('internal', 'The app could not reach its server.')
        }
    }
)

// A short-lived alldone.app token for an alldone.team page embedded in the app (IframeModal). The page
// exchanges it for a Firebase session as the person's linked alldone.team account, so its tools are
// billed per action on the server (Gold) instead of trusting a charge the page asked the host for.
exports.getAlldoneTeamEmbedTokenSecondGen = onCall(
    { timeoutSeconds: 30, memory: '256MiB', region: 'europe-west1', cors: true },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.')
        const { getAlldoneTeamMcpToken } = require('./MenubarApp/menubarApp')
        try {
            return { token: await getAlldoneTeamMcpToken(request.auth.uid) }
        } catch (error) {
            throw new HttpsError('failed-precondition', error.message)
        }
    }
)

exports.deductGoldSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            // Only the spends the app starts itself, at the server's price where it has one
            // (security audit 2026-11; clientGoldRequests.js).
            const { resolveClientSpend } = require('./Gold/clientGoldRequests')
            const spend = resolveClientSpend(data)
            if (!spend.ok) return { success: false, message: spend.message }
            const { deductGold } = require('./Gold/goldHelper')
            return await deductGold(auth.uid, spend.amount, spend.context)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.refundGoldSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request

        console.log('refundGoldSecondGen: request received', {
            hasAuth: !!auth,
            uid: auth?.uid || '',
            gold: data?.gold,
        })

        if (auth) {
            // A client may only give back one of its own recent charges (refundClientSpend);
            // crediting the requested amount outright let every account mint Gold.
            const { refundClientSpend } = require('./Gold/goldHelper')
            const { gold, source, projectId, goalId, objectId, objectType, channel, note } = data
            const result = await refundClientSpend(auth.uid, gold, {
                source,
                projectId,
                goalId,
                objectId,
                objectType,
                channel,
                note,
            })

            console.log('refundGoldSecondGen: request completed', {
                uid: auth.uid,
                gold,
                success: result?.success,
                newBalance: result?.newBalance,
                message: result?.message,
            })

            return result
        } else {
            console.error('refundGoldSecondGen: missing auth')
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.adjustUserGoldSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request

        if (!auth) {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }

        await assertAdministrator(auth.uid)

        const { adjustGold } = require('./Gold/goldHelper')
        const { targetUserId, delta, note } = data || {}

        if (!targetUserId) {
            throw new HttpsError('invalid-argument', 'targetUserId is required')
        }

        const normalizedDelta = Number(delta)
        if (!Number.isFinite(normalizedDelta) || normalizedDelta === 0) {
            throw new HttpsError('invalid-argument', 'delta must be a non-zero number')
        }

        return await adjustGold(targetUserId, normalizedDelta, {
            source: 'admin_adjustment',
            channel: 'admin_panel',
            note,
        })
    }
)

// Consent-independent gold rollups: every gold ledger entry is aggregated into
// goldStats/daily/days/{YYYY-MM-DD} and goldStats/monthly/months/{YYYY-MM} so
// total earned/spent per day/month is exact (unlike GA, which only sees users who
// granted analytics consent). Idempotent via an aggregatedAt stamp on the source
// doc; backfill historical entries with migration/backfillGoldStats.js.
exports.aggregateGoldTransactionStatsSecondGen = onDocumentCreated(
    {
        document: `users/{userId}/goldTransactions/{transactionId}`,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { aggregateGoldTransaction } = require('./Gold/goldStatsAggregator')
        await aggregateGoldTransaction(event)
    }
)

// MENUBAR APP (Anna Alldone macOS menubar assistant)

exports.mintMenubarAppToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
        const { mintMenubarAppToken } = require('./MenubarApp/menubarApp')
        return await mintMenubarAppToken(auth.uid)
    }
)

exports.listMenubarAppTokens = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
        const { listMenubarAppTokens } = require('./MenubarApp/menubarApp')
        return await listMenubarAppTokens(auth.uid)
    }
)

exports.revokeMenubarAppToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
        const { revokeMenubarAppToken } = require('./MenubarApp/menubarApp')
        return await revokeMenubarAppToken(auth.uid, data?.tokenId)
    }
)

exports.menubarSession = onRequest(
    {
        timeoutSeconds: 60,
        memory: '1GiB',
        concurrency: 1,
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleMenubarSession } = require('./MenubarApp/menubarApp')
        return await handleMenubarSession(req, res)
    }
)

exports.menubarGoldWebhook = onRequest(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleMenubarGoldWebhook } = require('./MenubarApp/menubarApp')
        return await handleMenubarGoldWebhook(req, res)
    }
)

exports.menubarProjects = onRequest(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleMenubarProjects } = require('./MenubarApp/menubarApp')
        return await handleMenubarProjects(req, res)
    }
)

// The Roadmap Creator's Alldone source on alldone.team (JO-3355): project list and read-only
// snapshot for the linked alldone.app account, signed by alldone.team's Functions. Reads only.
exports.roadmapSource = onRequest(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleRoadmapSource } = require('./Roadmap/roadmapSourceApi')
        return await handleRoadmapSource(req, res)
    }
)

// Tasks alldone.team creates in the linked alldone.app account, signed by alldone.team's Functions.
exports.teamTasks = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleTeamTasks } = require('./Tasks/teamTasksApi')
        return await handleTeamTasks(req, res)
    }
)

// The Mac app's local autocomplete "Writer:" profile. Firestore reads only, no model call.
exports.menubarAutocompleteProfile = onRequest(
    {
        timeoutSeconds: 30,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleMenubarAutocompleteProfile } = require('./MenubarApp/menubarApp')
        return await handleMenubarAutocompleteProfile(req, res)
    }
)

// 1GiB, not the 256MiB the other read-only menubar endpoints use: this one pulls
// in assistantCalendarTools, and with it the full googleapis client, on top of
// the tiktoken encoder index.js preloads at module load. At 256MiB it died with
// "Memory limit of 256 MiB exceeded with 279 MiB used" on nearly every call —
// and because the client retries 500s, that surfaced as a silently dead
// reminder rather than an error anyone could see.
exports.menubarUpcoming = onRequest(
    {
        timeoutSeconds: 60,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleMenubarUpcoming } = require('./MenubarApp/menubarApp')
        return await handleMenubarUpcoming(req, res)
    }
)

exports.menubarPushNote = onRequest(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleMenubarPushNote } = require('./MenubarApp/menubarApp')
        return await handleMenubarPushNote(req, res)
    }
)

exports.menubarAssistantMessage = onRequest(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleMenubarAssistantMessage } = require('./MenubarApp/menubarApp')
        return await handleMenubarAssistantMessage(req, res)
    }
)

exports.menubarAssistantThread = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleMenubarAssistantThread } = require('./MenubarApp/menubarApp')
        return await handleMenubarAssistantThread(req, res)
    }
)

// Writing requests are queued; the native app polls its exact private revision.
exports.menubarWritingStart = onRequest(
    { timeoutSeconds: 60, memory: '512MiB', region: 'europe-west1' },
    async (req, res) => require('./MenubarApp/menubarWriting').handleMenubarWritingStart(req, res)
)
exports.menubarWritingSession = onRequest(
    { timeoutSeconds: 120, memory: '512MiB', region: 'europe-west1' },
    async (req, res) => require('./MenubarApp/menubarWriting').handleMenubarWritingSession(req, res)
)
exports.processMenubarWritingRunSecondGen = onDocumentWritten(
    {
        document: 'menubarWritingRuns/{runId}',
        timeoutSeconds: WRITING_FUNCTION_TIMEOUT_SECONDS,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async event => require('./MenubarApp/menubarWriting').processMenubarWritingRun(event)
)

// IOS SHARE EXTENSION

exports.mintIosShareExtensionToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'User must be authenticated')
        const { mintIosShareExtensionToken } = require('./IosShareExtension/iosShareExtension')
        return await mintIosShareExtensionToken(request.auth.uid, request.data?.installationId)
    }
)

exports.revokeIosShareExtensionToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'User must be authenticated')
        const { revokeIosShareExtensionToken } = require('./IosShareExtension/iosShareExtension')
        return await revokeIosShareExtensionToken(request.auth.uid, request.data?.installationId)
    }
)

// 1 GiB: a share can carry 20 MB of files, base64 in the JSON body.
exports.iosShareTask = onRequest(
    {
        timeoutSeconds: 120,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleIosShareTask } = require('./IosShareExtension/iosShareExtension')
        return await handleIosShareTask(req, res)
    }
)

// IOS PUSH - Apple's device tokens of the iOS shell

exports.registerIosPushToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { registerIosPushToken } = require('./PushNotifications/iosPushTokens')
        return await registerIosPushToken(admin.firestore(), request)
    }
)

exports.unregisterIosPushToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { unregisterIosPushToken } = require('./PushNotifications/iosPushTokens')
        return await unregisterIosPushToken(admin.firestore(), request)
    }
)

// IOS WIDGET - today's open tasks for the Home/Lock Screen widget of the iOS shell

exports.mintIosWidgetToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'User must be authenticated')
        const { mintIosWidgetToken } = require('./IosWidget/iosWidget')
        return await mintIosWidgetToken(request.auth.uid, request.data?.installationId)
    }
)

exports.revokeIosWidgetToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'User must be authenticated')
        const { revokeIosWidgetToken } = require('./IosWidget/iosWidget')
        return await revokeIosWidgetToken(request.auth.uid, request.data?.installationId)
    }
)

exports.iosWidgetTasks = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleIosWidgetTasks } = require('./IosWidget/iosWidget')
        return await handleIosWidgetTasks(req, res)
    }
)

// Ticks a task or sends a voice message; the dictation needs what processRambleSecondGen needs.
exports.iosWidgetActions = onRequest(
    {
        timeoutSeconds: 300,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleIosWidgetAction } = require('./IosWidget/widgetActions')
        return await handleIosWidgetAction(req, res)
    }
)

// MENUBAR ASSISTANT RUN QUEUE PROCESSOR - generates the assistant reply for
// messages sent from the menubar app (queued by menubarAssistantMessage).
exports.processMenubarAssistantRunSecondGen = onDocumentCreated(
    {
        document: 'menubarAssistantRuns/{runId}',
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async event => {
        const { processMenubarAssistantRun } = require('./MenubarApp/menubarApp')
        await processMenubarAssistantRun(event)
    }
)

// "Every Day at 00:00."
exports.resetDailyGoldLimitSecondGen = onSchedule(
    {
        schedule: '0 0 * * *',
        timeZone: 'UTC',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '512MiB',
    },
    async event => {
        // Must return/await: without it the async reset was fire-and-forget and the
        // Cloud Function instance froze before it finished, so dailyGold was never
        // replenished and task-completion rewards silently failed ("No daily gold left").
        const { resetDailyGoldLimit } = require('./Gold/goldHelper')
        return resetDailyGoldLimit()
    }
)

// Hourly cleanup of expired MCP OAuth sessions (completed-but-unclaimed sessions
// hold tokens, so don't let them linger past their short TTL).
exports.cleanupExpiredMcpOAuthSessions = onSchedule(
    {
        schedule: '0 * * * *',
        timeZone: 'UTC',
        region: 'europe-west1',
        timeoutSeconds: 120,
        memory: '256MiB',
    },
    async () => {
        const { cleanupExpiredMcpOAuthSessions } = require('./MCP/mcpClientOAuth')
        await cleanupExpiredMcpOAuthSessions()
    }
)

// Daily GDPR/inactivity cleanup: emails users inactive >= 335 days with a 30-day notice, and
// purges workspace data (keeping Firebase Auth, Brevo contact, and billing/invoice records) once
// 365 days of inactivity AND the 30-day warning window have elapsed. Also cleans stale anonymous
// Firebase Auth accounts (> 365 days inactive).
exports.cleanupInactiveUserDataSecondGen = onSchedule(
    {
        schedule: '0 3 * * *',
        timeZone: 'UTC',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '1GiB',
        maxInstances: 1,
    },
    async () => {
        const { FieldValue } = require('firebase-admin/firestore')
        const { getNotesBucketName } = require('./shared/notesStorageBucket')
        const { runInactiveUserDataCleanup } = require('./Users/inactiveUserDataCleanup')

        const mediaBucketName = admin.app().options?.storageBucket || ''
        const { summary } = await runInactiveUserDataCleanup({
            db: admin.firestore(),
            auth: admin.auth(),
            storage: admin.storage(),
            FieldValue,
            notesBucketName: getNotesBucketName(),
            mediaBucketName,
            appUrl: getBaseUrl(),
        })
        console.log('[cleanupInactiveUserDataSecondGen] Completed', summary)
        return summary
    }
)

// "At 00:00 on day-of-month 1."
exports.giveMonthlyGoldToAllUsersSecondGen = onSchedule(
    {
        schedule: '0 0 1 * *',
        timeZone: 'Europe/Berlin',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '4GiB',
    },
    async context => {
        const { addMonthlyGoldToAllUsers } = require('./Gold/goldHelper')
        await addMonthlyGoldToAllUsers()
    }
)

exports.distributeManualSkillPointsSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }

        const { processManualSkillPointDistribution } = require('./Skills/automaticSkillPointDistribution')
        const result = await processManualSkillPointDistribution(auth.uid)
        if (result?.status === 'failed') {
            throw new HttpsError('failed-precondition', result.error || 'Manual skill point distribution failed')
        }
        return result
    }
)

//AI ASSISTANTS

// AT-3156: loaded on first call, not at module scope. index.js is loaded by every function's
// instance, so the top-level preload (with its tiktoken encoder) made each of them pay this
// module's load time on every cold start; no function keeps a warm instance, so the preload never
// saved askToBot anything either. Node caches the module after the first call.
const loadAskToOpenAIBot = () => require('./Assistant/assistantNormalTalk_optimized').askToOpenAIBot

// Single shared `europe-west1` service for the interactive assistant chat hot path (co-located
// with `europe-west1` Firestore). Hosts warmup pings, quick-topic creation, Anna thread setup,
// Typesense scoped credentials, and chat prompt runs in ONE Cloud Run service so opening/creating
// a chat warms the exact same container that runs the assistant prompt immediately afterwards.
exports.askToBotSecondGen = onCall(
    {
        timeoutSeconds: ASSISTANT_PROMPT_FUNCTION_TIMEOUT_SECONDS,
        memory: '1GiB', // Increased for better performance
        maxInstances: 100, // Allow scaling when needed
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const functionEntryTime = Date.now()
        const { data, auth } = request

        if (!auth) {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }

        if (data?.warmup === true) {
            const warmupStart = Date.now()
            loadAskToOpenAIBot()
            console.log('🔥 [TIMING] askToBotSecondGen WARMUP', {
                duration: `${Date.now() - warmupStart}ms`,
            })
            return { warmed: true }
        }

        if (data?._assistantChatAction === 'createBotQuickTopic') {
            const created = await executeCreateBotQuickTopicRequest(request)
            // Preload the heavy assistant module while the response returns and the client writes the message.
            setImmediate(() => {
                try {
                    loadAskToOpenAIBot()
                } catch (_) {}
            })
            return created
        }

        if (data?._assistantChatAction === 'getAnnaConversation') {
            const conversation = await executeGetAnnaConversationRequest(request)
            setImmediate(() => {
                try {
                    loadAskToOpenAIBot()
                } catch (_) {}
            })
            return conversation
        }

        if (data?._assistantChatAction === 'getTypesenseScopedSearchCredentials') {
            const credentials = await executeGetTypesenseScopedSearchCredentialsRequest(request)
            if (data?.warmupAssistant === true) {
                setImmediate(() => {
                    try {
                        loadAskToOpenAIBot()
                    } catch (_) {}
                })
            }
            return credentials
        }

        console.log('🎯 [TIMING] askToBotSecondGen ENTRY POINT', {
            timestamp: new Date().toISOString(),
            entryTime: functionEntryTime,
            hasAuth: !!auth,
            dataKeys: Object.keys(data || {}),
            userId: data?.userId,
            messageId: data?.messageId,
            projectId: data?.projectId,
            objectType: data?.objectType,
            objectId: data?.objectId,
            assistantId: data?.assistantId,
        })

        const moduleRequireStart = Date.now()
        const askToOpenAIBot = loadAskToOpenAIBot()
        console.log(`📊 [TIMING] Module require: ${Date.now() - moduleRequireStart}ms`)
        const {
            userId: requestedUserId,
            messageId,
            projectId,
            objectType,
            objectId,
            userIdsToNotify,
            isPublicFor,
            language,
            assistantId,
            followerIds,
        } = data || {}
        const userId = auth.uid
        if (requestedUserId && requestedUserId !== userId) {
            console.warn('askToBotSecondGen: ignoring mismatched userId from payload', {
                requestedUserId,
                authUserId: userId,
            })
        }
        let verifiedAccessDocs = null
        try {
            if (projectId && objectType && objectId) {
                verifiedAccessDocs = await verifyObjectAccessWithDocs(
                    admin.firestore(),
                    userId,
                    projectId,
                    objectType,
                    objectId
                )
            } else if (projectId) {
                const userData = await assertProjectAccess(userId, projectId)
                verifiedAccessDocs = { userData, projectData: null, objectData: null, objectPath: null }
            }
        } catch (error) {
            console.warn('askToBotSecondGen: access denied', {
                userId,
                projectId,
                objectType,
                objectId,
                error: error.message,
            })
            throw new HttpsError('permission-denied', 'No access to requested chat context')
        }
        console.log('📊 [TIMING] Function setup complete, calling askToOpenAIBot:', {
            setupTime: `${Date.now() - functionEntryTime}ms`,
            userId,
            messageId,
            projectId,
            objectType,
            objectId,
            assistantId,
        })

        const {
            acquireAssistantRunLock,
            cancelAssistantRunLock,
            completeAssistantRunLock,
            failAssistantRunLock,
            isAssistantRunCancelledError,
        } = require('./Assistant/assistantRunIdempotency')
        const assistantRunLock = await acquireAssistantRunLock(admin.firestore(), {
            userId,
            messageId,
            projectId,
            objectType,
            objectId,
            assistantId,
        })
        if (!assistantRunLock.acquired) {
            console.warn('askToBotSecondGen: duplicate assistant run skipped', {
                userId,
                messageId,
                projectId,
                objectType,
                objectId,
                assistantId,
                lockId: assistantRunLock.lockId,
                reason: assistantRunLock.reason,
            })
            return {
                success: true,
                duplicate: true,
                status: assistantRunLock.reason,
                messageId,
            }
        }

        // security audit 2026-11: the recipient lists come from request.data and drive Admin SDK
        // push/WhatsApp/email fan-out, so they are narrowed to the thread's audience here.
        // Reuses the authoritative project/object docs just verified above (zero extra reads).
        const { narrowAssistantNotificationRecipients } = require('./Assistant/assistantNotificationAudience')
        const recipients = await narrowAssistantNotificationRecipients(
            admin.firestore(),
            { projectId, objectType, objectId },
            { followerIds, userIdsToNotify },
            verifiedAccessDocs
                ? {
                      projectData: verifiedAccessDocs.projectData,
                      parentData: verifiedAccessDocs.objectData,
                      parentPath: verifiedAccessDocs.objectPath,
                  }
                : null
        )

        const askToOpenAIBotStart = Date.now()
        console.log('🚀 [TIMING] Invoking askToOpenAIBot now...')
        const normalizedObjectType = String(objectType || '').trim()
        const preloadedChat =
            verifiedAccessDocs?.objectData && ['topics', 'chats', 'topic', 'chat'].includes(normalizedObjectType)
                ? verifiedAccessDocs.objectData
                : null
        let result
        try {
            result = await askToOpenAIBot(
                userId,
                messageId,
                projectId,
                objectType,
                objectId,
                recipients.userIdsToNotify,
                isPublicFor,
                language,
                assistantId,
                recipients.followerIds,
                functionEntryTime, // Pass entry time for time-to-first-token tracking
                assistantRunLock.lockId,
                {
                    preloadedUser: verifiedAccessDocs?.userData || null,
                    preloadedProject: verifiedAccessDocs?.projectData || null,
                    preloadedChat,
                    preloadedObjectData: verifiedAccessDocs?.objectData || null,
                    skipInitialCancellationCheck: true,
                }
            )
            await completeAssistantRunLock(assistantRunLock.lockRef)
        } catch (error) {
            if (isAssistantRunCancelledError(error)) {
                await cancelAssistantRunLock(assistantRunLock.lockRef)
                return {
                    success: true,
                    cancelled: true,
                    messageId,
                }
            }
            await failAssistantRunLock(assistantRunLock.lockRef, error)
            throw error
        }

        const totalFunctionTime = Date.now() - functionEntryTime
        console.log('🎯 [TIMING] askToBotSecondGen COMPLETE', {
            totalFunctionTime: `${totalFunctionTime}ms`,
            setupTime: `${askToOpenAIBotStart - functionEntryTime}ms`,
            askToOpenAIBotTime: `${Date.now() - askToOpenAIBotStart}ms`,
            entryTime: functionEntryTime,
            completionTime: Date.now(),
        })

        return result
    }
)

exports.cancelAssistantRunSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const requestStartedAt = Date.now()
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')

        const userId = auth.uid
        const { projectId, objectType = 'tasks', objectId, commentId, runKind, runId } = data || {}
        if (!projectId || !objectId || !commentId || !runKind || !runId) {
            throw new HttpsError('invalid-argument', 'Missing assistant run cancellation fields')
        }
        if (!['chat', 'vm_job'].includes(runKind)) {
            throw new HttpsError('invalid-argument', 'Unsupported assistant run type')
        }

        try {
            await assertObjectAccess(admin.firestore(), userId, projectId, objectType, objectId)
        } catch (error) {
            console.warn('cancelAssistantRunSecondGen: access denied', {
                userId,
                projectId,
                objectType,
                objectId,
                error: error.message,
            })
            throw new HttpsError('permission-denied', 'No access to requested chat context')
        }

        const db = admin.firestore()
        const now = Date.now()
        let cancellationResult = null

        if (runKind === 'chat') {
            const { requestCancelAssistantRunLock } = require('./Assistant/assistantRunIdempotency')
            cancellationResult = await requestCancelAssistantRunLock(db.doc(`assistantRunLocks/${runId}`), userId)
        } else {
            const pendingRef = db.doc(`pendingWebhooks/${runId}`)
            const waitingSnapshot = await pendingRef.get()
            const waitingPending = waitingSnapshot.exists ? waitingSnapshot.data() || {} : {}
            if (
                waitingPending.kind === 'vm_job' &&
                waitingPending.status === 'awaiting_user' &&
                waitingPending.interactionRequestId
            ) {
                if (waitingPending.userId !== userId) {
                    cancellationResult = { success: false, reason: 'permission_denied' }
                } else {
                    const { vmThreadSessionRef } = require('./Assistant/vmThreadQueue')
                    const { answerVmInteractionRequest } = require('./Assistant/vmInteraction')
                    const answer = await answerVmInteractionRequest({
                        db,
                        pendingRef,
                        sessionRef: vmThreadSessionRef(waitingPending.projectId, waitingPending.objectId),
                        correlationId: runId,
                        requestId: waitingPending.interactionRequestId,
                        userId,
                        response: { action: 'cancel' },
                    })
                    cancellationResult = {
                        success: true,
                        status: 'cancel_requested',
                        wasAwaitingUser: true,
                        executionAttemptId: answer.executionAttemptId,
                        data: waitingPending,
                    }
                }
            } else
                cancellationResult = await db.runTransaction(async transaction => {
                    const snapshot = await transaction.get(pendingRef)
                    if (!snapshot.exists) return { success: false, reason: 'not_found' }
                    const pending = snapshot.data() || {}
                    if (pending.kind !== 'vm_job') return { success: false, reason: 'wrong_kind' }
                    if (pending.userId !== userId) return { success: false, reason: 'permission_denied' }
                    if (['completed', 'failed', 'cancelled', 'interrupted'].includes(pending.status)) {
                        return { success: false, reason: 'already_settled', status: pending.status }
                    }
                    // A queued job has no running execution to interrupt — settle it as cancelled now.
                    // We refund Gold and drop it from the thread queue below.
                    if (pending.status === 'queued') {
                        transaction.set(
                            pendingRef,
                            {
                                status: 'cancelled',
                                cancelledAt: now,
                                cancelRequestedBy: userId,
                                cancelledWhileQueued: true,
                            },
                            { merge: true }
                        )
                        return { success: true, status: 'cancelled', wasQueued: true, data: pending }
                    }
                    transaction.set(
                        pendingRef,
                        {
                            status: 'cancel_requested',
                            cancelRequestedAt: now,
                            cancelRequestedBy: userId,
                        },
                        { merge: true }
                    )
                    return { success: true, status: 'cancel_requested', data: pending }
                })

            // Queued job: refund the base reserve and remove it from the thread's FIFO queue so the
            // drain never tries to launch a cancelled job.
            if (cancellationResult?.success && cancellationResult.wasQueued) {
                const pending = cancellationResult.data || {}
                try {
                    const { refundGold } = require('./Gold/goldHelper')
                    await refundGold(pending.userId, Number(pending.goldCharged) || 0, {
                        source: 'vm_job_refund',
                        channel: 'assistant',
                        projectId: pending.projectId,
                        objectId: pending.objectId,
                        objectType: pending.objectType,
                        note: 'VM task cancelled while queued',
                    }).catch(() => {})
                    const { vmThreadSessionRef, removeQueuedVmJobFromThread } = require('./Assistant/vmThreadQueue')
                    await removeQueuedVmJobFromThread(
                        vmThreadSessionRef(pending.projectId, pending.objectId),
                        runId
                    ).catch(() => {})
                } catch (error) {
                    console.warn('cancelAssistantRunSecondGen: queued VM cancel cleanup failed', {
                        runId,
                        error: error.message,
                    })
                }
            }

            if (cancellationResult?.success && cancellationResult.wasAwaitingUser) {
                const pending = cancellationResult.data || {}
                const { performVmCloudRunLaunch } = require('./Assistant/vmJob')
                await performVmCloudRunLaunch({
                    correlationId: runId,
                    pendingRef,
                    projectId: pending.projectId,
                    objectType: pending.objectType,
                    objectId: pending.objectId,
                    requestUserId: pending.userId,
                    statusCommentId: pending.statusCommentId,
                    executionAttemptId: cancellationResult.executionAttemptId,
                })
            }
        }

        if (!cancellationResult?.success) {
            if (cancellationResult?.reason === 'permission_denied') {
                throw new HttpsError('permission-denied', 'Only the user who started the assistant run can stop it')
            }
            if (cancellationResult?.reason === 'already_settled') {
                return {
                    success: true,
                    status: cancellationResult.status,
                    alreadySettled: true,
                }
            }
            throw new HttpsError('not-found', 'Assistant run was not found')
        }

        if (runKind === 'vm_job' && !cancellationResult.wasAwaitingUser && cancellationResult.data?.cloudRunExecution) {
            try {
                const { cancelVmCloudRunExecution } = require('./Assistant/vmCloudRunLauncher')
                await cancelVmCloudRunExecution(cancellationResult.data.cloudRunExecution)
                await db.doc(`pendingWebhooks/${runId}`).set(
                    {
                        cloudRunCancelRequestedAt: now,
                        cloudRunCancelRequestSucceeded: true,
                    },
                    { merge: true }
                )
            } catch (error) {
                // Firestore cancellation remains authoritative and the worker also polls it.
                // Direct Cloud Run cancellation is a latency/cost optimization, not the only stop path.
                console.warn('cancelAssistantRunSecondGen: Cloud Run execution cancellation failed', {
                    runId,
                    error: error.message,
                })
                await db
                    .doc(`pendingWebhooks/${runId}`)
                    .set(
                        {
                            cloudRunCancelRequestedAt: now,
                            cloudRunCancelRequestSucceeded: false,
                            cloudRunCancelError: error.message,
                        },
                        { merge: true }
                    )
                    .catch(() => {})
            }
        }

        const commentRef = db.doc(`chatComments/${projectId}/${objectType}/${objectId}/comments/${commentId}`)
        await db.runTransaction(async transaction => {
            const snapshot = await transaction.get(commentRef)
            const comment = snapshot.exists ? snapshot.data() || {} : {}
            const assistantRun = comment.assistantRun || {}
            if (assistantRun.requestUserId && assistantRun.requestUserId !== userId) {
                throw new HttpsError('permission-denied', 'Only the user who started the assistant run can stop it')
            }
            // Don't clobber a run that finished streaming a real answer between the lock cancel and here.
            const alreadySettled = comment.isLoading === false
            // A queued VM job has no running worker to finalize its comment, so settle it here too.
            const finalizeNow = runKind === 'chat' || cancellationResult?.wasQueued
            if (finalizeNow && !alreadySettled) {
                // Finalize the comment immediately so the spinner stops even if the run's process is
                // already dead (timeout/redeploy) — the live loop's own cancel check is only a backup.
                transaction.set(
                    commentRef,
                    {
                        commentText: 'Stopped.',
                        isLoading: false,
                        isThinking: false,
                        isPartial: false,
                        assistantRun: {
                            ...assistantRun,
                            kind: runKind,
                            runId,
                            requestUserId: assistantRun.requestUserId || userId,
                            status: 'cancelled',
                            cancelRequestedAt: now,
                            cancelRequestedBy: userId,
                            cancelledAt: now,
                        },
                    },
                    { merge: true }
                )
            } else {
                transaction.set(
                    commentRef,
                    {
                        assistantRun: {
                            ...assistantRun,
                            kind: runKind,
                            runId,
                            requestUserId: assistantRun.requestUserId || userId,
                            status: 'cancel_requested',
                            cancelRequestedAt: now,
                            cancelRequestedBy: userId,
                        },
                    },
                    { merge: true }
                )
            }
        })

        return {
            success: true,
            status: runKind === 'chat' || cancellationResult?.wasQueued ? 'cancelled' : 'cancel_requested',
            runKind,
            runId,
        }
    }
)

exports.respondToVmInteractionSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')

        const userId = auth.uid
        const { projectId, objectType = 'tasks', objectId, commentId, runId, requestId, response } = data || {}
        if (!projectId || !objectId || !commentId || !runId || !requestId || !response) {
            throw new HttpsError('invalid-argument', 'Missing VM interaction response fields')
        }

        try {
            await assertObjectAccess(admin.firestore(), userId, projectId, objectType, objectId)
        } catch (error) {
            console.warn('respondToVmInteractionSecondGen: access denied', {
                userId,
                projectId,
                objectType,
                objectId,
                error: error.message,
            })
            throw new HttpsError('permission-denied', 'No access to requested chat context')
        }

        const db = admin.firestore()
        const pendingRef = db.doc(`pendingWebhooks/${runId}`)
        const pendingSnapshot = await pendingRef.get()
        if (!pendingSnapshot.exists) throw new HttpsError('not-found', 'VM task was not found')
        const pending = pendingSnapshot.data() || {}
        if (
            pending.kind !== 'vm_job' ||
            pending.projectId !== projectId ||
            pending.objectType !== objectType ||
            pending.objectId !== objectId ||
            pending.statusCommentId !== commentId
        ) {
            throw new HttpsError('invalid-argument', 'VM interaction does not belong to this comment')
        }

        const { vmThreadSessionRef } = require('./Assistant/vmThreadQueue')
        const { answerVmInteractionRequest } = require('./Assistant/vmInteraction')
        let answer
        try {
            answer = await answerVmInteractionRequest({
                db,
                pendingRef,
                sessionRef: vmThreadSessionRef(projectId, objectId),
                correlationId: runId,
                requestId,
                userId,
                response,
            })
        } catch (error) {
            if (error.code === 'permission_denied') throw new HttpsError('permission-denied', error.message)
            if (error.code === 'stale_interaction' || error.code === 'expired_interaction') {
                throw new HttpsError('failed-precondition', error.message)
            }
            if (/Unsupported|must |responses must|Plan responses|Approval responses/.test(error.message)) {
                throw new HttpsError('invalid-argument', error.message)
            }
            throw new HttpsError('failed-precondition', error.message || 'Could not answer the VM interaction')
        }

        const commentRef = db.doc(`chatComments/${projectId}/${objectType}/${objectId}/comments/${commentId}`)
        const status = answer.cancelling ? 'cancel_requested' : 'running'
        const statusText = answer.cancelling ? 'Stopping the VM task…' : 'Resuming the VM task…'
        await commentRef.set(
            {
                commentText: statusText,
                originalContent: statusText,
                isLoading: true,
                assistantRun: {
                    kind: 'vm_job',
                    runId,
                    requestUserId: userId,
                    status,
                    interaction: null,
                    interactionAnsweredAt: Date.now(),
                },
                lastChangeDate: Timestamp.now(),
            },
            { merge: true }
        )

        // A fresh Cloud Run execution reconnects to the paused sandbox/provider session. Cancellation
        // also launches a short worker so the normal refund, sandbox cleanup, and queue-drain path is
        // used instead of duplicating that settlement logic in this callable.
        const { performVmCloudRunLaunch } = require('./Assistant/vmJob')
        const launch = await performVmCloudRunLaunch({
            correlationId: runId,
            pendingRef,
            projectId,
            objectType,
            objectId,
            requestUserId: userId,
            statusCommentId: commentId,
            executionAttemptId: answer.executionAttemptId,
        })

        return {
            success: launch.outcome !== 'failed',
            status,
            launchOutcome: launch.outcome,
        }
    }
)

// Watchdog: finalize assistant chat runs whose process died (function timeout, redeploy, crash)
// without cleaning up. Such runs leave their lock flagged running/cancel_requested and their chat
// comment stuck on a spinner forever. Runs every 2 minutes; a live run can never exceed the
// askToBotSecondGen 60-minute timeout, so anything still "running" past the stuck threshold is dead.
exports.reconcileStuckAssistantRunsSecondGen = onSchedule(
    {
        schedule: '*/2 * * * *',
        timeZone: 'UTC',
        region: 'europe-west1',
        timeoutSeconds: 120,
        memory: '256MiB',
    },
    async () => {
        const { reconcileStuckAssistantRunLocks } = require('./Assistant/assistantRunIdempotency')
        const result = await reconcileStuckAssistantRunLocks(admin.firestore())
        if (result.reconciled > 0) {
            console.log('🧹 ASSISTANT RUN WATCHDOG: reconciled stuck runs', result)
        }
    }
)

exports.generateBotWelcomeMessageSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        // The run acts for the signed-in member only; see welcomeMessageAccess.js.
        // Platform-paid, so it runs once per guide; see welcomeMessageAccess.js.
        const { resolveWelcomeMessageRequest, runWelcomeMessageOnce } = require('./Assistant/welcomeMessageAccess')
        const db = admin.firestore()
        const resolved = await resolveWelcomeMessageRequest(admin.firestore(), request)
        const { generateBotWelcomeMessageForGuide } = require('./Assistant/assistantWelcomeMessageForGuide')
        return await runWelcomeMessageOnce(db, resolved, {}, () =>
            generateBotWelcomeMessageForGuide(
                resolved.projectId,
                resolved.objectId,
                resolved.userIdsToNotify,
                resolved.guideName,
                resolved.language,
                resolved.assistantId
            )
        )
    }
)

exports.generateBotWelcomeMessageToUserSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        // Greets the signed-in member, never a user named in the request; see welcomeMessageAccess.js.
        // Platform-paid, so it runs once per guide and member; see welcomeMessageAccess.js.
        const { resolveWelcomeMessageRequest, runWelcomeMessageOnce } = require('./Assistant/welcomeMessageAccess')
        const db = admin.firestore()
        const resolved = await resolveWelcomeMessageRequest(admin.firestore(), request, { greetCaller: true })
        const { generateBotWelcomeMessageForGuideUser } = require('./Assistant/assistantWelcomeMessageForGuideUser')
        return await runWelcomeMessageOnce(db, resolved, { greetCaller: true }, () =>
            generateBotWelcomeMessageForGuideUser(
                resolved.projectId,
                resolved.objectId,
                resolved.userIdsToNotify,
                resolved.guideName,
                resolved.language,
                resolved.callerUid,
                resolved.userName,
                resolved.taskListUrlOrigin,
                resolved.assistantId
            )
        )
    }
)

exports.generatePreConfigTaskResultSecondGen = onCall(
    {
        timeoutSeconds: ASSISTANT_PROMPT_FUNCTION_TIMEOUT_SECONDS,
        memory: '1GiB', // Increased for better performance
        maxInstances: 100,
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const functionEntryTime = Date.now()
        const { data, auth } = request

        console.log('🎯 [TIMING] generatePreConfigTaskResultSecondGen ENTRY POINT', {
            timestamp: new Date().toISOString(),
            entryTime: functionEntryTime,
            hasAuth: !!auth,
            userId: data?.userId,
            projectId: data?.projectId,
            taskId: data?.taskId,
            assistantId: data?.assistantId,
            promptLength: data?.prompt?.length,
        })
        console.log('🚀 generatePreConfigTaskResultSecondGen called in emulator!')

        if (auth) {
            const { generatePreConfigTaskResult } = require('./Assistant/assistantPreConfigTaskTopic')
            const {
                userId: requestedUserId,
                projectId,
                taskId,
                userIdsToNotify,
                isPublicFor,
                assistantId,
                prompt,
                language,
                aiSettings,
                taskMetadata,
                messageId,
                objectType: requestedObjectType,
                originConversation: requestedOriginConversation,
            } = data
            const objectType = requestedObjectType === 'topics' ? 'topics' : 'tasks'
            const userId = auth.uid
            if (requestedUserId && requestedUserId !== userId) {
                console.warn('generatePreConfigTaskResultSecondGen: ignoring mismatched userId from payload', {
                    requestedUserId,
                    authUserId: userId,
                })
            }
            try {
                if (projectId && taskId) {
                    await assertObjectAccess(admin.firestore(), userId, projectId, objectType, taskId)
                } else if (projectId) {
                    await assertProjectAccess(userId, projectId)
                }
            } catch (error) {
                console.warn('generatePreConfigTaskResultSecondGen: access denied', {
                    userId,
                    projectId,
                    taskId,
                    error: error.message,
                })
                throw new HttpsError('permission-denied', 'No access to requested task context')
            }
            // A callable is not idempotent on its own, and a 30-second assistant run is exactly the
            // window in which a client loses its response: a laptop whose lid closed 16s after the
            // POST slept through the whole run, and Chrome retransmitted the identical request on
            // wake 4m35s later — a second answer in the thread and a second Gold charge, from one
            // user action. `askToBotSecondGen` has been guarded by the per-message run lock for
            // exactly this; this path already receives the same `messageId` (it passes it down as
            // `triggerMessageId`) and now takes the same lock. A request carrying no messageId --
            // an empty prompt -- acquires nothing and behaves as before.
            const {
                acquireAssistantRunLock,
                completeAssistantRunLock,
                failAssistantRunLock,
            } = require('./Assistant/assistantRunIdempotency')
            const assistantRunLock = await acquireAssistantRunLock(admin.firestore(), {
                userId,
                messageId,
                projectId,
                objectType,
                objectId: taskId,
                assistantId,
            })
            if (!assistantRunLock.acquired) {
                console.warn('generatePreConfigTaskResultSecondGen: duplicate assistant run skipped', {
                    userId,
                    messageId,
                    projectId,
                    objectType,
                    taskId,
                    assistantId,
                    lockId: assistantRunLock.lockId,
                    reason: assistantRunLock.reason,
                })
                // The original invocation owns the answer. Reconcile the task completion anyway once
                // that run is settled: it is idempotent (`alreadyCompleted`) and covers the window
                // where the first invocation died between releasing its lock and completing the
                // task. While the other run is still going we report no outcome and rely on
                // `duplicate` to stop the client completing the task under it.
                const duplicateTaskCompletion =
                    assistantRunLock.reason === 'already_completed'
                        ? await completeOnDemandAssistantTaskAfterRun({
                              taskResult: { success: true },
                              projectId,
                              taskId,
                              userId,
                              assistantId,
                              taskMetadata,
                          })
                        : null

                return {
                    success: true,
                    duplicate: true,
                    status: assistantRunLock.reason,
                    messageId: messageId || null,
                    ...(duplicateTaskCompletion ? { taskCompletion: duplicateTaskCompletion } : {}),
                }
            }

            // security audit 2026-11: userIdsToNotify comes from request.data; narrow it to the
            // thread's audience before it reaches the Admin SDK notification fan-out.
            const { narrowAssistantNotificationRecipients } = require('./Assistant/assistantNotificationAudience')
            const recipients = await narrowAssistantNotificationRecipients(
                admin.firestore(),
                { projectId, objectType, objectId: taskId },
                { userIdsToNotify }
            )

            // AT-3082: a template started in the Anna chat says there that it started its task, and
            // again when the task has its result. Only the run that owns the lock gets here, so a
            // replayed request posts neither line twice. The origin is the caller's own Anna chat or
            // nothing (resolvePreConfigOrigin); a VM the template starts reports there as well.
            const preConfigOriginNotice = require('./Assistant/preConfigOriginNotice')
            const originConversation =
                objectType === 'tasks' && requestedOriginConversation
                    ? await preConfigOriginNotice.resolvePreConfigOrigin({
                          db: admin.firestore(),
                          userId,
                          requestedOrigin: requestedOriginConversation,
                          projectId,
                          taskId,
                      })
                    : null
            const startNotice = originConversation
                ? preConfigOriginNotice.postPreConfigStartNotice({
                      db: admin.firestore(),
                      origin: originConversation,
                      projectId,
                      taskId,
                      userId,
                  })
                : null

            let result
            try {
                result = await generatePreConfigTaskResult(
                    userId,
                    projectId,
                    taskId,
                    recipients.userIdsToNotify,
                    isPublicFor,
                    assistantId,
                    prompt,
                    language,
                    aiSettings,
                    taskMetadata,
                    functionEntryTime, // Pass entry time for time-to-first-token tracking
                    objectType,
                    { triggerMessageId: messageId, ...(originConversation || {}) }
                )
                // Released before the task completion below so a crash in between leaves a settled
                // lock the duplicate branch can reconcile, rather than a running one that would make
                // a legitimate retry wait out the 65-minute lease.
                await completeAssistantRunLock(assistantRunLock.lockRef)
            } catch (error) {
                // Also releases the coarse per-task slot; leaving it held would block workflow AI
                // steps on this task for the rest of the lease.
                await failAssistantRunLock(assistantRunLock.lockRef, error)
                if (originConversation) {
                    await startNotice
                    await preConfigOriginNotice.postPreConfigResultNotice({
                        db: admin.firestore(),
                        origin: originConversation,
                        projectId,
                        taskId,
                        userId,
                        error,
                    })
                }
                throw error
            }

            const taskCompletion = await completeOnDemandAssistantTaskAfterRun({
                taskResult: result,
                projectId,
                taskId,
                userId,
                assistantId,
                taskMetadata,
            })

            if (originConversation) {
                // After the completion, so the line can say "done" when the task is.
                await startNotice
                await preConfigOriginNotice.postPreConfigResultNotice({
                    db: admin.firestore(),
                    origin: originConversation,
                    projectId,
                    taskId,
                    userId,
                    result,
                    taskCompletion,
                })
            }

            const totalFunctionTime = Date.now() - functionEntryTime
            console.log('🎯 [TIMING] generatePreConfigTaskResultSecondGen COMPLETE', {
                totalFunctionTime: `${totalFunctionTime}ms`,
                entryTime: functionEntryTime,
                completionTime: Date.now(),
            })

            return taskCompletion ? { ...result, taskCompletion } : result
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.getAssistantDelegationDescriptionStatusSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')

        const projectId = typeof data?.projectId === 'string' ? data.projectId.trim() : ''
        const assistantId = typeof data?.assistantId === 'string' ? data.assistantId.trim() : ''
        if (!projectId || !assistantId) {
            throw new HttpsError('invalid-argument', 'projectId and assistantId are required')
        }

        await assertAssistantProjectAccess(auth.uid, projectId, assistantId)

        const {
            collectAssistantDelegationInputs,
            buildDelegationInputHash,
            buildDelegationCapabilitiesSummaryFromTasks,
            buildLegacyDelegationToolDescription,
            getEffectiveDelegationDescriptionSource,
            normalizeText,
        } = require('./Assistant/delegationToolDescriptionHelper')

        let inputs
        try {
            inputs = await collectAssistantDelegationInputs(projectId, assistantId)
        } catch (error) {
            if (error?.message === 'Assistant not found') {
                throw new HttpsError('not-found', 'Assistant not found')
            }
            throw error
        }
        const currentInputHash = buildDelegationInputHash(inputs)
        const assistant = inputs.assistant || {}
        const manual = normalizeText(assistant.delegationToolDescriptionManual, 1000)
        const storedInputHash = normalizeText(assistant.delegationToolDescriptionInputHash, 120)
        const isStale = !manual && storedInputHash !== currentInputHash

        let projectName = projectId
        try {
            const projectDoc = await admin.firestore().doc(`projects/${projectId}`).get()
            if (projectDoc.exists) {
                projectName = normalizeText(projectDoc.data()?.name, 120) || projectId
            }
        } catch (_) {}

        const capabilitiesSummary = buildDelegationCapabilitiesSummaryFromTasks(inputs.tasks || [])
        const legacyDescription = buildLegacyDelegationToolDescription({
            displayName: assistant.displayName,
            projectName,
            projectId,
            assistantDescription: assistant.description,
            capabilitiesSummary,
        })
        const effectiveDescription = manual || legacyDescription

        return {
            projectId,
            assistantId,
            delegationToolDescriptionManual: manual,
            delegationToolDescriptionGenerated: normalizeText(assistant.delegationToolDescriptionGenerated, 1000),
            delegationToolDescriptionGeneratedAt: assistant.delegationToolDescriptionGeneratedAt || null,
            delegationToolDescriptionInputHash: storedInputHash,
            currentInputHash,
            isStale,
            effectiveDescription,
            effectiveSource: getEffectiveDelegationDescriptionSource(assistant),
        }
    }
)

exports.generateAssistantDelegationDescriptionSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')

        const projectId = typeof data?.projectId === 'string' ? data.projectId.trim() : ''
        const assistantId = typeof data?.assistantId === 'string' ? data.assistantId.trim() : ''
        const language = typeof data?.language === 'string' ? data.language : 'en'
        if (!projectId || !assistantId) {
            throw new HttpsError('invalid-argument', 'projectId and assistantId are required')
        }

        await assertAssistantProjectAccess(auth.uid, projectId, assistantId, { forWrite: true })

        const {
            collectAssistantDelegationInputs,
            buildDelegationInputHash,
            generateDelegationDescription,
            getEffectiveDelegationDescriptionSource,
            normalizeText,
        } = require('./Assistant/delegationToolDescriptionHelper')

        let inputs
        try {
            inputs = await collectAssistantDelegationInputs(projectId, assistantId)
        } catch (error) {
            if (error?.message === 'Assistant not found') {
                throw new HttpsError('not-found', 'Assistant not found')
            }
            throw error
        }
        const currentInputHash = buildDelegationInputHash(inputs)
        const generatedText = await generateDelegationDescription(inputs, language)
        const generatedAt = Date.now()

        await inputs.assistantRef.update({
            delegationToolDescriptionManual: generatedText,
            delegationToolDescriptionGenerated: generatedText,
            delegationToolDescriptionGeneratedAt: generatedAt,
            delegationToolDescriptionInputHash: currentInputHash,
            lastEditionDate: generatedAt,
            lastEditorId: auth.uid,
        })

        const updatedAssistant = {
            ...(inputs.assistant || {}),
            delegationToolDescriptionGenerated: generatedText,
            delegationToolDescriptionGeneratedAt: generatedAt,
            delegationToolDescriptionInputHash: currentInputHash,
        }

        return {
            projectId,
            assistantId,
            delegationToolDescriptionManual: normalizeText(generatedText, 1000),
            delegationToolDescriptionGenerated: normalizeText(generatedText, 1000),
            delegationToolDescriptionGeneratedAt: generatedAt,
            delegationToolDescriptionInputHash: currentInputHash,
            currentInputHash,
            isStale: false,
            effectiveDescription: normalizeText(generatedText, 1000),
            effectiveSource: getEffectiveDelegationDescriptionSource({
                ...updatedAssistant,
                delegationToolDescriptionManual: generatedText,
            }),
        }
    }
)

exports.discoverExternalToolsSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }

        const sourceUrl = data?.url
        if (typeof sourceUrl !== 'string' || !sourceUrl.trim()) {
            throw new HttpsError('invalid-argument', 'A valid HTTPS URL is required')
        }

        try {
            const { discoverExternalToolsFromUrl } = require('./Assistant/externalToolsDiscovery')
            return await discoverExternalToolsFromUrl(sourceUrl)
        } catch (error) {
            console.error('discoverExternalToolsSecondGen failed:', error)
            throw new HttpsError('internal', error.message || 'Failed to discover external tools')
        }
    }
)

exports.generateBotDailyTopicCommentSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '2GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (auth) {
            const admin = require('firebase-admin')
            const { generateBotDailyTopicFirstComment } = require('./Assistant/assistantDailyTopic')
            const { resolveDailyTopicRequest } = require('./Assistant/dailyTopicAccess')

            // Security audit 2026-11: the run is always the caller's own daily recap; the user,
            // topic, recipients and prompt date labels are derived, never taken from request.data.
            const {
                userId,
                startDate,
                endDate,
                todayDate,
                lastSessionDate,
                objectId,
                userIdsToNotify,
                language,
                assistantId,
            } = await resolveDailyTopicRequest(admin.firestore(), request)

            return await generateBotDailyTopicFirstComment(
                admin,
                userId,
                startDate,
                endDate,
                todayDate,
                lastSessionDate,
                objectId,
                userIdsToNotify,
                language,
                assistantId
            )
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

//VIDEOS

exports.convertVideosSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '4GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const admin = require('firebase-admin')
            const { convertVideos, VideoConversionError } = require('./videosHelper')
            try {
                return await convertVideos(admin, data, auth.uid)
            } catch (error) {
                if (error instanceof VideoConversionError) throw new HttpsError(error.code, error.message)
                throw error
            }
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

// Delete video recordings after two weeks. run Sundays at 00:05
exports.removeOldVideosSecondGen = onSchedule(
    {
        schedule: '5 0 * * 0',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const admin = require('firebase-admin')
        const { removeOldRecordings } = require('./videosHelper')
        await removeOldRecordings(admin)
    }
)

//PROJECTS

exports.onCreateProjectSecondGen = onDocumentCreated(
    {
        document: `/projects/{projectId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateProject } = require('./Projects/onCreateProjectFunctions')
        const project = { id: event.params.projectId, ...event.data.data() }
        await onCreateProject(project)
    }
)

exports.onUpdateProjectSecondGen = onDocumentUpdated(
    {
        document: 'projects/{projectId}',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const { onUpdateProject } = require('./Projects/onUpdateProjectFunctions')
        const { mapProjectData } = require('./Utils/MapDataFuncions')

        const projectId = event.params.projectId
        const { attachMemberRemoval } = require('./Users/memberRemovalRequest')
        const withMemberRemoval = data => attachMemberRemoval(mapProjectData(projectId, data), data)
        const oldProject = withMemberRemoval(event.data.before.data())
        const newProject = withMemberRemoval(event.data.after.data())
        const work = [onUpdateProject(projectId, oldProject, newProject)]
        const { projectBecamePrivate, rotateServeSecretsForProject } = require('./Artifacts/artifactStore')
        if (projectBecamePrivate(event.data.before.data(), event.data.after.data())) {
            // Link viewers lose document access here; their copied artifact addresses must die too (NV-16).
            work.push(
                rotateServeSecretsForProject({ db: admin.firestore(), projectId }).catch(error =>
                    console.error('onUpdateProject: artifact serve secrets not rotated', {
                        projectId,
                        error: error.message,
                    })
                )
            )
        }
        if (JSON.stringify(oldProject.userIds || []) !== JSON.stringify(newProject.userIds || [])) {
            work.push(
                queueProjectAccessProjectionSync(admin.firestore(), projectId, newProject.userIds || [], event.id)
            )
        }
        await Promise.all(work)
    }
)

exports.reconcileDayRateStatisticsSecondGen = onDocumentWritten(
    {
        document: 'statistics/{projectId}/{userId}/{dateKey}',
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        retry: true,
    },
    async event => {
        const { reconcileDayRateStatisticsOnWrite } = require('./Tasks/dayRateStatistics')
        return reconcileDayRateStatisticsOnWrite({
            db: admin.firestore(),
            ...event.params,
            before: event.data.before.data(),
            after: event.data.after.data(),
        })
    }
)

// Day-rate days (docs/claude/notes-tasks-feeds.md): the server is their only writer. The trigger
// above applies the cap as statistics change; this callable serves the app's new-day popup and the
// statistics and project settings buttons, acting only on the signed-in member's own days.
exports.reconcileDayRateDaysSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { resolveDayRateRequest } = require('./Tasks/dayRateAccess')
        const { runDayRateRequest } = require('./Tasks/dayRateCatchUp')
        const db = admin.firestore()
        const { userId, projectId, action, dateKey } = await resolveDayRateRequest(db, request)
        // Stops between days well before the timeout; the next call or hourly run continues.
        return runDayRateRequest({ db, projectId, userId, action, dateKey, deadline: Date.now() + 480 * 1000 })
    }
)

// Hourly, so every member's finished day gets its top-up within the hour after their local midnight,
// whether or not they open the app. Each run continues from the per-user cursor.
exports.catchUpDayRateDaysSecondGen = onSchedule(
    {
        schedule: '7 * * * *',
        timeZone: 'UTC',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { runDayRateCatchUp } = require('./Tasks/dayRateCatchUp')
        const summary = await runDayRateCatchUp({ db: admin.firestore(), deadline: Date.now() + 420 * 1000 })
        console.log('[dayRate] hourly catch-up', summary)
    }
)

// Unread badges: mirror each user's per-project counters into one document the client watches
// (functions/Feeds/activityUnreadSummary.js). Small and idempotent, so no retries and a short timeout.
exports.mirrorFeedsCountToUnreadSummarySecondGen = onDocumentWritten(
    { document: 'feedsCount/{projectId}/{userId}/{tab}', timeoutSeconds: 60, memory: '256MiB', region: 'europe-west1' },
    async event => {
        const { mirrorFeedsCount } = require('./Feeds/activityUnreadSummary')
        const { queueRedUpdates } = require('./PushNotifications/redPushQueue')
        await Promise.all([
            mirrorFeedsCount(event.params),
            queueRedUpdates(admin.firestore(), event.params, event.data.before.data(), event.data.after.data()).catch(
                error => console.error('redPush: updates not queued', { error: error.message })
            ),
        ])
    }
)

exports.mirrorChatNotificationToUnreadSummarySecondGen = onDocumentWritten(
    {
        document: 'chatNotifications/{projectId}/{userId}/{commentId}',
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const { mirrorChatNotification } = require('./Feeds/activityUnreadSummary')
        const { refreshWidgetsOnUnreadChange } = require('./IosWidget/widgetPush')
        const { queueRedMessage } = require('./PushNotifications/redPushQueue')
        const { before, after } = event.data
        await Promise.all([
            mirrorChatNotification(event.params),
            refreshWidgetsOnUnreadChange(event.params.userId, before.data(), after.data()),
            queueRedMessage(admin.firestore(), event.params, before.data(), after.data()).catch(error =>
                console.error('redPush: message not queued', { error: error.message })
            ),
        ])
    }
)

exports.processFirestoreAccessProjectionJobSecondGen = onDocumentWritten(
    {
        document: `${ACCESS_PROJECTION_JOBS_COLLECTION}/{projectId}`,
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const after = event.data?.after
        if (!after?.exists || after.data()?.status !== 'pending') return

        const db = admin.firestore()
        const leaseId = `${event.id}:${Date.now()}`
        const job = await acquireAccessProjectionJob(db, after.ref, leaseId)
        if (!job) return

        try {
            const { synchronizeProjectAccessProjectionPage } = require('./shared/objectAccessProjection')
            const result = await synchronizeProjectAccessProjectionPage(
                db,
                job.projectId || event.params.projectId,
                job.projectUserIds || [],
                job.cursor
            )
            await releaseAccessProjectionJob(db, after.ref, leaseId, {
                status: result.done ? 'complete' : 'pending',
                cursor: result.cursor,
                scanned: admin.firestore.FieldValue.increment(result.scanned),
                updated: admin.firestore.FieldValue.increment(result.updated),
                completedAt: result.done ? admin.firestore.FieldValue.serverTimestamp() : null,
                lastError: admin.firestore.FieldValue.delete(),
            })
        } catch (error) {
            await releaseAccessProjectionJob(db, after.ref, leaseId, {
                status: 'pending',
                lastError: String(error?.message || error).slice(0, 1000),
            })
            throw error
        }
    }
)

exports.resumeStalledFirestoreAccessProjectionJobsSecondGen = onSchedule(
    {
        schedule: '*/10 * * * *',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const db = admin.firestore()
        const snapshot = await db
            .collection(ACCESS_PROJECTION_JOBS_COLLECTION)
            .where('leaseExpiresAt', '<=', Timestamp.now())
            .limit(25)
            .get()
        if (snapshot.empty) return

        const writer = db.bulkWriter()
        snapshot.docs.forEach(jobDoc => {
            if (jobDoc.data()?.status !== 'processing') return
            writer.update(jobDoc.ref, {
                status: 'pending',
                leaseId: admin.firestore.FieldValue.delete(),
                leaseExpiresAt: admin.firestore.FieldValue.delete(),
                lastError: 'Projection page lease expired and was resumed',
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            })
        })
        await writer.close()
    }
)

// Projection schema changes need to repair existing objects as well as new writes. This durable,
// paged migration queues every project through the same projection worker used for membership
// changes. It becomes a cheap no-op after the current schema version is complete.
exports.queueFirestoreAccessProjectionSchemaMigrationSecondGen = onSchedule(
    {
        schedule: '*/10 * * * *',
        timeoutSeconds: 300,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const db = admin.firestore()
        const migrationId = `schema-v${ACCESS_PROJECTION_SCHEMA_VERSION}`
        const migrationRef = db.doc(`${ACCESS_PROJECTION_SCHEMA_MIGRATIONS_COLLECTION}/${migrationId}`)
        const leaseId = `${event.id}:${Date.now()}`
        const now = Date.now()

        const migration = await db.runTransaction(async transaction => {
            const snapshot = await transaction.get(migrationRef)
            const data = snapshot.data() || {}
            if (data.status === 'complete') return null
            if (data.leaseExpiresAt?.toMillis?.() > now) return null

            transaction.set(
                migrationRef,
                {
                    schemaVersion: ACCESS_PROJECTION_SCHEMA_VERSION,
                    status: 'processing',
                    projectCursor: data.projectCursor || null,
                    queuedProjects: data.queuedProjects || 0,
                    leaseId,
                    leaseExpiresAt: Timestamp.fromMillis(now + ACCESS_PROJECTION_SCHEMA_MIGRATION_LEASE_MS),
                    startedAt: data.startedAt || admin.firestore.FieldValue.serverTimestamp(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                },
                { merge: true }
            )
            return data
        })
        if (!migration) return

        let projectsQuery = db
            .collection('projects')
            .orderBy(admin.firestore.FieldPath.documentId())
            .limit(ACCESS_PROJECTION_SCHEMA_MIGRATION_BATCH_SIZE)
        if (migration.projectCursor) projectsQuery = projectsQuery.startAfter(migration.projectCursor)

        const projectsSnapshot = await projectsQuery.get()
        const { getInitialProjectionCursor } = require('./shared/objectAccessProjection')
        const writer = db.bulkWriter()
        projectsSnapshot.docs.forEach(projectDoc => {
            const projectData = projectDoc.data() || {}
            writer.set(db.doc(`${ACCESS_PROJECTION_JOBS_COLLECTION}/${projectDoc.id}`), {
                projectId: projectDoc.id,
                projectUserIds: Array.isArray(projectData.userIds) ? projectData.userIds : [],
                generation: `${migrationId}:${projectDoc.id}`,
                status: 'pending',
                cursor: getInitialProjectionCursor(),
                scanned: 0,
                updated: 0,
                queuedAt: admin.firestore.FieldValue.serverTimestamp(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            })
        })
        await writer.close()

        const lastProjectId =
            projectsSnapshot.docs[projectsSnapshot.docs.length - 1]?.id || migration.projectCursor || null
        const done = projectsSnapshot.size < ACCESS_PROJECTION_SCHEMA_MIGRATION_BATCH_SIZE
        await db.runTransaction(async transaction => {
            const snapshot = await transaction.get(migrationRef)
            if (snapshot.data()?.leaseId !== leaseId) return
            transaction.update(migrationRef, {
                status: done ? 'complete' : 'pending',
                projectCursor: lastProjectId,
                queuedProjects: admin.firestore.FieldValue.increment(projectsSnapshot.size),
                completedAt: done ? admin.firestore.FieldValue.serverTimestamp() : null,
                leaseId: admin.firestore.FieldValue.delete(),
                leaseExpiresAt: admin.firestore.FieldValue.delete(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            })
        })
    }
)

exports.onDeleteProjectSecondGen = onDocumentDeleted(
    {
        document: 'projects/{projectId}',
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteProject } = require('./Projects/onDeleteProjectFunctions')
        const { projectId } = event.params
        await onDeleteProject(projectId)
    }
)

//USERS

exports.onCreateUserSecondGen = onDocumentCreated(
    {
        document: `/users/{userId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateUser } = require('./Users/onCreateUserFunctions')
        const { userId } = event.params
        const user = { ...event.data.data(), uid: userId }
        await onCreateUser(user)
    }
)

exports.onUpdateUserSecondGen = onDocumentUpdated(
    {
        document: 'users/{userId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onUpdateUser } = require('./Users/onUpdateUserFunctions')
        const { userId } = event.params
        await onUpdateUser(userId, event.data)
    }
)

exports.onDeleteUserSecondGen = onDocumentDeleted(
    {
        document: 'users/{userId}',
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteUser } = require('./Users/onDeleteUserFunctions')
        const { userId } = event.params
        const user = { ...event.data.data(), uid: userId }
        await onDeleteUser(user)
    }
)

//CHATS

exports.onCreateChatSecondGen = onDocumentCreated(
    {
        document: `chatObjects/{projectId}/chats/{chatId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateChat } = require('./Chats/onCreateChatFunctions')
        const { projectId, chatId } = event.params
        const chat = { ...event.data.data(), id: chatId }
        await Promise.all([onCreateChat(projectId, chat), synchronizeAccessProjection(event, null, 'usersFollowing')])
    }
)

exports.onUpdateChatSecondGen = onDocumentUpdated(
    {
        document: 'chatObjects/{projectId}/chats/{chatId}',
        timeoutSeconds: 540,
        memory: '256MB',
        maxInstances: 100,
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        const { onUpdateChat } = require('./Chats/onUpdateChatFunctions')
        const { refreshWidgetsOnAssistantMessage } = require('./IosWidget/widgetPush')
        const { projectId, chatId } = event.params
        await Promise.all([
            onUpdateChat(projectId, chatId, event.data),
            refreshWidgetsOnAssistantMessage(event.data.before.data(), event.data.after.data()),
            synchronizeAccessProjection(event, null, 'usersFollowing'),
            invalidateThreadSourceOnChatChange(event, 'updated'),
        ])
    }
)

exports.onDeleteChatSecondGen = onDocumentDeleted(
    {
        document: 'chatObjects/{projectId}/chats/{chatId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteChat } = require('./Chats/onDeleteChatFunctions')
        const { projectId, chatId } = event.params
        const chat = { ...event.data.data(), id: chatId }
        await Promise.all([onDeleteChat(projectId, chat), invalidateThreadSourceOnChatChange(event, 'deleted')])
    }
)

//TASKS

exports.onCreateTaskSecondGen = onDocumentCreated(
    {
        document: `items/{projectId}/tasks/{taskId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateTask } = require('./Tasks/onCreateTaskFunctions')
        const { projectId, taskId } = event.params
        const task = { ...event.data.data(), id: taskId }
        await Promise.all([
            onCreateTask(task, projectId),
            synchronizeAccessProjection(event, 'observersIds', null, true),
        ])
    }
)

// Manual calendar-task project and Goal moves carry durable feedback markers on the copied task.
// A separate idempotent trigger turns those markers into learned routing rules without delaying or
// endangering the move itself. `retry` is safe because each feedback document and config revision
// is committed transactionally.
exports.onCreateCalendarProjectRoutingFeedbackSecondGen = onDocumentCreated(
    {
        document: 'items/{projectId}/tasks/{taskId}',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
        retry: true,
    },
    async event => {
        const taskData = event.data.data() || {}
        const hasProjectFeedback = !!taskData?.calendarData?.projectRoutingFeedback
        const hasGoalFeedback = !!taskData?.calendarData?.goalRoutingFeedback
        if (!hasProjectFeedback && !hasGoalFeedback) return

        const { projectId, taskId } = event.params
        const task = { ...taskData, id: taskId }
        const captures = []
        if (hasProjectFeedback) {
            const { captureCalendarProjectRoutingFeedback } = require('./GoogleCalendar/calendarProjectRoutingFeedback')
            captures.push(captureCalendarProjectRoutingFeedback({ task, taskProjectId: projectId }))
        }
        if (hasGoalFeedback) {
            const { captureCalendarGoalRoutingFeedback } = require('./GoogleCalendar/calendarGoalRoutingFeedback')
            captures.push(captureCalendarGoalRoutingFeedback({ task, taskProjectId: projectId }))
        }
        await Promise.all(captures)
    }
)

// Same-project Goal picker actions update an existing task rather than creating a copy. Consume a
// new marker only when its feedback id changes; other task updates can safely pass through.
// Calendar goal-routing feedback used to be its own onDocumentUpdated trigger on the same
// `items/{projectId}/tasks/{taskId}` path, so every task update paid for two invocations
// (387k and 464k in August 2026) and the second one returned immediately almost every time.
// It now rides along inside onUpdateTaskSecondGen; the capture itself is unchanged.
// Gold for moving a task forward is granted here, from what the server saw, never on a request from
// the browser (AT-2978; Gold/serverGoldRewards.js). Idempotent per task step and recipient.
async function awardTaskProgressGoldIfChanged(event) {
    const before = event.data.before.data()
    const after = event.data.after.data()
    const { resolveTaskProgressReward, awardTaskProgressGold } = require('./Gold/serverGoldRewards')
    const { projectId, taskId } = event.params
    if (!resolveTaskProgressReward(taskId, before, after)) return
    try {
        const { earnGold } = require('./Gold/goldHelper')
        await awardTaskProgressGold({ db: admin.firestore(), earnGold, projectId, taskId, before, after })
    } catch (error) {
        console.error('[onUpdateTask] task progress Gold reward failed', {
            projectId,
            taskId,
            error: error?.message || error,
        })
    }
}

async function captureCalendarGoalRoutingFeedbackIfChanged(event) {
    const previousTaskData = event.data.before.data() || {}
    const taskData = event.data.after.data() || {}
    const previousFeedbackId = previousTaskData?.calendarData?.goalRoutingFeedback?.feedbackId
    const feedbackId = taskData?.calendarData?.goalRoutingFeedback?.feedbackId
    if (!feedbackId || feedbackId === previousFeedbackId) return

    const { captureCalendarGoalRoutingFeedback } = require('./GoogleCalendar/calendarGoalRoutingFeedback')
    const { projectId, taskId } = event.params
    try {
        await captureCalendarGoalRoutingFeedback({
            task: { ...taskData, id: taskId },
            previousTask: { ...previousTaskData, id: taskId },
            taskProjectId: projectId,
        })
    } catch (error) {
        console.error('[onUpdateTask] calendar goal routing feedback capture failed', {
            projectId,
            taskId,
            error: error?.message || error,
        })
    }
}

// AT-2916: keeps `vmSessions.taskDone` in step so the Anna VM overview shows paused VMs on open
// tasks only, like the task list does. Writes only when a VM task's `done` flips; never fails the
// trigger, since the task update itself has already happened.
async function syncVmSessionTaskDoneIfChanged(event) {
    try {
        const { syncVmSessionTaskDoneOnTaskUpdate } = require('./Assistant/vmTaskSessionMarker')
        await syncVmSessionTaskDoneOnTaskUpdate({
            projectId: event.params.projectId,
            taskId: event.params.taskId,
            before: event.data.before.data() || {},
            after: event.data.after.data() || {},
        })
    } catch (error) {
        console.warn('[onUpdateTask] VM session task state sync failed', { error: error?.message || error })
    }
}

// AT-3165: an email task's Gmail star goes when the task reaches Done (`inDone`, not a workflow step)
// and comes back when it is reopened. Acts only on the star the server recorded in the mailbox
// owner's registry (Gmail/gmailTaskStar.js), never on the task's member-writable gmailData alone.
// Cheap for every other update: returns before any read unless `inDone` flipped on an email task.
async function syncGmailTaskStarIfDoneChanged(event) {
    const before = event.data.before.data() || {}
    const after = event.data.after.data() || {}
    if ((before.inDone === true) === (after.inDone === true)) return
    if (!before.gmailData && !after.gmailData) return
    const { syncTaskEmailStarOnTaskUpdate } = require('./Gmail/gmailTaskStar')
    await syncTaskEmailStarOnTaskUpdate({
        projectId: event.params.projectId,
        taskId: event.params.taskId,
        before,
        after,
    })
}

// AT-3193: the reminder task of a sent email that waits for a reply. The user changing its reminder
// date is the per-thread follow-up date; completing it stops the waiting. Returns before any read
// unless the task carries the follow-up marker and its dueDate or done state changed.
async function syncSentEmailFollowUpIfChanged(event) {
    const before = event.data.before.data() || {}
    const after = event.data.after.data() || {}
    if (!before.emailFollowUp && !after.emailFollowUp) return
    try {
        const { syncFollowUpOnTaskUpdate } = require('./Gmail/sentEmailFollowUp/sentEmailFollowUps')
        await syncFollowUpOnTaskUpdate({
            db: admin.firestore(),
            projectId: event.params.projectId,
            taskId: event.params.taskId,
            before,
            after,
        })
    } catch (error) {
        console.warn('[onUpdateTask] sent email follow-up sync failed', { error: error?.message || error })
    }
}

exports.onUpdateTaskSecondGen = onDocumentUpdated(
    {
        document: 'items/{projectId}/tasks/{taskId}',
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event, ['projectId'])) return
        const { onUpdateTask } = require('./Tasks/onUpdateTaskFunctions')
        const { projectId, taskId } = event.params
        await Promise.all([
            onUpdateTask(taskId, projectId, event.data, event.id),
            synchronizeAccessProjection(event, 'observersIds', null, true),
            captureCalendarGoalRoutingFeedbackIfChanged(event),
            awardTaskProgressGoldIfChanged(event),
            syncVmSessionTaskDoneIfChanged(event),
            syncGmailTaskStarIfDoneChanged(event),
            syncSentEmailFollowUpIfChanged(event),
            reconcileFeedPrivacy(event, 'tasks'),
            invalidateKnowledgeSourcesOnUpdate(event, 'tasks'),
            require('./Tasks/inboxDayDataset').recordInboxPostponesIfChanged(event),
            require('./Tasks/inboxDayDataset').recordInboxPriorityChange(event),
        ])
    }
)

exports.onCreateObjectCommentSecondGen = onDocumentCreated(
    {
        document: 'chatComments/{projectId}/{objectType}/{objectId}/comments/{commentId}',
        retry: true,
        timeoutSeconds: 120,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { projectId, objectType, objectId, commentId } = event.params
        // AT-3249: a new Assistant Chat topic takes its subject from the creator's first prompt.
        // Started first and awaited last so the model call does not delay the steps below; it never
        // throws, and its marker makes a redelivered event a no-op.
        const autoTitleRun =
            objectType === 'topics'
                ? require('./Chats/quickTopicAutoTitle').maybeAutoTitleQuickTopic({
                      db: admin.firestore(),
                      projectId,
                      objectType,
                      objectId,
                      commentId,
                      comment: event.data.data() || {},
                  })
                : null
        if (objectType === 'tasks') {
            const { captureTaskPriorityCommentFeedback } = require('./Assistant/taskPriorityLearning')
            try {
                await captureTaskPriorityCommentFeedback({
                    projectId,
                    taskId: objectId,
                    commentId,
                    commentData: event.data.data() || {},
                })
            } catch (error) {
                console.warn('Task priority learning comment feedback capture failed', {
                    projectId,
                    taskId: objectId,
                    commentId,
                    error: error.message,
                })
            }
        }
        // A member's comment in a guide earns Gold, granted here rather than on a request from the
        // browser (AT-2978; Gold/serverGoldRewards.js). Idempotent per comment, so a retry pays once.
        try {
            const { awardCommentGold } = require('./Gold/serverGoldRewards')
            const { earnGold } = require('./Gold/goldHelper')
            const { getObjectDocPath } = require('./shared/privacyAccess')
            await awardCommentGold({
                db: admin.firestore(),
                earnGold,
                getObjectDocPath,
                projectId,
                objectType,
                objectId,
                commentId,
                comment: event.data.data() || {},
            })
        } catch (error) {
            console.error('[onCreateObjectComment] comment Gold reward failed', {
                projectId,
                objectType,
                objectId,
                commentId,
                error: error?.message || error,
            })
        }
        const { isReplyCandidate, enqueueAssistantCommentReply } = require('./Assistant/assistantCommentReply')
        if (isReplyCandidate(event.data.data())) {
            await enqueueAssistantCommentReply({ projectId, objectType, objectId, commentId })
        }
        // A user message whose client was about to start the assistant is checked again shortly after,
        // in case that client never got its request out (see Assistant/assistantMissedRunCatchUp.js).
        const {
            isMissedRunCandidate,
            enqueueMissedAssistantRunCheck,
        } = require('./Assistant/assistantMissedRunCatchUp')
        const commentData = event.data.data() || {}
        if (isMissedRunCandidate(commentData, { projectId, objectType, objectId })) {
            await enqueueMissedAssistantRunCheck({ projectId, objectType, objectId, commentId }, commentData)
        }
        if (autoTitleRun) await autoTitleRun
    }
)

exports.onDeleteTaskSecondGen = onDocumentDeleted(
    {
        document: 'items/{projectId}/tasks/{taskId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteTask } = require('./Tasks/onDeleteTaskFunctions')
        const { projectId, taskId } = event.params
        const task = { ...event.data.data(), id: taskId }
        await Promise.all([
            onDeleteTask(projectId, task),
            invalidateKnowledgeSourcesOnDelete(event, 'tasks'),
            // AT-3165: a deleted email task takes its Gmail star with it (a project move keeps it).
            task.gmailData
                ? require('./Gmail/gmailTaskStar').syncTaskEmailStarOnTaskDelete({ projectId, taskId, task })
                : null,
        ])
    }
)

// Runs the assistant for tasks that landed on an AI workflow step, then moves each task on.
// Queued by enqueueWorkflowAiRunIfNeeded from onUpdateTask into workflowAiRuns.
//
// A poller rather than an onDocumentCreated trigger on that collection: event-triggered functions are
// capped at 540s, so a trigger cannot host an assistant run at all — a longer one is rejected outright
// at deploy time while the rest of the deploy succeeds, which is exactly how these runs silently
// stopped executing in production. Scheduled execution is how checkRecurringAssistantTasks already
// runs assistant work. Every minute, so a task waits at most ~60s for its step to start.
//
// The run here is sized to SCHEDULED_PROMPT_MAX_RUN_WALL_CLOCK_MS (25 min), not the full interactive
// 55: Cloud Scheduler's attempt deadline caps at 1800s and then retries, so a longer run would be
// invoked a second time concurrently rather than simply finishing.
exports.retryWorkflowAiRunSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')

        const { projectId, taskId } = data || {}
        if (!projectId || !taskId) throw new HttpsError('invalid-argument', 'projectId and taskId are required')

        await assertObjectAccess(admin.firestore(), auth.uid, projectId, 'tasks', taskId)
        const { retryFailedWorkflowAiRun } = require('./Tasks/workflowAiStep')
        // The signed-in caller pays for (and acts in) a retried assistant workflow run.
        const runId = await retryFailedWorkflowAiRun(projectId, taskId, auth.uid)
        return { success: true, runId }
    }
)

exports.runWorkflowAiStepsSecondGen = onSchedule(
    {
        schedule: '* * * * *',
        timeZone: 'UTC',
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async () => {
        const { dispatchPendingWorkflowAiRuns } = require('./Tasks/workflowAiStep')
        await dispatchPendingWorkflowAiRuns()
    }
)

// Close the short pre-VM ordering window too: a workflow may first park on the chat assistant lock,
// then switch to the VM job that assistant dispatched. Whichever one settles last triggers a re-check.
exports.onUpdateWorkflowAssistantRunSecondGen = onDocumentUpdated(
    {
        document: 'assistantRunLocks/{runId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const { resolveWorkflowRunsForAssistantRunUpdate } = require('./Tasks/workflowAiStep')
        await resolveWorkflowRunsForAssistantRunUpdate(event.data.before.data() || {}, event.data.after.data() || {})
    }
)

// Backstop: a worker that dies without settling would leave its task parked on the AI step.
exports.sweepStalledWorkflowAiRunsSecondGen = onSchedule(
    {
        schedule: '*/10 * * * *',
        timeZone: 'UTC',
        region: 'europe-west1',
        timeoutSeconds: 300,
        memory: '256MiB',
    },
    async () => {
        const { sweepStalledWorkflowAiRuns } = require('./Tasks/workflowAiStep')
        await sweepStalledWorkflowAiRuns()
    }
)

//ASSISTANTS

exports.onCreateAssistantSecondGen = onDocumentCreated(
    {
        document: `assistants/{projectId}/items/{assistantId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateAssistant } = require('./Assistants/onCreateAssistantFunctions')
        const { projectId, assistantId } = event.params
        const assistant = { ...event.data.data(), uid: assistantId }
        await onCreateAssistant(projectId, assistant)
    }
)

exports.onUpdateAssistantSecondGen = onDocumentUpdated(
    {
        document: 'assistants/{projectId}/items/{assistantId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onUpdateAssistant } = require('./Assistants/onUpdateAssistantFunctions.js')
        const { projectId, assistantId } = event.params
        await onUpdateAssistant(projectId, assistantId, event.data)
    }
)

exports.onDeleteAssistantSecondGen = onDocumentDeleted(
    {
        document: 'assistants/{projectId}/items/{assistantId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteAssistant } = require('./Assistants/onDeleteAssistantFunctions.js')
        const { projectId, assistantId } = event.params
        const assistant = { ...event.data.data(), uid: assistantId }
        await onDeleteAssistant(projectId, assistant)
    }
)

// The alldone.team specialists (Connor, Judy, Ricky) as assistant templates, kept in line with
// alldone.team's catalog; templateSync then carries changes into every project copy. Hourly is
// cheap (one GET and a few reads; it writes only when the catalog changed).
exports.syncAlldoneTeamSpecialistsSecondGen = onSchedule(
    {
        schedule: '17 * * * *',
        timeZone: 'UTC',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { syncAlldoneTeamSpecialists } = require('./Assistants/alldoneTeamSpecialists')
        const result = await syncAlldoneTeamSpecialists({ db: admin.firestore() })
        console.log('alldone.team specialists synced', result)
    }
)

// ASSISTANT TASKS

exports.onCreateAssistantTaskSecondGen = onDocumentCreated(
    {
        document: `assistantTasks/{projectId}/{assistantId}/{assistantTaskId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateAssistantTask } = require('./AssistantTasks/onCreateAssistantTaskFunctions')
        const { projectId, assistantId, assistantTaskId } = event.params
        const assistantTask = { ...event.data.data(), id: assistantTaskId }
        await onCreateAssistantTask(projectId, assistantId, assistantTask)
    }
)

exports.onUpdateAssistantTaskSecondGen = onDocumentUpdated(
    {
        document: `assistantTasks/{projectId}/{assistantId}/{assistantTaskId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onUpdateAssistantTask } = require('./AssistantTasks/onUpdateAssistantTaskFunctions.js')
        const { projectId, assistantId, assistantTaskId } = event.params
        await onUpdateAssistantTask(projectId, assistantId, assistantTaskId, event.data)
    }
)

exports.onDeleteAssistantTaskSecondGen = onDocumentDeleted(
    {
        document: `assistantTasks/{projectId}/{assistantId}/{assistantTaskId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteAssistantTask } = require('./AssistantTasks/onDeleteAssistantTaskFunctions.js')
        const { projectId, assistantId, assistantTaskId } = event.params
        await onDeleteAssistantTask(projectId, assistantId, assistantTaskId, event.data.data())
    }
)

exports.backfillAssistantTemplateSyncSecondGen = onSchedule(
    {
        schedule: 'every 24 hours',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { runTemplateSyncBackfill } = require('./Assistants/templateSync')
        return runTemplateSyncBackfill()
    }
)

//CONTACTS

exports.onCreateContactSecondGen = onDocumentCreated(
    {
        document: `projectsContacts/{projectId}/contacts/{contactId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateContact } = require('./Contacts/onCreateContactFunctions')
        const { projectId, contactId } = event.params
        const contact = { ...event.data.data(), uid: contactId }
        await Promise.all([onCreateContact(projectId, contact), synchronizeAccessProjection(event)])
    }
)

exports.onUpdateContactSecondGen = onDocumentUpdated(
    {
        document: 'projectsContacts/{projectId}/contacts/{contactId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        const { onUpdateContact } = require('./Contacts/onUpdateContactFunctions')
        const { projectId, contactId } = event.params
        await Promise.all([
            onUpdateContact(projectId, contactId, event.data),
            synchronizeAccessProjection(event),
            reconcileFeedPrivacy(event, 'contacts'),
            invalidateKnowledgeSourcesOnUpdate(event, 'contacts'),
        ])
    }
)

exports.onDeleteContactSecondGen = onDocumentDeleted(
    {
        document: 'projectsContacts/{projectId}/contacts/{contactId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteContact } = require('./Contacts/onDeleteContactFunctions')
        const { projectId, contactId } = event.params
        const contact = { ...event.data.data(), uid: contactId }
        await Promise.all([onDeleteContact(projectId, contact), invalidateKnowledgeSourcesOnDelete(event, 'contacts')])
    }
)

//GOALS

exports.onCreateGoalSecondGen = onDocumentCreated(
    {
        document: `goals/{projectId}/items/{goalId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateGoal } = require('./Goals/onCreateGoalFunctions')
        const { projectId, goalId } = event.params
        const goal = { ...event.data.data(), id: goalId }
        await Promise.all([onCreateGoal(projectId, goal), synchronizeAccessProjection(event, 'assigneesIds')])
    }
)

exports.onUpdateGoalSecondGen = onDocumentUpdated(
    {
        document: 'goals/{projectId}/items/{goalId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        const { onUpdateGoal } = require('./Goals/onUpdateGoalFunctions')
        const { projectId, goalId } = event.params
        await Promise.all([
            onUpdateGoal(projectId, goalId, event.data),
            synchronizeAccessProjection(event, 'assigneesIds'),
            reconcileFeedPrivacy(event, 'goals'),
            invalidateKnowledgeSourcesOnUpdate(event, 'goals'),
        ])
    }
)

exports.onDeleteGoalSecondGen = onDocumentDeleted(
    {
        document: 'goals/{projectId}/items/{goalId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteGoal } = require('./Goals/onDeleteGoalFunctions')
        const { projectId, goalId } = event.params
        const goal = { ...event.data.data(), id: goalId }
        await Promise.all([onDeleteGoal(projectId, goal), invalidateKnowledgeSourcesOnDelete(event, 'goals')])
    }
)

//SKILLS

exports.onCreateSkillAccessProjectionSecondGen = onDocumentCreated(
    {
        document: 'skills/{projectId}/items/{skillId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    synchronizeAccessProjection
)

exports.onUpdateSkillAccessProjectionSecondGen = onDocumentUpdated(
    {
        document: 'skills/{projectId}/items/{skillId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        await Promise.all([synchronizeAccessProjection(event), reconcileFeedPrivacy(event, 'skills')])
    }
)

exports.onCreateOkrAccessProjectionSecondGen = onDocumentCreated(
    {
        document: 'okrs/{projectId}/projectOkrs/{okrId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    synchronizeAccessProjection
)

exports.onUpdateOkrAccessProjectionSecondGen = onDocumentUpdated(
    {
        document: 'okrs/{projectId}/projectOkrs/{okrId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        await Promise.all([synchronizeAccessProjection(event), reconcileOkrFeedPrivacy(event)])
    }
)

// An OKR has no feed object of its own: the entries the OKR tools write are lines on the project,
// each carrying the OKR's audience (OKRs/okrToolFeeds.js). When the OKR turns private (or public)
// they follow. Never fails the trigger, like reconcileFeedPrivacy above.
function reconcileOkrFeedPrivacy(event) {
    const { reconcileOkrFeedPrivacyOnUpdate } = require('./OKRs/okrToolFeeds')
    const { projectId, okrId } = event.params
    return reconcileOkrFeedPrivacyOnUpdate({
        projectId,
        okrId,
        before: event.data.before.data() || {},
        after: event.data.after.data() || {},
    }).catch(error =>
        console.error('[feeds privacy] Could not reconcile the Updates entries of an OKR', {
            projectId,
            okrId,
            error: error.message,
        })
    )
}

exports.onCreateProjectFeedAccessProjectionSecondGen = onDocumentCreated(
    {
        document: 'projectsFeeds/{projectId}/{dateId}/{feedId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    synchronizeAccessProjection
)

exports.onUpdateProjectFeedAccessProjectionSecondGen = onDocumentUpdated(
    {
        document: 'projectsFeeds/{projectId}/{dateId}/{feedId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        await synchronizeAccessProjection(event)
    }
)

exports.onCreateInnerFeedAccessProjectionSecondGen = onDocumentCreated(
    {
        document: 'projectsInnerFeeds/{projectId}/{objectType}/{objectId}/feeds/{feedId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        await synchronizeAccessProjection(event)
        const { trimFeedCollection } = require('./Feeds/feedRetention')
        await trimFeedCollection(admin.firestore(), event.data.ref.parent.path)
    }
)

exports.onUpdateInnerFeedAccessProjectionSecondGen = onDocumentUpdated(
    {
        document: 'projectsInnerFeeds/{projectId}/{objectType}/{objectId}/feeds/{feedId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        await synchronizeAccessProjection(event)
    }
)

exports.onCreateAllFeedStoreAccessProjectionSecondGen = onDocumentCreated(
    {
        document: 'feedsStore/{projectId}/all/{feedId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        await synchronizeAccessProjection(event)
        const { trimFeedCollection } = require('./Feeds/feedRetention')
        await trimFeedCollection(admin.firestore(), event.data.ref.parent.path)
    }
)

exports.onUpdateAllFeedStoreAccessProjectionSecondGen = onDocumentUpdated(
    {
        document: 'feedsStore/{projectId}/all/{feedId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        await synchronizeAccessProjection(event)
    }
)

exports.onCreateFollowedFeedStoreAccessProjectionSecondGen = onDocumentCreated(
    {
        document: 'feedsStore/{projectId}/{userId}/feeds/followed/{feedId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        await synchronizeAccessProjection(event)
        const { trimFeedCollection } = require('./Feeds/feedRetention')
        await trimFeedCollection(admin.firestore(), event.data.ref.parent.path)
    }
)

exports.onUpdateFollowedFeedStoreAccessProjectionSecondGen = onDocumentUpdated(
    {
        document: 'feedsStore/{projectId}/{userId}/feeds/followed/{feedId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        await synchronizeAccessProjection(event)
    }
)

exports.onDeleteSkillSecondGen = onDocumentDeleted(
    {
        document: 'skills/{projectId}/items/{skillId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteSkill } = require('./Skills/onDeleteSkillFunctions')
        const { projectId, skillId } = event.params
        const skill = { ...event.data.data(), id: skillId }
        await onDeleteSkill(projectId, skill)
    }
)

//NOTES

exports.onCreateNoteSecondGen = onDocumentCreated(
    {
        document: `noteItems/{projectId}/notes/{noteId}`,
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        const { onCreateNote } = require('./Notes/onCreateNoteFunctions')
        const { projectId, noteId } = event.params
        const note = { ...event.data.data(), id: noteId }
        await Promise.all([
            onCreateNote(projectId, note),
            synchronizeAccessProjection(event, null, 'isVisibleInFollowedFor'),
        ])
    }
)

exports.onUpdateNoteSecondGen = onDocumentUpdated(
    {
        document: 'noteItems/{projectId}/notes/{noteId}',
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
    },
    async event => {
        if (accessProjectionOnly(event)) return
        const { onUpdateNote } = require('./Notes/onUpdateNoteFunctions')
        const { projectId, noteId } = event.params
        await Promise.all([
            onUpdateNote(projectId, noteId, event.data),
            synchronizeAccessProjection(event, null, 'isVisibleInFollowedFor'),
            reconcileFeedPrivacy(event, 'notes'),
            invalidateKnowledgeSourcesOnUpdate(event, 'notes'),
        ])
    }
)

exports.onDeleteNoteSecondGen = onDocumentDeleted(
    {
        document: 'noteItems/{projectId}/notes/{noteId}',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const { onDeleteNote } = require('./Notes/onDeleteNoteFunctions')
        const { projectId, noteId } = event.params
        const note = { ...event.data.data(), id: noteId }
        await Promise.all([onDeleteNote(projectId, note), invalidateKnowledgeSourcesOnDelete(event, 'notes')])
    }
)

//ARTIFACTS

// Artifacts are created server-side with their access projection already written (see
// Artifacts/artifactStore.js), so the create trigger only makes them findable in search. An update
// keeps the projection in step, rotates the serve secret whenever somebody loses read access, ends
// the public link when the artifact is made private and re-indexes the artifact when something
// search shows changed.
exports.onCreateArtifactSecondGen = onDocumentCreated(
    {
        document: 'artifactItems/{projectId}/artifacts/{artifactId}',
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const { indexArtifactForSearch } = require('./Artifacts/artifactSearch')
        const { projectId, artifactId } = event.params
        await indexArtifactForSearch({ projectId, artifactId, artifact: event.data.data() || {} }).catch(error =>
            console.error('[artifacts] Could not index the artifact for search', {
                projectId,
                artifactId,
                error: error.message,
            })
        )
    }
)

exports.onUpdateArtifactSecondGen = onDocumentUpdated(
    {
        document: 'artifactItems/{projectId}/artifacts/{artifactId}',
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const admin = require('firebase-admin')
        const {
            rotateServeSecretOnLostReaders,
            withdrawPublicLinkWhenMadePrivate,
        } = require('./Artifacts/artifactStore')
        const { artifactSearchUpdateNeeded, indexArtifactForSearch } = require('./Artifacts/artifactSearch')
        const { recordMetadataHistory } = require('./Artifacts/artifactHistory')
        const { isArtifactDeletionStampOnly } = require('./Artifacts/artifactFeedModel')
        const {
            reconcileArtifactFeedObjectsPrivacy,
            recordArtifactMetadataFeeds,
        } = require('./Artifacts/artifactFeeds')
        const { projectId, artifactId } = event.params
        const before = event.data.before.data() || {}
        const after = event.data.after.data() || {}
        // Whoever deletes an artifact stamps it first (artifactFeedModel.js); the delete follows at
        // once, and nothing here may write to a document that is going (a projection write would
        // bring a stub of it back).
        if (isArtifactDeletionStampOnly(before, after)) return
        // The entries keep the event's own time, so a redelivery writes the same documents.
        const eventTime = Date.parse(event.time) || Date.now()
        await Promise.all([
            synchronizeAccessProjection(event, null, 'isVisibleInFollowedFor'),
            recordMetadataHistory({
                db: admin.firestore(),
                projectId,
                artifactId,
                before,
                after,
                eventId: event.id,
            }).catch(error =>
                console.error('[artifacts] Could not record the artifact history', {
                    projectId,
                    artifactId,
                    error: error.message,
                })
            ),
            // Renamed, described, made private or shared: the Updates entry next to the history entry.
            recordArtifactMetadataFeeds({
                db: admin.firestore(),
                projectId,
                artifactId,
                before,
                after,
                eventId: event.id,
                now: eventTime,
            }).catch(error =>
                console.warn('[artifacts] Could not write the Updates entry of a metadata edit', {
                    projectId,
                    artifactId,
                    error: error.message,
                })
            ),
            // A change of audience reaches the stored activity: the entries, then the day cards.
            reconcileFeedPrivacy(event, 'artifacts'),
            reconcileArtifactFeedObjectsPrivacy({ db: admin.firestore(), projectId, artifactId, before, after }).catch(
                error =>
                    console.error('[artifacts] Could not re-privatise the Updates cards', {
                        projectId,
                        artifactId,
                        error: error.message,
                    })
            ),
            artifactSearchUpdateNeeded(before, after)
                ? indexArtifactForSearch({ projectId, artifactId, artifact: after }).catch(error =>
                      console.error('[artifacts] Could not re-index the artifact for search', {
                          projectId,
                          artifactId,
                          error: error.message,
                      })
                  )
                : null,
            rotateServeSecretOnLostReaders({
                projectId,
                artifactId,
                before,
                after,
            }).catch(error =>
                console.error('[artifacts] Could not rotate the serve secret', {
                    projectId,
                    artifactId,
                    error: error.message,
                })
            ),
            withdrawPublicLinkWhenMadePrivate({
                db: admin.firestore(),
                projectId,
                artifactId,
                before,
                after,
            }).catch(error =>
                console.error('[artifacts] Could not withdraw the public link', {
                    projectId,
                    artifactId,
                    error: error.message,
                })
            ),
            invalidateKnowledgeSourcesOnUpdate(event, 'artifacts'),
        ])
    }
)

exports.onDeleteArtifactSecondGen = onDocumentDeleted(
    {
        document: 'artifactItems/{projectId}/artifacts/{artifactId}',
        timeoutSeconds: 300,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const admin = require('firebase-admin')
        const { deleteArtifactData } = require('./Artifacts/artifactStore')
        const { removeArtifactFromSearch } = require('./Artifacts/artifactSearch')
        const { removeObjectFromBacklinks } = require('./Backlinks/backlinksHelper')
        const { deleteChat } = require('./Chats/chatsFirestoreCloud')
        const { recordArtifactDeletedFeed } = require('./Artifacts/artifactFeeds')
        const { projectId, artifactId } = event.params
        const deleted = (event.data && event.data.data()) || {}
        await Promise.all([
            deleteArtifactData({ projectId, artifactId, publicLink: deleted.publicLink }),
            // "deleted artifact" in Updates, named after whoever stamped the deletion.
            recordArtifactDeletedFeed({
                db: admin.firestore(),
                projectId,
                artifactId,
                artifact: deleted,
                now: Date.parse(event.time) || Date.now(),
            }).catch(error =>
                console.warn('[artifacts] Could not write the Updates entry of a deletion', {
                    projectId,
                    artifactId,
                    error: error.message,
                })
            ),
            removeArtifactFromSearch({ projectId, artifactId }),
            // Tasks and notes that linked to it stop listing it as a backlink.
            removeObjectFromBacklinks(projectId, 'linkedParentArtifactsIds', artifactId, admin),
            // Its conversation goes with it, as a skill's does; the chat's own delete trigger
            // removes the comments.
            deleteChat(admin, projectId, artifactId),
            invalidateKnowledgeSourcesOnDelete(event, 'artifacts'),
        ])
    }
)

//OTHERS yes

exports.deleteUserSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const admin = require('firebase-admin')
            try {
                const userId = data?.userId
                if (!userId || typeof userId !== 'string') {
                    throw new HttpsError('invalid-argument', 'userId is required')
                }
                if (auth.uid !== userId) await assertAdministrator(auth.uid)
                const { deleteUserAccount } = require('./Users/deleteUserAccount')
                const { STRIPE_SECRET_KEY } = require('./envFunctionsHelper').getEnvFunctions()
                const result = await deleteUserAccount({
                    db: admin.firestore(),
                    auth: admin.auth(),
                    FieldValue: admin.firestore.FieldValue,
                    stripe: STRIPE_SECRET_KEY ? require('stripe')(STRIPE_SECRET_KEY) : null,
                    userId,
                })
                console.log('Successfully deleted user account', { userId, ...result })
                return result
            } catch (e) {
                console.error('Error deleting user:', { userId: data?.userId, code: e.code, message: e.message })
                if (e instanceof HttpsError) throw e
                throw new HttpsError('internal', 'Unable to delete user')
            }
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.sendPushNotificationSecondGen = onCall(
    {
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (auth) {
            const { processPushNotifications } = require('./PushNotifications/pushNotifications')
            const { resolvePushNotificationRequest } = require('./PushNotifications/pushNotificationAccess')
            // Security audit 2026-11: never deliver a client-composed notification. Recipients must
            // follow an object the caller can read; names, link and type are derived server-side.
            const notification = await resolvePushNotificationRequest(admin.firestore(), request)
            return await processPushNotifications([notification])
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.onRemoveWorkstreamSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (auth) {
            const admin = require('firebase-admin')
            const { onRemoveWorkstream } = require('./Workstreams/WorkstreamHelper')
            const { assertWorkstreamRemovalAllowed } = require('./Workstreams/workstreamRemovalAccess')
            // Security audit 2026-11: only a member may re-scope the project's tasks and goals, and
            // only for a workstream that exists in that project.
            const { projectId, streamId } = await assertWorkstreamRemovalAllowed(admin.firestore(), request)
            return await onRemoveWorkstream(admin, projectId, streamId)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

// addCalendarEventsToTasksSecondGen was removed (security audit 2026-11): it wrote client-supplied
// events as tasks into any project for any user id, and had no caller left. Calendar tasks are
// written by syncCalendarEventsSecondGen and the scheduled sync, which bind the user to the caller
// and fetch the events server-side.

exports.removeOldCalendarTasksSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '256MB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { removeCalendarTasks } = require('./GoogleCalendarTasks/calendarTasks')
            const { projectId, dateFormated, events, removeFromAllDates } = data
            const userId = auth.uid

            // Get user email from API connections
            const userDoc = await admin.firestore().collection('users').doc(userId).get()
            const userEmail = userDoc.exists ? userDoc.data().apisConnected?.[projectId]?.calendarEmail : null

            await removeCalendarTasks(userId, projectId, dateFormated, events, removeFromAllDates, userEmail).catch(
                console.error
            )
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.syncCalendarEventsSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (auth) {
            const { syncCalendarEvents } = require('./GoogleCalendar/serverSideCalendarSync')
            const { projectId, daysAhead } = data
            const userId = auth.uid
            return await syncCalendarEvents(userId, projectId, daysAhead)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.getBookingSettingsSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        try {
            const { getBookingSettings } = require('./Booking/bookingSettings')
            return await getBookingSettings(auth.uid)
        } catch (error) {
            console.error('Error loading booking settings:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', error.message || 'Failed to load booking settings')
        }
    }
)

exports.saveBookingSettingsSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        try {
            const { saveBookingSettings } = require('./Booking/bookingSettings')
            return await saveBookingSettings(auth.uid, data?.settings || {})
        } catch (error) {
            console.error('Error saving booking settings:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('invalid-argument', error.message || 'Failed to save booking settings')
        }
    }
)

exports.bookingApi = onRequest(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async (req, res) => {
        const { bookingApiHandler } = require('./Booking/publicBooking')
        await bookingApiHandler(req, res)
    }
)

exports.onCopyProjectSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')
        const admin = require('firebase-admin')
        const { resolveCopyProjectRequest } = require('./CopyProject/copyProjectAccess')
        const { onCopyProject } = require('./CopyProject/CopyProjectHelper')
        // Security audit 2026-11: only a member may copy a project, and the copy is the caller's.
        const { projectId, user, options } = await resolveCopyProjectRequest(admin.firestore(), request)
        return await onCopyProject(admin, projectId, user, options)
    }
)

exports.createApiEmailTasksSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        console.log(
            '[createApiEmailTasksSecondGen] Function called, auth:',
            !!auth,
            'data keys:',
            Object.keys(data || {})
        )
        if (auth) {
            const { addUnreadMailsTask } = require('./apis/EmailIntegration')
            const { resolveApiEmailTaskRequest } = require('./apis/emailTasksAccess')
            // Security audit 2026-11: the inbox task is always the caller's own, in a project they
            // belong to, for an address stored on their connection.
            const { projectId, date, uid, unreadMails, email, timezone, provider } = await resolveApiEmailTaskRequest(
                admin.firestore(),
                request
            )
            console.log('[createApiEmailTasksSecondGen] Calling addUnreadMailsTask with timezone:', timezone)
            await addUnreadMailsTask(projectId, uid, date, unreadMails, email, timezone, provider)
        } else {
            throw new HttpsError('permission-denied', 'You cannot do that ;)')
        }
    }
)

exports.syncMicrosoftUnreadEmailSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')

        const { projectId, date, timezone } = data || {}
        if (!projectId) throw new HttpsError('invalid-argument', 'projectId is required')

        try {
            const userData = await assertProjectAccess(auth.uid, projectId)
            const connection = userData.apisConnected?.[projectId] || {}
            if (connection.emailProvider !== 'microsoft') {
                throw new HttpsError('failed-precondition', 'Microsoft email is not connected for this project')
            }

            const { getUnreadMicrosoftInboxCount } = require('./Email/providers/microsoftEmailProvider')
            const { addUnreadMailsTask } = require('./apis/EmailIntegration')
            const result = await getUnreadMicrosoftInboxCount(auth.uid, projectId)
            await addUnreadMailsTask(
                projectId,
                auth.uid,
                date || Date.now(),
                result.unreadCount,
                result.emailAddress || connection.emailAddress || userData.email,
                timezone,
                'microsoft'
            )
            return { success: true, unreadMails: result.unreadCount, email: result.emailAddress }
        } catch (error) {
            console.error('Error syncing Microsoft unread email:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', error.message || 'Failed to sync Microsoft unread email')
        }
    }
)

exports.getEmailLineSummarySecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')

        const { includeNeedsReply } = data || {}

        try {
            const { key, userData, connection } = await assertEmailLineAccess(auth.uid, data || {})
            const { getEmailLineSummaryResponse } = require('./Email/emailLine/emailLineSummaryResponse')
            return await getEmailLineSummaryResponse({
                userId: auth.uid,
                key,
                userData,
                connection,
                includeNeedsReply: !!includeNeedsReply,
            })
        } catch (error) {
            if (error instanceof HttpsError) throw error
            console.error('[getEmailLineSummarySecondGen] Error:', error)
            throw new HttpsError('internal', error.message || 'Failed to load email summary')
        }
    }
)

exports.listEmailLineMessagesSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const requestStartedAt = Date.now()
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')

        const { labelId, pageToken } = data || {}
        if (!labelId) throw new HttpsError('invalid-argument', 'labelId is required')

        try {
            const { key, userData } = await assertEmailLineAccess(auth.uid, data || {})
            const accessCheckedAt = Date.now()
            const { listEmailLineMessages } = require('./Email/emailLine/emailLineService')
            const result = await listEmailLineMessages(auth.uid, key, labelId, { pageToken, userData })
            console.log('[emailLineTiming] callable', {
                accessMs: accessCheckedAt - requestStartedAt,
                serviceMs: Date.now() - accessCheckedAt,
                totalMs: Date.now() - requestStartedAt,
                page: pageToken ? 'next' : 'first',
                messageCount: result?.messages?.length || 0,
            })
            return result
        } catch (error) {
            if (error instanceof HttpsError) throw error
            if (error?.code === 'EMAIL_AUTH_EXPIRED') {
                throw new HttpsError('failed-precondition', 'EMAIL_AUTH_EXPIRED')
            }
            console.error('[listEmailLineMessagesSecondGen] Error:', error)
            throw new HttpsError('internal', error.message || 'Failed to list email messages')
        }
    }
)

exports.emailLineActionSecondGen = onCall(
    {
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) throw new HttpsError('permission-denied', 'You cannot do that ;)')

        const { action, messageIds, labelId, labelName, guidance, sourceProjectId, sourceTaskId } = data || {}
        if (!action) throw new HttpsError('invalid-argument', 'action is required')

        try {
            const { key, userData } = await assertEmailLineAccess(auth.uid, data || {})
            const { performEmailLineAction } = require('./Email/emailLine/emailLineService')
            return await performEmailLineAction(auth.uid, key, {
                action,
                messageIds,
                labelId,
                labelName,
                guidance,
                sourceProjectId,
                sourceTaskId,
                userData,
            })
        } catch (error) {
            if (error instanceof HttpsError) throw error
            if (error?.code === 'EMAIL_AUTH_EXPIRED') {
                throw new HttpsError('failed-precondition', 'EMAIL_AUTH_EXPIRED')
            }
            console.error('[emailLineActionSecondGen] Error:', error)
            throw new HttpsError('internal', error.message || 'Failed to perform email action')
        }
    }
)

exports.increaseVersionSecondGen = onRequest(
    {
        region: 'europe-west1',
    },
    async (req, res) => {
        // Bumping info/version makes every open client show the new-version banner and reload, so
        // only the administrator or the CI deploy may call it (it was public until the 2026-11
        // security audit). Call with `Authorization: Bearer <Firebase ID token of the
        // administrator>`, or a Google identity token of a service account of this project
        // (ci/bumpAppVersion.js, see WebApp/versionBumpAuth.js).
        const admin = require('firebase-admin')
        if (req.method !== 'POST') {
            res.status(405).send('Method not allowed')
            return
        }
        const match = /^Bearer\s+(.+)$/i.exec(req.get('Authorization') || '')
        if (!match) {
            res.status(401).send('Unauthorized')
            return
        }
        try {
            const { isGoogleIdentityToken, verifyDeployIdentityToken } = require('./WebApp/versionBumpAuth')
            if (isGoogleIdentityToken(match[1])) {
                // The CI deploy (ci/bumpAppVersion.js) with the deploy service account.
                await verifyDeployIdentityToken(match[1])
            } else {
                const decoded = await admin.auth().verifyIdToken(match[1])
                await assertAdministrator(decoded.uid)
            }
        } catch (error) {
            console.warn('[increaseVersion] rejected:', error.message)
            res.status(403).send('Forbidden')
            return
        }
        const ref = admin.firestore().doc('info/version')
        const version = (await ref.get()).data() ?? {
            major: 0,
            minor: 1,
            patch: 0,
        }
        version.minor++
        await ref.set(version)
        res.status(200).send(`Version increased to ${version.major}.${version.minor}.${version.patch}`)
    }
)

exports.sendEmailFeedNotificationSecondGen = onSchedule(
    {
        schedule: 'every 5 minutes',
        region: 'europe-west1',
    },
    async event => {
        const admin = require('firebase-admin')
        const SendInBlueManager = require('./SendInBlueManager')
        const { inProductionEnvironment } = require('./Utils/HelperFunctionsCloud.js')

        const inProduction = inProductionEnvironment()
        return inProduction ? await SendInBlueManager.sendFeedNotifications(admin) : null
    }
)

exports.sendEmailChatNotificationSecondGen = onSchedule(
    {
        schedule: 'every 5 minutes',
        region: 'europe-west1',
    },
    async event => {
        const admin = require('firebase-admin')
        const SendInBlueManager = require('./SendInBlueManager')
        const { inProductionEnvironment } = require('./Utils/HelperFunctionsCloud.js')

        const inProduction = inProductionEnvironment()
        return inProduction ? await SendInBlueManager.sendChatNotifications(admin) : null
    }
)

exports.sendChatPushNotificationsSecondGen = onSchedule(
    {
        schedule: 'every 1 minutes',
        region: 'europe-west1',
    },
    async context => {
        const { deliverRedPushes } = require('./PushNotifications/redPushDelivery')
        const { processChatPushNotifications } = require('./PushNotifications/pushNotifications')
        // First, because a delivered WhatsApp message marks its comment as read.
        await deliverRedPushes(admin.firestore()).catch(error =>
            console.error('redPush: run failed', { error: error.message })
        )
        return await processChatPushNotifications()
    }
)

exports.sendWhatsAppNotificationsSecondGen = onSchedule(
    {
        schedule: 'every 1 minutes',
        region: 'europe-west1',
    },
    async context => {
        const { processWhatsAppNotifications } = require('./WhatsApp/whatsAppNotifications')
        return await processWhatsAppNotifications()
    }
)

exports.checkTaskAlertsSecondGen = onSchedule(
    {
        schedule: 'every 5 minutes',
        region: 'europe-west1',
        timeoutSeconds: 300,
        memory: '512MiB',
    },
    async context => {
        const { checkAndTriggerTaskAlerts } = require('./Tasks/taskAlertsCloud')
        return await checkAndTriggerTaskAlerts()
    }
)

// "Every Year at 1 of january."
exports.resetInvoiceNumbersSecondGen = onSchedule(
    {
        schedule: '0 0 1 1 *',
        timeZone: 'UTC',
        region: 'europe-west1',
        timeoutSeconds: 540,
        memory: '512MiB',
    },
    async event => {
        const { resetInvoiceNumbers } = require('./Utils/invoiceNumbers.js')
        await resetInvoiceNumbers()
    }
)

exports.checkForDemoteStickyNotesSecondGen = onSchedule(
    {
        schedule: 'every 30 minutes',
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async event => {
        const admin = require('firebase-admin')
        const { checkStickyNotes } = require('./StickyNotesHelper')
        await checkStickyNotes(admin)
    }
)

exports.onCreateProjectInvitationSecondGen = onDocumentCreated(
    {
        document: `/projectsInvitation/{projectId}/invitations/{invitationId}`,
        region: 'europe-west1',
    },
    async event => {
        const { onCreateProjectInvitation } = require('./Utils/projectInvitation.js')
        const invitation = event.data.data()
        await onCreateProjectInvitation(invitation, event.params.projectId)
    }
)

// sanityCheckSecondGen (dumped every orphaned Firebase Auth user record, password hashes
// included, to anyone) and getLinkPreviewDataSecondGen (returned private task/note/contact text
// without authentication, and had no caller) were removed in the 2026-11 security audit.

// RECURRING ASSISTANT TASKS
// Executes recurring assistant prompts inline (executeBatch awaits each run), so it is an assistant
// run host and its runs are sized to the scheduled ceiling — see runWorkflowAiStepsSecondGen above.
exports.checkRecurringAssistantTasks = onSchedule(
    {
        schedule: '*/5 * * * *', // Run every 5 minutes
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const { checkAndExecuteRecurringTasks } = require('./Assistant/assistantRecurringTasks')
        await checkAndExecuteRecurringTasks()
    }
)

// ASSISTANT HEARTBEAT
// Only enqueues due heartbeats onto Cloud Tasks; the run itself lives in runAssistantHeartbeat. The
// scheduled ceiling applies all the same — Cloud Scheduler would retry a dispatch that ran past it.
exports.checkAssistantHeartbeats = onSchedule(
    {
        schedule: '*/5 * * * *',
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const { dispatchDueHeartbeats } = require('./Assistant/assistantHeartbeatDispatcher')
        await dispatchDueHeartbeats()
    }
)

// Comment creation only dispatches work; the existing reply pipeline runs within the
// same 25-minute budget as heartbeats, below Cloud Tasks' 30-minute deadline.
exports.runAssistantCommentReply = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: HEARTBEAT_FUNCTION_TIMEOUT_SECONDS,
        memory: '1GiB',
        retryConfig: { maxAttempts: 1 },
        rateLimits: { maxConcurrentDispatches: 5, maxDispatchesPerSecond: 2 },
    },
    async req => {
        const { isMissedAssistantRunTask, runMissedAssistantRun } = require('./Assistant/assistantMissedRunCatchUp')
        if (isMissedAssistantRunTask(req.data)) return await runMissedAssistantRun(req.data)
        const { runAssistantCommentReply } = require('./Assistant/assistantCommentReply')
        return await runAssistantCommentReply(req.data || {})
    }
)

exports.runAssistantHeartbeat = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: HEARTBEAT_FUNCTION_TIMEOUT_SECONDS,
        memory: '512MiB',
        retryConfig: { maxAttempts: 1 },
        rateLimits: { maxConcurrentDispatches: 5, maxDispatchesPerSecond: 2 },
    },
    async req => {
        const { executeScheduledHeartbeat } = require('./Assistant/assistantHeartbeat')
        await executeScheduledHeartbeat(req.data || {})
    }
)

// PROJECT WIKI
// One ingest run per project wiki: rebuilds pages that lost a source, then folds in what changed.
// Delivered through Cloud Tasks, so it shares the heartbeat's 25-minute budget.
exports.runKnowledgeBaseIngest = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: HEARTBEAT_FUNCTION_TIMEOUT_SECONDS,
        memory: '1GiB',
        retryConfig: { maxAttempts: 1 },
        rateLimits: { maxConcurrentDispatches: 3, maxDispatchesPerSecond: 1 },
    },
    async req => {
        const { runKnowledgeBaseIngest } = require('./KnowledgeBase/knowledgeBaseIngest')
        const data = req.data || {}
        return await runKnowledgeBaseIngest({ projectId: data.projectId, trigger: data.trigger })
    }
)

// Every new page revision, whoever wrote it, becomes one line in the project's Updates feed. The
// entry carries no page text; see KnowledgeBase/knowledgeWikiFeedModel.js.
exports.onCreateKnowledgePageRevisionSecondGen = onDocumentCreated(
    {
        document: 'knowledgeBases/{projectId}/pages/{pageId}/revisions/{revisionId}',
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const { onKnowledgePageRevisionCreated } = require('./KnowledgeBase/knowledgeWikiFeed')
        await onKnowledgePageRevisionCreated({
            db: admin.firestore(),
            projectId: event.params.projectId,
            slug: event.params.pageId,
            revision: event.data?.data() || {},
        })
    }
)

// Keeps a wiki page's global-search record in step with the page: indexed while it may be shown,
// removed the moment it is archived or hidden for a rebuild. A privacy withdrawal removes the record
// itself as well; see KnowledgeBase/knowledgeSearch.js. The only trigger on the page documents.
exports.onWriteKnowledgePageSecondGen = onDocumentWritten(
    {
        document: 'knowledgeBases/{projectId}/pages/{pageId}',
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const { onKnowledgePageWritten } = require('./KnowledgeBase/knowledgeSearch')
        await onKnowledgePageWritten({
            projectId: event.params.projectId,
            slug: event.params.pageId,
            before: event.data?.before?.exists ? event.data.before.data() : null,
            after: event.data?.after?.exists ? event.data.after.data() : null,
        })
    }
)

// Only enqueues due wiki runs; the run itself lives in runKnowledgeBaseIngest.
exports.dispatchKnowledgeBaseIngests = onSchedule(
    {
        schedule: '*/15 * * * *',
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { dispatchDueKnowledgeBaseIngests } = require('./KnowledgeBase/knowledgeBaseDispatcher')
        await dispatchDueKnowledgeBaseIngests()
    }
)

// The project wiki is on by default for every project of an active user: switches on the projects
// that never had a wiki, resumes the ones paused while their payer was away. Once a day is enough;
// new projects and returning users are handled by their own triggers. See
// KnowledgeBase/knowledgeBaseDefaults.js.
exports.applyKnowledgeBaseDefaults = onSchedule(
    {
        schedule: '41 1 * * *',
        timeZone: 'UTC',
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { applyKnowledgeBaseDefaultsForActiveUsers } = require('./KnowledgeBase/knowledgeBaseDefaults')
        await applyKnowledgeBaseDefaultsForActiveUsers()
    }
)

// The daily briefing: from 07:00 of each user's own day, their default assistant posts in their
// default project the new entries of the news screening of all their project wikis. Hourly, at most
// one briefing per user and local day; no model, no Gold. See KnowledgeBase/dailyNewsBriefing.js.
exports.sendDailyNewsBriefings = onSchedule(
    {
        schedule: '25 * * * *',
        timeZone: 'UTC',
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { sendDueDailyBriefings } = require('./KnowledgeBase/dailyNewsBriefing')
        await sendDueDailyBriefings()
    }
)

// ASSISTANT PROFILE (AT-3072)
// One nightly run per user: folds what the user did into their private assistant profile with one
// model conversation. Delivered through Cloud Tasks; the run's own wall clock is 10 minutes.
exports.runAssistantProfileUpdate = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: 900,
        memory: '512MiB',
        retryConfig: { maxAttempts: 1 },
        rateLimits: { maxConcurrentDispatches: 5, maxDispatchesPerSecond: 2 },
    },
    async req => {
        const { runAssistantProfileUpdate } = require('./AssistantProfile/assistantProfileRun')
        const data = req.data || {}
        return await runAssistantProfileUpdate({ userId: data.userId, trigger: data.trigger })
    }
)

// Only enqueues due profile runs; the run itself lives in runAssistantProfileUpdate.
exports.dispatchAssistantProfileRuns = onSchedule(
    {
        schedule: '*/15 * * * *',
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { dispatchDueAssistantProfileRuns } = require('./AssistantProfile/assistantProfileDispatcher')
        await dispatchDueAssistantProfileRuns()
    }
)

// The assistant profile is on by default for every active user; the sweep also resumes profiles
// paused while their user was away. Returning users are handled by the user trigger. See
// AssistantProfile/assistantProfileDefaults.js.
exports.applyAssistantProfileDefaults = onSchedule(
    {
        schedule: '53 1 * * *',
        timeZone: 'UTC',
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { applyAssistantProfileDefaultsForActiveUsers } = require('./AssistantProfile/assistantProfileDefaults')
        await applyAssistantProfileDefaultsForActiveUsers()
    }
)

// GROWTH SCOREBOARD - the growth loop's reward signal: yesterday's funnel (outreach, traffic,
// signups by source, activation, paying users, revenue from actual payments, Gold cost) into the
// server-only growthMetrics/daily/days/{day}, plus a private "Growth Scoreboard" artifact in
// production. Mondays also compute the margin per paying user. See functions/Growth/.
exports.growthScoreboardSecondGen = onSchedule(
    {
        schedule: '30 3 * * *',
        timeZone: 'UTC',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { runGrowthScoreboardJob } = require('./Growth/growthScoreboardJob')
        await runGrowthScoreboardJob()
    }
)

exports.reconcileAssistantHeartbeatSchedules = onSchedule(
    {
        schedule: '17 2 * * *',
        timeZone: 'UTC',
        timeoutSeconds: SCHEDULED_FUNCTION_TIMEOUT_SECONDS,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { reconcileAllHeartbeatSchedules } = require('./Assistant/assistantHeartbeatSchedule')
        const result = await reconcileAllHeartbeatSchedules()
        console.log('Heartbeat schedule reconciliation completed', result)
    }
)

// Deployed callable name predates the auto-postpone rename; keep it so shipped clients calling it don't break.
exports.autoReminderTasksSecondGen = onCall(
    {
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')

        try {
            const { executeAutoPostponeTasks } = require('./Tasks/autoPostponeTasksCallable')
            return await executeAutoPostponeTasks({ actorUserId: auth.uid, data })
        } catch (error) {
            if (error instanceof HttpsError) throw error
            const supportedCodes = new Set(['invalid-argument', 'permission-denied', 'not-found'])
            const code = supportedCodes.has(error.code) ? error.code : 'internal'
            console.error('[autoReminderTasksSecondGen] Failed', {
                actorUserId: auth.uid,
                code,
                error: error.message,
            })
            throw new HttpsError(code, code === 'internal' ? 'Failed to auto-postpone tasks' : error.message)
        }
    }
)

exports.postponeProjectTasksWithUndoSecondGen = onCall(
    { timeoutSeconds: 60, memory: '256MiB', region: 'europe-west1', cors: true },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'Authentication required')
        try {
            const { executeProjectPostpone } = require('./Tasks/projectPostponeService')
            return await executeProjectPostpone({ actorUserId: request.auth.uid, data: request.data })
        } catch (error) {
            const supportedCodes = new Set(['invalid-argument', 'permission-denied', 'failed-precondition'])
            const code = supportedCodes.has(error.code) ? error.code : 'internal'
            console.error('[postponeProjectTasksWithUndoSecondGen] Failed', { code, error: error.message })
            throw new HttpsError(code, code === 'internal' ? 'Failed to postpone project tasks' : error.message)
        }
    }
)

// AT-3142: apply "Today's plan" — priorities of the planned tasks, postpones along the existing
// ladder (Someday only when confirmed) and one undo record, in one transaction.
exports.applyDailyPlanSecondGen = onCall(
    { timeoutSeconds: 120, memory: '512MiB', region: 'europe-west1', cors: true },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'Authentication required')
        try {
            const { executeApplyDailyPlan } = require('./Tasks/dailyPlanService')
            return await executeApplyDailyPlan({ actorUserId: request.auth.uid, data: request.data })
        } catch (error) {
            const supportedCodes = new Set(['invalid-argument', 'permission-denied', 'failed-precondition'])
            const code = supportedCodes.has(error.code) ? error.code : 'internal'
            console.error('[applyDailyPlanSecondGen] Failed', { userId: request.auth.uid, code, error: error.message })
            throw new HttpsError(code, code === 'internal' ? 'Failed to apply the plan' : error.message)
        }
    }
)

// AT-3193: sent-email follow-up settings and the manual "Expect reply" / "Stop waiting" overrides
// (Gmail/sentEmailFollowUp/emailFollowUpService.js). Acts only as request.auth.uid.
exports.emailFollowUpSecondGen = onCall(
    { timeoutSeconds: 120, memory: '512MiB', region: 'europe-west1', cors: true },
    async request => {
        if (!request.auth) throw new HttpsError('permission-denied', 'Authentication required')
        try {
            const { executeEmailFollowUpAction } = require('./Gmail/sentEmailFollowUp/emailFollowUpService')
            return await executeEmailFollowUpAction({ actorUserId: request.auth.uid, data: request.data || {} })
        } catch (error) {
            const supportedCodes = new Set([
                'invalid-argument',
                'permission-denied',
                'failed-precondition',
                'not-found',
                'unavailable',
                'aborted',
            ])
            const code = supportedCodes.has(error.code) ? error.code : 'internal'
            console.error('[emailFollowUpSecondGen] Failed', { userId: request.auth.uid, code, error: error.message })
            throw new HttpsError(code, code === 'internal' ? 'Email follow-up action failed' : error.message)
        }
    }
)

exports.postponeGoalWithUndoSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')

        try {
            const { executeGoalPostpone } = require('./Goals/goalPostponeService')
            return await executeGoalPostpone({ actorUserId: auth.uid, data })
        } catch (error) {
            const supportedCodes = new Set([
                'invalid-argument',
                'permission-denied',
                'not-found',
                'failed-precondition',
            ])
            const code = supportedCodes.has(error.code) ? error.code : 'internal'
            console.error('[postponeGoalWithUndoSecondGen] Failed', {
                userId: auth.uid,
                projectId: data?.projectId,
                goalId: data?.goalId,
                code,
                error: error.message,
            })
            throw new HttpsError(code, code === 'internal' ? 'Failed to postpone goal' : error.message)
        }
    }
)

exports.updateMilestoneDoneStateSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')

        try {
            const { executeMilestoneDoneTransition } = require('./Goals/milestoneDoneService')
            return await executeMilestoneDoneTransition({ actorUserId: auth.uid, data })
        } catch (error) {
            const supportedCodes = new Set([
                'invalid-argument',
                'permission-denied',
                'not-found',
                'failed-precondition',
            ])
            const code = supportedCodes.has(error.code) ? error.code : 'internal'
            console.error('[updateMilestoneDoneStateSecondGen] Failed', {
                userId: auth.uid,
                projectId: data?.projectId,
                milestoneId: data?.milestoneId,
                targetDone: data?.targetDone,
                code,
                error: error.message,
            })
            throw new HttpsError(code, code === 'internal' ? 'Failed to update milestone state' : error.message)
        }
    }
)

exports.reverseUndoActionSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'Authentication required')

        const actionId = data?.actionId
        const direction = data?.direction
        if (!actionId || !['undo', 'redo'].includes(direction)) {
            throw new HttpsError('invalid-argument', 'A valid actionId and direction are required')
        }

        try {
            const { reverseAction } = require('./shared/UndoActionService')
            return await reverseAction({
                db: admin.firestore(),
                userId: auth.uid,
                actionId,
                direction,
            })
        } catch (error) {
            const supportedCodes = new Set(['permission-denied', 'not-found', 'failed-precondition'])
            const code = supportedCodes.has(error.code) ? error.code : 'internal'
            console.error('[reverseUndoActionSecondGen] Failed', {
                userId: auth.uid,
                actionId,
                direction,
                code,
                error: error.message,
            })
            throw new HttpsError(code, code === 'internal' ? 'Failed to reverse action' : error.message)
        }
    }
)

exports.cleanupExpiredUndoActionsSecondGen = onSchedule(
    {
        schedule: '17 3 * * *',
        timeZone: 'UTC',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { cleanupExpiredUndoActions } = require('./shared/UndoActionService')
        const result = await cleanupExpiredUndoActions(admin.firestore())
        console.log('[cleanupExpiredUndoActionsSecondGen] Completed', result)
    }
)

exports.autoPostponeOverdueTasksSecondGen = onSchedule(
    {
        schedule: '0 * * * *',
        timeoutSeconds: 900,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { checkAndAutoPostponeTasks } = require('./Tasks/autoPostponeTasksCloud')
        return await checkAndAutoPostponeTasks()
    }
)

exports.autoArchiveInactiveProjectsSecondGen = onSchedule(
    {
        schedule: '30 2 * * *',
        timeZone: 'UTC',
        timeoutSeconds: 900,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { checkAndAutoArchiveProjects } = require('./Projects/autoArchiveProjectsCloud')
        return await checkAndAutoArchiveProjects()
    }
)

// AT-2480: pulls each recently active user's calendar ONCE per their own local day, so a day's
// meetings exist as tasks before anyone opens the app. Hourly rather than daily because "the day"
// is the user's, not UTC: a single fixed hour would fire before local midnight for everyone west
// of it and sync the wrong day. The once-per-local-day gate lives in `scheduledCalendarSync`.
exports.syncActiveUsersCalendarsSecondGen = onSchedule(
    {
        schedule: '13 * * * *',
        timeZone: 'UTC',
        timeoutSeconds: 900,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { syncCalendarsForActiveUsers } = require('./GoogleCalendar/scheduledCalendarSync')
        return await syncCalendarsForActiveUsers()
    }
)

// Tells a user, in the app, that a connected email/calendar account stopped working.
// Nothing did before AT-2491: the breakage was recorded on the user document and only
// Settings > Integrations ever read it, so a dead Gmail connection went unnoticed for four
// days in production. Offset from the calendar sweep so the two do not contend.
exports.notifyBrokenConnectionsSecondGen = onSchedule(
    {
        schedule: '37 * * * *',
        timeZone: 'UTC',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { sweepBrokenConnectionNotices } = require('./Integrations/connectionBrokenNotice')
        return await sweepBrokenConnectionNotices()
    }
)

exports.renewExpiredOKRsSecondGen = onSchedule(
    {
        schedule: '0 * * * *',
        timeoutSeconds: 900,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async () => {
        const { processExpiredOKRs } = require('./OKRs/okrRenewal')
        return await processExpiredOKRs()
    }
)

exports.processLinearGoalMilestonesSecondGen = onSchedule(
    {
        schedule: '0 * * * *',
        timeoutSeconds: 900,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async () => {
        const { processLinearGoalMilestones } = require('./Goals/linearGoalMilestones')
        return await processLinearGoalMilestones()
    }
)

exports.pollGmailLabelingSecondGen = onSchedule(
    {
        schedule: '*/5 * * * *',
        timeoutSeconds: 900,
        memory: '1GiB',
        region: 'europe-west1',
    },
    async () => {
        const { processEnabledGmailLabelingConfigs } = require('./Gmail/serverSideGmailLabelingSync')
        return await processEnabledGmailLabelingConfigs()
    }
)

// MCP OAUTH CALLBACK
exports.mcpOAuthCallback = onRequest(
    {
        timeoutSeconds: 60,
        memory: '256MB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['GET', 'POST', 'OPTIONS'],
            allowedHeaders: ['Content-Type'],
            credentials: false,
        },
    },
    async (req, res) => {
        const { mcpOAuthCallback } = require('./mcpOAuthCallback.js')
        await mcpOAuthCallback(req, res)
    }
)

// The one-off lastLogin backfill was a public HTTP endpoint that rewrote every users/ document;
// it was removed in the 2026-11 security audit. Run functions/Migrations/backfillLastLogin.js
// locally with Admin credentials if it is ever needed again.

// WEBHOOK CALLBACK FOR ASSISTANT TASKS
exports.webhookCallbackForAssistantTasks = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['POST', 'OPTIONS'],
            allowedHeaders: ['Content-Type', 'Authorization'],
            credentials: false,
        },
    },
    async (req, res) => {
        const { processWebhookCallback } = require('./Assistant/webhookCallbackHandler')
        await processWebhookCallback(req, res)
    }
)

// EXECUTE WEBHOOK FOR USER MESSAGE - Triggered when user sends message in webhook task
exports.executeWebhookForMessage = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async request => {
        // This callable had no auth check and took the webhook URL, credentials, assistant and
        // audience from the request body (security audit 2026-11). Now: a signed-in caller who can
        // read the task, and everything else is loaded from the stored task.
        const uid = request.auth?.uid
        if (!uid) throw new HttpsError('unauthenticated', 'Sign in required')
        const { projectId, objectId, prompt, userIdsToNotify } = request.data || {}
        if (typeof projectId !== 'string' || !projectId || typeof objectId !== 'string' || !objectId) {
            throw new HttpsError('invalid-argument', 'projectId and objectId are required')
        }
        try {
            await assertObjectAccess(admin.firestore(), uid, projectId, 'tasks', objectId)
        } catch (error) {
            throw new HttpsError('permission-denied', 'No access to this task')
        }
        const { executeWebhookForUserMessage } = require('./Assistant/webhookForMessage')
        return await executeWebhookForUserMessage({
            userId: uid,
            projectId,
            objectId,
            prompt: typeof prompt === 'string' ? prompt : '',
            userIdsToNotify,
        })
    }
)

// VM LLM PROXY - Public endpoint the sandbox agent calls instead of api.anthropic.com /
// api.openai.com. It authenticates a short-lived per-job token, swaps in the real platform key
// server-side, and streams the response back, so the real Anthropic/OpenAI key never enters the
// VM (see functions/Assistant/vmLlmProxy.js). Long timeout for streamed model responses.
exports.vmLlmProxy = onRequest(
    {
        timeoutSeconds: 600,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleProxyRequest } = require('./Assistant/vmLlmProxy')
        await handleProxyRequest(req, res)
    }
)

// VM MCP PROXY - Public MCP endpoint the sandbox agent calls for its project's assistant tools
// (an alldone.team specialist's app, the invoking assistant's own MCP servers). It authenticates a
// short-lived per-job token, decides the tools from the job's stored state and calls them as the
// requesting user, so no MCP credential enters the VM (see functions/Assistant/vmMcpProxy.js).
exports.vmMcpProxy = onRequest(
    {
        timeoutSeconds: 600,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleVmMcpRequest } = require('./Assistant/vmMcpProxy')
        await handleVmMcpRequest(req, res)
    }
)

// LEGACY RUN VM JOB - retained only as a manual rollback target. New tasks always
// launch the detached Cloud Run Job directly.
exports.runVmJob = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: VM_JOB_WORKER_TIMEOUT_SECONDS, // 30 min — Cloud Tasks HTTP dispatch ceiling
        memory: '1GiB',
        retryConfig: { maxAttempts: 1 }, // never re-run an expensive VM job
        rateLimits: VM_JOB_QUEUE_RATE_LIMITS,
    },
    async req => {
        const correlationId = req.data && req.data.correlationId
        if (!correlationId) {
            console.error('🖥️ RUN VM JOB: Missing correlationId in task payload')
            return
        }
        const { runVmJobByCorrelationId } = require('./Assistant/vmJobRunner')
        await runVmJobByCorrelationId(correlationId)
    }
)

// RUN GOLDEN BUILD - build a project's golden E2B snapshot (clone + install + snapshot).
// Runs no agent and spends no Gold; it is platform infra. Triggered on lockfile drift
// (self-healing) or on demand (rebuildProjectVmGolden). 30-min ceiling is ample.
exports.runGoldenBuild = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: 1800, // 30 min — Cloud Tasks HTTP dispatch ceiling; clone+install+snapshot
        memory: '1GiB',
        retryConfig: { maxAttempts: 1 }, // never re-run a build; drift re-triggers it if needed
        rateLimits: { maxConcurrentDispatches: 3, maxDispatchesPerSecond: 1 },
    },
    async req => {
        const { buildId, projectId, requestUserId } = req.data || {}
        const { runGoldenBuild } = require('./Assistant/vmGolden')
        await runGoldenBuild({ buildId, projectId, requestUserId })
    }
)

// Manual task moves fan out over both projects and their linked chat/feed data.
// Running them in Cloud Tasks makes the operation durable after the initiating
// project picker has closed or the browser navigates away.
exports.runManualTaskProjectMove = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: 300,
        memory: '512MiB',
        // The callable runs as this Admin SDK service account and uses it for
        // the Cloud Task's OIDC token. Declaring it here lets Firebase manage
        // both queue-enqueuer and worker-invoker IAM when the function is
        // deployed, instead of relying on an out-of-band per-service grant.
        ...(adminSdkRuntimeServiceAccount ? { invoker: adminSdkRuntimeServiceAccount } : {}),
        retryConfig: { maxAttempts: 3, minBackoffSeconds: 5, maxBackoffSeconds: 60 },
        rateLimits: { maxConcurrentDispatches: 20, maxDispatchesPerSecond: 20 },
    },
    async req => {
        const { handleManualTaskProjectMoveDispatch } = require('./Tasks/manualTaskProjectMove')
        await handleManualTaskProjectMoveDispatch(req)
    }
)

exports.runManualObjectProjectMove = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: 300,
        memory: '512MiB',
        ...(adminSdkRuntimeServiceAccount ? { invoker: adminSdkRuntimeServiceAccount } : {}),
        retryConfig: { maxAttempts: 3, minBackoffSeconds: 5, maxBackoffSeconds: 60 },
        rateLimits: { maxConcurrentDispatches: 20, maxDispatchesPerSecond: 20 },
    },
    async req => {
        const { handleManualObjectProjectMoveDispatch } = require('./Objects/manualObjectProjectMove')
        await handleManualObjectProjectMoveDispatch(req)
    }
)

// PAUSE IDLE VM SESSIONS - pause running E2B sandboxes idle past the keep-alive window
exports.pauseIdleVmSessions = onSchedule(
    {
        schedule: 'every 2 minutes',
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const { pauseIdleVmSessions } = require('./Assistant/vmJobRunner')
        await pauseIdleVmSessions()
    }
)

// DRAIN STALLED VM THREAD QUEUES - advance a thread's FIFO job queue when its running job died
// without draining (Cloud Run OOM/infra kill), detected by an expired lease with jobs still
// waiting. The normal path is the finishing job draining its own queue; this is the crash backstop.
exports.drainStalledVmThreadQueues = onSchedule(
    {
        schedule: 'every 2 minutes',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const { drainStalledVmThreadQueues } = require('./Assistant/vmThreadQueue')
        const result = await drainStalledVmThreadQueues()
        if (result.advanced || result.errors) {
            console.log('🖥️ VM JOB: stalled thread-queue drain complete', result)
        }
    }
)

// CLEANUP IDLE VM SESSIONS - delete paused E2B sandboxes (and their session docs) idle > TTL
exports.cleanupIdleVmSessions = onSchedule(
    {
        schedule: 'every 6 hours',
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const { cleanupIdleVmSessions } = require('./Assistant/vmJobRunner')
        await cleanupIdleVmSessions()
    }
)

// CLEANUP UNUSED VM GOLDEN SNAPSHOTS - delete per-project golden E2B snapshots no cold job has
// seeded from in 30 days (they persist and cost storage); the next cold job rebuilds one.
exports.cleanupUnusedVmGoldenSnapshots = onSchedule(
    {
        schedule: 'every 24 hours',
        timeoutSeconds: 540,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const { cleanupUnusedVmGoldenSnapshots } = require('./Assistant/vmGolden')
        await cleanupUnusedVmGoldenSnapshots()
    }
)

// Reconcile ambiguous Cloud Run launch responses. A timed-out HTTP response may
// still have created an execution, so this avoids both duplicate launches and
// premature Gold refunds.
exports.reconcileVmCloudRunLaunches = onSchedule(
    {
        schedule: 'every 2 minutes',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { reconcileUnknownVmCloudRunLaunches } = require('./Assistant/vmJob')
        const { reconcileVmWorkerTerminations } = require('./Assistant/vmJobReconciliation')
        const { reconcileOrphanedQueuedVmJobs } = require('./Assistant/vmThreadQueue')
        const [launches, workers, orphanedQueues] = await Promise.all([
            reconcileUnknownVmCloudRunLaunches(),
            reconcileVmWorkerTerminations(),
            reconcileOrphanedQueuedVmJobs(),
        ])
        if (
            launches.checked ||
            launches.errors ||
            workers.checked ||
            workers.reconciled ||
            workers.errors ||
            orphanedQueues.reconciled ||
            orphanedQueues.errors
        ) {
            console.log('🖥️ VM JOB: Cloud Run reconciliation complete', {
                launches,
                workers,
                orphanedQueues,
            })
        }
    }
)

// CLEANUP EXPIRED WEBHOOK TASKS - Run every 10 minutes
exports.cleanupExpiredWebhookTasks = onSchedule(
    {
        schedule: '*/10 * * * *', // Every 10 minutes
        timeoutSeconds: 300,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async event => {
        const { cleanupExpiredWebhooks } = require('./Assistant/webhookCallbackHandler')
        await cleanupExpiredWebhooks()
        const { expireVmInteractions } = require('./Assistant/vmInteraction')
        const interactionResult = await expireVmInteractions(admin.firestore())
        if (interactionResult.expired || interactionResult.errors) {
            console.log('🖥️ VM JOB: interaction expiry complete', interactionResult)
        }
    }
)

// GOOGLE OAUTH - Server-side OAuth for Calendar and Gmail integration

// NV-23: a connect flow must be bound to the browser that starts it, and may only return to Alldone.
function assertOAuthBrowserBindingArguments({ returnUrl, browserNonceHash }) {
    const { normalizeBrowserNonceHash, normalizeOAuthReturnUrl } = require('./Utils/oauthBrowserBinding')
    if (!normalizeBrowserNonceHash(browserNonceHash)) {
        throw new HttpsError('failed-precondition', 'Refresh Alldone and start the connection again.')
    }
    if (returnUrl && !normalizeOAuthReturnUrl(returnUrl)) {
        throw new HttpsError('invalid-argument', 'returnUrl must point to Alldone')
    }
}

// Initiate Google OAuth flow
exports.googleOAuthInitiate = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'User must be authenticated')
        }

        const { initiateOAuth } = require('./GoogleOAuth/googleOAuthHandler')
        const { projectId, service, returnUrl, connectionId, browserNonceHash } = data || {}
        const userId = auth.uid
        if (!projectId && !connectionId) {
            throw new HttpsError('invalid-argument', 'projectId or connectionId is required')
        }
        assertOAuthBrowserBindingArguments({ returnUrl, browserNonceHash })

        try {
            // Security audit 2026-11: the project a connection is bound to becomes the destination
            // of Admin SDK writes (calendar and email-line tasks), so only a member may bind one,
            // exactly as microsoftOAuthInitiate already required.
            if (projectId) await assertProjectAccess(userId, projectId)
            else await assertConnectionAccess(userId, connectionId)
            const authUrl = await initiateOAuth(userId, projectId, service, returnUrl, connectionId, browserNonceHash)
            return { authUrl }
        } catch (error) {
            console.error('Error initiating Google OAuth:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', `Failed to initiate OAuth: ${error.message}`)
        }
    }
)

// OAuth callback endpoint - handles redirect from Google
exports.googleOAuthCallback = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['GET', 'POST', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: true,
        },
    },
    async (req, res) => {
        const { handleOAuthCallback } = require('./GoogleOAuth/googleOAuthHandler')
        const { code, state, error } = req.query

        // Request data never reaches the page unencoded; see Utils/oauthCallbackPage.js.
        const { sendOpenerMessagePage, normalizeOAuthErrorCode, boundedMessage } = require('./Utils/oauthCallbackPage')

        if (error) {
            console.error('OAuth error from Google:', error)
            sendOpenerMessagePage(res, { type: 'oauth_error', error: normalizeOAuthErrorCode(error) })
            return
        }

        // NV-23: the browser-binding cookie has done its job either way.
        const { clearBindingCookie, normalizeOAuthReturnUrl } = require('./Utils/oauthBrowserBinding')
        clearBindingCookie(res, '/googleOAuthCallback')

        try {
            const result = await handleOAuthCallback(code, state, { request: req })

            // Only ever back to an Alldone origin (checked at initiation, and again here for states
            // stored before that check existed).
            const returnUrl = normalizeOAuthReturnUrl(result.returnUrl)
            if (returnUrl) {
                res.redirect(returnUrl)
                return
            }

            sendOpenerMessagePage(res, { type: 'oauth_success', result: { service: result.service } })
        } catch (err) {
            console.error('Error in OAuth callback:', err)
            sendOpenerMessagePage(res, { type: 'oauth_error', error: boundedMessage(err && err.message) })
        }
    }
)

// Get fresh access token
exports.googleOAuthGetToken = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'User must be authenticated')
        }

        const { getAccessToken } = require('./GoogleOAuth/googleOAuthHandler')
        const { projectId, service } = data
        const userId = auth.uid

        try {
            const accessToken = await getAccessToken(userId, projectId, service)
            return { accessToken }
        } catch (error) {
            console.error('Error getting access token:', error)
            throw new HttpsError('internal', `Failed to get access token: ${error.message}`)
        }
    }
)

// Revoke access
exports.googleOAuthRevoke = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'User must be authenticated')
        }

        const { revokeAccess } = require('./GoogleOAuth/googleOAuthHandler')
        const { projectId, service } = data
        const userId = auth.uid

        try {
            return await revokeAccess(userId, projectId, service)
        } catch (error) {
            console.error('Error revoking access:', error)
            throw new HttpsError('internal', `Failed to revoke access: ${error.message}`)
        }
    }
)

// Check credentials status
exports.googleOAuthCheckCredentials = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'User must be authenticated')
        }

        const { getCredentialStatus } = require('./GoogleOAuth/googleOAuthHandler')
        const { projectId, service } = data
        const userId = auth.uid

        try {
            return await getCredentialStatus(userId, projectId, service)
        } catch (error) {
            console.error('Error checking credentials:', error)
            throw new HttpsError('internal', `Failed to check credentials: ${error.message}`)
        }
    }
)

// Verifies that a connected email/calendar account still works, by forcing a token refresh
// rather than re-reading the stored flag. `googleOAuthCheckCredentials` above only reports
// what is already recorded, and that recording happens only when something tried to USE the
// account — so an untouched account whose grant died reads as healthy until some background
// job stumbles on it. Settings > Integrations calls this on open (AT-2491).
exports.checkConnectionHealthSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'User must be authenticated')
        }

        const connectionIds = Array.isArray(data?.connectionIds) ? data.connectionIds.slice(0, 20) : []
        if (connectionIds.length === 0) return { results: [] }

        const { checkConnectionHealth } = require('./Integrations/connectionHealthCheck')
        const userId = auth.uid

        // One user-document read shared by every connection instead of one per account.
        const userDoc = await admin.firestore().collection('users').doc(userId).get()
        const userData = userDoc.exists ? userDoc.data() || {} : {}

        const results = await Promise.all(
            connectionIds.map(connectionId =>
                // A single unverifiable account must not fail the whole page's check.
                checkConnectionHealth(userId, connectionId, { userData }).catch(error => {
                    console.warn(`[connectionHealth] ${connectionId} failed: ${error?.message || error}`)
                    return { connectionId, status: 'unknown', healthy: false, authInvalid: false }
                })
            )
        )

        return { results }
    }
)

// MICROSOFT OAUTH - Server-side OAuth for Outlook Email and Microsoft Calendar

exports.microsoftOAuthInitiate = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { initiateOAuth } = require('./MicrosoftOAuth/microsoftOAuthHandler')
        const { projectId, service, returnUrl, connectionId, browserNonceHash } = data || {}
        if (!projectId && !connectionId) {
            throw new HttpsError('invalid-argument', 'projectId or connectionId is required')
        }
        assertOAuthBrowserBindingArguments({ returnUrl, browserNonceHash })

        try {
            if (projectId) await assertProjectAccess(auth.uid, projectId)
            else await assertConnectionAccess(auth.uid, connectionId)
            const authUrl = await initiateOAuth(auth.uid, projectId, service, returnUrl, connectionId, browserNonceHash)
            return { authUrl }
        } catch (error) {
            console.error('Error initiating Microsoft OAuth:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', `Failed to initiate Microsoft OAuth: ${error.message}`)
        }
    }
)

exports.microsoftOAuthCallback = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: {
            origin: true,
            methods: ['GET', 'POST', 'OPTIONS'],
            allowedHeaders: ['*'],
            credentials: true,
        },
    },
    async (req, res) => {
        const { handleOAuthCallback } = require('./MicrosoftOAuth/microsoftOAuthHandler')
        const { code, state, error, error_description } = req.query

        // Request data never reaches the page unencoded; see Utils/oauthCallbackPage.js.
        const { sendOpenerMessagePage, boundedMessage } = require('./Utils/oauthCallbackPage')

        if (error) {
            const message = boundedMessage(error_description || error)
            console.error('OAuth error from Microsoft:', message)
            sendOpenerMessagePage(res, { type: 'oauth_error', error: message })
            return
        }

        const { clearBindingCookie, normalizeOAuthReturnUrl } = require('./Utils/oauthBrowserBinding')
        clearBindingCookie(res, '/microsoftOAuthCallback')

        try {
            const result = await handleOAuthCallback(code, state, { request: req })
            const returnUrl = normalizeOAuthReturnUrl(result.returnUrl)
            if (returnUrl) {
                res.redirect(returnUrl)
                return
            }

            sendOpenerMessagePage(res, { type: 'oauth_success', result: { service: result.service } })
        } catch (err) {
            console.error('Error in Microsoft OAuth callback:', err)
            sendOpenerMessagePage(res, { type: 'oauth_error', error: boundedMessage(err && err.message) })
        }
    }
)

// Note: there is intentionally no `microsoftOAuthGetToken` callable. Microsoft
// Graph access tokens are used only server-side (functions/MicrosoftGraph/graphClient.js)
// and must never be returned to the browser. The client checks connection state via
// `microsoftOAuthCheckCredentials` instead.

exports.microsoftOAuthRevoke = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { revokeAccess } = require('./MicrosoftOAuth/microsoftOAuthHandler')
        const { projectId, service } = data || {}
        if (!projectId) throw new HttpsError('invalid-argument', 'projectId is required')

        try {
            await assertProjectAccess(auth.uid, projectId)
            return await revokeAccess(auth.uid, projectId, service)
        } catch (error) {
            console.error('Error revoking Microsoft access:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', `Failed to revoke Microsoft access: ${error.message}`)
        }
    }
)

exports.microsoftOAuthCheckCredentials = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { getCredentialStatus } = require('./MicrosoftOAuth/microsoftOAuthHandler')
        const { projectId, service } = data || {}
        if (!projectId) throw new HttpsError('invalid-argument', 'projectId is required')

        try {
            await assertProjectAccess(auth.uid, projectId)
            return await getCredentialStatus(auth.uid, projectId, service)
        } catch (error) {
            console.error('Error checking Microsoft credentials:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', `Failed to check Microsoft credentials: ${error.message}`)
        }
    }
)

exports.upsertGmailLabelingConfigSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { config } = data || {}

        try {
            const { key, userData, connection } = await assertEmailLineAccess(auth.uid, data || {})
            assertPremiumFeatureAccess(userData, 'Gmail labeling')
            const gmailEmail =
                connection?.emailAddress || userData.apisConnected?.[key]?.gmailEmail || userData.email || ''
            const { upsertGmailLabelingConfig } = require('./Gmail/serverSideGmailLabelingSync')
            const savedConfig = await upsertGmailLabelingConfig(auth.uid, key, config || {}, gmailEmail, userData)
            return { config: savedConfig }
        } catch (error) {
            console.error('Error saving Gmail labeling config:', error)
            if (error instanceof HttpsError) throw error
            if (error?.validationErrors) {
                throw new HttpsError('invalid-argument', error.validationErrors.join(' '))
            }
            throw new HttpsError('internal', error.message || 'Failed to save Gmail labeling config')
        }
    }
)

exports.getGmailLabelingConfigSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        try {
            const { key, userData, connection } = await assertEmailLineAccess(auth.uid, data || {})
            assertPremiumFeatureAccess(userData, 'Gmail labeling')
            const gmailEmail =
                connection?.emailAddress || userData.apisConnected?.[key]?.gmailEmail || userData.email || ''
            const { getGmailLabelingConfigWithState } = require('./Gmail/serverSideGmailLabelingSync')
            return await getGmailLabelingConfigWithState(auth.uid, key, gmailEmail, userData)
        } catch (error) {
            console.error('Error loading Gmail labeling config:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', error.message || 'Failed to load Gmail labeling config')
        }
    }
)

exports.submitEmailLabelFeedbackSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { messageId, verdict, correctLabel, note, correctLabelName, currentLabelId, correctFollowUpType } =
            data || {}
        if (!messageId) throw new HttpsError('invalid-argument', 'messageId is required')

        try {
            const { key, userData } = await assertEmailLineAccess(auth.uid, data || {})
            assertPremiumFeatureAccess(userData, 'Gmail labeling')
            const { submitEmailLabelFeedback } = require('./Gmail/gmailLabelFeedback')
            return await submitEmailLabelFeedback({
                userId: auth.uid,
                userData,
                projectId: key,
                messageId,
                verdict,
                correctLabel,
                note,
                correctLabelName,
                currentLabelId,
                correctFollowUpType,
            })
        } catch (error) {
            console.error('Error submitting email label feedback:', error)
            if (error instanceof HttpsError) throw error
            if (error?.code === 'FEEDBACK_LIMIT') throw new HttpsError('resource-exhausted', error.message)
            if (error?.code === 'LABELING_NOT_CONFIGURED' || error?.code === 'AUDIT_ENTRY_NOT_FOUND') {
                throw new HttpsError('failed-precondition', error.message)
            }
            throw new HttpsError('internal', error.message || 'Failed to submit email label feedback')
        }
    }
)

exports.upsertCalendarProjectRoutingConfigSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { config } = data || {}

        try {
            const { key, userData, connection } = await assertEmailLineAccess(auth.uid, data || {})
            assertPremiumFeatureAccess(userData, 'Calendar project routing')
            const calendarEmail =
                connection?.emailAddress || userData.apisConnected?.[key]?.calendarEmail || userData.email || ''
            const { upsertCalendarProjectRoutingConfig } = require('./GoogleCalendar/calendarProjectRoutingConfig')
            const savedConfig = await upsertCalendarProjectRoutingConfig(auth.uid, key, config || {}, calendarEmail)
            return { config: savedConfig }
        } catch (error) {
            console.error('Error saving Calendar project routing config:', error)
            if (error instanceof HttpsError) throw error
            if (error?.validationErrors) {
                throw new HttpsError('invalid-argument', error.validationErrors.join(' '))
            }
            throw new HttpsError('internal', error.message || 'Failed to save Calendar project routing config')
        }
    }
)

exports.getCalendarProjectRoutingConfigSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        try {
            const { key, userData, connection } = await assertEmailLineAccess(auth.uid, data || {})
            assertPremiumFeatureAccess(userData, 'Calendar project routing')
            const calendarEmail =
                connection?.emailAddress || userData.apisConnected?.[key]?.calendarEmail || userData.email || ''
            const {
                getCalendarProjectRoutingConfigWithPreview,
            } = require('./GoogleCalendar/calendarProjectRoutingConfig')
            return await getCalendarProjectRoutingConfigWithPreview(auth.uid, key, calendarEmail, userData)
        } catch (error) {
            console.error('Error loading Calendar project routing config:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', error.message || 'Failed to load Calendar project routing config')
        }
    }
)

exports.setDefaultGmailConnectionSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { projectId, connectionId, isDefault } = data || {}
        if (!projectId && !connectionId) {
            throw new HttpsError('invalid-argument', 'projectId or connectionId is required')
        }

        try {
            const {
                CONNECTION_SERVICE_EMAIL,
                buildConnectionId,
                findConnectionsForProject,
                materializeConnectionsMap,
                resolveEmailConnection,
            } = require('./Integrations/providerConnections')

            let userData
            let targetConnectionId = connectionId || null
            if (connectionId) {
                const access = await assertConnectionAccess(auth.uid, connectionId)
                userData = access.userData
            } else {
                userData = await assertProjectAccess(auth.uid, projectId)
                const [match] = findConnectionsForProject(userData, CONNECTION_SERVICE_EMAIL, projectId)
                if (!match) {
                    throw new HttpsError('failed-precondition', 'Email is not connected for this project')
                }
                targetConnectionId = match.connectionId
            }

            const updateData = {}
            const shouldSetDefault = !!isDefault

            // Authoritative account-level map: exactly 0..1 connection is the default.
            const connectionsMap = materializeConnectionsMap(CONNECTION_SERVICE_EMAIL, userData)
            if (!connectionsMap[targetConnectionId]) {
                throw new HttpsError('failed-precondition', 'Email connection not found')
            }
            Object.keys(connectionsMap).forEach(id => {
                connectionsMap[id].isDefaultAccount = shouldSetDefault && id === targetConnectionId
            })
            updateData.emailConnections = connectionsMap

            // Legacy per-project mirror for not-yet-updated clients.
            const apisConnected = userData.apisConnected || {}
            Object.keys(apisConnected).forEach(connectedProjectId => {
                const resolved = resolveEmailConnection(apisConnected[connectedProjectId])
                if (!resolved.connected || !resolved.emailAddress) return
                const entryConnectionId = buildConnectionId(
                    CONNECTION_SERVICE_EMAIL,
                    resolved.provider,
                    resolved.emailAddress
                )
                updateData[`apisConnected.${connectedProjectId}.emailDefault`] =
                    shouldSetDefault && entryConnectionId === targetConnectionId
                updateData[`apisConnected.${connectedProjectId}.gmailDefault`] =
                    resolved.provider === 'google' && shouldSetDefault && entryConnectionId === targetConnectionId
            })

            await admin.firestore().doc(`users/${auth.uid}`).update(updateData)

            return {
                success: true,
                projectId: projectId || null,
                connectionId: targetConnectionId,
                isDefault: shouldSetDefault,
            }
        } catch (error) {
            console.error('Error setting default Email connection:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', error.message || 'Failed to update default Email connection')
        }
    }
)

exports.setDefaultCalendarConnectionSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { projectId, connectionId, isDefault } = data || {}
        if (!projectId && !connectionId) {
            throw new HttpsError('invalid-argument', 'projectId or connectionId is required')
        }

        try {
            const {
                CONNECTION_SERVICE_CALENDAR,
                buildConnectionId,
                findConnectionsForProject,
                materializeConnectionsMap,
                resolveCalendarConnection,
            } = require('./Integrations/providerConnections')

            let userData
            let targetConnectionId = connectionId || null
            if (connectionId) {
                const access = await assertConnectionAccess(auth.uid, connectionId)
                userData = access.userData
            } else {
                userData = await assertProjectAccess(auth.uid, projectId)
                const [match] = findConnectionsForProject(userData, CONNECTION_SERVICE_CALENDAR, projectId)
                if (!match) {
                    throw new HttpsError('failed-precondition', 'Calendar is not connected for this project')
                }
                targetConnectionId = match.connectionId
            }

            const updateData = {}
            const shouldSetDefault = !!isDefault

            const connectionsMap = materializeConnectionsMap(CONNECTION_SERVICE_CALENDAR, userData)
            if (!connectionsMap[targetConnectionId]) {
                throw new HttpsError('failed-precondition', 'Calendar connection not found')
            }
            Object.keys(connectionsMap).forEach(id => {
                connectionsMap[id].isDefaultAccount = shouldSetDefault && id === targetConnectionId
            })
            updateData.calendarConnections = connectionsMap

            // Legacy per-project mirror for not-yet-updated clients.
            const apisConnected = userData.apisConnected || {}
            Object.keys(apisConnected).forEach(connectedProjectId => {
                const resolved = resolveCalendarConnection(apisConnected[connectedProjectId])
                if (!resolved.connected || !resolved.emailAddress) return
                const entryConnectionId = buildConnectionId(
                    CONNECTION_SERVICE_CALENDAR,
                    resolved.provider,
                    resolved.emailAddress
                )
                updateData[`apisConnected.${connectedProjectId}.calendarDefault`] =
                    shouldSetDefault && entryConnectionId === targetConnectionId
            })

            await admin.firestore().doc(`users/${auth.uid}`).update(updateData)

            return {
                success: true,
                projectId: projectId || null,
                connectionId: targetConnectionId,
                isDefault: shouldSetDefault,
            }
        } catch (error) {
            console.error('Error setting default Calendar connection:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', error.message || 'Failed to update default Calendar connection')
        }
    }
)

// Change the required default project of an account-level connection. Also inline-migrates
// the connection's project-keyed private docs (labeling config/state, routing config,
// token) to connection-keyed ids so the change never strands a legacy-keyed sync.
exports.setConnectionDefaultProjectSecondGen = onCall(
    {
        timeoutSeconds: 120,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { connectionId, defaultProjectId } = data || {}
        if (!connectionId) throw new HttpsError('invalid-argument', 'connectionId is required')
        if (!defaultProjectId) throw new HttpsError('invalid-argument', 'defaultProjectId is required')

        try {
            const { connection } = await assertConnectionAccess(auth.uid, connectionId)
            const userData = await assertProjectAccess(auth.uid, defaultProjectId)
            const {
                buildConnectionId,
                getConnectionsMapField,
                materializeConnectionsMap,
                resolveCalendarConnection,
                resolveEmailConnection,
            } = require('./Integrations/providerConnections')
            const { migrateConnectionDocs } = require('./Integrations/connectionDocMigration')

            const service = connectionId.startsWith('calendar_') ? 'calendar' : 'email'
            const mapField = getConnectionsMapField(service)

            // Move the connection's project-keyed docs onto connection ids first — after
            // that, the default project is just one field on the connection.
            const resolver = service === 'calendar' ? resolveCalendarConnection : resolveEmailConnection
            const apisConnected = userData.apisConnected || {}
            const sourceProjectIds = Object.keys(apisConnected).filter(legacyProjectId => {
                const resolved = resolver(apisConnected[legacyProjectId] || {})
                return (
                    resolved.connected &&
                    resolved.emailAddress &&
                    buildConnectionId(service, resolved.provider, resolved.emailAddress) === connectionId
                )
            })
            await migrateConnectionDocs(auth.uid, connection, sourceProjectIds)

            const connectionsMap = materializeConnectionsMap(service, userData)
            if (!connectionsMap[connectionId]) {
                throw new HttpsError('failed-precondition', 'Connection not found')
            }
            connectionsMap[connectionId].defaultProjectId = defaultProjectId

            await admin
                .firestore()
                .doc(`users/${auth.uid}`)
                .update({ [mapField]: connectionsMap })

            return { success: true, connectionId, defaultProjectId }
        } catch (error) {
            console.error('Error setting connection default project:', error)
            if (error instanceof HttpsError) throw error
            throw new HttpsError('internal', error.message || 'Failed to update connection default project')
        }
    }
)

exports.runGmailLabelingSyncSecondGen = onCall(
    {
        timeoutSeconds: 540,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { auth, data } = request
        if (!auth) throw new HttpsError('permission-denied', 'User must be authenticated')

        const { forceBootstrap } = data || {}

        try {
            const { key, userData } = await assertEmailLineAccess(auth.uid, data || {})
            assertPremiumFeatureAccess(userData, 'Gmail labeling')
            const { syncGmailLabeling } = require('./Gmail/serverSideGmailLabelingSync')
            return await syncGmailLabeling(auth.uid, key, { forceBootstrap: !!forceBootstrap })
        } catch (error) {
            console.error('Error running Gmail labeling sync:', error)
            if (error instanceof HttpsError) throw error
            if (error?.name === 'GmailSyncLockedError') {
                throw new HttpsError('aborted', error.message)
            }
            throw new HttpsError('internal', error.message || 'Failed to run Gmail labeling sync')
        }
    }
)

exports.transcribeMeetingAudio = require('./Notes/transcribeMeeting').transcribeMeetingAudio

// A finished recording of the iPhone or the Apple Watch, transcribed as a whole with its speakers.
exports.storeMeetingAudio = require('./Notes/transcribeRecording').storeMeetingAudio
exports.transcribeMeetingRecording = require('./Notes/transcribeRecording').transcribeMeetingRecording

// Asks the assistant for the summary of a finished recording, in the chat of its note.
exports.summarizeMeeting = require('./Notes/summarizeMeeting').summarizeMeeting

// An editor's save of a note body, merged and committed on the server (AT-3341).
exports.saveNoteContent = require('./Notes/saveNoteContent').saveNoteContent

// RAMBLER DICTATION - audio → transcript → assistant-context LLM cleanup, returned to the input
exports.processRambleSecondGen = require('./Assistant/processRamble').processRambleSecondGen

// Retention for the kept dictation recordings (functions/Assistant/dictationSamples.js): 30 days.
// Also drops used and expired Scribe session documents and audio of unfinished meeting uploads (3 days).
exports.cleanupExpiredDictationSamples = onSchedule(
    {
        schedule: '30 3 * * *',
        timeZone: 'UTC',
        memory: '256MiB',
        timeoutSeconds: 300,
        region: 'europe-west1',
    },
    async () => {
        const { cleanupExpiredDictationSamples } = require('./Assistant/dictationSamples')
        const { cleanupExpiredScribeSessions } = require('./Assistant/scribeRealtime')
        await cleanupExpiredDictationSamples()
        await cleanupExpiredScribeSessions()
        await require('./Notes/transcribeRecording').cleanupMeetingRecordings()
    }
)

// WHATSAPP INCOMING MESSAGE - Receives messages from Twilio WhatsApp webhook
exports.whatsAppIncomingMessage = onRequest(
    {
        timeoutSeconds: 540,
        memory: '2GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleIncomingWhatsAppMessage } = require('./WhatsApp/whatsAppIncomingHandler')
        await handleIncomingWhatsAppMessage(req, res)
    }
)

// WHATSAPP ASSISTANT CALLING - Twilio inbound call routing, OpenAI SIP acceptance, and sideband controller
exports.whatsAppIncomingCall = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleIncomingWhatsAppCall } = require('./WhatsApp/whatsAppCallTwilioWebhook')
        await handleIncomingWhatsAppCall(req, res)
    }
)

exports.whatsAppCallStatusCallback = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleWhatsAppCallStatus } = require('./WhatsApp/whatsAppCallTwilioWebhook')
        await handleWhatsAppCallStatus(req, res)
    }
)

exports.phoneIncomingCall = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleIncomingPhoneCall } = require('./WhatsApp/whatsAppCallTwilioWebhook')
        await handleIncomingPhoneCall(req, res)
    }
)

// The assistant's phone number with the PIN that proves a call to be the user's own (phoneCallPin.js).
exports.phoneCallNumberSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        if (!request.auth) throw new HttpsError('unauthenticated', 'User must be authenticated')

        const { PhoneCallPinError, getPhoneCallNumber } = require('./WhatsApp/phoneCallPin')
        try {
            return await getPhoneCallNumber({ userId: request.auth.uid, action: request.data?.action })
        } catch (error) {
            if (error instanceof PhoneCallPinError) throw new HttpsError(error.code, error.message)
            throw error
        }
    }
)

exports.phoneCallStatusCallback = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handlePhoneCallStatus } = require('./WhatsApp/whatsAppCallTwilioWebhook')
        await handlePhoneCallStatus(req, res)
    }
)

exports.endAssistantBrowserCallSecondGen = onCall(
    { region: 'europe-west1', timeoutSeconds: 30, memory: '512MiB' },
    async request => require('./WhatsApp/assistantBrowserCall').endAssistantBrowserCall(request.data, request.auth)
)

exports.updateAssistantBrowserCallContextSecondGen = onCall(
    { region: 'europe-west1', timeoutSeconds: 30, memory: '256MiB' },
    async request =>
        require('./WhatsApp/assistantBrowserCall').updateAssistantBrowserCallContext(request.data, request.auth)
)

exports.getAssistantBrowserCallSummarySecondGen = onCall(
    { region: 'europe-west1', timeoutSeconds: 30, memory: '256MiB' },
    async request =>
        require('./WhatsApp/assistantBrowserCall').getAssistantBrowserCallSummary(request.data, request.auth)
)

exports.startAssistantBrowserCallSecondGen = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { startAssistantBrowserCall } = require('./WhatsApp/assistantBrowserCall')
        return startAssistantBrowserCall(request.data, request.auth)
    }
)

exports.openAIRealtimeCallWebhook = onRequest(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleOpenAIRealtimeCallWebhook } = require('./WhatsApp/whatsAppCallOpenAIWebhook')
        await handleOpenAIRealtimeCallWebhook(req, res)
    }
)

exports.runWhatsAppRealtimeCall = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: 1800,
        memory: '1GiB',
        retryConfig: { maxAttempts: 1 },
        rateLimits: { maxConcurrentDispatches: 5 },
    },
    async req => {
        const sessionId = req.data && req.data.sessionId
        if (!sessionId) return
        const { runWhatsAppRealtimeCall } = require('./WhatsApp/whatsAppCallController')
        await runWhatsAppRealtimeCall(sessionId)
    }
)

exports.cleanupStaleWhatsAppCalls = onSchedule(
    {
        schedule: 'every 5 minutes',
        region: 'europe-west1',
        timeoutSeconds: 120,
        memory: '512MiB',
    },
    async () => {
        const { cleanupStaleWhatsAppCalls } = require('./WhatsApp/whatsAppCallController')
        await cleanupStaleWhatsAppCalls()
    }
)

// WHATSAPP INBOUND QUEUE - a queued webhook item only dispatches the user's queue to the Cloud Tasks
// worker below. The reply itself needs the 25-minute assistant budget, which no Firestore trigger
// (540s) can carry.
exports.processWhatsAppInboundQueueItemSecondGen = onDocumentCreated(
    {
        document: 'whatsAppInboundQueue/{userId}/items/{messageSid}',
        timeoutSeconds: 60,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async event => {
        const { enqueueWhatsAppQueueRun } = require('./WhatsApp/whatsAppQueueDispatch')
        try {
            await enqueueWhatsAppQueueRun(event.params.userId, `message:${event.params.messageSid}`)
        } catch (error) {
            // The item stays pending; recoverWhatsAppInboundQueues dispatches it within two minutes.
            console.error('WhatsApp Queue: Dispatch failed', { userId: event.params.userId, error: error.message })
        }
    }
)

// Drains one user's WhatsApp queue under the user's queue lock. Single attempt: a reply whose tools
// may already have run is reported as failed, never replayed.
// No `invoker` option: firebase-tools 13.29.3 then sets the queue's enqueuer binding, and on a new
// queue (whose IAM policy has no `bindings`) that crashes with "Cannot read properties of undefined
// (reading 'filter')" and fails the deploy, on every later deploy too (pipeline 3110083515). The Admin
// SDK SA enqueues through its project-level cloudtasks.enqueuer role, like runAssistantCommentReply.
exports.runWhatsAppInboundQueue = onTaskDispatched(
    {
        region: 'europe-west1',
        timeoutSeconds: WHATSAPP_FUNCTION_TIMEOUT_SECONDS,
        memory: '1GiB',
        retryConfig: { maxAttempts: 1 },
        rateLimits: { maxConcurrentDispatches: 50, maxDispatchesPerSecond: 20 },
    },
    async req => {
        const { processWhatsAppInboundQueueItem } = require('./WhatsApp/whatsAppInboundQueueProcessor')
        await processWhatsAppInboundQueueItem({ params: { userId: req.data?.userId } })
    }
)

exports.recoverWhatsAppInboundQueues = onSchedule(
    {
        schedule: 'every 2 minutes',
        timeoutSeconds: 120,
        memory: '256MiB',
        region: 'europe-west1',
    },
    async () => {
        const { recoverWhatsAppInboundQueues } = require('./WhatsApp/whatsAppQueueRecovery')
        return await recoverWhatsAppInboundQueues()
    }
)

exports.annaEmailIncomingMessage = onRequest(
    {
        timeoutSeconds: 540,
        memory: '2GiB',
        region: 'europe-west1',
    },
    async (req, res) => {
        const { handleIncomingAnnaEmail } = require('./Email/emailIncomingHandler')
        await handleIncomingAnnaEmail(req, res)
    }
)

exports.processAnnaEmailInboundQueueItemSecondGen = onDocumentCreated(
    {
        document: 'annaEmailInboundQueue/{userId}/items/{messageId}',
        timeoutSeconds: 540,
        memory: '2GiB',
        region: 'europe-west1',
    },
    async event => {
        const { processAnnaEmailInboundQueueItem } = require('./Email/emailInboundQueueProcessor')
        await processAnnaEmailInboundQueueItem(event)
    }
)
