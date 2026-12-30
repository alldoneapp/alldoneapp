'use strict'

const admin = require('firebase-admin')
const crypto = require('crypto')
const { v4: uuidv4 } = require('uuid')

const { getEnvFunctions } = require('../envFunctionsHelper')
const { buildInboundEmailRecordId } = require('./inboundEmailRecordId')
const { sendAnnaEmailReply } = require('./emailReplyService')
const { DEFAULT_PUBLIC_EMAIL, normalizeEmailAddress, normalizeEmailAddressList } = require('./emailChannelHelpers')
const { evaluateSenderAuthentication } = require('./emailSenderAuthentication')
const { evaluateEmailToolAccess } = require('./emailToolAccess')
const {
    SENDER_STATUS_AMBIGUOUS,
    getDefaultAssistantIdForUser,
    resolveEmailSenderIdentity,
} = require('./emailUserRouting')

async function handleIncomingAnnaEmail(req, res) {
    if (req.method !== 'POST') {
        return res.status(405).send('Method Not Allowed')
    }

    try {
        const payload = normalizeInboundEmailPayload(req.body || {}, req.headers || {})
        if (!payload.messageId || !payload.fromEmail) {
            return res.status(400).json({ error: 'messageId and fromEmail are required' })
        }

        const env = getEnvFunctions()
        const verification = verifyIncomingRequestAuth(req, payload, env)
        if (!verification.valid) {
            console.warn('Email Channel: Invalid inbound auth', {
                messageId: payload.messageId,
                reason: verification.reason,
            })
            return res.status(403).send('Forbidden')
        }

        // A verified account owner can explicitly offer safe meeting slots to one external
        // participant. Replies to that exact Anna message carry a one-purpose grant and must
        // be resolved before ordinary account routing, even if the guest also has Alldone.
        const { tryHandleGuestMeetingReply } = require('./emailGuestMeetingGrant')
        const guestMeetingResult = await tryHandleGuestMeetingReply(payload)
        if (guestMeetingResult.matched) {
            await upsertAuditRecord(guestMeetingResult.ownerUserId || null, payload.messageId, {
                status: guestMeetingResult.status,
                userId: guestMeetingResult.ownerUserId || null,
                fromEmail: payload.fromEmail,
                guestMeetingGrantId: guestMeetingResult.grantId || null,
                updatedAt: Date.now(),
            })
            return res.status(200).json({ ok: true, status: guestMeetingResult.status })
        }

        // NV-06: the envelope sender is only a claim. It names an account only when the worker found
        // a DKIM signature aligned with that sender's domain (or a trusted SPF pass) and the From
        // header names the same address; otherwise the mail is handled like mail from an unknown
        // sender and reaches no assistant.
        const senderAuthentication = evaluateSenderAuthentication(payload)
        if (senderAuthentication.legacy) {
            console.warn('Email Channel: worker sent no sender verdict; accepted during the rollout grace period', {
                messageId: payload.messageId,
            })
        }
        if (!senderAuthentication.authenticated) {
            await replySafely(payload, buildUnauthenticatedSenderReply(payload.fromEmail, senderAuthentication.reason))
            await upsertAuditRecord(null, payload.messageId, {
                status: 'unauthenticated_sender',
                fromEmail: payload.fromEmail,
                subject: payload.subject,
                senderAuthentication,
                updatedAt: Date.now(),
            })
            return res.status(200).json({ ok: true, status: 'unauthenticated_sender' })
        }
        // AT-3205: measures how many senders still prove themselves only with a 1024-bit RSA key
        // before the minimum is raised (query the logs for this line with keyBits below 2048).
        if (senderAuthentication.method === 'dkim') {
            console.log('Email Channel: sender proven by DKIM', {
                messageId: payload.messageId,
                domain: senderAuthentication.domain,
                algorithm: senderAuthentication.algorithm,
                keyBits: senderAuthentication.keyBits,
            })
        }

        // A sender that cannot be routed used to leave no trace at all: no audit record,
        // no log line, and a reply blaming verification for what was in fact an ambiguity.
        // Both outcomes are now recorded and named (AT-2483).
        const senderIdentity = await resolveEmailSenderIdentity(payload.fromEmail)
        const user = senderIdentity.user
        if (!user) {
            const ambiguous = senderIdentity.status === SENDER_STATUS_AMBIGUOUS
            const status = ambiguous ? 'ambiguous_sender' : 'unknown_sender'
            await replySafely(
                payload,
                ambiguous
                    ? `This email address belongs to more than one Alldone account, so I can't tell which one this should go to. Disconnect it from the account you don't want it on, or write from an address that only one account uses.`
                    : `I couldn't match this sender to a verified Alldone account email.`
            )
            await upsertAuditRecord(null, payload.messageId, {
                status,
                fromEmail: payload.fromEmail,
                subject: payload.subject,
                senderCandidates: senderIdentity.candidates || [],
                updatedAt: Date.now(),
            })
            return res.status(200).json({ ok: true, status })
        }

        if (user.assistantEmailEnabled !== true) {
            await replySafely(
                payload,
                `Anna email is not enabled for this account yet. Enable it in Alldone settings and try again.`
            )
            return res.status(200).json({ ok: true, status: 'email_disabled', userId: user.uid })
        }

        const projectId = String(user.defaultProjectId || '').trim()
        if (!projectId) {
            await replySafely(payload, `I couldn't find a default project for this account.`)
            return res.status(200).json({ ok: true, status: 'missing_default_project', userId: user.uid })
        }

        const toolAccess = evaluateEmailToolAccess(payload, {
            assistantEmailAddresses: [env.ANNA_EMAIL_PUBLIC_ADDRESS || DEFAULT_PUBLIC_EMAIL],
        })
        const assistantId = await getDefaultAssistantIdForUser(user, projectId)
        // Stored under the routed account and a server-minted id, never under the sender-chosen
        // Message-ID alone, so one account's mail cannot replace another account's attachments.
        const attachments = await uploadInboundAttachments(user.uid, payload.attachments)
        const enqueueResult = await enqueueIncomingEmailMessage({
            userId: user.uid,
            projectId,
            assistantId: assistantId || null,
            messageId: payload.messageId,
            fromEmail: payload.fromEmail,
            toEmails: payload.toEmails,
            ccEmails: payload.ccEmails,
            subject: payload.subject,
            textBody: payload.textBody,
            htmlBody: payload.htmlBody,
            receivedAt: payload.receivedAt,
            sentAt: payload.sentAt,
            threadHeaders: payload.threadHeaders,
            headers: payload.headers,
            attachments,
            toolAccess,
        })

        if (enqueueResult.duplicate) await deleteUploadedAttachments(attachments)

        await upsertAuditRecord(user.uid, payload.messageId, {
            status: enqueueResult.duplicate ? 'duplicate' : 'queued',
            userId: user.uid,
            projectId,
            assistantId: assistantId || null,
            fromEmail: payload.fromEmail,
            subject: payload.subject,
            attachmentCount: attachments.length,
            toolAccess,
            updatedAt: Date.now(),
        })

        return res.status(200).json({
            ok: true,
            duplicate: enqueueResult.duplicate,
            userId: user.uid,
            projectId,
            queuePath: enqueueResult.queuePath,
        })
    } catch (error) {
        console.error('Email Channel: Unhandled incoming email error', error)
        return res.status(500).json({ error: error.message || 'Internal Server Error' })
    }
}

