'use strict'

const admin = require('firebase-admin')
const crypto = require('crypto')
const { CODE_LENGTH } = require('./phoneCallCode')
const { ASSISTANT_PHONE_NUMBER } = require('./assistantPhoneNumber')

// Proves who is on an ordinary phone call (AT-3415; NV-35). German carriers send no STIR/SHAKEN verdict, so the
// app shows everybody the assistant's number together with a PIN of their own, behind a pause. Saved like that in
// the phone contact, the phone sends the PIN as tones by itself. Unlike the one-time code of the watch app
// (phoneCallCode.js) it stays valid, so wrong attempts are counted and lock it. It is valid only on a call from
// the account's own number.
//
// The app shows the PIN at any time, so it is stored readable, in a collection that only the Admin SDK reaches.

const COLLECTION = 'phoneCallPins'
const MAX_FAILED_ATTEMPTS = 5

class PhoneCallPinError extends Error {
    constructor(code, message) {
        super(message)
        this.code = code
    }
}

const isLocked = data => (data.failedAttempts || 0) >= MAX_FAILED_ATTEMPTS

const createPin = now => ({
    pin: String(crypto.randomInt(10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0'),
    createdAt: now,
    failedAttempts: 0,
})

/** Also true for a locked PIN: the phone sends the tones anyway, and the assistant should not hear them. */
async function isPhoneCallPinSet(userId, { db = admin.firestore() } = {}) {
    return (await db.doc(`${COLLECTION}/${userId}`).get()).exists
}

async function verifyPhoneCallPin(userId, digits, { db = admin.firestore() } = {}) {
    const entered = String(digits || '')
    // Lost tones are not a guess and must not lock the account holder out.
    if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(entered)) return false

    const ref = db.doc(`${COLLECTION}/${userId}`)
    return db.runTransaction(async transaction => {
        const doc = await transaction.get(ref)
        if (!doc.exists || isLocked(doc.data())) return false
        const { pin, failedAttempts: failedBefore = 0 } = doc.data()
        const verified = crypto.timingSafeEqual(Buffer.from(entered), Buffer.from(pin))
        const failedAttempts = verified ? 0 : failedBefore + 1
        if (failedAttempts !== failedBefore) transaction.set(ref, { failedAttempts }, { merge: true })
        return verified
    })
}

/**
 * The number this person dials, with the PIN, which is created the first time. `renew` replaces the PIN, also a
 * locked one. `userId` is the signed-in user, never a value from the request.
 */
async function getPhoneCallNumber(
    { userId, action = 'get' },
    { db = admin.firestore(), now = Date.now(), findUserByPhone } = {}
) {
    if (!['get', 'renew'].includes(action)) throw new PhoneCallPinError('invalid-argument', 'Unknown action')

    // The call is matched to the account by its number, which only one account may have.
    const user = (await db.doc(`users/${userId}`).get()).data() || {}
    const findUser = findUserByPhone || require('./whatsAppIncomingHandler').findUserByPhone
    if (!user.phone || (await findUser(user.phone)) !== userId) {
        return { status: 'no_phone', phoneNumber: ASSISTANT_PHONE_NUMBER, pin: null }
    }

    const ref = db.doc(`${COLLECTION}/${userId}`)
    const data = await db.runTransaction(async transaction => {
        const doc = await transaction.get(ref)
        if (doc.exists && action === 'get') return doc.data()
        const created = createPin(now)
        transaction.set(ref, created)
        return created
    })
    const locked = isLocked(data)
    return {
        status: locked ? 'locked' : 'active',
        phoneNumber: ASSISTANT_PHONE_NUMBER,
        pin: locked ? null : data.pin,
    }
}

module.exports = { MAX_FAILED_ATTEMPTS, PhoneCallPinError, getPhoneCallNumber, isPhoneCallPinSet, verifyPhoneCallPin }
