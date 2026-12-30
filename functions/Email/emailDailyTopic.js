'use strict'

const admin = require('firebase-admin')
const moment = require('moment')
const { v4: uuidv4 } = require('uuid')

const { FEED_PUBLIC_FOR_ALL, STAYWARD_COMMENT } = require('../Utils/HelperFunctionsCloud')
const { addTimestampToContextContent, getUserLocalDateContext } = require('../Assistant/contextTimestampHelper')
const { THREAD_CONTEXT_MESSAGE_LIMIT } = require('../Assistant/contextLimits')
const { getUserData } = require('../Users/usersFirestore')
const { ensureDailyAssistantThread } = require('../Assistant/dailyAssistantThread')
const { appendCrossChannelUserContext, getAssistantContextText } = require('../Assistant/dailyThreadHistory')
const {
    buildAttachmentSummaryForComment,
    buildDailyEmailParticipantEmails,
    buildDailyEmailParticipantKey,
    buildDailyEmailTitle,
    buildParticipantScopedDailyEmailTitle,
    getEmailParticipantDisplayName,
    normalizeEmailAddress,
    normalizeEmailCalendarEventRecords,
    normalizeSafeEmailActionContext,
} = require('./emailChannelHelpers')
const { FieldValue, Timestamp } = require('firebase-admin/firestore')

const EMAIL_PARTICIPANT_SCOPE_VERSION = 1

function getFirstName(displayName) {
    if (!displayName) return 'User'
    return String(displayName).trim().split(' ')[0] || 'User'
}

async function getOrCreateDailyEmailTopic(userId, projectId, assistantId, options = {}) {
    const participantEmails = buildDailyEmailParticipantEmails(options.participantEmails || [])
    const participantKey = buildDailyEmailParticipantKey(participantEmails)
    const isGroupEmail = participantEmails.length > 1
    const user = await getUserData(userId)

    // Direct 1:1 emails between the user and their assistant share the unified daily thread
    // `AnnaChat{YYYYMMDD}{uid}` (AT-3225). Group emails with external To/CC recipients stay
    // strictly isolated in their participant-scoped `BotChatEmail...Group...` topic so replies
    // to external people can never read private app/WhatsApp/heartbeat history.
    if (!isGroupEmail) {
        const result = await ensureDailyAssistantThread({
            db: admin.firestore(),
            userId,
            projectId,
            assistantId: assistantId || null,
            userData: user,
            now: Number(options.now) > 0 ? Number(options.now) : Date.now(),
        })
        return {
            chatId: result.chatId,
            isNew: result.isNew,
            isParticipantScopedTopic: false,
            isUnifiedDailyTopic: true,
            participantEmails,
            participantKey,
        }
    }

    const { dateKey: today, dateLabel } = getUserLocalDateContext(
        user,
        Number(options.now) > 0 ? Number(options.now) : Date.now()
    )
    const scopeType = 'Group'
    const chatId = `BotChatEmail${today}${userId}${scopeType}${participantKey}`
    const ownerFirstName = getFirstName(user?.displayName || 'User')
    const ownerEmail = normalizeEmailAddress(options.ownerEmail || participantEmails[0] || user?.email || '')
    const title = buildParticipantScopedDailyEmailTitle({
        ownerFirstName,
        ownerEmail,
        participantEmails,
        dateLabel,
    })
    const otherParticipantNames = participantEmails
        .filter(email => email !== ownerEmail)
        .map(getEmailParticipantDisplayName)
        .filter(Boolean)
        .sort((first, second) => first.localeCompare(second))
    const participantNames = ['Anna', ownerFirstName, ...otherParticipantNames]
    const chatRef = admin.firestore().doc(`chatObjects/${projectId}/chats/${chatId}`)
    const chatDoc = await chatRef.get()
    const participantScopeData = {
        emailParticipantScopeVersion: EMAIL_PARTICIPANT_SCOPE_VERSION,
        emailParticipantKey: participantKey,
        emailParticipantEmails: participantEmails,
        emailParticipantNames: participantNames,
        emailOwnerEmail: ownerEmail,
        isEmailParticipantScoped: true,
    }

    if (chatDoc.exists) {
        const data = chatDoc.data() || {}
        const patchData = {}

        if (!data.stickyData || data.stickyData.days === undefined) {
            patchData.stickyData = { days: 0, stickyEndDate: 0 }
            patchData.hasStar = data.hasStar || '#ffffff'
        }

        if (data.isAssistantEnabled !== true) {
            patchData.isAssistantEnabled = true
        }

        if (data.title !== title) {
            patchData.title = title
        }

        if (
            data.emailParticipantScopeVersion !== EMAIL_PARTICIPANT_SCOPE_VERSION ||
            data.emailParticipantKey !== participantKey ||
            JSON.stringify(data.emailParticipantNames || []) !== JSON.stringify(participantNames) ||
            data.emailOwnerEmail !== ownerEmail
        ) {
            Object.assign(patchData, participantScopeData)
        }

        if (Object.keys(patchData).length > 0) {
            await chatRef.update(patchData)
        }

        return {
            chatId,
            isNew: false,
            isParticipantScopedTopic: true,
            participantEmails,
            participantKey,
        }
    }

    const now = Date.now()

    await chatRef.set({
        id: chatId,
        title,
        type: 'topics',
        isPublicFor: [FEED_PUBLIC_FOR_ALL],
        assistantId: assistantId || null,
        creatorId: userId,
        created: now,
        lastEditionDate: now,
        lastEditorId: userId,
        usersFollowing: [userId],
        members: [userId],
        hasStar: '#ffffff',
        stickyData: { days: 0, stickyEndDate: 0 },
        commentsData: {
            amount: 0,
            lastComment: '',
            lastCommentOwnerId: '',
            lastCommentType: '',
        },
        isAssistantEnabled: true,
        ...participantScopeData,
    })

    return {
        chatId,
        isNew: true,
        isParticipantScopedTopic: true,
        participantEmails,
        participantKey,
    }
}

