'use strict'

// AT-3189: the default way a member leaves a project ("Remove from project", "Leave project").
// Membership itself is `projects/{pid}.userIds`; every read rule and server path checks it, and
// the access projection (`readerIds`, ...) is re-synced when it changes, so dropping the uid there
// already revokes access. This module removes what is left that is derived from membership and
// keeps everything the member contributed, with its attribution:
//
// - Tasks, notes, goals, chats, contacts, skills, comments and assistants they created stay, and
//   creatorId / lastEditorId / suggestedBy / inviterId are not touched.
// - Done tasks and completed goals stay exactly as they are (assignee = who did the work).
// - Open tasks and goals assigned to them move to `assigneeTargetId` (the member who removed them;
//   when they left on their own, the project creator), but only when that person can already see
//   the item. Nothing is made visible to anyone who could not see it before; an item the target
//   cannot see keeps its assignment.
// - Open workflow steps waiting for them are dropped so the task does not wait on a non-member.
// - Their observer, follower and chat-member entries are removed.
// - Items that only they could see (no project-public marker and no other current member in
//   `isPublicFor`) are deleted (product decision, AT-3189). Nobody else could ever open them, and
//   keeping them hidden forever would be inaccessible clutter.
//
// The destructive path (explicit "delete content" by the creator or the member themselves, and
// account deletion) stays `removeUserDataFromProject` in onKickUserFromProject.js.

const FEED_PUBLIC_FOR_ALL = 0
const OPEN_STEP = -1
const CAPACITY_NONE = 'CAPACITY_NONE'
const DYNAMIC_PERCENT = 'DYNAMIC_PERCENT'

const isProjectPublic = isPublicFor =>
    Array.isArray(isPublicFor) &&
    isPublicFor.some(id => id === FEED_PUBLIC_FOR_ALL || id === String(FEED_PUBLIC_FOR_ALL))

// Only the removed member could see it: not project-public and no remaining member listed.
function isPrivateToRemovedMember(data = {}, userId, remainingMemberIds = []) {
    const { isPublicFor } = data
    if (!Array.isArray(isPublicFor) || !isPublicFor.includes(userId)) return false
    if (isProjectPublic(isPublicFor)) return false
    return !isPublicFor.some(id => id !== userId && remainingMemberIds.includes(id))
}

function canSee(data = {}, viewerId) {
    if (!viewerId) return false
    const { isPublicFor } = data
    return isProjectPublic(isPublicFor) || (Array.isArray(isPublicFor) && isPublicFor.includes(viewerId))
}

// Product decision (AT-3189): open assignments go to the person who removed the member. When the
// member left on their own (or the actor is unknown), they go to the project creator.
function resolveAssigneeTarget({ actorId, userId, project = {} }) {
    const members = Array.isArray(project.userIds) ? project.userIds : []
    if (actorId && actorId !== userId && members.includes(actorId)) return actorId
    if (project.creatorId && project.creatorId !== userId && members.includes(project.creatorId))
        return project.creatorId
    return null
}

const isTaskOpen = task => !task.done && !task.inDone && !(task.isSubtask && task.parentDone)

const isGoalDone = goal =>
    goal.progress === 100 || (goal.progress === DYNAMIC_PERCENT && Number(goal.dynamicProgress) === 100)

async function queryByIds(collectionRef, queries) {
    const snapshots = await Promise.all(
        queries.map(([field, op, value]) => collectionRef.where(field, op, value).get())
    )
    const byId = new Map()
    snapshots.forEach(snapshot => snapshot.forEach(doc => byId.set(doc.id, { ref: doc.ref, data: doc.data() || {} })))
    return byId
}

function taskReassignment(task, targetId, now) {
    const estimations = task.estimations || {}
    return {
        userId: targetId,
        userIds: [targetId],
        stepHistory: [OPEN_STEP],
        currentReviewerId: targetId,
        estimations: { [OPEN_STEP]: estimations[OPEN_STEP] ?? 0 },
        completed: null,
        sortIndex: now,
    }
}

// The member is a reviewer of a later workflow step of an open task: drop their steps.
function taskWorkflowStepRemoval(task, userId, FieldValue) {
    const userIds = Array.isArray(task.userIds) ? task.userIds : []
    const stepHistory = Array.isArray(task.stepHistory) ? task.stepHistory : []
    const removedSteps = []
    const keptUserIds = []
    const keptSteps = []
    userIds.forEach((uid, index) => {
        if (uid === userId) removedSteps.push(stepHistory[index])
        else {
            keptUserIds.push(uid)
            if (index < stepHistory.length) keptSteps.push(stepHistory[index])
        }
    })
    const update = { userIds: keptUserIds, stepHistory: keptSteps }
    if (task.currentReviewerId === userId) update.currentReviewerId = keptUserIds[keptUserIds.length - 1]
    removedSteps.forEach(stepId => {
        if (stepId !== undefined && stepId !== OPEN_STEP) update[`estimations.${stepId}`] = FieldValue.delete()
    })
    return update
}