// The sender's own "Date:" header is the only record of when the mail was actually sent.
// Without it the assistant is shown the queue-processing time, which drifts with backlog,
// retries and cold starts. Returns null when the header is missing or unparseable so
// downstream callers can fall back to the stored comment timestamp.
function parseEmailDateHeader(value) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value

    const normalized = String(value || '').trim()
    if (!normalized) return null

    const parsed = Date.parse(normalized)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function normalizeInboundEmailPayload(body = {}, headers = {}) {
    const normalizedHeaders = isObject(body.headers) ? body.headers : {}
    const threadHeaders = isObject(body.threadHeaders) ? body.threadHeaders : {}

    return {
        messageId: String(body.messageId || body.providerMessageId || body.id || uuidv4()).trim(),
        fromEmail: normalizeEmailAddress(body.fromEmail || body.senderEmail || body.from || ''),
        toEmails: normalizeEmailAddressList(
            body.toEmails || body.to || normalizedHeaders.To || normalizedHeaders.to || []
        ),
        ccEmails: normalizeEmailAddressList(
            body.ccEmails || body.cc || normalizedHeaders.Cc || normalizedHeaders.cc || []
        ),
        subject: String(body.subject || '').trim(),
        textBody: String(body.textBody || body.text || '').trim(),
        htmlBody: String(body.htmlBody || body.html || '').trim(),
        receivedAt: Number(body.receivedAt || Date.now()) || Date.now(),
        sentAt: parseEmailDateHeader(body.sentAt || normalizedHeaders.Date || normalizedHeaders.date || ''),
        headers: normalizedHeaders,
        threadHeaders: {
            replyTo: String(
                threadHeaders.replyTo || normalizedHeaders['Reply-To'] || normalizedHeaders['reply-to'] || ''
            )
                .trim()
                .toLowerCase(),
            inReplyTo: String(
                threadHeaders.inReplyTo || normalizedHeaders['In-Reply-To'] || normalizedHeaders['in-reply-to'] || ''
            ).trim(),
            references: String(
                threadHeaders.references || normalizedHeaders['References'] || normalizedHeaders.references || ''
            ).trim(),
        },
        attachments: normalizeInboundAttachments(body.attachments),
        senderAuthentication: isObject(body.senderAuthentication) ? body.senderAuthentication : null,
        rawForSignature: body,
    }
}
function normalizeInboundAttachments(rawAttachments = []) {
    if (!Array.isArray(rawAttachments)) return []

    return rawAttachments
        .map(attachment => ({
            fileName: String(attachment?.fileName || attachment?.filename || '').trim(),
            contentType: String(attachment?.contentType || attachment?.mimeType || '').trim(),
            contentBase64: String(
                attachment?.contentBase64 || attachment?.base64 || attachment?.content || attachment?.data || ''
            ).trim(),
            sizeBytes: Number(attachment?.sizeBytes || attachment?.size || 0) || 0,
        }))
        .filter(attachment => attachment.fileName || attachment.contentBase64)
}

