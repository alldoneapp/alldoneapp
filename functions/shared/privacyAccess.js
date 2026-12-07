'use strict'

const FEED_PUBLIC_FOR_ALL = 0
const GLOBAL_PROJECT_ID = 'globalProject'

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

// security audit 2026-11: projects/{pid}.userIds is the ONLY membership authority. The arrays on
// users/{uid} (projectIds, guideProjectIds, templateProjectIds, archivedProjectIds) are navigation
// state the owner can write, so on an Admin SDK path they may only nominate candidate projects.
function isProjectMemberData(projectData, userId) {
    return !!userId && Array.isArray(projectData?.userIds) && projectData.userIds.includes(userId)
}

// Keeps the candidate project ids whose project document lists the user as a member, in order.
// A project that cannot be read counts as "not a member": failing closed is the safe direction.
async function filterMemberProjectIds(db, userId, projectIds) {
    const uniqueIds = [
        ...new Set((Array.isArray(projectIds) ? projectIds : []).filter(id => typeof id === 'string' && id)),
    ]
    if (!userId || uniqueIds.length === 0) return []
    const memberships = await Promise.all(
        uniqueIds.map(projectId =>
            db
                .collection('projects')
                .doc(projectId)
                .get()
                .then(doc => doc.exists && isProjectMemberData(doc.data(), userId))
                .catch(() => false)
        )
    )
    return uniqueIds.filter((projectId, index) => memberships[index])
}

async function getUserDataOrThrow(db, userId) {
    const userDoc = await db.collection('users').doc(userId).get()
    if (!userDoc.exists) {
        throw new Error('User not found')
    }
    return userDoc.data() || {}
}

async function assertProjectAccess(db, userId, projectId) {
    if (!userId) throw new Error('Authenticated user is required')
    if (!projectId) throw new Error('projectId is required')

    const [userData, projectDoc] = await Promise.all([
        getUserDataOrThrow(db, userId),
        db.collection('projects').doc(projectId).get(),
    ])
    const projectUserIds =
        projectDoc.exists && Array.isArray(projectDoc.data()?.userIds) ? projectDoc.data().userIds : []

    if (!projectUserIds.includes(userId)) {
        throw new Error('User does not have access to this project')
    }

    return userData
}

function canAccessObject(objectData, userId) {
    if (!objectData) return false
    const isPublicFor = Array.isArray(objectData.isPublicFor) ? objectData.isPublicFor : []
    return isPublicFor.includes(FEED_PUBLIC_FOR_ALL) || (!!userId && isPublicFor.includes(userId))
}

function filterReadableObjects(objects, userId) {
    return Array.isArray(objects) ? objects.filter(object => canAccessObject(object, userId)) : []
}

function getObjectDocPath(projectId, objectType, objectId) {
    const normalizedType = String(objectType || '').trim()
    if (!projectId || !objectId) return null

    switch (normalizedType) {
        case 'tasks':
        case 'task':
            return `items/${projectId}/tasks/${objectId}`
        case 'notes':
        case 'note':
            return `noteItems/${projectId}/notes/${objectId}`
        case 'goals':
        case 'goal':
            return `goals/${projectId}/items/${objectId}`
        case 'contacts':
        case 'contact':
            return `projectsContacts/${projectId}/contacts/${objectId}`
        case 'skills':
        case 'skill':
            return `skills/${projectId}/items/${objectId}`
        case 'artifacts':
        case 'artifact':
            return `artifactItems/${projectId}/artifacts/${objectId}`
        case 'chats':
        case 'topics':
        case 'chat':
        case 'topic':
            return `chatObjects/${projectId}/chats/${objectId}`
        case 'assistants':
        case 'assistant':
            return projectId === GLOBAL_PROJECT_ID
                ? `assistants/${GLOBAL_PROJECT_ID}/items/${objectId}`
                : `assistants/${projectId}/items/${objectId}`
        case 'projects':
        case 'project':
            return `projects/${projectId}`
        case 'users':
        case 'user':
        case 'people':
            return `users/${objectId}`
        default:
            return null
    }
}

async function verifyObjectAccessWithDocs(db, userId, projectId, objectType, objectId) {
    if (!userId) throw new Error('Authenticated user is required')
    if (!projectId) throw new Error('projectId is required')

    const path = getObjectDocPath(projectId, objectType, objectId)
    const normalizedType = String(objectType || '').trim()
    const needsSeparateObjectDoc =
        !!path &&
        path !== `projects/${projectId}` &&
        path !== `users/${objectId}` &&
        normalizedType !== 'assistants' &&
        normalizedType !== 'assistant'

    const [userDoc, projectDoc, objectDoc] = await Promise.all([
        db.collection('users').doc(userId).get(),
        db.collection('projects').doc(projectId).get(),
        needsSeparateObjectDoc ? db.doc(path).get() : Promise.resolve(null),
    ])

    if (!userDoc.exists) {
        throw new Error('User not found')
    }
    const userData = userDoc.data() || {}

    const projectData = projectDoc.exists ? projectDoc.data() || {} : null
    const projectUserIds = Array.isArray(projectData?.userIds) ? projectData.userIds : []
    if (!projectUserIds.includes(userId)) {
        throw new Error('User does not have access to this project')
    }

    if (!path) {
        throw new Error('Unsupported object type for access check')
    }

    if (!needsSeparateObjectDoc) {
        return {
            userData,
            projectData,
            objectData: path === `projects/${projectId}` ? projectData : null,
            objectPath: path,
        }
    }

    if (!objectDoc || !objectDoc.exists) {
        throw new Error('Object not found')
    }

    const objectData = objectDoc.data() || {}
    if (!canAccessObject(objectData, userId)) {
        throw new Error('User does not have access to this object')
    }

    return {
        userData,
        projectData,
        objectData,
        objectPath: path,
    }
}

async function assertObjectAccess(db, userId, projectId, objectType, objectId) {
    await verifyObjectAccessWithDocs(db, userId, projectId, objectType, objectId)
    return true
}

module.exports = {
    FEED_PUBLIC_FOR_ALL,
    getAccessibleProjectIdsFromUserData,
    isProjectMemberData,
    filterMemberProjectIds,
    assertProjectAccess,
    canAccessObject,
    filterReadableObjects,
    getObjectDocPath,
    assertObjectAccess,
    verifyObjectAccessWithDocs,
}
