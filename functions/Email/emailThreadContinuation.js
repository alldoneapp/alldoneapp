'use strict'

const { getEmailIdentity } = require('./emailThreadIdentity')
const { resolveEmailThreadTask } = require('./emailThreadTaskStore')
const { getAccessibleProjectIdsFromUserData } = require('../shared/privacyAccess')
const { TaskCommentService } = require('../shared/TaskCommentService')
const { getEmailOwnerTodayEnd } = require('./emailTaskContentUpdate')

// Mail the owner sent is their own message on the task: no summary model, no Gold, and never a
// content update or reopening, which only the other side's mail may cause.
async function appendSentMessageToTask({ database, userId, userData, identity, selected, gmailData, context }) {
    const { buildSentMessageText } = require('./emailThreadTopicStore')
    const service = new TaskCommentService({ database })
    const comment = await service.addComment({
        projectId: selected.projectId,
        taskId: selected.taskId,
        commentId: `email_${identity.messageKey}`,
        comment: buildSentMessageText(context),
        actor: { uid: userId, displayName: userData?.displayName || 'Email', fromAssistant: false },
        fromAssistant: false,
        gmailData: {
            ...gmailData,
            accountUserId: userId,
            taskProjectId: selected.projectId,
            direction: 'outgoing',
            receivedAt: Number(context.internalDate) || Date.parse(context.date) || 0,
        },
        linkEmail: false,
        // The owner's own reply: nothing for anybody to read as new.
        silent: true,
    })
    // UNIFIED_INBOX_PLAN.md §7, "answered elsewhere": the owner's reply ends a reply task. Checked on
    // every delivery, not only the first: the state guards make a replay a no-op, and a retry after a
    // failed close still closes. Best effort, the comment is already written.
    let replyTask = null
    if (selected.task.messageData?.needsReply === true) {
        try {
            const { closeReplyTask, CLOSED_BY_SENT } = require('./replyTaskCompletion')
            replyTask = await closeReplyTask({
                database,
                userId,
                userData,
                projectId: selected.projectId,
                taskId: selected.taskId,
                reason: CLOSED_BY_SENT,
                answeredAt: Number(context.internalDate) || Date.parse(context.date) || 0,
            })
        } catch (error) {
            console.warn('[emailThread] Sent reply recorded, reply task not closed', {
                taskId: selected.taskId,
                error: error?.message,
            })
        }
    }
    return {
        taskId: selected.taskId,
        projectId: selected.projectId,
        taskName: comment.taskName || selected.task.name,
        existing: true,
        goldCost: 0,
        updated: !comment.existing,
        commentId: comment.commentId,
        sentByOwner: true,
        ...(replyTask ? { replyTask: replyTask.action } : {}),
    }
}

// The email a task was just created from is the first message of the task's chat (AT-3022).
// continueEmailThread only adds the later mail of the thread, and skips this one because the task
// already lists it, so without this the chat started with the second email. Same comment id as a
// continuation line of that email, so a retry or a race never duplicates it. Placed at the time the
// email arrived (ahead of the "added this task" lines) and silent: the new task already notified.
// `outgoing`: the owner's own mail, shown as the owner's message like appendSentMessageToTask.
async function appendOriginEmailToTask({
    database,
    userId,
    projectId,
    taskId,
    gmailData,
    context = {},
    actor,
    outgoing = false,
}) {
    if (!projectId || !taskId || !actor) return null
    const identity = getEmailIdentity(userId, gmailData)
    if (!identity) return null
    const { buildReceivedMessageText, buildSentMessageText } = require('./emailThreadTopicStore')
    const receivedAt = Number(context.internalDate) || Date.parse(context.date) || 0
    const service = new TaskCommentService({ database })
    const comment = await service.addComment({
        projectId,
        taskId,
        commentId: `email_${identity.messageKey}`,
        comment: outgoing ? buildSentMessageText(context) : buildReceivedMessageText(context),
        actor,
        fromAssistant: !outgoing && !!actor.fromAssistant,
        gmailData: {
            ...gmailData,
            accountUserId: userId,
            taskProjectId: projectId,
            receivedAt,
            ...(outgoing ? { direction: 'outgoing', archiveOnComplete: false } : {}),
        },
        silent: true,
        createdAt: receivedAt || null,
    })
    return { commentId: comment.commentId, existing: !!comment.existing }
}

