'use strict'

const crypto = require('crypto')
const http2 = require('http2')
const admin = require('firebase-admin')

const { getEnvFunctions } = require('../envFunctionsHelper')

// WidgetKit push notifications (iOS 26+): no text, no sound, they only make the widget load again.
// https://developer.apple.com/documentation/widgetkit/updating-widgets-with-widgetkit-push-notifications
const TOPIC = 'app.alldone.ios.push-type.widgets'
const PAYLOAD = JSON.stringify({ aps: { 'content-changed': true } })
const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' }
// Apple refuses provider tokens older than an hour, and ones that are renewed too often.
const PROVIDER_TOKEN_TTL_MS = 40 * 60 * 1000
const REQUEST_TIMEOUT_MS = 10 * 1000

let providerToken = null

function getCredentials() {
    const { APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_PRIVATE_KEY: key } = getEnvFunctions()
    return keyId && teamId && key ? { keyId, teamId, privateKey: key.replace(/\\n/g, '\n') } : null
}

function createProviderToken({ keyId, teamId, privateKey }, now) {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
    const content = `${encode({ alg: 'ES256', kid: keyId })}.${encode({ iss: teamId, iat: Math.floor(now / 1000) })}`
    const signature = crypto.sign('sha256', Buffer.from(content), { key: privateKey, dsaEncoding: 'ieee-p1363' })
    return `${content}.${signature.toString('base64url')}`
}

function getProviderToken(credentials, now) {
    if (
        !providerToken ||
        providerToken.keyId !== credentials.keyId ||
        now - providerToken.createdAt > PROVIDER_TOKEN_TTL_MS
    ) {
        providerToken = { keyId: credentials.keyId, createdAt: now, value: createProviderToken(credentials, now) }
    }
    return providerToken.value
}

/** @returns {Promise<{ status: number, reason: string }>} Apple's answer */
function sendWidgetPush({ pushToken, sandbox }, credentials, now = Date.now()) {
    return new Promise((resolve, reject) => {
        const session = http2.connect(sandbox ? HOSTS.sandbox : HOSTS.production)
        const finish = (settle, value) => {
            session.close()
            settle(value)
        }
        session.on('error', error => finish(reject, error))
        const request = session.request({
            ':method': 'POST',
            ':path': `/3/device/${pushToken}`,
            authorization: `bearer ${getProviderToken(credentials, now)}`,
            'apns-push-type': 'widgets',
            'apns-topic': TOPIC,
        })
        let status = 0
        let body = ''
        request.setEncoding('utf8')
        request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error('APNs did not answer')))
        request.on('response', headers => (status = headers[':status']))
        request.on('data', chunk => (body += chunk))
        request.on('error', error => finish(reject, error))
        request.on('end', () => {
            let reason = ''
            try {
                reason = body ? JSON.parse(body).reason || '' : ''
            } catch (error) {
                // Only the status counts then.
            }
            finish(resolve, { status, reason })
        })
        request.end(PAYLOAD)
    })
}

const isDeadPushToken = ({ status, reason }) => status === 410 || reason === 'BadDeviceToken'

async function getWidgetTokens(db, userId) {
    const tokens = await db
        .collection('iosWidgetTokens')
        .where('userId', '==', userId)
        .where('revoked', '==', false)
        .get()
    return tokens.docs.filter(doc => doc.data().pushToken)
}

/** Makes the widgets on all devices of the user load again. Without an APNs key nothing happens. */
async function refreshIosWidgets(userId, deps = {}) {
    const credentials = (deps.getCredentials || getCredentials)()
    if (!userId || !credentials) return
    const db = deps.db || admin.firestore()
    await pushTo(db, await getWidgetTokens(db, userId), credentials, deps)
}

async function pushTo(db, tokens, credentials, deps) {
    await Promise.all(
        tokens.map(async doc => {
            try {
                const { pushToken, pushSandbox } = doc.data()
                const answer = await (deps.send || sendWidgetPush)(
                    { pushToken, sandbox: pushSandbox === true },
                    credentials
                )
                if (isDeadPushToken(answer)) {
                    await db.doc(`iosWidgetTokens/${doc.id}`).set({ pushToken: null }, { merge: true })
                } else if (answer.status !== 200) {
                    console.warn('iosWidgetPush: refused', answer)
                }
            } catch (error) {
                console.warn('iosWidgetPush: failed', { error: error.message })
            }
        })
    )
}

/** A new message from the assistant in somebody's own assistant chat, whoever or whatever it answered. */
async function refreshWidgetsOnAssistantMessage(before, after, deps = {}) {
    const userId = after?.annaOwnerId
    const latest = after?.commentsData
    if (!userId || !latest?.lastCommentOwnerId || latest.lastCommentOwnerId === userId) return
    const previous = before?.commentsData
    if (previous?.amount === latest.amount && previous?.lastComment === latest.lastComment) return
    try {
        await refreshIosWidgets(userId, deps)
    } catch (error) {
        console.warn('iosWidgetPush: failed', { error: error.message })
    }
}

/** Whether this device was not yet told about this number; remembers it. */
function claimUnreadMessages(db, tokenId, unreadMessages) {
    const ref = db.doc(`iosWidgetTokens/${tokenId}`)
    return db.runTransaction(async transaction => {
        const doc = await transaction.get(ref)
        if (!doc.exists || doc.data().pushedUnreadMessages === unreadMessages) return false
        transaction.set(ref, { pushedUnreadMessages: unreadMessages }, { merge: true })
        return true
    })
}

/**
 * A `chatNotifications` document came or went: the red number in the widgets changes. Reading a chat deletes many
 * at once and starts this once for each, so only the first one that sees the new number pushes.
 */
async function refreshWidgetsOnUnreadChange(userId, before, after, deps = {}) {
    if ((before?.followed === true) === (after?.followed === true)) return
    try {
        const credentials = (deps.getCredentials || getCredentials)()
        if (!credentials) return
        const db = deps.db || admin.firestore()
        const tokens = await getWidgetTokens(db, userId)
        if (!tokens.length) return
        const { countUnreadMessages } = require('./unreadMessages')
        const user = await db.doc(`users/${userId}`).get()
        const unreadMessages = await countUnreadMessages(db, userId, user.data())
        const claims = await Promise.all(tokens.map(({ id }) => claimUnreadMessages(db, id, unreadMessages)))
        await pushTo(
            db,
            tokens.filter((token, index) => claims[index]),
            credentials,
            deps
        )
    } catch (error) {
        console.warn('iosWidgetPush: failed', { error: error.message })
    }
}

module.exports = {
    createProviderToken,
    refreshIosWidgets,
    refreshWidgetsOnAssistantMessage,
    refreshWidgetsOnUnreadChange,
}
