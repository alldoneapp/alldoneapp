'use strict'

// AT-3428: what Anna answered to the account holder, found again by the Message-ID of her mail. It
// serves two questions about the next mail: is its quote only her own text (emailForeignContent.js),
// and which actions does a "Ja" confirm. The actions are kept as prepared, so a confirmation runs
// exactly what the mail described and no model decides it again. Server-only: firestore.rules has no
// match for this collection.

const crypto = require('crypto')
const admin = require('firebase-admin')

const { normalizeEmailAddress } = require('./emailChannelHelpers')
const { extractThreadMessageIds, normalizeThreadMessageId } = require('./emailThreadMessageIds')

const EMAIL_REPLY_RECORDS_COLLECTION = 'annaEmailReplyRecords'
const PENDING_ACTION_LIFETIME_MS = 3 * 24 * 60 * 60 * 1000
const MAX_REPLY_TEXT_LENGTH = 50000

function recordRef(messageId) {
    const id = crypto.createHash('sha256').update(messageId).digest('hex')
    return admin.firestore().doc(`${EMAIL_REPLY_RECORDS_COLLECTION}/${id}`)
}

async function saveEmailReplyRecord({ userId, senderEmail, outboundMessageId, replyText, pendingActions = [] }) {
    const messageId = normalizeThreadMessageId(outboundMessageId)
    if (!messageId || !userId) return false
    const now = Date.now()
    await recordRef(messageId).set({
        userId,
        senderEmail: normalizeEmailAddress(senderEmail),
        messageId,
        replyText: String(replyText || '').slice(0, MAX_REPLY_TEXT_LENGTH),
        // Arguments as JSON: Firestore stores no nested arrays.
        pendingActions: pendingActions.map(action => ({
            toolName: action.toolName,
            toolArgs: JSON.stringify(action.toolArgs || {}),
            summary: action.summary || '',
        })),
        createdAt: now,
        expiresAt: now + PENDING_ACTION_LIFETIME_MS,
    })
    return true
}

function belongsTo(record, userId, senderEmail) {
    return !!record && record.userId === userId && record.senderEmail === normalizeEmailAddress(senderEmail)
}

// The reply this mail answers directly. Older mails of the thread do not count: a "Ja" to a later
// answer must not confirm an earlier question.
async function findEmailReplyRecord({ userId, senderEmail, inReplyTo }) {
    const [messageId] = extractThreadMessageIds(inReplyTo)
    if (!messageId || !userId) return null
    const ref = recordRef(messageId)
    const snapshot = await ref.get()
    const record = snapshot.exists ? snapshot.data() : null
    return belongsTo(record, userId, senderEmail) ? { ref, ...record } : null
}

// Takes the actions out of the record before they run, so a second "Ja" runs nothing.
async function claimPendingEmailActions({ record, userId, senderEmail, now = Date.now() }) {
    let actions = []
    await admin.firestore().runTransaction(async transaction => {
        actions = []
        const snapshot = await transaction.get(record.ref)
        const current = snapshot.exists ? snapshot.data() : null
        if (!belongsTo(current, userId, senderEmail) || !(Number(current.expiresAt) > now)) return
        const pending = Array.isArray(current.pendingActions) ? current.pendingActions : []
        if (pending.length === 0) return
        actions = pending.map(action => ({
            toolName: action.toolName,
            toolArgs: JSON.parse(action.toolArgs),
            summary: action.summary || '',
        }))
        transaction.update(record.ref, { pendingActions: [], confirmedAt: now })
    })
    return actions
}

module.exports = {
    EMAIL_REPLY_RECORDS_COLLECTION,
    PENDING_ACTION_LIFETIME_MS,
    claimPendingEmailActions,
    findEmailReplyRecord,
    saveEmailReplyRecord,
}
