'use strict'

const { filterToProjectMembers } = require('./projectMemberRecipients')
const admin = require('firebase-admin')

const { getId } = require('../Firestore/generalFirestoreCloud')
const { FEED_PUBLIC_FOR_ALL, STAYWARD_COMMENT, getBaseUrl } = require('../Utils/HelperFunctionsCloud')
const { Timestamp } = require('firebase-admin/firestore')
const { getEmailIdentity, matchesEmailAccount, matchesEmailThread } = require('../Email/emailThreadIdentity')
const { canAccessObject } = require('./privacyAccess')
const { buildEmailTaskUpdate } = require('../Email/emailTaskContentUpdate')
const { buildLatestEmailMessage } = require('../Email/emailTaskLatestMessage')
const { getBundleThreadPointerRef, resolveEmailThreadTask } = require('../Email/emailThreadTaskStore')
const { MCP_CHANNEL, formatActorDisplayName, getActorChannelFields, isMcpActor } = require('./mcpActor')

const COMMENT_MAX_LENGTH = 5000

function normalizeTaskComment(comment) {
    if (typeof comment !== 'string') throw new Error('Task comment must be a string')
    const normalizedComment = comment.trim()
    if (!normalizedComment) throw new Error('Task comment cannot be empty')
    if (normalizedComment.length > COMMENT_MAX_LENGTH) {
        throw new Error(`Task comment cannot exceed ${COMMENT_MAX_LENGTH} characters`)
    }
    return normalizedComment
}

const REFERENCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/

/**
 * AT-3212: the follow-up reminder task a "… replied" comment links to. Server-only (firestore.rules
 * keeps it off client writes); stored only when it names exactly one task by valid ids.
 */
function normalizeEmailFollowUpReminder(reference) {
    if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return null
    const { projectId, taskId } = reference
    if (typeof projectId !== 'string' || typeof taskId !== 'string') return null
    if (!REFERENCE_ID_PATTERN.test(projectId) || !REFERENCE_ID_PATTERN.test(taskId)) return null
    return { projectId, taskId }
}

function uniqueStrings(values) {
    return [...new Set((values || []).filter(value => typeof value === 'string' && value.trim()))]
}

class TaskCommentService {
    constructor({ database } = {}) {
        this.database = database || admin.firestore()
    }

