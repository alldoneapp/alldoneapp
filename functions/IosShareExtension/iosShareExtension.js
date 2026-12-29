'use strict'

const admin = require('firebase-admin')

const {
    buildEndpointUrl,
    createIosDeviceTokens,
    getRequestIp,
    hashValue,
    isRateLimited,
    normalizeInstallationId,
} = require('./iosDeviceToken')

const REQUESTS_COLLECTION = 'iosShareTaskRequests'
const MAX_TASK_NAME_LENGTH = 500
const MAX_DESCRIPTION_LENGTH = 10000
const MAX_ATTACHMENTS = 10
// Cloud Run refuses request bodies above 32 MB, and base64 adds a third.
const MAX_ATTACHMENTS_TOTAL_BYTES = 20 * 1000 * 1000
const REQUEST_CLAIM_TIMEOUT_MS = 5 * 60 * 1000

const {
    mint: mintIosShareExtensionToken,
    revoke: revokeIosShareExtensionToken,
    resolve: resolveIosShareToken,
} = createIosDeviceTokens({
    prefix: 'adshare_',
    appId: 'ios-share-extension',
    tokensCollection: 'iosShareExtensionTokens',
    installationsCollection: 'iosShareExtensionInstallations',
    functionName: 'iosShareTask',
})

function normalizeRequestId(value) {
    const id = String(value || '').trim()
    return /^[A-Za-z0-9._-]{8,128}$/.test(id) ? id : ''
}

function normalizeTaskName(value) {
    const name = String(value || '')
        .replace(/\r\n/g, '\n')
        .trim()
    if (!name || name.length > MAX_TASK_NAME_LENGTH) return ''
    return name
}

function normalizeDescription(value) {
    return typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : ''
}

function badRequest(message, status = 400) {
    return Object.assign(new Error(message), { status })
}

function decodeSharedAttachments(rawAttachments) {
    if (rawAttachments === undefined || rawAttachments === null) return []
    if (!Array.isArray(rawAttachments)) throw badRequest('attachments must be a list')
    if (rawAttachments.length > MAX_ATTACHMENTS) {
        throw badRequest(`At most ${MAX_ATTACHMENTS} attachments can be shared at once`, 413)
    }
    const { decodeAssistantMessageAttachment } = require('../MenubarApp/menubarApp')
    let totalBytes = 0
    return rawAttachments.map(rawAttachment => {
        let attachment
        try {
            attachment = decodeAssistantMessageAttachment(rawAttachment)
        } catch (error) {
            throw badRequest(error.message, error.code === 'ATTACHMENT_TOO_LARGE' ? 413 : 400)
        }
        if (!attachment) throw badRequest('attachment must be an object')
        totalBytes += attachment.data.length
        if (totalBytes > MAX_ATTACHMENTS_TOTAL_BYTES) throw badRequest('The attachments are too large', 413)
        return attachment
    })
}

// A task has no attachment list: files live in its description as the media tokens the editor writes.
async function uploadSharedAttachments(attachments, userId) {
    const { uploadAssistantChatAttachment } = require('../MenubarApp/menubarApp')
    const { buildAttachmentToken, buildImageToken, buildVideoToken } = require('../WhatsApp/whatsAppMediaTokens')
    return Promise.all(
        attachments.map(async attachment => {
            const { url } = await uploadAssistantChatAttachment(attachment, userId)
            if (attachment.mimeType.startsWith('image/')) return buildImageToken(url, url, attachment.fileName)
            if (attachment.mimeType.startsWith('video/')) return buildVideoToken(url, attachment.fileName)
            return buildAttachmentToken(url, attachment.fileName)
        })
    )
}

function buildTaskEndpointUrl(projectId) {
    return buildEndpointUrl('iosShareTask', projectId)
}

async function resolveHostProject(db, userId, userData) {
    const { ProjectService } = require('../shared/ProjectService')
    const projectService = new ProjectService({ database: db })
    await projectService.initialize()
    const projects = await projectService.getUserProjects(userId, {
        includeArchived: false,
        includeCommunity: false,
    })
    const writableProjects = projects.filter(project => project.userIds.includes(userId))
    if (writableProjects.length === 0) return null

    const defaultProjectId = typeof userData.defaultProjectId === 'string' ? userData.defaultProjectId : ''
    return writableProjects.find(project => project.id === defaultProjectId) || writableProjects[0]
}

