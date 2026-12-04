const admin = require('firebase-admin')
const crypto = require('crypto')
const { Timestamp } = require('firebase-admin/firestore')
const { hashCallbackSecret, WEBHOOK_TASK_KIND } = require('./webhookForMessage')
const { verifyWebhookSignature } = require('../MenubarApp/alldoneTeamSignature')

function readCallbackSecret(req) {
    const fromQuery = req.query?.token
    const fromHeader = typeof req.get === 'function' ? req.get('X-Alldone-Callback-Secret') : undefined
    const fromBody = req.body?.callbackSecret
    const value = [fromQuery, fromHeader, fromBody].find(v => typeof v === 'string' && v)
    return value || ''
}

function hasValidCallbackSecret(req, pendingWebhook) {
    const expected = typeof pendingWebhook.callbackSecretHash === 'string' ? pendingWebhook.callbackSecretHash : ''
    const provided = readCallbackSecret(req)
    if (!expected || !provided) return false
    const actual = hashCallbackSecret(provided)
    if (actual.length !== expected.length) return false
    return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
}

function hasSignatureHeaders(req) {
    const headers = req.headers || {}
    return !!(headers['x-alldone-signature'] || headers['x-alldone-timestamp'])
}

function hasValidSignature(req, pendingWebhook) {
    const key = typeof pendingWebhook.callbackSigningKey === 'string' ? pendingWebhook.callbackSigningKey : ''
    if (!key) return false
    return verifyWebhookSignature(req, [key], 'webhookCallback').valid === true
}

/**
 * A callback is authentic when it belongs to a webhook task and either carries a valid HMAC
 * signature (X-Alldone-Timestamp / X-Alldone-Signature over `${timestamp}.${rawBody}`, keyed with
 * the record's callbackSigningKey) or, unless the task requires signed callbacks, the per-request
 * bearer secret. A callback that sends signature headers is judged by its signature alone, so a
 * bad signature is never rescued by a token that leaked through a logged URL.
 */
function isAuthenticCallback(req, pendingWebhook) {
    if (!pendingWebhook || pendingWebhook.kind !== WEBHOOK_TASK_KIND) return false
    if (hasSignatureHeaders(req)) return hasValidSignature(req, pendingWebhook)
    if (pendingWebhook.requireSignedCallbacks === true) return false
    return hasValidCallbackSecret(req, pendingWebhook)
}

const FINAL_STATUSES = ['completed', 'failed', 'cancelled', 'interrupted', 'expired']

/**
 * Settle the record exactly once. Two callbacks racing used to both pass the status check and
 * both post a comment; the transaction lets only the first one through.
 * @returns {Promise<{outcome: 'settled'|'already'|'expired', status?: string}>}
 */
async function settlePendingWebhook(db, ref, update) {
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        const current = snapshot.exists ? snapshot.data() || {} : {}
        if (FINAL_STATUSES.includes(current.status)) return { outcome: 'already', status: current.status }
        if (current.expiresAt && Date.now() > current.expiresAt) {
            transaction.update(ref, { status: 'expired', expiredAt: Date.now() })
            return { outcome: 'expired' }
        }
        transaction.update(ref, update)
        return { outcome: 'settled' }
    })
}

function respondUnsettled(res, settled, correlationId) {
    if (settled.outcome === 'expired') {
        console.error('🌐 WEBHOOK CALLBACK: Webhook expired:', { correlationId })
        return res.status(410).json({ error: 'Gone', message: 'Webhook request has expired' })
    }
    console.warn('🌐 WEBHOOK CALLBACK: Webhook already processed:', { correlationId, currentStatus: settled.status })
    return res.status(200).json({ success: true, message: 'Webhook already processed', status: settled.status })
}

