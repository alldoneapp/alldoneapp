'use strict'

const admin = require('firebase-admin')
const crypto = require('crypto')

// Proves who is on a phone call where the caller ID cannot (NV-35; German carriers send no STIR/SHAKEN
// verdict): the signed-in Apple Watch app gets a code from the server and dials it after the number, as tones.
// A code works once, for its own account, and only on a call from that account's number.

const COLLECTION = 'phoneCallCodes'
const CODE_LENGTH = 8
// Longer than it takes to confirm the call on the watch and to connect it.
const CODE_TTL_MS = 3 * 60 * 1000

const hashCode = (userId, code) => crypto.createHash('sha256').update(`${userId}:${code}`).digest('hex')

/** Replaces an earlier code of the same person. */
async function createPhoneCallCode(userId, { db = admin.firestore(), now = Date.now() } = {}) {
    const code = String(crypto.randomInt(10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0')
    await db.doc(`${COLLECTION}/${userId}`).set({ codeHash: hashCode(userId, code), expiresAt: now + CODE_TTL_MS })
    return code
}

/** Whether a call from this person's number should be listened to for a code. */
async function isPhoneCallCodeExpected(userId, { db = admin.firestore(), now = Date.now() } = {}) {
    const doc = await db.doc(`${COLLECTION}/${userId}`).get()
    return doc.exists && doc.data().expiresAt > now
}

/** Any attempt uses the code up, so that it cannot be guessed. */
async function redeemPhoneCallCode(userId, digits, { db = admin.firestore(), now = Date.now() } = {}) {
    const ref = db.doc(`${COLLECTION}/${userId}`)
    const stored = await db.runTransaction(async transaction => {
        const doc = await transaction.get(ref)
        if (!doc.exists) return null
        const data = doc.data()
        transaction.delete(ref)
        return data
    })
    return !!stored && stored.expiresAt > now && stored.codeHash === hashCode(userId, String(digits || ''))
}

module.exports = { CODE_LENGTH, createPhoneCallCode, isPhoneCallCodeExpected, redeemPhoneCallCode }