async function uploadInboundAttachments(userId, attachments = []) {
    if (!Array.isArray(attachments) || attachments.length === 0) return []

    const bucket = admin.storage().bucket()
    const results = []
    const uploadId = uuidv4()

    for (let index = 0; index < attachments.length; index++) {
        const attachment = attachments[index]
        const base64 = String(attachment.contentBase64 || '').trim()
        if (!base64) {
            results.push({
                fileName: attachment.fileName || `attachment-${index + 1}`,
                contentType: attachment.contentType || 'application/octet-stream',
                sizeBytes: Number(attachment.sizeBytes || 0) || 0,
                storagePath: '',
            })
            continue
        }

        const buffer = Buffer.from(base64, 'base64')
        const safeFileName = sanitizeFileName(attachment.fileName || `attachment-${index + 1}`)
        const storagePath = `anna-email-inbound/${userId}/${uploadId}/${index + 1}-${safeFileName}`
        await bucket.file(storagePath).save(buffer, {
            resumable: false,
            // Create-only: an upload never replaces an object that already exists.
            preconditionOpts: { ifGenerationMatch: 0 },
            contentType: attachment.contentType || 'application/octet-stream',
            metadata: {
                metadata: {
                    originalFileName: attachment.fileName || safeFileName,
                },
            },
        })

        results.push({
            fileName: attachment.fileName || safeFileName,
            contentType: attachment.contentType || 'application/octet-stream',
            sizeBytes: buffer.length,
            storagePath,
        })
    }

    return results
}

async function deleteUploadedAttachments(attachments = []) {
    const bucket = admin.storage().bucket()
    await Promise.all(
        attachments
            .filter(attachment => attachment.storagePath)
            .map(attachment =>
                bucket
                    .file(attachment.storagePath)
                    .delete()
                    .catch(error =>
                        console.warn('Email Channel: Failed removing a duplicate attachment', { error: error.message })
                    )
            )
    )
}

function sanitizeFileName(fileName = '') {
    return String(fileName || 'attachment')
        .replace(/[^\w.\-]+/g, '_')
        .replace(/_+/g, '_')
        .substring(0, 120)
}

async function enqueueIncomingEmailMessage(payload) {
    const db = admin.firestore()
    const normalizedMessageId = String(payload.messageId || uuidv4()).trim()
    const userId = String(payload.userId || '').trim()
    if (!normalizedMessageId || !userId) {
        throw new Error('Cannot enqueue email without messageId and userId')
    }

    // Per account (security audit 2026-11): another account's mail with the same Message-ID is not
    // a duplicate of this one and must not suppress it.
    const dedupRef = db.doc(`annaEmailInboundDedup/${buildInboundEmailRecordId(userId, normalizedMessageId)}`)
    const legacyDedupRef = normalizedMessageId.includes('/')
        ? null
        : db.doc(`annaEmailInboundDedup/${normalizedMessageId}`)
    const queueRef = db.doc(`annaEmailInboundQueue/${userId}/items/${normalizedMessageId}`)
    const now = Date.now()
    let duplicate = false

    await db.runTransaction(async transaction => {
        const [dedupDoc, legacyDedupDoc] = await Promise.all([
            transaction.get(dedupRef),
            legacyDedupRef ? transaction.get(legacyDedupRef) : Promise.resolve(null),
        ])
        // A record from before the per-account key still stops a redelivery of the same account's mail.
        const legacyDuplicate = !!legacyDedupDoc?.exists && (legacyDedupDoc.data() || {}).userId === userId
        if (dedupDoc.exists || legacyDuplicate) {
            duplicate = true
            return
        }

        transaction.set(dedupRef, {
            messageId: normalizedMessageId,
            userId,
            fromEmail: payload.fromEmail || '',
            createdAt: now,
        })

        transaction.set(queueRef, {
            ...payload,
            messageId: normalizedMessageId,
            status: 'pending',
            attempts: 0,
            createdAt: now,
            updatedAt: now,
        })
    })

    return {
        duplicate,
        queuePath: queueRef.path,
    }
}