async function storeEmailUserMessageInTopic(projectId, chatId, userId, messageText, options = {}) {
    const commentId = uuidv4()
    const now = Date.now()
    const attachments = Array.isArray(options.attachments) ? options.attachments : []
    const attachmentSummary = buildAttachmentSummaryForComment(attachments)
    const finalText = [String(messageText || '').trim(), attachmentSummary].filter(Boolean).join('\n\n')

    const comment = {
        commentText: finalText,
        lastChangeDate: Timestamp.now(),
        created: now,
        creatorId: userId,
        fromAssistant: false,
        source: 'email',
        emailMetadata: {
            fromEmail: options.fromEmail || '',
            toEmails: Array.isArray(options.toEmails) ? options.toEmails : [],
            ccEmails: Array.isArray(options.ccEmails) ? options.ccEmails : [],
            subject: options.subject || '',
            messageId: options.messageId || '',
            sentAt: Number(options.sentAt) > 0 ? Number(options.sentAt) : null,
            replyTo: options.replyTo || '',
            inReplyTo: options.inReplyTo || '',
            references: options.references || '',
            attachmentCount: attachments.length,
            replyStatus: options.replyStatus || '',
            // Text somebody else wrote (emailForeignContent.js); later runs that read it stay careful.
            ...(options.foreignContent === true ? { foreignContent: true } : {}),
        },
    }

    if (attachments.length > 0) {
        comment.emailAttachments = attachments
    }

    await storeTopicComment(projectId, chatId, commentId, comment, userId, finalText)
    return commentId
}

