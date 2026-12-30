'use strict'

const admin = require('firebase-admin')
const { v4: uuidv4 } = require('uuid')

const { extractTextFromWhatsAppFile } = require('../WhatsApp/whatsAppFileExtraction')
const { getAssistantForChat } = require('../Assistant/assistantHelper')
const { sendAnnaEmailReply } = require('./emailReplyService')
const { renderEmailText } = require('./emailReplyMarkdown')
const { buildInboundEmailRecordId } = require('./inboundEmailRecordId')
const { processAnnaEmailAssistantMessage } = require('./emailAssistantBridge')
const { maybeCreateGuestMeetingGrant } = require('./emailGuestMeetingGrant')
const {
    getOrCreateDailyEmailTopic,
    storeEmailAssistantMessageInTopic,
    storeEmailUserMessageInTopic,
} = require('./emailDailyTopic')
const {
    DEFAULT_ASSISTANT_EMAIL_ADDRESSES,
    DEFAULT_EMAIL_SIGNATURE,
    DEFAULT_PUBLIC_EMAIL,
    buildReplyAllRecipients,
    isAssistantBlindCopied,
    buildEmailCommentText,
    getSupportedAttachmentPriority,
    pickActionableAttachment,
    shouldAutoAttachInvoice,
    summarizeAttachments,
} = require('./emailChannelHelpers')
const { isPlainConfirmation, isQuoteOfAnnaReply, splitEmailText } = require('./emailForeignContent')
const { claimPendingEmailActions, findEmailReplyRecord, saveEmailReplyRecord } = require('./emailReplyRecords')
const { createWhatsAppRunGuard } = require('../WhatsApp/whatsAppRunGuard')
const { FieldValue } = require('firebase-admin/firestore')

const QUEUE_STATUS_PENDING = 'pending'
const QUEUE_STATUS_PROCESSING = 'processing'
const QUEUE_STATUS_FAILED = 'failed'
const LOCK_TTL_MS = 2 * 60 * 1000
const LOCK_HEARTBEAT_INTERVAL_MS = 30 * 1000
const MAX_LOOP_ITERATIONS = 20
// The Firestore trigger ends after 540s. A run is stopped before that, so the sender still gets an
// answer, and mail that would start with too little time left goes to a fresh invocation.
const RUN_BUDGET_MS = 8 * 60 * 1000
const MIN_TIME_FOR_NEXT_MAIL_MS = 3 * 60 * 1000

async function processAnnaEmailInboundQueueItem(event) {
    const userId = event?.params?.userId
    if (!userId) return

    const ownerId = uuidv4()
    const acquired = await tryAcquireUserQueueLock(userId, ownerId)
    if (!acquired) return

    const deadlineAt = Date.now() + RUN_BUDGET_MS
    let lastRefresh = Promise.resolve()
    const heartbeat = setInterval(() => {
        lastRefresh = refreshUserQueueLock(userId, ownerId).catch(error =>
            console.warn('Email Channel: Failed refreshing the queue lock', { userId, error: error.message })
        )
    }, LOCK_HEARTBEAT_INTERVAL_MS)
    heartbeat.unref?.()
    let outOfTime = false
    try {
        for (let index = 0; index < MAX_LOOP_ITERATIONS; index++) {
            outOfTime = Date.now() > deadlineAt - MIN_TIME_FOR_NEXT_MAIL_MS
            if (outOfTime) break
            await refreshUserQueueLock(userId, ownerId)
            const item = await claimNextPendingEmailForUser(userId, ownerId)
            if (!item) break
            await processQueueItem(userId, item, { deadlineAt })
        }
    } finally {
        clearInterval(heartbeat)
        // A refresh still under way would write the released lock back.
        await lastRefresh
        await releaseUserQueueLock(userId, ownerId)
    }
    if (outOfTime) await handOverPendingMail(userId)
}

