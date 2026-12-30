'use strict'

const admin = require('firebase-admin')
const crypto = require('crypto')
const { CODE_LENGTH } = require('./phoneCallCode')
const { ASSISTANT_PHONE_NUMBER } = require('./assistantPhoneNumber')

// Proves who is on an ordinary phone call (AT-3405 follow-up; NV-35). German carriers send no STIR/SHAKEN
// verdict, so the account holder keeps a PIN in the phone contact, behind a pause, and the phone sends it as
// tones after the number. Unlike the one-time code of the watch app (phoneCallCode.js) it stays valid, so wrong
// attempts are counted and lock it. It is valid only on a call from the account's own number.

const COLLECTION = 'phoneCallPins'
const MAX_FAILED_ATTEMPTS = 5
// A comma is a pause of two seconds, so that the call is answered before the tones come.
const DIAL_PAUSE = ','

class PhoneCallPinError extends Error {
    constructor(code, message) {
        super(message)
        this.code = code
    }
}

// Eight digits are few enough to try them all against a leaked hash, so the hash is salted and slow.
const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString('hex')
const isSameHash = (a, b) => crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))

const isLocked = data => (data.failedAttempts || 0) >= MAX_FAILED_ATTEMPTS

/** Replaces an earlier PIN, also a locked one. The PIN itself is returned once and stored nowhere. */
async function createPhoneCallPin(userId, { db = admin.firestore(), now = Date.now() } = {}) {
    const pin = String(crypto.randomInt(10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0')
    const salt = crypto.randomBytes(16).toString('hex')
    await db
        .doc(`${COLLECTION}/${userId}`)
        .set({ pinHash: hashPin(pin, salt), salt, createdAt: now, failedAttempts: 0 })
    return pin
}

async function removePhoneCallPin(userId, { db = admin.firestore() } = {}) {
    await db.doc(`${COLLECTION}/${userId}`).delete()
}

async function getPhoneCallPinStatus(userId, { db = admin.firestore() } = {}) {
    const doc = await db.doc(`${COLLECTION}/${userId}`).get()
    return { active: doc.exists, locked: doc.exists && isLocked(doc.data()) }
}

/** Also true for a locked PIN: the phone sends the tones anyway, and the assistant should not hear them. */
async function isPhoneCallPinSet(userId, options) {
    return (await getPhoneCallPinStatus(userId, options)).active
}

async function verifyPhoneCallPin(userId, digits, { db = admin.firestore() } = {}) {
    const pin = String(digits || '')
    // Lost tones are not a guess and must not lock the account holder out.
    if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(pin)) return false

    const ref = db.doc(`${COLLECTION}/${userId}`)
    return db.runTransaction(async transaction => {
        const doc = await transaction.get(ref)
        if (!doc.exists || isLocked(doc.data())) return false
        const data = doc.data()
        const verified = isSameHash(hashPin(pin, data.salt), data.pinHash)
        const failedAttempts = verified ? 0 : (data.failedAttempts || 0) + 1
        if (failedAttempts !== data.failedAttempts) transaction.set(ref, { failedAttempts }, { merge: true })
        return verified
    })
}

/** What the settings row can do. `userId` is the signed-in user, never a value from the request. */
async function managePhoneCallPin({ userId, action }, { db = admin.firestore(), now, findUserByPhone } = {}) {
    if (action === 'status') return getPhoneCallPinStatus(userId, { db })
    if (action === 'remove') {
        await removePhoneCallPin(userId, { db })
        return { active: false, locked: false }
    }
    if (action !== 'create') throw new PhoneCallPinError('invalid-argument', 'Unknown action')

    // The call is matched to the account by its number, which only one account may have.
    const user = (await db.doc(`users/${userId}`).get()).data() || {}
    const findUser = findUserByPhone || require('./whatsAppIncomingHandler').findUserByPhone
    if (!user.phone || (await findUser(user.phone)) !== userId) {
        throw new PhoneCallPinError('failed-precondition', 'no_phone')
    }
    const pin = await createPhoneCallPin(userId, { db, now })
    return { active: true, locked: false, pin, dialString: `${ASSISTANT_PHONE_NUMBER}${DIAL_PAUSE}${pin}` }
}

module.exports = {
    MAX_FAILED_ATTEMPTS,
    PhoneCallPinError,
    createPhoneCallPin,
    getPhoneCallPinStatus,
    isPhoneCallPinSet,
    managePhoneCallPin,
    removePhoneCallPin,
    verifyPhoneCallPin,
}
