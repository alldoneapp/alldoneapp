const admin = require('firebase-admin')
const moment = require('moment')
const { v4: uuidv4 } = require('uuid')
const { FEED_PUBLIC_FOR_ALL, STAYWARD_COMMENT } = require('../Utils/HelperFunctionsCloud')
const { inferMimeTypeFromFileName } = require('../Utils/parseTextUtils')
const { addTimestampToContextContent, getUserLocalDateContext } = require('../Assistant/contextTimestampHelper')
const { THREAD_CONTEXT_MESSAGE_LIMIT } = require('../Assistant/contextLimits')
const { appendWhatsAppReplyContext } = require('./whatsAppReplyContext')
const { getUserData } = require('../Users/usersFirestore')
const { FieldValue, Timestamp } = require('firebase-admin/firestore')
const IMAGE_TRIGGER = 'O2TI5plHBf1QfdY'
const REGEX_IMAGE_TOKEN = /^O2TI5plHBf1QfdY[\S]+O2TI5plHBf1QfdY[\S]+O2TI5plHBf1QfdY[\S]+O2TI5plHBf1QfdY[\S]+$/

/**
 * Get or create the daily WhatsApp topic for a user.
 * Uses the same BotChat format as in-app daily topics so messages appear together.
 *
 * @param {string} userId
 * @param {string} projectId - User's default project ID
 * @param {string} assistantId
 * @param {Object|null} userData
 * @param {number} timestamp - Instant used to resolve the user's local-day topic
 * @returns {Promise<{ chatId: string, isNew: boolean }>}
 */
async function getOrCreateWhatsAppDailyTopic(userId, projectId, assistantId, userData = null, timestamp = Date.now()) {
    const user = userData || (await getUserData(userId))
    const { dateKey, dateLabel } = getUserLocalDateContext(user, timestamp)
    const today = dateKey
    const chatId = `BotChat${today}${userId}`
    console.log('WhatsApp DailyTopic: Checking topic', { chatId, projectId, userId })
    const chatRef = admin.firestore().doc(`chatObjects/${projectId}/chats/${chatId}`)

    const chatDoc = await chatRef.get()
    if (chatDoc.exists) {
        console.log('WhatsApp DailyTopic: Topic exists, checking stickyData')
        // Ensure existing topics have required fields for the app's query.
        const data = chatDoc.data()
        const patchData = {}

        if (!data.stickyData || data.stickyData.days === undefined) {
            console.log('WhatsApp DailyTopic: Patching missing stickyData')
            patchData.stickyData = { days: 0, stickyEndDate: 0 }
            patchData.hasStar = data.hasStar || '#ffffff'
        }

        // WhatsApp daily topics should always respond when opened in-app.
        if (data.isAssistantEnabled !== true) {
            console.log('WhatsApp DailyTopic: Enabling assistant on existing topic')
            patchData.isAssistantEnabled = true
        }

        if (Object.keys(patchData).length > 0) {
            await chatRef.update(patchData)
        }
        return { chatId, isNew: false }
    }
    console.log('WhatsApp DailyTopic: Creating new topic')

    const firstName = getFirstName(user?.displayName || 'User')
    const title = `Daily Whatsapp <> ${firstName} ${dateLabel}`

    const now = Date.now()
    const chatData = {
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
    }
    console.log('WhatsApp DailyTopic: Writing chat document', {
        path: `chatObjects/${projectId}/chats/${chatId}`,
        title,
    })
    try {
        await chatRef.set(chatData)
        console.log('WhatsApp DailyTopic: Chat document created successfully')
    } catch (error) {
        console.error('WhatsApp DailyTopic: FAILED to create chat document', { error: error.message, code: error.code })
        throw error
    }

    return { chatId, isNew: true }
}

/**
 * Store a user message (from WhatsApp) in the daily topic.
 *
 * @param {string} projectId
 * @param {string} chatId
 * @param {string} userId
 * @param {string} messageText
 * @param {boolean} isVoice - Whether this was transcribed from a voice message
 * @param {Object} options
 * @param {number} options.imageCount
 * @returns {Promise<string>} commentId
 */
