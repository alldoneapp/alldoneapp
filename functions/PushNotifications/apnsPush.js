'use strict'

const http2 = require('http2')

const { getEnvFunctions } = require('../envFunctionsHelper')
const { createProviderToken } = require('../IosWidget/widgetPush')
const { deleteIosPushToken, getIosPushTokens } = require('./iosPushTokens')

// Visible notifications for the iOS app, straight to Apple (PT-5882). It uses the APNs key of the widget
// (IosWidget/widgetPush.js): a team key works for every topic, so Firebase needs no copy of it.
const TOPIC = 'app.alldone.ios'
const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' }
// Apple refuses provider tokens older than an hour, and ones that are renewed too often.
const PROVIDER_TOKEN_TTL_MS = 40 * 60 * 1000
const REQUEST_TIMEOUT_MS = 10 * 1000
// A phone that was off for longer than this does not need the notification any more.
const DELIVERY_WINDOW_SECONDS = 24 * 60 * 60

let providerToken = null
let missingKeyReported = false

function getCredentials() {
    const { APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_PRIVATE_KEY: key } = getEnvFunctions()
    return keyId && teamId && key ? { keyId, teamId, privateKey: key.replace(/\\n/g, '\n') } : null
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

const buildPayload = ({ title, subtitle, body, link, threadId }) => ({
    aps: {
        alert: { title, ...(subtitle ? { subtitle } : {}), body },
        sound: 'default',
        ...(threadId ? { 'thread-id': threadId } : {}),
    },
    link,
})

/** @returns {Promise<{ status: number, reason: string }>} Apple's answer */
function sendToApns({ token, sandbox }, payload, credentials, now = Date.now()) {
    return new Promise((resolve, reject) => {
        const session = http2.connect(sandbox ? HOSTS.sandbox : HOSTS.production)
        const finish = (settle, value) => {
            session.close()
            settle(value)
        }
        session.on('error', error => finish(reject, error))
        const request = session.request({
            ':method': 'POST',
            ':path': `/3/device/${token}`,
            authorization: `bearer ${getProviderToken(credentials, now)}`,
            'apns-push-type': 'alert',
            'apns-topic': TOPIC,
            'apns-priority': '10',
            'apns-expiration': String(Math.floor(now / 1000) + DELIVERY_WINDOW_SECONDS),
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
        request.end(JSON.stringify(payload))
    })
}

// The app was removed, or the token belongs to the other APNs environment.
const isDeadToken = ({ status, reason }) => status === 410 || reason === 'BadDeviceToken'

/** Shows `message` on every iPhone and iPad of the user. Never throws. */
async function sendIosPush(db, userId, message, deps = {}) {
    try {
        const tokens = await getIosPushTokens(db, userId)
        if (!tokens.length) return
        const credentials = (deps.getCredentials || getCredentials)()
        if (!credentials) {
            if (!missingKeyReported) console.warn('iosPush: the APNS_* secrets are not set, nothing was sent')
            missingKeyReported = true
            return
        }
        const payload = buildPayload(message)
        await Promise.all(
            tokens.map(async ({ token, sandbox }) => {
                try {
                    const answer = await (deps.send || sendToApns)({ token, sandbox }, payload, credentials)
                    if (isDeadToken(answer)) await deleteIosPushToken(db, token)
                    else if (answer.status !== 200) console.warn('iosPush: refused by Apple', answer)
                } catch (error) {
                    console.warn('iosPush: failed', { error: error.message })
                }
            })
        )
    } catch (error) {
        console.warn('iosPush: failed', { error: error.message })
    }
}

module.exports = { buildPayload, sendIosPush }