    async addComment({
        projectId,
        taskId,
        task = null,
        comment,
        actor,
        fromAssistant = false,
        silent = false,
        requestUserId = null,
        suppressAssistantReply = false,
        commentId: suppliedCommentId = null,
        gmailData = null,
        linkEmail = false,
        emailContinuation = null,
        // AT-3135: the email joins a collection to-do (Email/emailTaskBundle.js):
        // { id, via: 'bundle' | 'thread', projectIds, plan: { actionable, itemText, state } }.
        emailBundle = null,
        // A user's message that asks the thread's assistant to answer (MCP ask_assistant): the server
        // runs the assistant for it (Assistant/assistantMissedRunCatchUp.js).
        assistantRunRequest = null,
        // When the comment stands for something that happened earlier (the email a task was created
        // from, AT-3022), it is placed at that time in the chat. Never in the future.
        createdAt = null,
        // AT-3212: { projectId, taskId } of the email follow-up reminder this comment reports on.
        emailFollowUpReminder = null,
    }) {
        if (!projectId || !taskId) throw new Error('Project ID and task ID are required to add a comment')
        if ((emailContinuation || emailBundle) && !gmailData)
            throw new Error('Email continuation requires email metadata')
        if (emailContinuation && emailBundle)
            throw new Error('Choose either a thread continuation or a collection to-do')

        const commentText = normalizeTaskComment(comment)
        const followUpReminder = normalizeEmailFollowUpReminder(emailFollowUpReminder)
        const actorId = actor?.uid || actor?.id || actor?.creatorId
        if (!actorId) throw new Error('A valid comment author is required')
        // A comment an MCP client wrote in the user's name is news to the user as well.
        const actorChannelFields = getActorChannelFields(actor)
        const notifyActor = isMcpActor(actor)

        const taskRef = this.database.doc(`items/${projectId}/tasks/${taskId}`)
        const chatRef = this.database.doc(`chatObjects/${projectId}/chats/${taskId}`)
        const followersRef = this.database.doc(`followers/${projectId}/tasks/${taskId}`)
        const commentId = suppliedCommentId || getId()
        const commentRef = this.database.doc(`chatComments/${projectId}/tasks/${taskId}/comments/${commentId}`)
        const now = Date.now()
        const commentCreated = Number.isFinite(createdAt) && createdAt > 0 && createdAt < now ? createdAt : now
        let notificationData = null
        let existing = false
        let updatedTaskName = null

        await this.database.runTransaction(async transaction => {
            notificationData = null
            existing = false
            const [taskSnapshot, chatSnapshot, followersSnapshot, commentSnapshot] = await Promise.all([
                transaction.get(taskRef),
                transaction.get(chatRef),
                transaction.get(followersRef),
                suppliedCommentId ? transaction.get(commentRef) : Promise.resolve(null),
            ])
            if (!taskSnapshot.exists) throw new Error(`Task not found: ${taskId}`)
            updatedTaskName = taskSnapshot.data()?.name || null
            if (commentSnapshot?.exists) {
                existing = true
                return
            }

            const taskData = taskSnapshot.data() || task || {}
            if (gmailData && emailBundle) {
                // A collection to-do takes new threads, so the check is the account and the
                // collection, and the selection is re-read here like a thread continuation.
                const identity = getEmailIdentity(gmailData.accountUserId, gmailData)
                if (
                    !identity ||
                    !matchesEmailAccount(taskData.gmailData, identity) ||
                    !emailBundle.id ||
                    taskData.gmailData?.bundle?.id !== emailBundle.id
                ) {
                    throw new Error('Email comment does not match the task account and collection')
                }
                if (!canAccessObject(taskData, identity.ownerId)) throw new Error('Email task is no longer readable')
                const { findLiveEmailBundleTask } = require('../Email/emailTaskBundle')
                const selected =
                    emailBundle.via === 'thread'
                        ? await resolveEmailThreadTask({
                              database: this.database,
                              identity,
                              projectIds: emailBundle.projectIds,
                              transaction,
                          })
                        : await findLiveEmailBundleTask({
                              database: this.database,
                              identity,
                              bundleId: emailBundle.id,
                              projectIds: emailBundle.projectIds,
                              transaction,
                          })
                if (selected?.taskId !== taskId || selected?.projectId !== projectId) {
                    throw new Error('Email collection selection changed; retry processing')
                }
                if (
                    [taskData.gmailData.messageId, ...(taskData.gmailData.messageIds || [])].includes(
                        identity.messageId
                    )
                ) {
                    existing = true
                    return
                }
            } else if (gmailData) {
                const identity = getEmailIdentity(gmailData.accountUserId, gmailData)
                if (!identity || !matchesEmailThread(taskData.gmailData, identity)) {
                    throw new Error('Email comment does not match the task account and thread')
                }
                if (emailContinuation) {
                    if (!canAccessObject(taskData, identity.ownerId))
                        throw new Error('Email task is no longer readable')
                    const selected = await resolveEmailThreadTask({
                        database: this.database,
                        identity,
                        projectIds: emailContinuation.projectIds,
                        transaction,
                    })
                    if (selected?.taskId !== taskId || selected?.projectId !== projectId) {
                        throw new Error('Email thread selection changed; retry processing')
                    }
                    if (
                        [taskData.gmailData.messageId, ...(taskData.gmailData.messageIds || [])].includes(
                            identity.messageId
                        )
                    ) {
                        existing = true
                        return
                    }
                }
            }
            const { buildEmailBundleTaskUpdate } = require('../Email/emailTaskBundle')
            const contentUpdate = emailBundle
                ? buildEmailBundleTaskUpdate(taskData, emailBundle.plan || {}, gmailData, actorId, now)
                : emailContinuation
                  ? buildEmailTaskUpdate(taskData, emailContinuation.plan, gmailData, actorId, now)
                  : {}
            updatedTaskName = contentUpdate.name || taskData.name || null
            const chatData = chatSnapshot.exists ? chatSnapshot.data() || {} : {}
            const followersData = followersSnapshot.exists ? followersSnapshot.data() || {} : {}
            const existingFollowers = uniqueStrings([
                ...(followersData.usersFollowing || []),
                ...(chatData.usersFollowing || []),
                ...(chatData.followerIds || []),
            ])
            const followers = uniqueStrings([...existingFollowers, taskData.userId, actorId])
            const members = uniqueStrings([...(chatData.members || []), taskData.userId, actorId])
            const usersToNotify = followers.filter(userId => notifyActor || userId !== actorId)
            const isPublicFor = Array.isArray(taskData.isPublicFor)
                ? taskData.isPublicFor
                : [FEED_PUBLIC_FOR_ALL, taskData.userId].filter(Boolean)
            const visibleUsersToNotify = isPublicFor.includes(FEED_PUBLIC_FOR_ALL)
                ? usersToNotify
                : usersToNotify.filter(userId => isPublicFor.includes(userId))

            const commentData = {
                creatorId: actorId,
                commentText,
                commentType: STAYWARD_COMMENT,
                lastChangeDate: Timestamp.now(),
                created: commentCreated,
                originalContent: commentText,
                fromAssistant: !!fromAssistant,
                ...(fromAssistant && requestUserId ? { requestUserId } : {}),
                ...(fromAssistant && suppressAssistantReply ? { suppressAssistantReply: true } : {}),
                ...(gmailData ? { gmailData } : {}),
                ...(!fromAssistant && assistantRunRequest ? { assistantRunRequest } : {}),
                ...(followUpReminder ? { emailFollowUpReminder: followUpReminder } : {}),
                ...actorChannelFields,
            }

            transaction.set(commentRef, commentData)
            if (emailBundle) {
                const identity = getEmailIdentity(gmailData.accountUserId, gmailData)
                transaction.set(
                    this.database.doc(`users/${identity.ownerId}/emailThreadTasks/message_${identity.messageKey}`),
                    { projectId, taskId }
                )
                // Later mail of this thread finds the collection to-do (emailThreadTaskStore.js).
                if (identity.threadId && identity.threadId !== taskData.gmailData?.threadId) {
                    transaction.set(getBundleThreadPointerRef(this.database, identity), { projectId, taskId })
                }
            }
            if (emailContinuation) {
                const identity = getEmailIdentity(gmailData.accountUserId, gmailData)
                transaction.set(
                    this.database.doc(`users/${identity.ownerId}/emailThreadTasks/message_${identity.messageKey}`),
                    {
                        projectId,
                        taskId,
                    }
                )
            }
            const taskCommentsData =
                taskData.commentsData && typeof taskData.commentsData === 'object' ? taskData.commentsData : {}
            // AT-3200: the Email badge opens the newest linked email. Compared with the task read in
            // this transaction, so a late, repeated or concurrent older email never moves it back.
            const latestMessage =
                linkEmail && gmailData?.messageId ? buildLatestEmailMessage(taskData.gmailData, gmailData) : null
            transaction.update(taskRef, {
                ...contentUpdate,
                ...(linkEmail && gmailData?.messageId
                    ? {
                          gmailData: {
                              ...(taskData.gmailData || {}),
                              ...(contentUpdate.gmailData || {}),
                              messageIds: uniqueStrings([
                                  ...(taskData.gmailData?.messageIds || []),
                                  taskData.gmailData?.messageId,
                                  gmailData.messageId,
                              ]),
                              archiveStatus: null,
                              ...(latestMessage ? { latestMessage } : {}),
                          },
                      }
                    : {}),
                commentsData: {
                    ...taskCommentsData,
                    lastCommentOwnerId: actorId,
                    lastComment: commentText.substring(0, 500),
                    lastCommentType: STAYWARD_COMMENT,
                    amount: (Number(taskCommentsData.amount) || 0) + 1,
                },
            })

            const nextChatData = {
                id: taskId,
                projectId,
                title: contentUpdate.extendedName || taskData.extendedName || taskData.name || 'Task',
                type: 'tasks',
                creatorId: chatData.creatorId || taskData.creatorId || taskData.userId || actorId,
                created: chatData.created || taskData.created || now,
                lastEditionDate: now,
                lastEditorId: actorId,
                isPublicFor,
                hasStar: chatData.hasStar || taskData.hasStar || '#ffffff',
                stickyData: chatData.stickyData || { days: 0, stickyEndDate: 0 },
                usersFollowing: followers,
                followerIds: followers,
                members,
                commentsData: {
                    ...(chatData.commentsData || {}),
                    lastCommentOwnerId: actorId,
                    lastComment: commentText.substring(0, 500),
                    lastCommentType: STAYWARD_COMMENT,
                    amount: (Number(chatData.commentsData?.amount) || 0) + 1,
                },
            }
            if (fromAssistant) {
                nextChatData.assistantId = taskData.assistantId || chatData.assistantId || actorId
                nextChatData.lastAssistantComment = now
            }

            transaction.set(chatRef, nextChatData, { merge: true })
            transaction.set(followersRef, { usersFollowing: followers }, { merge: true })
            notificationData = {
                task: taskData,
                followers: visibleUsersToNotify,
                actorId,
                actorName: formatActorDisplayName(actor.displayName || actor.name || 'Assistant', actor),
                actorChannelFields,
                commentId,
                commentText,
            }
        })

        // A silent comment still writes the comment + task/chat metadata above, so it shows
        // up as a normal entry in the task's feed/chat history. It only skips notifyFollowers,
        // which is the sole source of the chatNotifications unread markers (plus push/email).
        // This keeps assistant-authored update_task comments from marking threads as unread.
        let notificationError = null
        let notifiedCount = 0
        if (!silent && !existing) {
            try {
                notifiedCount = await this.notifyFollowers({ projectId, taskId, ...notificationData, fromAssistant })
            } catch (error) {
                notificationError = error.message
                console.error('TaskCommentService: Comment saved but follower notification failed', {
                    projectId,
                    taskId,
                    commentId,
                    error: error.message,
                })
            }
        }

        return {
            success: true,
            commentId,
            created: commentCreated,
            commentText,
            creatorId: actorId,
            fromAssistant: !!fromAssistant,
            silent: !!silent,
            notifiedFollowers: silent ? 0 : notifiedCount || 0,
            notificationError,
            ...(suppliedCommentId ? { existing } : {}),
            ...(emailContinuation || emailBundle ? { taskName: updatedTaskName } : {}),
        }
    }