async function storeUserMessageInTopic(projectId, chatId, userId, messageText, isVoice = false, options = {}) {
    console.log('WhatsApp DailyTopic: Storing user message', {
        projectId,
        chatId,
        userId,
        messageLength: messageText.length,
    })
    const commentId = uuidv4()
    const now = Date.now()

    const comment = {
        commentText: messageText,
        lastChangeDate: Timestamp.now(),
        created: now,
        creatorId: userId,
        fromAssistant: false,
        source: 'whatsapp',
    }

    if (isVoice) {
        comment.isVoiceTranscription = true
    }

    if (options.imageCount > 0) {
        comment.imageCount = options.imageCount
    }

    if (options.mediaCount > 0) {
        comment.mediaCount = options.mediaCount
    }

    if (Array.isArray(options.mediaKinds) && options.mediaKinds.length > 0) {
        comment.mediaKinds = options.mediaKinds
    }

    if (options.fileUnderstandingSummary) {
        comment.fileUnderstandingSummary = options.fileUnderstandingSummary
    }

    if (Array.isArray(options.processedMedia) && options.processedMedia.length > 0) {
        comment.processedMedia = options.processedMedia.map(media => ({
            kind: media.kind || 'file',
            contentType: media.contentType || '',
            fileName: media.fileName || '',
            storageUrl: media.storageUrl || '',
            extractedText: String(media.extractedText || '').substring(0, 8000),
            extractionStatus: media.extractionStatus || '',
            sizeBytes: Number(media.sizeBytes) || 0,
        }))
        comment.mediaContext = normalizeMediaContext(comment.processedMedia)
    }

    if (options.replyContext && typeof options.replyContext === 'object') {
        comment.whatsAppReplyContext = {
            messageSid: String(options.replyContext.messageSid || ''),
            sender: String(options.replyContext.sender || ''),
            text: String(options.replyContext.text || ''),
            hasMedia: options.replyContext.hasMedia === true,
            resolved: options.replyContext.resolved === true,
        }
    }

    const commentRef = admin.firestore().doc(`chatComments/${projectId}/topics/${chatId}/comments/${commentId}`)

    const chatRef = admin.firestore().doc(`chatObjects/${projectId}/chats/${chatId}`)

    try {
        await Promise.all([
            commentRef.set(comment),
            chatRef.update({
                lastEditionDate: now,
                lastEditorId: userId,
                'commentsData.lastComment': messageText.substring(0, 200),
                'commentsData.lastCommentOwnerId': userId,
                'commentsData.lastCommentType': STAYWARD_COMMENT,
                'commentsData.amount': FieldValue.increment(1),
            }),
        ])
        console.log('WhatsApp DailyTopic: User message stored successfully', { commentId })
    } catch (error) {
        console.error('WhatsApp DailyTopic: FAILED to store user message', { error: error.message, code: error.code })
        // Still try to store just the comment if update failed
        try {
            await commentRef.set(comment)
            console.log('WhatsApp DailyTopic: Comment stored without chat update')
        } catch (e) {
            console.error('WhatsApp DailyTopic: Comment storage also failed', { error: e.message })
        }
    }

    return commentId
}

/**
 * Build the assistant comment payload written into a daily topic. Shared by the live
 * WhatsApp reply path and the idempotent mirror path so both produce the same record
 * shape — a mirrored result must be indistinguishable from a reply for the reader
 * (the app's message list) and for `getConversationHistory`.
 *
 * @param {string} assistantId
 * @param {string} responseText
 * @param {number} createdAt
 * @param {Object|null} extraFields - Provenance fields for mirrored results
 */
function buildAssistantTopicComment(assistantId, responseText, createdAt, extraFields = null) {
    return {
        commentText: responseText,
        lastChangeDate: Timestamp.now(),
        created: createdAt,
        creatorId: assistantId,
        fromAssistant: true,
        source: 'whatsapp',
        ...(extraFields || {}),
    }
}

/** The chat-doc preview/counter update that accompanies every topic comment. */
function buildTopicChatUpdate(creatorId, commentText, createdAt) {
    return {
        lastEditionDate: createdAt,
        lastEditorId: creatorId,
        'commentsData.lastComment': commentText.substring(0, 200),
        'commentsData.lastCommentOwnerId': creatorId,
        'commentsData.lastCommentType': STAYWARD_COMMENT,
        'commentsData.amount': FieldValue.increment(1),
    }
}

/**
 * Point the user's AssistantLine "Last comment" bubble at this topic. The chat-doc
 * commentsData update only feeds the Chats-list preview; MyDay reads this instead.
 */