// Only a created document starts the trigger, so the next waiting mail moves to a new document.
async function handOverPendingMail(userId) {
    const db = admin.firestore()
    const itemsRef = db.collection(`annaEmailInboundQueue/${userId}/items`)
    const snapshot = await itemsRef
        .where('status', '==', QUEUE_STATUS_PENDING)
        .orderBy('createdAt', 'asc')
        .limit(1)
        .get()
    if (snapshot.empty) return
    const doc = snapshot.docs[0]
    await db.runTransaction(async transaction => {
        const current = await transaction.get(doc.ref)
        const data = current.exists ? current.data() : null
        if (data?.status !== QUEUE_STATUS_PENDING) return
        transaction.delete(doc.ref)
        transaction.set(itemsRef.doc(uuidv4()), { ...data, messageId: data.messageId || doc.id })
    })
}

async function processQueueItem(userId, item, { deadlineAt = Date.now() + RUN_BUDGET_MS } = {}) {
    const data = item.data || {}
    const projectId = data.projectId
    const assistantId = data.assistantId || null
    const messageId = data.messageId || item.id
    const replyDelivery = getReplyDeliveryForQueueItem(data)
    let chatId = null
    let isParticipantScopedTopic = false

    try {
        const topic = await getOrCreateDailyEmailTopic(userId, projectId, assistantId, {
            ownerEmail: data.fromEmail || '',
            participantEmails: [...replyDelivery.toEmails, ...replyDelivery.ccEmails],
        })
        chatId = topic.chatId
        isParticipantScopedTopic = topic.isParticipantScopedTopic === true
        const hydratedAttachments = await hydrateAttachments(data.attachments)
        const messageText = buildEmailCommentText(data.subject, data.textBody, data.htmlBody)

        const replyRecord = await findReplyRecordSafely(userId, data)
        const { ownText, foreignText, forwarded } = splitEmailText(data)
        const foreignContent =
            forwarded ||
            hydratedAttachments.some(
                attachment => attachment.extractedText || getSupportedAttachmentPriority(attachment) > 0
            ) ||
            (!!foreignText &&
                !isQuoteOfAnnaReply(foreignText, replyRecord?.replyText, [
                    replyDelivery.fromEmail,
                    ...DEFAULT_ASSISTANT_EMAIL_ADDRESSES,
                ]))

        const userCommentId = await storeEmailUserMessageInTopic(projectId, chatId, userId, messageText, {
            foreignContent,
            fromEmail: data.fromEmail || '',
            toEmails: data.toEmails || [],
            ccEmails: data.ccEmails || [],
            subject: data.subject || '',
            messageId,
            sentAt: Number(data.sentAt) > 0 ? Number(data.sentAt) : null,
            replyTo: data.threadHeaders?.replyTo || '',
            inReplyTo: data.threadHeaders?.inReplyTo || '',
            references: data.threadHeaders?.references || '',
            attachments: summarizeAttachments(hydratedAttachments),
        })

        const actionableAttachment = pickActionableAttachment(hydratedAttachments).attachment
        const initialPendingAttachmentPayload = actionableAttachment
            ? {
                  fileName: actionableAttachment.fileName || '',
                  fileBase64: actionableAttachment.fileBase64 || '',
                  fileMimeType: actionableAttachment.contentType || actionableAttachment.mimeType || '',
                  fileSizeBytes: Number(actionableAttachment.sizeBytes || 0) || 0,
                  source: 'email',
                  messageId,
              }
            : null

        const confirmedActions =
            replyRecord?.pendingActions?.length && !forwarded && isPlainConfirmation(ownText)
                ? await claimPendingEmailActions({ record: replyRecord, userId, senderEmail: data.fromEmail })
                : []

        const assistantResult = await processAnnaEmailAssistantMessage(
            userId,
            projectId,
            chatId,
            messageText,
            assistantId,
            {
                fromEmail: data.fromEmail || '',
                toEmails: data.toEmails || [],
                ccEmails: data.ccEmails || [],
                toEmail: data.fromEmail || '',
                subject: buildReplySubject(data.subject),
                messageId,
                initialPendingAttachmentPayload,
                autoAttachInvoice: shouldAutoAttachInvoice(actionableAttachment, messageText),
                hasAdditionalRecipients: replyDelivery.toEmails.length + replyDelivery.ccEmails.length > 1,
                replyToSenderOnly: replyDelivery.replyToSenderOnly,
                isParticipantScopedTopic,
                skipCurrentMessageAppend: true,
                returnExecutionMetadata: true,
                fullToolAccess: data.toolAccess?.full === true,
                limitedAccessReason: data.toolAccess?.reason || '',
                foreignContent,
                ownText,
                userCommentId,
                confirmedActions,
                // Where a VM run or delegated task started here mails its result (emailResultNotice.js).
                replyRoute: {
                    toEmail: data.fromEmail || '',
                    fromEmail: replyDelivery.fromEmail,
                    subject: buildReplySubject(data.subject),
                    inReplyTo: messageId,
                    references: `${data.threadHeaders?.references || ''} ${messageId}`,
                    projectId,
                    chatId,
                    assistantId: assistantId || '',
                },
                runGuard: createWhatsAppRunGuard(deadlineAt),
            }
        )
        const normalizedAssistantResult = normalizeEmailAssistantResult(assistantResult)
        const responseText = normalizedAssistantResult.responseText

        const emailSignature = await getEmailSignatureForQueueItem(userId, projectId, assistantId)
        const delivery = normalizedAssistantResult.replyToSenderOnly
            ? { ...replyDelivery, toEmails: [data.fromEmail], ccEmails: [], replyToSenderOnly: true }
            : replyDelivery
        const replyResult = await sendReplyForQueueItem(data, responseText, delivery, emailSignature)
        await saveReplyRecordSafely({
            userId,
            senderEmail: data.fromEmail,
            outboundMessageId: replyResult?.messageId,
            // As the reader sees it: a quote of this mail holds no Markdown signs and counted list numbers.
            replyText: `${renderEmailText(responseText)}\n${typeof emailSignature === 'string' ? emailSignature : DEFAULT_EMAIL_SIGNATURE}`,
            pendingActions: normalizedAssistantResult.pendingActions,
        })
        const guestGrantResult = await createGuestMeetingGrantSafely({
            userId,
            projectId,
            assistantId,
            data,
            replyDelivery: delivery,
            replyResult,
            assistantResult: normalizedAssistantResult,
        })
        await finalizeQueueItem(item.ref, buildInboundEmailRecordId(userId, messageId), {
            status: 'processed',
            replyStatus: 'sent',
            chatId,
            guestMeetingGrantStatus: guestGrantResult.created ? 'created' : guestGrantResult.reason || 'not_created',
            guestMeetingGrantId: guestGrantResult.grantId || null,
        })
    } catch (error) {
        console.error('Email Channel: Queue item processing failed', {
            userId,
            messageId,
            error: error.message,
        })
        if (chatId) {
            try {
                await storeEmailAssistantMessageInTopic(
                    projectId,
                    chatId,
                    assistantId,
                    'I could not complete this email request right now. Please try again later.',
                    userId,
                    {
                        status: 'failed',
                        toEmail: data.fromEmail || '',
                        subject: data.subject || '',
                        messageId,
                    }
                )
            } catch (topicError) {
                console.error('Email Channel: Failed storing failure message in topic', {
                    messageId,
                    error: topicError.message,
                })
            }
        }
        await item.ref.update({
            status: QUEUE_STATUS_FAILED,
            updatedAt: Date.now(),
            error: error.message || 'Unknown processing error',
            attempts: FieldValue.increment(1),
        })
        await admin
            .firestore()
            .doc(`annaEmailInboundAudit/${buildInboundEmailRecordId(userId, messageId)}`)
            .set(
                {
                    status: 'failed',
                    replyStatus: 'not_sent',
                    error: error.message || 'Unknown processing error',
                    updatedAt: Date.now(),
                },
                { merge: true }
            )

        try {
            await sendReplyForQueueItem(
                data,
                'I could not complete this email request right now. Please try again later.'
            )
        } catch (_) {}
    }
}