async function storeEmailAssistantMessageInTopic(projectId, chatId, assistantId, responseText, userId, options = {}) {
    const commentId = uuidv4()
    const now = Date.now()
    const safeActionContext = normalizeSafeEmailActionContext(options.safeActionContext)
    const emailReplyMetadata = {
        status: options.status || '',
        subject: options.subject || '',
        toEmail: options.toEmail || '',
        messageId: options.messageId || '',
    }
    if (safeActionContext) emailReplyMetadata.safeActionContext = safeActionContext
    const calendarEvents = normalizeEmailCalendarEventRecords(options.calendarEvents)
    if (calendarEvents.length > 0) emailReplyMetadata.calendarEvents = calendarEvents

    const comment = {
        commentText: String(responseText || '').trim(),
        lastChangeDate: Timestamp.now(),
        created: now,
        creatorId: assistantId,
        fromAssistant: true,
        source: 'email',
        emailReplyMetadata,
    }

    await storeTopicComment(projectId, chatId, commentId, comment, assistantId, responseText)
    await updateLastAssistantCommentData(projectId, chatId, assistantId, userId, now)
    return commentId
}

async function storeTopicComment(projectId, chatId, commentId, comment, actorId, commentText) {
    const commentRef = admin.firestore().doc(`chatComments/${projectId}/topics/${chatId}/comments/${commentId}`)
    const chatRef = admin.firestore().doc(`chatObjects/${projectId}/chats/${chatId}`)

    await Promise.all([
        commentRef.set(comment),
        chatRef.update({
            lastEditionDate: comment.created,
            lastEditorId: actorId,
            'commentsData.lastComment': String(commentText || '').substring(0, 200),
            'commentsData.lastCommentOwnerId': actorId,
            'commentsData.lastCommentType': STAYWARD_COMMENT,
            'commentsData.amount': FieldValue.increment(1),
        }),
    ])
}

async function updateLastAssistantCommentData(projectId, chatId, assistantId, userId, now) {
    if (!userId) return

    const updateData = {
        objectType: 'topics',
        objectId: chatId,
        creatorId: assistantId,
        creatorType: 'user',
        date: now,
    }

    await admin
        .firestore()
        .doc(`users/${userId}`)
        .update({
            [`lastAssistantCommentData.${projectId}`]: updateData,
            ['lastAssistantCommentData.allProjects']: {
                ...updateData,
                projectId,
            },
        })
}

async function getConversationHistory(
    projectId,
    chatId,
    limit = THREAD_CONTEXT_MESSAGE_LIMIT,
    userTimezoneOffset = null
) {
    const snapshot = await admin
        .firestore()
        .collection(`chatComments/${projectId}/topics/${chatId}/comments`)
        .orderBy('created', 'desc')
        .limit(limit)
        .get()

    const messages = []
    const { appendChatCardHistory } = require('../Assistant/chatUi/chatUiState')
    snapshot.docs.reverse().forEach(doc => {
        const data = doc.data() || {}
        // An unverified phone caller's words are not the account holder's (NV-35).
        if (data.callerUnverified === true) return
        // Prefer the sender's own "Date:" header over the comment's creation time, which is
        // when the queue happened to be drained rather than when the mail was sent (AT-2232).
        const emailSentAt = Number(data.emailMetadata?.sentAt || 0)
        const messageTimestamp = emailSentAt > 0 ? emailSentAt : Number(data.created || data.lastChangeDate || 0)
        if (!data.commentText) return

        if (data.fromAssistant) {
            // Assistant turns are the assistant's own prior output; the "[Sent at ...]"
            // framing belongs to user turns only, otherwise the model mimics the tag (AT-2241).
            messages.push(['assistant', appendChatCardHistory(getAssistantContextText(data), data)])
            return
        }

        const text = appendCrossChannelUserContext(data.commentText, data)
        messages.push(['user', addTimestampToContextContent(text, messageTimestamp, userTimezoneOffset)])
    })

    return messages
}