async function updateLastAssistantCommentData(projectId, chatId, assistantId, userId, date) {
    const updateData = {
        objectType: 'topics',
        objectId: chatId,
        creatorId: assistantId,
        creatorType: 'user',
        date,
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

/**
 * Store an assistant response in the daily topic.
 *
 * @param {string} projectId
 * @param {string} chatId
 * @param {string} assistantId
 * @param {string} responseText
 * @param {string} userId - The user who owns the topic (for updating AssistantLine)
 * @param {Object} [options]
 * @param {Object} [options.ui] - A chat card (`show_ui`, AT-3209) stored on the answer as in the app,
 *        so app viewers see and can answer it; its choices go to WhatsApp separately.
 * @returns {Promise<string>} commentId
 */
async function storeAssistantMessageInTopic(projectId, chatId, assistantId, responseText, userId, options = {}) {
    console.log('WhatsApp DailyTopic: Storing assistant message', {
        projectId,
        chatId,
        assistantId,
        responseLength: responseText.length,
        hasChatCard: !!options?.ui,
    })
    const commentId = uuidv4()
    const now = Date.now()

    const comment = buildAssistantTopicComment(assistantId, responseText, now, options?.ui ? { ui: options.ui } : null)

    const commentRef = admin.firestore().doc(`chatComments/${projectId}/topics/${chatId}/comments/${commentId}`)

    const chatRef = admin.firestore().doc(`chatObjects/${projectId}/chats/${chatId}`)

    try {
        await Promise.all([
            commentRef.set(comment),
            chatRef.update(buildTopicChatUpdate(assistantId, responseText, now)),
        ])
        console.log('WhatsApp DailyTopic: Assistant message stored successfully', { commentId })
    } catch (error) {
        console.error('WhatsApp DailyTopic: FAILED to store assistant message', {
            error: error.message,
            code: error.code,
        })
        // Still try to store just the comment if update failed
        try {
            await commentRef.set(comment)
            console.log('WhatsApp DailyTopic: Assistant comment stored without chat update')
        } catch (e) {
            console.error('WhatsApp DailyTopic: Assistant comment storage also failed', { error: e.message })
        }
    }

    // Update lastAssistantCommentData on the user doc so the AssistantLine shows this topic
    if (userId) {
        try {
            await updateLastAssistantCommentData(projectId, chatId, assistantId, userId, now)
            console.log('WhatsApp DailyTopic: Updated lastAssistantCommentData for user', { userId })
        } catch (error) {
            console.error('WhatsApp DailyTopic: Failed to update lastAssistantCommentData', { error: error.message })
        }
    }

    return commentId
}

/**
 * Store an assistant message in the daily topic under a caller-supplied comment ID,
 * exactly once.
 *
 * `storeAssistantMessageInTopic` is a pure append with a random UUID: correct for the
 * live reply path, where the queue's own dedupe guarantees a single call. Anything
 * driven by a retryable producer (a scheduled task rerun, a Cloud Tasks redelivery, a
 * VM job reconciliation) needs the comment ID to be derived from the source delivery
 * instead, so a second attempt is a no-op rather than a duplicate message plus a
 * double `commentsData.amount` increment. Same transaction shape as
 * `whatsAppCallTranscript.storeCallTranscriptTurn`.
 *
 * @param {Object} params
 * @param {string} params.projectId
 * @param {string} params.chatId
 * @param {string} params.assistantId
 * @param {string} params.responseText
 * @param {string} params.commentId - Deterministic, derived from the source delivery
 * @param {string} [params.previewText] - Text for the Chats-list preview when it should
 *        differ from the stored comment (a mirrored result leads with a source header
 *        whose URL reads badly in a one-line preview). Defaults to the comment text.
 * @param {string} [params.userId] - Only needed when updating the AssistantLine pointer
 * @param {boolean} [params.updateAssistantLine=false]
 * @param {Object} [params.extraCommentFields] - Provenance fields
 * @returns {Promise<{ commentId: string, stored: boolean }>} `stored` is false when the
 *          comment already existed (a retry).
 */
async function storeAssistantMessageInTopicOnce({
    projectId,
    chatId,
    assistantId,
    responseText,
    commentId,
    previewText = '',
    userId = '',
    updateAssistantLine = false,
    extraCommentFields = null,
}) {
    const normalizedText = String(responseText || '').trim()
    if (!normalizedText) return { commentId, stored: false }
    const normalizedPreview = String(previewText || '').trim() || normalizedText

    const commentRef = admin.firestore().doc(`chatComments/${projectId}/topics/${chatId}/comments/${commentId}`)
    const chatRef = admin.firestore().doc(`chatObjects/${projectId}/chats/${chatId}`)
    const now = Date.now()
    let stored = false

    await admin.firestore().runTransaction(async transaction => {
        const existing = await transaction.get(commentRef)
        if (existing.exists) return

        transaction.set(commentRef, buildAssistantTopicComment(assistantId, normalizedText, now, extraCommentFields))
        transaction.update(chatRef, buildTopicChatUpdate(assistantId, normalizedPreview, now))
        stored = true
    })

    // Only on a newly stored comment, so a retry cannot move the AssistantLine pointer a
    // second time. Best-effort: never fail the write because the user-doc update failed.
    if (stored && updateAssistantLine && userId) {
        await updateLastAssistantCommentData(projectId, chatId, assistantId, userId, now).catch(error => {
            console.warn('WhatsApp DailyTopic: Failed to update lastAssistantCommentData', {
                error: error?.message || String(error),
            })
        })
    }

    return { commentId, stored }
}

/**
 * Fetch recent conversation history from the daily topic for context.
 *
 * @param {string} projectId
 * @param {string} chatId
 * @param {number} limit - Max messages to fetch
 * @returns {Promise<Array<[string, string]>>} Array of [role, content] tuples
 */
async function getConversationHistory(
    projectId,
    chatId,
    limit = THREAD_CONTEXT_MESSAGE_LIMIT,
    userTimezoneOffset = null,
    trimHistoryBeforeMs = 0,
    options = {}
) {
    const snapshot = await admin
        .firestore()
        .collection(`chatComments/${projectId}/topics/${chatId}/comments`)
        .orderBy('created', 'desc')
        .limit(limit)
        .get()

    const messages = []
    let multimodalUserMessages = 0
    let reachedTrigger = !options.triggeringMessageId
    const eligibleDocs = snapshot.docs.filter(doc => {
        if (doc.id === options.triggeringMessageId) reachedTrigger = true
        return reachedTrigger
    })
    for (const doc of eligibleDocs.reverse()) {
        const data = doc.data()
        // An unverified phone caller's words are not the account holder's (NV-35).
        if (data.callerUnverified === true) continue
        const messageTimestamp = Number(data.created || data.lastChangeDate || 0)
        if (
            trimHistoryBeforeMs &&
            Number.isFinite(messageTimestamp) &&
            (messageTimestamp < trimHistoryBeforeMs ||
                (options.trimHistoryBeforeMessageId &&
                    messageTimestamp === trimHistoryBeforeMs &&
                    doc.id.localeCompare(options.trimHistoryBeforeMessageId) <= 0))
        ) {
            continue
        }
        if (data.commentText) {
            const role = data.fromAssistant ? 'assistant' : 'user'
            if (role === 'user') {
                const tokenMediaContext = extractImageUrlsFromCommentText(data.commentText).map(url => ({
                    kind: 'image',
                    fileName: 'Image',
                    storageUrl: url,
                    previewUrl: url,
                }))
                const mediaContext = normalizeMediaContext(data.mediaContext, data.processedMedia, tokenMediaContext)
                if (!Array.isArray(data.mediaContext) && mediaContext.length > 0) {
                    await doc.ref.set({ mediaContext }, { merge: true })
                }
                const imageUrls = mediaContext
                    .filter(media => media.kind === 'image')
                    .map(media => media.storageUrl)
                    .filter(Boolean)
                const fileContext = buildFileContextForAssistant(mediaContext)
                const textWithFileContext = appendFileContext(stripImageTokens(data.commentText), fileContext)
                const textWithReplyContext = appendWhatsAppReplyContext(textWithFileContext, data.whatsAppReplyContext)
                if (imageUrls.length > 0) {
                    multimodalUserMessages++
                    messages.push([
                        role,
                        addTimestampToContextContent(
                            buildMultimodalUserContent(textWithReplyContext, imageUrls),
                            messageTimestamp,
                            userTimezoneOffset
                        ),
                    ])
                    continue
                }
                messages.push([
                    role,
                    addTimestampToContextContent(textWithReplyContext, messageTimestamp, userTimezoneOffset),
                ])
                continue
            }
            // Assistant turns are the assistant's own prior output; timestamping them
            // invites the model to copy the bracket tag into the reply (AT-2241). For the
            // same reason a mirrored result publishes a header-free `contextCommentText`:
            // the "📋 From your recurring task …" line is for the reader, and a
            // recognisable prefix on a prior assistant turn is a pattern the next answer
            // copies (AT-2387).
            messages.push([
                role,
                data.fromAssistant
                    ? require('../Assistant/chatUi/chatUiState').appendChatCardHistory(
                          data.contextCommentText || data.commentText,
                          data
                      )
                    : addTimestampToContextContent(data.commentText, messageTimestamp, userTimezoneOffset),
            ])
        }
    }

    if (multimodalUserMessages > 0) {
        console.log('WhatsApp DailyTopic: Built multimodal history entries', {
            projectId,
            chatId,
            messagesReturned: messages.length,
            multimodalUserMessages,
        })
    }

    return messages
}

function extractImageUrlsFromCommentText(commentText) {
    if (!commentText || typeof commentText !== 'string') return []
    const words = commentText.split(/\s+/)
    const urls = []
    for (const word of words) {
        if (!word || !word.includes(IMAGE_TRIGGER) || !REGEX_IMAGE_TOKEN.test(word)) continue
        const parts = word.split(IMAGE_TRIGGER)
        const uri = parts[1]
        const resizedUri = parts[2]
        const imageUrl = uri || resizedUri
        if (imageUrl) urls.push(imageUrl)
    }
    return [...new Set(urls)]
}

function stripImageTokens(commentText) {
    if (!commentText || typeof commentText !== 'string') return ''
    return commentText
        .split(/\s+/)
        .filter(word => !word || !word.includes(IMAGE_TRIGGER) || !REGEX_IMAGE_TOKEN.test(word))
        .join(' ')
        .trim()
}

function buildMultimodalUserContent(text, imageUrls = []) {
    if (!Array.isArray(imageUrls) || imageUrls.length === 0) return text || ''
    const normalizedText = (text || '').trim() || `Please analyze the attached image${imageUrls.length > 1 ? 's' : ''}.`
    const content = [{ type: 'text', text: normalizedText }]
    imageUrls.forEach(url => {
        if (!url) return
        content.push({
            type: 'image_url',
            image_url: { url },
        })
    })
    return content
}

function appendFileContext(commentText, fileContext) {
    const baseText = String(commentText || '').trim()
    const extraText = String(fileContext || '').trim()
    if (!extraText) return baseText
    if (!baseText) return extraText
    return `${baseText}\n\n${extraText}`
}

function normalizeMediaContext(...mediaGroups) {
    const mediaItems = mediaGroups.flat().filter(Boolean)
    if (mediaItems.length === 0) return []

    const normalized = []
    const seen = new Set()

    mediaItems.forEach(media => {
        const entry = {
            kind: media.kind || 'file',
            fileName: media.fileName || '',
            mimeType: media.mimeType || media.contentType || inferMimeTypeFromFileName(media.fileName),
            storageUrl: media.storageUrl || '',
            previewUrl: media.previewUrl || media.storageUrl || '',
            extractedText: String(media.extractedText || '').substring(0, 8000),
            extractionStatus: media.extractionStatus || '',
        }
        if (!entry.storageUrl) return

        // The same upload can be represented by persisted media metadata and a
        // legacy inline token. Those representations may use different display
        // names, so the storage URL is the stable identity for deduplication.
        const entryKey = entry.storageUrl
        if (seen.has(entryKey)) return
        seen.add(entryKey)
        normalized.push(entry)
    })

    return normalized
}

function buildFileContextForAssistant(mediaContext) {
    if (!Array.isArray(mediaContext) || mediaContext.length === 0) return ''

    const parts = []
    mediaContext.forEach(media => {
        if (media.kind === 'image') return
        const fileName = media.fileName || 'attachment'
        const contentType = media.mimeType || media.contentType || 'unknown'
        const extractedText = String(media.extractedText || '').trim()
        if (extractedText) {
            parts.push(`[FILE: ${fileName}, type=${contentType}]\n${extractedText}`)
        } else {
            parts.push(`[FILE ATTACHED: ${fileName}, type=${contentType}]`)
        }
    })

    return parts.join('\n\n')
}

function getFirstName(displayName) {
    if (!displayName) return 'User'
    return displayName.split(' ')[0]
}

module.exports = {
    getOrCreateWhatsAppDailyTopic,
    storeUserMessageInTopic,
    storeAssistantMessageInTopic,
    storeAssistantMessageInTopicOnce,
    getConversationHistory,
    __private__: {
        getUserLocalDateContext,
    },
}
