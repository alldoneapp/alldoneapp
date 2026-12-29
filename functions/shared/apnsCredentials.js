'use strict'

const { getEnvFunctions } = require('../envFunctionsHelper')

// The key for Apple's push service, for the widget (IosWidget/widgetPush.js) and the app
// (PushNotifications/apnsPush.js). Apple's .p8 file has several lines, and the secret is one line of JSON: line
// breaks arrive escaped (once or twice), as spaces or not at all. OpenSSL refuses all of these except the first
// with "DECODER routines::unsupported", so the key is put together again from its content.
function toPem(value) {
    let text = String(value).replace(/\\+r/g, '').replace(/\\+n/g, '\n')
    if (!text.includes('-----')) {
        // The whole file as base64.
        const decoded = Buffer.from(text, 'base64').toString('utf8')
        if (decoded.includes('-----BEGIN')) text = decoded
    }
    const content = text.replace(/-----[^-]*-----/g, '').replace(/[^A-Za-z0-9+/=]/g, '')
    return ['-----BEGIN PRIVATE KEY-----', ...(content.match(/.{1,64}/g) || []), '-----END PRIVATE KEY-----', ''].join(
        '\n'
    )
}

/** @returns {{ keyId: string, teamId: string, privateKey: string } | null} null when a secret is missing */
function getApnsCredentials() {
    const { APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_PRIVATE_KEY: key } = getEnvFunctions()
    return keyId && teamId && key ? { keyId: keyId.trim(), teamId: teamId.trim(), privateKey: toPem(key) } : null
}

module.exports = { getApnsCredentials }