// The From header's display name (or its address when it has none) and address. The name is the
// header's, as for a task created as a reply task in assistantHelper.js.
function getReplySender(from = '') {
    const { parseEmailHeaderAddresses } = require('./emailChannelHelpers')
    const raw = String(from || '').trim()
    const entry = parseEmailHeaderAddresses(raw)[0]
    const email = entry && /^[^\s@]+@[^\s@]+$/.test(entry.email) ? entry.email : ''
    return { name: entry?.displayName || email || raw, email }
}

// AT-3135: a later email of a thread that is part of a collection to-do. Actionable mail adds a line
// with the thread's current state and puts that state in the title (and reopens a done to-do);
// anything else is only a silent comment. The task never becomes a reply task here: a collection
// to-do is not one conversation.
async function continueEmailBundleThread({
    database,
    userId,
    userData,
    identity,
    projectIds,
    selected,
    gmailData,
    context,
    actor,
    fromAssistant,
    actionable,
    result,
}) {
    const { summarizeEmailContinuation } = require('./emailLine/taskSummarizer')
    const { resolveFeatureModelKey } = require('../Assistant/featureModelPreferences')
    const { appendEmailToBundleTask } = require('./emailTaskBundle')
    const summary = await summarizeEmailContinuation({
        context: {
            from: context.from || '',
            subject: context.subject || '',
            date: context.date || '',
            body: String(context.bodyText || context.body || context.snippet || '').slice(0, 12000),
        },
        task: selected.task,
        language: userData.language || userData.appLanguage,
        cacheScope: `${userId}:${identity.key}`,
        modelKey: resolveFeatureModelKey('emailTaskSummary', userData),
        bundle: true,
    })
    const state = summary.plan.state || ''
    const appended = await appendEmailToBundleTask({
        database,
        userId,
        projectIds,
        selected,
        bundleId: selected.task.gmailData.bundle.id,
        via: 'thread',
        gmailData,
        context,
        itemText: actionable ? state || summary.plan.actionUpdate || summary.plan.summary : '',
        state,
        commentText: summary.plan.summary,
        actionable,
        actor: actor ? { ...actor, fromAssistant: actor.fromAssistant ?? fromAssistant } : actor,
        fromAssistant,
        userData,
    })
    if (appended.updated) {
        const { calculateGoldCostFromTokens } = require('../Assistant/assistantModelRuntime')
        const { deductGold } = require('../Gold/goldHelper')
        const goldCost = calculateGoldCostFromTokens(summary.totalTokens, summary.modelKey)
        if (goldCost > 0) {
            const charged = await deductGold(userId, goldCost, {
                source: 'email_thread_continuation',
                projectId: selected.projectId,
                objectId: identity.messageId,
                channel: identity.provider,
                model: summary.modelKey,
            })
            if (charged?.success) result.goldCost = goldCost
            else console.warn('[emailThread] Collection line saved, Gold deduction failed', { taskId: selected.taskId })
        }
    }
    return { ...result, ...appended, goldCost: result.goldCost }
}