/**
 * Process incoming webhook callbacks from external services
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
async function processWebhookCallback(req, res) {
    console.log('🌐 WEBHOOK CALLBACK: Received webhook callback')

    try {
        // Validate request method
        if (req.method !== 'POST') {
            console.error('🌐 WEBHOOK CALLBACK: Invalid method:', req.method)
            return res.status(405).json({
                error: 'Method not allowed',
                message: 'Only POST requests are accepted',
            })
        }

        // Extract callback data (use only `output` for success payload)
        const { correlationId, status, error, metadata, output } = req.body

        console.log('🌐 WEBHOOK CALLBACK: Callback data:', {
            correlationId,
            output: typeof output === 'string' ? output.substring(0, 100) : undefined,
            status,
            hasError: !!error,
            hasMetadata: !!metadata,
            hasOutput: !!output,
        })

        // Validate required fields
        if (!correlationId) {
            console.error('🌐 WEBHOOK CALLBACK: Missing correlationId')
            return res.status(400).json({
                error: 'Bad request',
                message: 'correlationId is required',
            })
        }

        // Retrieve pending webhook state
        const db = admin.firestore()
        const pendingWebhookRef = db.doc(`pendingWebhooks/${correlationId}`)
        const pendingWebhookDoc = await pendingWebhookRef.get()

        if (!pendingWebhookDoc.exists) {
            console.error('🌐 WEBHOOK CALLBACK: Pending webhook not found:', { correlationId })
            return res.status(404).json({
                error: 'Not found',
                message: `No pending webhook found for correlationId: ${correlationId}`,
            })
        }

        const pendingWebhook = pendingWebhookDoc.data()

        // This endpoint is public. A correlationId alone used to settle any pendingWebhooks record,
        // VM jobs included, whose ids are readable by task and comment readers (security audit
        // 2026-11). Only webhook-task records are settled here, and only with a valid HMAC
        // signature or the per-request secret that was sent to the webhook (see isAuthenticCallback).
        if (!isAuthenticCallback(req, pendingWebhook)) {
            console.warn('🌐 WEBHOOK CALLBACK: Rejected callback without a valid secret:', { correlationId })
            return res.status(404).json({
                error: 'Not found',
                message: `No pending webhook found for correlationId: ${correlationId}`,
            })
        }
        console.log('🌐 WEBHOOK CALLBACK: Found pending webhook:', {
            correlationId,
            status: pendingWebhook.status,
            projectId: pendingWebhook.projectId,
            objectId: pendingWebhook.objectId,
        })

        const { projectId, objectId, assistantId, userIdsToNotify, isPublicFor } = pendingWebhook

        // Handle error status from external service
        if (status === 'error' || error) {
            console.error('🌐 WEBHOOK CALLBACK: External service reported error:', {
                correlationId,
                error,
                status,
            })

            const settled = await settlePendingWebhook(db, pendingWebhookRef, {
                status: 'failed',
                error: error || 'Unknown error from external service',
                failedAt: Date.now(),
                callbackData: { status, error, metadata },
            })
            if (settled.outcome !== 'settled') return respondUnsettled(res, settled, correlationId)

            // Store error message as a comment
            const errorCommentId = Date.now().toString() + '-' + Math.random().toString(36).substring(2, 10)
            await admin
                .firestore()
                .doc(`chatComments/${projectId}/tasks/${objectId}/comments/${errorCommentId}`)
                .set({
                    creatorId: assistantId,
                    commentText: `❌ Webhook task failed: ${error || 'External service error'}`,
                    commentType: 'STAYWARD_COMMENT',
                    lastChangeDate: Timestamp.now(),
                    created: Date.now(),
                    originalContent: `❌ Webhook task failed: ${error || 'External service error'}`,
                    fromAssistant: true,
                })

            // Update chat object with error comment
            await updateChatObjectWithComment(
                projectId,
                objectId,
                assistantId,
                `❌ Webhook task failed: ${error || 'External service error'}`,
                'STAYWARD_COMMENT'
            )

            return res.status(200).json({
                success: false,
                message: 'Webhook task failed',
                error: error || 'External service error',
            })
        }

        // Validate required output for success callbacks
        if (!output) {
            console.error('🌐 WEBHOOK CALLBACK: Missing output in success callback')
            return res.status(400).json({
                error: 'Bad request',
                message: 'output is required for successful webhook callbacks',
            })
        }

        console.log('🌐 WEBHOOK CALLBACK: Processing successful webhook result:', {
            correlationId,
            output: typeof output === 'string' ? output.substring(0, 100) : undefined,
            hasOutput: !!output,
        })

        const settled = await settlePendingWebhook(db, pendingWebhookRef, {
            status: 'completed',
            output,
            metadata: metadata || {},
            completedAt: Date.now(),
            callbackData: { status, output, metadata },
        })
        if (settled.outcome !== 'settled') return respondUnsettled(res, settled, correlationId)

        // Store result as a comment
        const commentText = formatWebhookResult(output)
        const commentId = Date.now().toString() + '-' + Math.random().toString(36).substring(2, 10)

        await admin
            .firestore()
            .doc(`chatComments/${projectId}/tasks/${objectId}/comments/${commentId}`)
            .set({
                creatorId: assistantId,
                commentText,
                commentType: 'STAYWARD_COMMENT',
                lastChangeDate: Timestamp.now(),
                created: Date.now(),
                originalContent: commentText,
                fromAssistant: true,
                webhookData: {
                    output,
                    correlationId,
                    metadata: metadata || {},
                },
            })

        // Update chat object with result comment
        await updateChatObjectWithComment(projectId, objectId, assistantId, commentText, 'STAYWARD_COMMENT')

        console.log('🌐 WEBHOOK CALLBACK: Successfully processed webhook callback:', {
            correlationId,
            output: typeof output === 'string' ? output.substring(0, 100) : undefined,
        })

        // Return success response
        res.status(200).json({
            success: true,
            message: 'Webhook result processed successfully',
            correlationId,
        })
    } catch (error) {
        console.error('🌐 WEBHOOK CALLBACK: Error processing webhook callback:', {
            error: error.message,
            stack: error.stack,
        })
        res.status(500).json({
            error: 'Internal server error',
            message: error.message,
        })
    }
}

/**
 * Format the webhook result as a user-friendly comment
 * @param {string} output - Output text from the webhook
 * @returns {string} Formatted comment text
 */