async function processTasks({ db, FieldValue, projectId, userId, targetId, remainingMemberIds, now }) {
    const tasksRef = db.collection(`items/${projectId}/tasks`)
    const tasks = await queryByIds(tasksRef, [
        ['userIds', 'array-contains', userId],
        ['userId', '==', userId],
        ['observersIds', 'array-contains', userId],
        ['isPublicFor', 'array-contains', userId],
    ])

    const deletedIds = new Set()
    tasks.forEach(({ data }, id) => {
        if (isPrivateToRemovedMember(data, userId, remainingMemberIds)) deletedIds.add(id)
    })

    const result = { deleted: [], reassigned: [], keptAssigned: [], workflowUpdated: [], observerRemoved: [] }
    const writes = []

    tasks.forEach(({ ref, data }, id) => {
        if (deletedIds.has(id)) return
        const update = {}
        if (isTaskOpen(data) && data.userId === userId) {
            if (targetId && canSee(data, targetId)) {
                Object.assign(update, taskReassignment(data, targetId, now))
                result.reassigned.push(id)
            } else {
                result.keptAssigned.push(id)
            }
        } else if (isTaskOpen(data) && Array.isArray(data.userIds) && data.userIds.includes(userId)) {
            Object.assign(update, taskWorkflowStepRemoval(data, userId, FieldValue))
            result.workflowUpdated.push(id)
        }
        if (Array.isArray(data.observersIds) && data.observersIds.includes(userId)) {
            update.observersIds = FieldValue.arrayRemove(userId)
            update[`dueDateByObserversIds.${userId}`] = FieldValue.delete()
            update[`estimationsByObserverIds.${userId}`] = FieldValue.delete()
            result.observerRemoved.push(id)
        }
        if (Object.keys(update).length > 0) writes.push(ref.update(update))
    })
    await Promise.all(writes)

    // A deleted task's onDelete trigger also deletes its subtasks. Subtasks someone else can still
    // see are detached first so they survive as normal tasks, with their visibility unchanged.
    const detachWrites = []
    for (const id of deletedIds) {
        const { ref, data } = tasks.get(id)
        const subtaskIds = Array.isArray(data.subtaskIds) ? data.subtaskIds : []
        const survivingSubtaskIds = []
        for (const subtaskId of subtaskIds) {
            if (deletedIds.has(subtaskId)) continue
            const subtaskSnapshot = await tasksRef.doc(subtaskId).get()
            const subtask = subtaskSnapshot.exists ? subtaskSnapshot.data() : null
            if (!subtask) continue
            if (isPrivateToRemovedMember(subtask, userId, remainingMemberIds)) continue
            survivingSubtaskIds.push(subtaskId)
        }
        if (survivingSubtaskIds.length > 0) {
            detachWrites.push(ref.update({ subtaskIds: subtaskIds.filter(sid => !survivingSubtaskIds.includes(sid)) }))
            survivingSubtaskIds.forEach(subtaskId =>
                detachWrites.push(
                    tasksRef.doc(subtaskId).update({ parentId: null, isSubtask: false, parentDone: false })
                )
            )
        }
    }
    await Promise.all(detachWrites)
    await Promise.all([...deletedIds].map(id => tasks.get(id).ref.delete()))
    result.deleted = [...deletedIds]
    return result
}

async function processGoals({ db, FieldValue, projectId, userId, targetId, remainingMemberIds, now }) {
    const goals = await queryByIds(db.collection(`goals/${projectId}/items`), [
        ['assigneesIds', 'array-contains', userId],
        ['isPublicFor', 'array-contains', userId],
    ])
    const result = { deleted: [], reassigned: [], keptAssigned: [], assigneeRemoved: [] }
    const writes = []
    goals.forEach(({ ref, data }, id) => {
        if (isPrivateToRemovedMember(data, userId, remainingMemberIds)) {
            writes.push(ref.delete())
            result.deleted.push(id)
            return
        }
        const assigneesIds = Array.isArray(data.assigneesIds) ? data.assigneesIds : []
        if (isGoalDone(data) || !assigneesIds.includes(userId)) return
        const removeOwnEntries = {
            [`assigneesCapacity.${userId}`]: FieldValue.delete(),
            [`assigneesReminderDate.${userId}`]: FieldValue.delete(),
        }
        if (assigneesIds.some(id => id !== userId)) {
            writes.push(ref.update({ assigneesIds: FieldValue.arrayRemove(userId), ...removeOwnEntries }))
            result.assigneeRemoved.push(id)
        } else if (targetId && canSee(data, targetId)) {
            writes.push(
                ref.update({
                    assigneesIds: [targetId],
                    [`assigneesCapacity.${targetId}`]: CAPACITY_NONE,
                    [`assigneesReminderDate.${targetId}`]: now,
                    ...removeOwnEntries,
                })
            )
            result.reassigned.push(id)
        } else {
            result.keptAssigned.push(id)
        }
    })
    await Promise.all(writes)
    return result
}