    async notifyFollowers({
        projectId,
        taskId,
        task,
        followers = [],
        actorId,
        actorName,
        commentId,
        commentText,
        fromAssistant,
        actorChannelFields = {},
    }) {
        if (followers.length === 0) return 0

        const projectSnapshot = await this.database.doc(`projects/${projectId}`).get()
        const projectData = projectSnapshot.exists ? projectSnapshot.data() || {} : {}
        const projectName = projectData.name || ''
        // Security audit 2026-11 (#11): follower lists are member-writable and outlive membership.
        const recipients = filterToProjectMembers(followers, projectData)
        if (recipients.length === 0) return 0
        const objectName = task.extendedName || task.name || 'Task'
        const messageTimestamp = Date.now()
        const batch = this.database.batch()

        recipients.forEach(userId => {
            batch.set(this.database.doc(`chatNotifications/${projectId}/${userId}/${commentId}`), {
                chatId: taskId,
                chatType: 'tasks',
                followed: true,
                date: messageTimestamp,
                creatorId: actorId,
                creatorType: fromAssistant ? 'assistant' : 'user',
                ...actorChannelFields,
            })
        })

        batch.set(
            this.database.doc(`emailNotifications/${taskId}`),
            {
                userIds: recipients,
                projectId,
                objectType: 'tasks',
                objectId: taskId,
                objectName,
                messageTimestamp,
            },
            { merge: true }
        )

        batch.set(this.database.doc(`pushNotifications/${commentId}`), {
            userIds: recipients,
            body: `${projectName}\n  ✔ ${objectName}\n ${actorName} commented: ${commentText}`,
            link: `${getBaseUrl()}/projects/${projectId}/tasks/${taskId}/chat`,
            messageTimestamp,
            type: 'Chat Notification',
            chatId: taskId,
            projectId,
            initiatorId: actorId,
            // Delivery channels skip the initiator; through MCP the initiator is the user's agent.
            ...(actorChannelFields.via === MCP_CHANNEL ? { initiatorVia: MCP_CHANNEL } : {}),
        })

        await batch.commit()
        return recipients.length
    }
}

module.exports = {
    COMMENT_MAX_LENGTH,
    TaskCommentService,
    normalizeEmailFollowUpReminder,
    normalizeTaskComment,
}