function normalizeEmailAssistantResult(result) {
    if (typeof result === 'string') {
        return {
            responseText: result,
            guestMeetingContext: null,
            canCreateCalendarEvent: false,
            calendarOwnerName: '',
            language: '',
        }
    }

    return {
        responseText: String(result?.responseText || '').trim(),
        guestMeetingContext: result?.guestMeetingContext || null,
        canCreateCalendarEvent: result?.canCreateCalendarEvent === true,
        calendarOwnerName: String(result?.calendarOwnerName || '').trim(),
        language: String(result?.language || '').trim(),
        pendingActions: Array.isArray(result?.pendingActions) ? result.pendingActions : [],
        replyToSenderOnly: result?.replyToSenderOnly === true,
    }
}

// Without the record a quote counts as foreign text and a "Ja" confirms nothing, so a failed read
// costs one more question and must not cost the answer.
async function findReplyRecordSafely(userId, data) {
    try {
        return await findEmailReplyRecord({
            userId,
            senderEmail: data.fromEmail,
            inReplyTo: data.threadHeaders?.inReplyTo,
        })
    } catch (error) {
        console.warn('Email Channel: Could not read the reply record', { userId, error: error.message })
        return null
    }
}

async function saveReplyRecordSafely(record) {
    try {
        await saveEmailReplyRecord(record)
    } catch (error) {
        console.error('Email Channel: Could not save the reply record', {
            userId: record.userId,
            pendingActions: record.pendingActions.length,
            error: error.message,
        })
    }
}