async function processNotes({ db, FieldValue, projectId, userId, remainingMemberIds }) {
    const notes = await queryByIds(db.collection(`noteItems/${projectId}/notes`), [
        ['isPublicFor', 'array-contains', userId],
        ['followersIds', 'array-contains', userId],
        ['isVisibleInFollowedFor', 'array-contains', userId],
    ])
    const result = { deleted: [], followerRemoved: [] }
    const writes = []
    notes.forEach(({ ref, data }, id) => {
        if (isPrivateToRemovedMember(data, userId, remainingMemberIds)) {
            writes.push(ref.delete())
            result.deleted.push(id)
            return
        }
        writes.push(
            ref.update({
                followersIds: FieldValue.arrayRemove(userId),
                isVisibleInFollowedFor: FieldValue.arrayRemove(userId),
            })
        )
        result.followerRemoved.push(id)
    })
    await Promise.all(writes)
    return result
}

async function processChats({ db, FieldValue, projectId, userId, remainingMemberIds }) {
    const chats = await queryByIds(db.collection(`chatObjects/${projectId}/chats`), [
        ['isPublicFor', 'array-contains', userId],
        ['members', 'array-contains', userId],
        ['usersFollowing', 'array-contains', userId],
        ['followerIds', 'array-contains', userId],
    ])
    const result = { deleted: [], memberRemoved: [] }
    const writes = []
    chats.forEach(({ ref, data }, id) => {
        if (isPrivateToRemovedMember(data, userId, remainingMemberIds)) {
            writes.push(ref.delete())
            result.deleted.push(id)
            return
        }
        const update = {}
        ;['members', 'usersFollowing', 'followerIds'].forEach(field => {
            if (Array.isArray(data[field]) && data[field].includes(userId))
                update[field] = FieldValue.arrayRemove(userId)
        })
        if (Object.keys(update).length > 0) {
            writes.push(ref.update(update))
            result.memberRemoved.push(id)
        }
    })
    await Promise.all(writes)
    return result
}

// Contacts and skills have no membership-derived lists; only their private items go.
async function deletePrivateItems({ db, collectionPath, userId, remainingMemberIds }) {
    const items = await queryByIds(db.collection(collectionPath), [['isPublicFor', 'array-contains', userId]])
    const deleted = []
    const writes = []
    items.forEach(({ ref, data }, id) => {
        if (!isPrivateToRemovedMember(data, userId, remainingMemberIds)) return
        writes.push(ref.delete())
        deleted.push(id)
    })
    await Promise.all(writes)
    return { deleted }
}

/**
 * Non-destructive member removal (AT-3189).
 * @param {object} params
 * @param {object} params.db Firestore (Admin SDK)
 * @param {object} params.FieldValue firebase-admin/firestore FieldValue
 * @param {string} params.projectId
 * @param {string} params.userId the removed member
 * @param {string|null} params.actorId who removed them (from the bound memberRemoval request)
 * @param {object} params.project the project document after the removal
 */
async function revokeProjectMemberAccess({ db, FieldValue, projectId, userId, actorId = null, project = {}, now }) {
    const remainingMemberIds = (Array.isArray(project.userIds) ? project.userIds : []).filter(id => id !== userId)
    const context = {
        db,
        FieldValue,
        projectId,
        userId,
        remainingMemberIds,
        targetId: resolveAssigneeTarget({ actorId, userId, project }),
        now: now ?? Date.now(),
    }
    const [tasks, goals, notes, chats, contacts, skills] = await Promise.all([
        processTasks(context),
        processGoals(context),
        processNotes(context),
        processChats(context),
        deletePrivateItems({ ...context, collectionPath: `projectsContacts/${projectId}/contacts` }),
        deletePrivateItems({ ...context, collectionPath: `skills/${projectId}/items` }),
    ])
    return { targetId: context.targetId, tasks, goals, notes, chats, contacts, skills }
}

module.exports = {
    revokeProjectMemberAccess,
    isPrivateToRemovedMember,
    resolveAssigneeTarget,
    canSee,
}
