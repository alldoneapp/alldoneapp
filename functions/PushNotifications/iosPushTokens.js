'use strict'

const crypto = require('crypto')
const { HttpsError } = require('firebase-functions/v2/https')

// Apple's device tokens of the iOS app (PT-5882). Server only: no Firestore rule opens this collection. The
// document id is the token itself (hashed), so a phone always belongs to the one account that registered last.
const COLLECTION = 'iosPushTokens'
const TOKEN = /^[0-9a-f]{64,200}$/
const MAX_DEVICES = 20

const tokenRef = (db, token) => db.collection(COLLECTION).doc(crypto.createHash('sha256').update(token).digest('hex'))

function requireToken(request) {
    if (!request?.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in required')
    const token = String(request.data?.token || '').toLowerCase()
    if (!TOKEN.test(token)) throw new HttpsError('invalid-argument', 'A device token is required')
    return token
}

async function registerIosPushToken(db, request, now = Date.now()) {
    const token = requireToken(request)
    await tokenRef(db, token).set({
        userId: request.auth.uid,
        token,
        sandbox: request.data.sandbox === true,
        updatedAt: now,
    })
    return { success: true }
}

async function unregisterIosPushToken(db, request) {
    const ref = tokenRef(db, requireToken(request))
    const doc = await ref.get()
    if (doc.exists && doc.data().userId === request.auth.uid) await ref.delete()
    return { success: true }
}

async function getIosPushTokens(db, userId) {
    const snapshot = await db.collection(COLLECTION).where('userId', '==', userId).limit(MAX_DEVICES).get()
    return snapshot.docs.map(doc => doc.data())
}

const deleteIosPushToken = (db, token) => tokenRef(db, token).delete()

async function deleteIosPushTokensOfUser(db, userId) {
    const snapshot = await db.collection(COLLECTION).where('userId', '==', userId).get()
    await Promise.all(snapshot.docs.map(doc => doc.ref.delete()))
}

module.exports = {
    registerIosPushToken,
    unregisterIosPushToken,
    getIosPushTokens,
    deleteIosPushToken,
    deleteIosPushTokensOfUser,
}