async function createGuestMeetingGrantSafely({
    userId,
    projectId,
    assistantId,
    data,
    replyDelivery,
    replyResult,
    assistantResult,
}) {
    try {
        return await maybeCreateGuestMeetingGrant({
            ownerUserId: userId,
            projectId,
            assistantId,
            ownerEmail: data.fromEmail || '',
            ownerName: assistantResult.calendarOwnerName,
            language: assistantResult.language,
            subject: data.subject || '',
            ownerRequestText: data.textBody || data.htmlBody || '',
            inboundMessageId: data.messageId || '',
            outboundMessageId: replyResult?.messageId || '',
            recipientEmails: [...replyDelivery.toEmails, ...replyDelivery.ccEmails],
            safeActionContext: assistantResult.guestMeetingContext,
            canCreateCalendarEvent: assistantResult.canCreateCalendarEvent,
        })
    } catch (error) {
        console.error('Email Channel: Failed creating guest meeting grant', {
            messageId: data.messageId || '',
            error: error.message,
        })
        return { created: false, reason: 'grant_write_failed' }
    }
}

async function hydrateAttachments(attachments = []) {
    if (!Array.isArray(attachments) || attachments.length === 0) return []

    const bucket = admin.storage().bucket()
    const hydrated = []

    for (const attachment of attachments) {
        const storagePath = String(attachment.storagePath || '').trim()
        let buffer = null
        if (storagePath) {
            const [downloaded] = await bucket.file(storagePath).download()
            buffer = downloaded
        }

        const extraction = buffer
            ? await extractTextFromWhatsAppFile({
                  buffer,
                  contentType: attachment.contentType || attachment.mimeType || '',
                  fileName: attachment.fileName || '',
              })
            : { extractedText: '', status: 'missing_file' }

        hydrated.push({
            fileName: attachment.fileName || '',
            contentType: attachment.contentType || attachment.mimeType || '',
            sizeBytes: Number(attachment.sizeBytes || buffer?.length || 0) || 0,
            storagePath,
            extractionStatus: extraction.status || '',
            extractedText: extraction.extractedText || '',
            fileBase64: buffer ? buffer.toString('base64') : '',
        })
    }

    return hydrated
}