// `reopenOnNewEmail`: whether this email may reopen a done task. Callers that know the email's
// classification pass it (the labeling sync: actionable or needs a reply); the explicit
// "Create task" action leaves the default, since the user asked for the task themselves.
// `needsReply`: the email asks the user for an answer, which turns a reply task back on.
async function continueEmailThread({
    database,
    userId,
    userData,
    gmailData,
    context,
    actor,
    fromAssistant = false,
    sentByOwner = false,
    reopenOnNewEmail = true,
    needsReply = false,
}) {
    const identity = getEmailIdentity(userId, gmailData)
    if (!identity) return null
    const projectIds = getAccessibleProjectIdsFromUserData(userData)
    const selected = await resolveEmailThreadTask({ database, identity, projectIds, includeAmbiguity: true })
    if (!selected) return null
    if (selected.ambiguous) return selected
    const result = {
        taskId: selected.taskId,
        projectId: selected.projectId,
        taskName: selected.task.name,
        existing: true,
        goldCost: 0,
    }
    if (
        [selected.task.gmailData.messageId, ...(selected.task.gmailData.messageIds || [])].includes(identity.messageId)
    ) {
        return result
    }
    if (sentByOwner) {
        return appendSentMessageToTask({ database, userId, userData, identity, selected, gmailData, context })
    }

    const resolvedActor = typeof actor === 'function' ? await actor(selected) : actor
    if (selected.task.gmailData?.bundle?.id) {
        return continueEmailBundleThread({
            database,
            userId,
            userData,
            identity,
            projectIds,
            selected,
            gmailData,
            context,
            actor: resolvedActor,
            fromAssistant,
            actionable: reopenOnNewEmail !== false,
            result,
        })
    }

    // The provider context may contain Outlook HTML. Models receive bounded email
    // data; only their summary is persisted as a comment, never the full body.
    const { summarizeEmailContinuation } = require('./emailLine/taskSummarizer')
    const { resolveFeatureModelKey } = require('../Assistant/featureModelPreferences')
    const summary = await summarizeEmailContinuation({
        context: {
            from: context.from || '',
            subject: context.subject || '',
            date: context.date || '',
            body: String(context.bodyText || context.body || context.snippet || '').slice(0, 12000),
        },
        task: selected.task,
        language: userData.language || userData.appLanguage,
        cacheScope: `${userId}:${identity.key}`,
        modelKey: resolveFeatureModelKey('emailTaskSummary', userData),
    })
    const emailData = {
        ...gmailData,
        origin: selected.task.gmailData.origin || 'gmail_label_follow_up',
        accountUserId: userId,
        taskProjectId: selected.projectId,
        receivedAt: Number(context.internalDate) || Date.parse(context.date) || 0,
    }
    const service = new TaskCommentService({ database })
    const comment = await service.addComment({
        projectId: selected.projectId,
        taskId: selected.taskId,
        commentId: `email_${identity.messageKey}`,
        comment: `${String(context.from || '').slice(0, 200)}${context.date ? ` (${String(context.date).slice(0, 80)})` : ''}: ${summary.plan.summary}`,
        actor: resolvedActor,
        fromAssistant: resolvedActor?.fromAssistant ?? fromAssistant,
        gmailData: emailData,
        linkEmail: true,
        emailContinuation: {
            projectIds,
            plan: {
                ...summary.plan,
                reopen: reopenOnNewEmail !== false,
                needsReply: needsReply === true,
                // Who asks for the answer, for a task that becomes a reply task now (AT-3131).
                ...(needsReply === true ? { replySender: getReplySender(context.from) } : {}),
                // A task planned for a later day or Someday comes back to today (AT-3194).
                todayEndsAt: getEmailOwnerTodayEnd(userData),
                expected: {
                    name: selected.task.name,
                    dueDate: selected.task.dueDate,
                    priority: selected.task.priority,
                },
            },
        },
    })
    if (!comment.existing) {
        const { calculateGoldCostFromTokens } = require('../Assistant/assistantModelRuntime')
        const { deductGold } = require('../Gold/goldHelper')
        const goldCost = calculateGoldCostFromTokens(summary.totalTokens, summary.modelKey)
        if (goldCost > 0) {
            const charged = await deductGold(userId, goldCost, {
                source: 'email_thread_continuation',
                projectId: selected.projectId,
                objectId: identity.messageId,
                channel: identity.provider,
                model: summary.modelKey,
            })
            if (charged?.success) result.goldCost = goldCost
            else console.warn('[emailThread] Continuation saved, Gold deduction failed', { taskId: selected.taskId })
        }
    }
    return {
        ...result,
        taskName: comment.taskName || result.taskName,
        updated: !comment.existing,
        commentId: comment.commentId,
    }
}

module.exports = { continueEmailThread, appendOriginEmailToTask }