async function persistSharedTask({
    db,
    userId,
    userData,
    taskName,
    description = '',
    now,
    source = 'ios_share_extension',
}) {
    const hostProject = await resolveHostProject(db, userId, userData)
    if (!hostProject) throw new Error('No writable project is available')

    const { TaskService } = require('../shared/TaskService')
    const moment = require('moment')
    const taskService = new TaskService({
        database: db,
        moment,
        idGenerator: () => db.collection('_').doc().id,
        enableFeeds: true,
        enableValidation: true,
        isCloudFunction: true,
    })
    await taskService.initialize()

    const feedUser = {
        uid: userId,
        id: userId,
        name: userData.displayName || userData.name || '',
        displayName: userData.displayName || userData.name || '',
        email: userData.email || '',
    }
    const result = await taskService.createAndPersistTask(
        {
            name: taskName,
            description,
            userId,
            projectId: hostProject.id,
            isPrivate: false,
            feedUser,
            now,
            projectRouting: {
                status: 'pending',
                source,
                hostProjectId: hostProject.id,
                requestedAt: now,
            },
        },
        {
            userId,
            projectId: hostProject.id,
            projectUserIds: hostProject.userIds,
        }
    )

    const taskId = result?.taskId || result?.task?.id
    if (result?.success === false || !taskId) throw new Error(result?.message || 'Task creation failed')
    return { taskId, projectId: hostProject.id }
}

async function createIosShareTask(
    { token, taskName: rawTaskName, description: rawDescription, attachments: rawAttachments, requestId: rawRequestId },
    deps = {}
) {
    const taskName = normalizeTaskName(rawTaskName)
    const note = normalizeDescription(rawDescription)
    const requestId = normalizeRequestId(rawRequestId)
    if (!taskName) throw badRequest('Task name must contain 1 to 500 characters')
    if (!requestId) throw badRequest('A valid request ID is required')
    if (note.length > MAX_DESCRIPTION_LENGTH) {
        throw badRequest(`The note is limited to ${MAX_DESCRIPTION_LENGTH} characters`)
    }

    const tokenUser = await (deps.resolveToken || resolveIosShareToken)(token, deps)
    if (!tokenUser) throw Object.assign(new Error('Open Alldone to reconnect sharing'), { status: 401 })
    const attachments = decodeSharedAttachments(rawAttachments)

    const db = deps.db || admin.firestore()
    const now = deps.now || Date.now()
    const requestRef = db.doc(`${REQUESTS_COLLECTION}/${hashValue(`${tokenUser.userId}:${requestId}`)}`)
    const claim = await db.runTransaction(async transaction => {
        const requestDoc = await transaction.get(requestRef)
        const existing = requestDoc.exists ? requestDoc.data() || {} : null
        if (existing?.status === 'complete') return { complete: true, result: existing.result }
        if (existing?.status === 'processing' && now - Number(existing.startedAt || 0) < REQUEST_CLAIM_TIMEOUT_MS) {
            return { processing: true }
        }
        transaction.set(requestRef, {
            userId: tokenUser.userId,
            status: 'processing',
            startedAt: now,
            updatedAt: now,
        })
        return { claimed: true }
    })

    if (claim.complete) return claim.result
    if (claim.processing) throw Object.assign(new Error('This task is already being added'), { status: 409 })

    try {
        const mediaTokens = attachments.length
            ? await (deps.uploadAttachments || uploadSharedAttachments)(attachments, tokenUser.userId)
            : []
        const result = await (deps.persistTask || persistSharedTask)({
            db,
            userId: tokenUser.userId,
            userData: tokenUser.userData,
            taskName,
            description: [note, mediaTokens.join(' ')].filter(Boolean).join('\n\n'),
            now,
        })
        await requestRef.set({ status: 'complete', result, updatedAt: Date.now() }, { merge: true })
        return result
    } catch (error) {
        await requestRef.set(
            { status: 'failed', error: String(error.message || error).slice(0, 200), updatedAt: Date.now() },
            { merge: true }
        )
        throw error
    }
}

async function handleIosShareTask(req, res) {
    res.set('Cache-Control', 'no-store')
    if (req.method !== 'POST') {
        res.status(405).json({ success: false, error: 'Method not allowed' })
        return
    }

    const token = req.body?.token
    const tokenKey = typeof token === 'string' ? hashValue(token).slice(0, 16) : 'invalid'
    const ip = getRequestIp(req)
    if (
        isRateLimited(`ios-share:ip:${ip}`, 120, 60 * 1000) ||
        isRateLimited(`ios-share:token:${tokenKey}`, 60, 60 * 1000)
    ) {
        res.status(429).json({ success: false, error: 'Rate limit exceeded' })
        return
    }

    try {
        const result = await createIosShareTask(req.body || {})
        res.status(200).json({ success: true, ...result })
    } catch (error) {
        console.error('iosShareTask: error', { status: error.status || 500, error: error.message })
        res.status(error.status || 500).json({
            success: false,
            error: error.status ? error.message : 'Could not add task',
        })
    }
}

module.exports = {
    buildTaskEndpointUrl,
    createIosShareTask,
    handleIosShareTask,
    mintIosShareExtensionToken,
    normalizeInstallationId,
    normalizeRequestId,
    normalizeTaskName,
    persistSharedTask,
    resolveIosShareToken,
    revokeIosShareExtensionToken,
    __private__: {
        decodeSharedAttachments,
        hashValue,
        resolveHostProject,
        uploadSharedAttachments,
    },
}