function getReplyDeliveryForQueueItem(data) {
    const fromEmail =
        require('../envFunctionsHelper').getEnvFunctions().ANNA_EMAIL_PUBLIC_ADDRESS || DEFAULT_PUBLIC_EMAIL
    const recipients = buildReplyAllRecipients({
        fromEmail: data.fromEmail || '',
        toEmails: data.toEmails || [],
        ccEmails: data.ccEmails || [],
        assistantEmailAddresses: [fromEmail],
    })
    return {
        fromEmail,
        replyToSenderOnly: isAssistantBlindCopied({
            toEmails: data.toEmails || [],
            ccEmails: data.ccEmails || [],
            assistantEmailAddresses: [fromEmail],
        }),
        ...recipients,
    }
}

async function sendReplyForQueueItem(
    data,
    replyText,
    replyDelivery = getReplyDeliveryForQueueItem(data),
    emailSignature
) {
    return sendAnnaEmailReply({
        toEmails: replyDelivery.toEmails,
        ccEmails: replyDelivery.ccEmails,
        subject: buildReplySubject(data.subject),
        replyText,
        inReplyTo: data.threadHeaders?.inReplyTo || '',
        references: data.threadHeaders?.references || '',
        fromEmail: replyDelivery.fromEmail,
        emailSignature,
    })
}

async function getEmailSignatureForQueueItem(userId, projectId, assistantId) {
    const assistant = await getAssistantForChat(projectId, assistantId, userId)
    return assistant?.emailSignature
}

function buildReplySubject(subject = '') {
    const normalized = String(subject || '').trim()
    if (!normalized) return 'Re: Anna at Alldone'
    return /^re:/i.test(normalized) ? normalized : `Re: ${normalized}`
}

async function finalizeQueueItem(queueRef, auditRecordId, auditPatch = {}) {
    await Promise.all([
        queueRef.delete(),
        admin
            .firestore()
            .doc(`annaEmailInboundAudit/${auditRecordId}`)
            .set(
                {
                    ...auditPatch,
                    updatedAt: Date.now(),
                },
                { merge: true }
            ),
    ])
}

async function claimNextPendingEmailForUser(userId, ownerId) {
    const collectionRef = admin.firestore().collection(`annaEmailInboundQueue/${userId}/items`)
    const snapshot = await collectionRef
        .where('status', '==', QUEUE_STATUS_PENDING)
        .orderBy('createdAt', 'asc')
        .limit(1)
        .get()

    if (snapshot.empty) return null

    const doc = snapshot.docs[0]
    await doc.ref.update({
        status: QUEUE_STATUS_PROCESSING,
        lockOwnerId: ownerId,
        updatedAt: Date.now(),
        attempts: FieldValue.increment(1),
    })

    return {
        id: doc.id,
        ref: doc.ref,
        data: { ...doc.data(), messageId: doc.data().messageId || doc.id },
    }
}

async function tryAcquireUserQueueLock(userId, ownerId) {
    const lockRef = admin.firestore().doc(`annaEmailQueueLocks/${userId}`)
    const now = Date.now()
    let acquired = false

    await admin.firestore().runTransaction(async transaction => {
        const doc = await transaction.get(lockRef)
        const data = doc.exists ? doc.data() || {} : {}
        const isLocked = data.ownerId && now - Number(data.updatedAt || 0) < LOCK_TTL_MS
        if (isLocked) return

        transaction.set(lockRef, {
            ownerId,
            updatedAt: now,
        })
        acquired = true
    })

    return acquired
}

async function refreshUserQueueLock(userId, ownerId) {
    await admin.firestore().doc(`annaEmailQueueLocks/${userId}`).set(
        {
            ownerId,
            updatedAt: Date.now(),
        },
        { merge: true }
    )
}

async function releaseUserQueueLock(userId, ownerId) {
    const ref = admin.firestore().doc(`annaEmailQueueLocks/${userId}`)
    const doc = await ref.get()
    if (!doc.exists) return
    if ((doc.data() || {}).ownerId !== ownerId) return
    await ref.delete()
}

module.exports = {
    processAnnaEmailInboundQueueItem,
    hydrateAttachments,
    __private__: {
        handOverPendingMail,
        getEmailSignatureForQueueItem,
        processQueueItem,
    },
}
