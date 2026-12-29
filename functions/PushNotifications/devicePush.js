'use strict'

const admin = require('firebase-admin')

const { removeUserFcmTokens } = require('../Users/usersFirestore')
const { divideArrayIntoSubgroups } = require('../Utils/HelperFunctionsCloud')
const { BatchWrapper } = require('../BatchWrapper/batchWrapper')
const { sendIosPush } = require('./apnsPush')

const MAX_TOKENS_PER_MESSAGE = 500

// Browsers and Android. The service worker (web/firebase-messaging-sw.js) shows `type` as the title.
async function sendWebPush(user, { title, subtitle, body, link }) {
    const tokens = Array.isArray(user.fcmToken) ? user.fcmToken : []
    if (!tokens.length) return
    const data = { type: title, body: [subtitle, body].filter(Boolean).join('\n'), link }
    const failedTokens = []
    await Promise.all(
        divideArrayIntoSubgroups(tokens, MAX_TOKENS_PER_MESSAGE).map(async group => {
            const { responses } = await admin.messaging().sendEachForMulticast({ data, tokens: group })
            responses.forEach((response, index) => {
                if (!response.success) failedTokens.push(group[index])
            })
        })
    )
    if (!failedTokens.length) return
    const batch = new BatchWrapper(admin.firestore())
    removeUserFcmTokens(user.uid, failedTokens, batch)
    await batch.commit()
}

/**
 * Shows a notification on every device of a user who has push notifications switched on.
 * @param {{ uid: string, pushNotificationsStatus?: boolean, fcmToken?: string[] }} user
 * @param {{ title: string, subtitle?: string, body: string, link: string, threadId?: string }} message
 */
async function sendDevicePush(user, message, db = admin.firestore()) {
    if (!user?.uid || !user.pushNotificationsStatus) return
    await Promise.all([
        sendWebPush(user, message).catch(error => console.warn('webPush: failed', { error: error.message })),
        sendIosPush(db, user.uid, message),
    ])
}

module.exports = { sendDevicePush }