async function upsertAuditRecord(userId, messageId, patch = {}) {
    if (!messageId) return

    await admin
        .firestore()
        .doc(`annaEmailInboundAudit/${buildInboundEmailRecordId(userId, messageId)}`)
        .set(
            {
                messageId,
                ...patch,
            },
            { merge: true }
        )
}

function buildUnauthenticatedSenderReply(fromEmail, reason) {
    const intro = `I couldn't verify that this email really comes from ${fromEmail}, so I didn't act on it.`
    if (reason === 'dkim_algorithm_not_accepted') {
        return `${intro} Its only DKIM signature from the sender's own domain uses Ed25519, which Anna does not accept on its own; ask your email administrator to also sign with an RSA key of 2048 bits or more.`
    }
    if (reason === 'from_header_mismatch' || reason === 'from_header_unreadable') {
        return `${intro} Its From address is not the address it was sent with, as with a "Send mail as" alias. Please write from your own address. If you didn't send this email, somebody may have tried to write to Anna in your name.`
    }
    return `${intro} Anna only accepts mail that carries a valid DKIM signature from the sender's own domain; ask your email administrator to enable DKIM signing for it.`
}

async function replySafely(payload, replyText) {
    try {
        await sendAnnaEmailReply({
            toEmail: payload.fromEmail,
            subject: buildReplySubject(payload.subject),
            replyText,
            inReplyTo: payload.threadHeaders?.inReplyTo || '',
            references: payload.threadHeaders?.references || '',
            fromEmail: getEnvFunctions().ANNA_EMAIL_PUBLIC_ADDRESS || DEFAULT_PUBLIC_EMAIL,
        })
    } catch (error) {
        console.error('Email Channel: Failed sending immediate reply', {
            messageId: payload.messageId,
            error: error.message,
        })
    }
}

function buildReplySubject(subject = '') {
    const normalized = String(subject || '').trim()
    if (!normalized) return 'Re: Anna at Alldone'
    return /^re:/i.test(normalized) ? normalized : `Re: ${normalized}`
}

function verifyIncomingRequestAuth(req, payload, env) {
    const emulator = !!process.env.FUNCTIONS_EMULATOR
    if (emulator) return { valid: true, reason: 'emulator' }

    const authHeader = String(req.headers?.authorization || '').trim()
    const bearerToken = String(env.ANNA_EMAIL_WEBHOOK_BEARER_TOKEN || '').trim()
    if (bearerToken) {
        const expected = `Bearer ${bearerToken}`
        if (!safeCompare(authHeader, expected)) {
            return { valid: false, reason: 'bearer_mismatch' }
        }
        return { valid: true, reason: 'bearer' }
    }

    const basicUser = String(env.ANNA_EMAIL_WEBHOOK_BASIC_USER || '').trim()
    const basicPassword = String(env.ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD || '').trim()
    if (basicUser || basicPassword) {
        const expectedRaw = `${basicUser}:${basicPassword}`
        const expected = `Basic ${Buffer.from(expectedRaw).toString('base64')}`
        if (!safeCompare(authHeader, expected)) {
            return { valid: false, reason: 'basic_mismatch' }
        }
        return { valid: true, reason: 'basic' }
    }

    return { valid: false, reason: 'no_auth_configured' }
}

function safeCompare(actual = '', expected = '') {
    const actualBuffer = Buffer.from(String(actual || ''))
    const expectedBuffer = Buffer.from(String(expected || ''))
    if (actualBuffer.length !== expectedBuffer.length) return false
    return crypto.timingSafeEqual(actualBuffer, expectedBuffer)
}

function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

module.exports = {
    handleIncomingAnnaEmail,
    normalizeInboundEmailPayload,
    normalizeInboundAttachments,
    enqueueIncomingEmailMessage,
}