function formatWebhookResult(output) {
    return output
}

/**
 * Update the chat object with the new comment information just to updatae this
 * @param {string} projectId - Project ID
 * @param {string} objectId - Chat/Task object ID
 * @param {string} assistantId - Assistant ID (creator of the comment)
 * @param {string} commentText - Comment text
 * @param {string} commentType - Type of comment
 */
async function updateChatObjectWithComment(projectId, objectId, assistantId, commentText, commentType) {
    try {
        const chatRef = admin.firestore().doc(`chatObjects/${projectId}/chats/${objectId}`)
        const chatDoc = await chatRef.get()

        if (chatDoc.exists) {
            const currentCommentsData = chatDoc.data().commentsData || { amount: 0 }
            await chatRef.update({
                commentsData: {
                    lastCommentOwnerId: assistantId,
                    lastComment: commentText.substring(0, 100),
                    lastCommentType: commentType,
                    amount: (currentCommentsData.amount || 0) + 1,
                },
                lastEditionDate: Date.now(),
                lastEditorId: assistantId,
            })
            console.log('🌐 WEBHOOK CALLBACK: Updated chat object with comment')
        } else {
            console.warn('🌐 WEBHOOK CALLBACK: Chat object not found:', { projectId, objectId })
        }
    } catch (error) {
        console.error('🌐 WEBHOOK CALLBACK: Error updating chat object:', {
            error: error.message,
            projectId,
            objectId,
        })
        // Don't throw - this is not critical
    }
}

/**
 * Clean up expired webhook tasks
 * This function runs periodically to find and mark expired webhooks as failed
 */
async function cleanupExpiredWebhooks() {
    console.log('🧹 WEBHOOK CLEANUP: Starting cleanup of expired webhooks')

    try {
        const now = Date.now()

        // Query for pending or initiated webhooks that have expired
        const expiredWebhooksSnapshot = await admin
            .firestore()
            .collection('pendingWebhooks')
            .where('status', 'in', ['pending', 'initiated'])
            .where('expiresAt', '<=', now)
            .get()

        console.log('🧹 WEBHOOK CLEANUP: Found expired webhooks:', {
            count: expiredWebhooksSnapshot.size,
        })

        if (expiredWebhooksSnapshot.empty) {
            console.log('🧹 WEBHOOK CLEANUP: No expired webhooks found')
            return
        }

        // Process each expired webhook
        const batch = admin.firestore().batch()
        let processedCount = 0

        for (const doc of expiredWebhooksSnapshot.docs) {
            const webhook = doc.data()
            const { correlationId, projectId, objectId, assistantId } = webhook

            console.log('🧹 WEBHOOK CLEANUP: Processing expired webhook:', {
                correlationId,
                expiresAt: webhook.expiresAt,
                now,
            })

            // Update webhook status to expired
            batch.update(doc.ref, {
                status: 'expired',
                expiredAt: Date.now(),
                cleanedUpAt: Date.now(),
            })

            // Create error comment for the task
            const errorCommentId = Date.now().toString() + '-' + Math.random().toString(36).substring(2, 10)
            const commentRef = admin
                .firestore()
                .doc(`chatComments/${projectId}/tasks/${objectId}/comments/${errorCommentId}`)

            batch.set(commentRef, {
                creatorId: assistantId,
                commentText: '⏱️ Webhook task timed out: No response received within the expected timeframe',
                commentType: 'STAYWARD_COMMENT',
                lastChangeDate: Timestamp.now(),
                created: Date.now(),
                originalContent: '⏱️ Webhook task timed out: No response received within the expected timeframe',
                fromAssistant: true,
            })

            processedCount++
        }

        // Commit all updates
        await batch.commit()

        console.log('🧹 WEBHOOK CLEANUP: Cleanup completed:', {
            processedCount,
            totalFound: expiredWebhooksSnapshot.size,
        })
    } catch (error) {
        console.error('🧹 WEBHOOK CLEANUP: Error during cleanup:', {
            error: error.message,
            stack: error.stack,
        })
    }
}

module.exports = {
    processWebhookCallback,
    isAuthenticCallback,
    formatWebhookResult,
    cleanupExpiredWebhooks,
}