// Do the comments a run reads as history include a mail with text from somebody else?
async function hasForeignEmailContent(projectId, chatId, limit = THREAD_CONTEXT_MESSAGE_LIMIT) {
    const snapshot = await admin
        .firestore()
        .collection(`chatComments/${projectId}/topics/${chatId}/comments`)
        .orderBy('created', 'desc')
        .limit(limit)
        .get()
    return snapshot.docs.some(doc => doc.data()?.emailMetadata?.foreignContent === true)
}

async function getLatestSafeEmailActionContext(projectId, chatId, senderEmail = '') {
    const snapshot = await admin
        .firestore()
        .collection(`chatComments/${projectId}/topics/${chatId}/comments`)
        .orderBy('created', 'desc')
        .limit(25)
        .get()
    const latestAssistantComment = snapshot.docs
        .map(doc => doc.data() || {})
        .find(data => data.fromAssistant && data.emailReplyMetadata)
    if (!latestAssistantComment) return null

    const normalizedSenderEmail = normalizeEmailAddress(senderEmail)
    const replyToEmail = normalizeEmailAddress(latestAssistantComment.emailReplyMetadata?.toEmail || '')
    if (normalizedSenderEmail && replyToEmail !== normalizedSenderEmail) return null

    return normalizeSafeEmailActionContext(latestAssistantComment.emailReplyMetadata?.safeActionContext)
}

// The calendar events Anna created (or last changed) over email in this conversation: the only
// events a later email may ask her to change. Records are read only from replies whose creatorId
// is the assistant itself, which the comment rules refuse to any client, so a project member
// cannot plant an eventId of the owner's calendar here. A reply sent to somebody other than the
// current sender does not count either, mirroring getLatestSafeEmailActionContext.
async function getEmailCalendarEventsCreatedByAssistant(
    projectId,
    chatId,
    { assistantId = '', senderEmail = '', latestReplyOnly = false, limit = THREAD_CONTEXT_MESSAGE_LIMIT } = {}
) {
    if (!assistantId) return []

    const snapshot = await admin
        .firestore()
        .collection(`chatComments/${projectId}/topics/${chatId}/comments`)
        .orderBy('created', 'desc')
        .limit(latestReplyOnly ? 25 : limit)
        .get()

    let assistantReplies = snapshot.docs
        .map(doc => doc.data() || {})
        .filter(data => data.fromAssistant === true && data.emailReplyMetadata)
    if (latestReplyOnly) assistantReplies = assistantReplies.slice(0, 1)

    const normalizedSenderEmail = normalizeEmailAddress(senderEmail)
    const records = []
    assistantReplies.reverse().forEach(data => {
        if (data.creatorId !== assistantId) return
        const replyToEmail = normalizeEmailAddress(data.emailReplyMetadata?.toEmail || '')
        if (normalizedSenderEmail && replyToEmail !== normalizedSenderEmail) return
        const calendarEvents = data.emailReplyMetadata?.calendarEvents
        if (Array.isArray(calendarEvents)) records.push(...calendarEvents)
    })

    return normalizeEmailCalendarEventRecords(records)
}

function buildFileContextForAssistant(emailAttachments = []) {
    if (!Array.isArray(emailAttachments) || emailAttachments.length === 0) return ''

    const parts = emailAttachments
        .map(attachment => {
            const extractedText = String(attachment.extractedText || '').trim()
            if (!extractedText) return ''
            const fileName = attachment.fileName || 'attachment'
            const contentType = attachment.contentType || 'unknown'
            return `[FILE: ${fileName}, type=${contentType}]\n${extractedText}`
        })
        .filter(Boolean)

    return parts.join('\n\n')
}

module.exports = {
    getConversationHistory,
    getEmailCalendarEventsCreatedByAssistant,
    getLatestSafeEmailActionContext,
    getOrCreateDailyEmailTopic,
    hasForeignEmailContent,
    storeEmailAssistantMessageInTopic,
    storeEmailUserMessageInTopic,
}
