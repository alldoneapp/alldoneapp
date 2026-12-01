'use strict'

// AT-3189: removing a member from a project no longer deletes what they created there unless the
// remover explicitly asked for it. The request travels on the project document itself
// (`projects/{pid}.memberRemoval`), written in the same update that drops the member from
// `userIds`. Firestore triggers have no request.auth, so `firestore.rules`
// (`memberRemovalBoundToWriter`) binds `actorId` to the writer; this module re-checks every
// condition before onUpdateProject chooses the destructive path, so a stale, foreign or
// unauthorized request always falls back to the non-destructive one.

const MEMBER_REMOVAL_FIELD = 'memberRemoval'

function buildMemberRemovalRequest({ userId, actorId, deleteContent = false, requestedAt = Date.now() }) {
    return { userId, actorId, deleteContent: deleteContent === true, requestedAt }
}

const sameValue = (left, right) => JSON.stringify(left ?? null) === JSON.stringify(right ?? null)

// Who may delete a removed member's content: the member themselves (leaving, or deleting their
// account) and the project's creator. Everyone else may only remove.
function canDeleteMemberContent(project = {}, actorId, removedUserId) {
    if (!actorId || !removedUserId) return false
    return actorId === removedUserId || (!!project.creatorId && actorId === project.creatorId)
}

/**
 * Decides how onUpdateProject treats a removed member.
 * @returns {{ deleteContent: boolean, actorId: string|null, reason: string, serverOperation?: boolean }}
 */
function resolveMemberRemoval(oldProject = {}, newProject = {}, removedUserId) {
    const request = newProject[MEMBER_REMOVAL_FIELD]
    const formerMembers = Array.isArray(oldProject.userIds) ? oldProject.userIds : []

    if (!request || typeof request !== 'object') return { deleteContent: false, actorId: null, reason: 'no_request' }
    // Written in this very update; an older request left on the document says nothing about it.
    if (sameValue(oldProject[MEMBER_REMOVAL_FIELD], request)) {
        return { deleteContent: false, actorId: null, reason: 'stale_request' }
    }
    if (request.userId !== removedUserId) return { deleteContent: false, actorId: null, reason: 'other_user' }
    // Written by removeProjectMemberSecondGen (Projects/projectMemberRemoval.js), which runs and
    // tracks the whole cleanup itself. Clients cannot write memberRemoval at all (firestore.rules),
    // so the marker is trustworthy; the trigger must not clean up a second time.
    if (typeof request.operationId === 'string' && request.operationId) {
        return { deleteContent: false, actorId: null, reason: 'server_operation', serverOperation: true }
    }

    const actorId =
        typeof request.actorId === 'string' && formerMembers.includes(request.actorId) ? request.actorId : null
    if (!actorId) return { deleteContent: false, actorId: null, reason: 'actor_not_member' }
    if (request.deleteContent !== true) return { deleteContent: false, actorId, reason: 'remove_only' }
    if (!canDeleteMemberContent(oldProject, actorId, removedUserId)) {
        return { deleteContent: false, actorId, reason: 'delete_not_allowed' }
    }
    return { deleteContent: true, actorId, reason: 'delete_requested' }
}

// onUpdateProjectSecondGen maps the project through mapProjectData, which drops every field it
// does not know. Until this was added the request never reached resolveMemberRemoval, so every
// removal (and account deletion) took the "keep content, actor unknown" path.
function attachMemberRemoval(mappedProject, rawProject) {
    const request = rawProject?.[MEMBER_REMOVAL_FIELD]
    return request ? { ...mappedProject, [MEMBER_REMOVAL_FIELD]: request } : mappedProject
}

module.exports = {
    MEMBER_REMOVAL_FIELD,
    attachMemberRemoval,
    buildMemberRemovalRequest,
    canDeleteMemberContent,
    resolveMemberRemoval,
}
