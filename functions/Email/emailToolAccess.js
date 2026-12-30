'use strict'

// AT-3428: may this mail use every tool the assistant has, or only the small email tool set
// (getEmailSafeAllowedTools)?
//
// A valid DKIM signature proves who wrote a mail, not that it was written to Anna or that it is new:
// whoever received a mail from the user can deliver it to Anna unchanged and it still verifies.
// So all tools need a signature that also covers the date, the Message-ID (which stops a second
// delivery) and the header naming Anna, and the mail must be from the last day. Everything else
// keeps the small tool set: older mail, a blind copy, a provider that does not sign To (Microsoft 365),
// a sender proven by SPF, and a worker that does not report `signedHeaders` yet.

const { DEFAULT_ASSISTANT_EMAIL_ADDRESSES, normalizeEmailAddressList } = require('./emailChannelHelpers')
const { getProofSignatures } = require('./emailSenderAuthentication')

const MAX_MAIL_AGE_MS = 24 * 60 * 60 * 1000
const MAX_CLOCK_SKEW_MS = 15 * 60 * 1000

const LIMIT_NOT_ADDRESSED = 'not_addressed_to_anna'
const LIMIT_UNSIGNED_HEADERS = 'headers_not_signed'
const LIMIT_NO_DATE = 'no_date'
const LIMIT_TOO_OLD = 'too_old'

function evaluateEmailToolAccess(payload = {}, { now = Date.now(), assistantEmailAddresses = [] } = {}) {
    const limited = reason => ({ full: false, reason })
    const assistantEmails = normalizeEmailAddressList([
        ...DEFAULT_ASSISTANT_EMAIL_ADDRESSES,
        ...assistantEmailAddresses,
    ])
    const namesAnna = values => normalizeEmailAddressList(values || []).some(email => assistantEmails.includes(email))

    const addressHeaders = []
    if (namesAnna(payload.toEmails)) addressHeaders.push('to')
    if (namesAnna(payload.ccEmails)) addressHeaders.push('cc')
    if (addressHeaders.length === 0) return limited(LIMIT_NOT_ADDRESSED)

    const covered = getProofSignatures(payload).some(signature => {
        const signed = Array.isArray(signature.signedHeaders) ? signature.signedHeaders : []
        return (
            ['from', 'date', 'message-id'].every(name => signed.includes(name)) &&
            addressHeaders.some(name => signed.includes(name))
        )
    })
    if (!covered) return limited(LIMIT_UNSIGNED_HEADERS)

    const sentAt = Number(payload.sentAt)
    if (!(sentAt > 0)) return limited(LIMIT_NO_DATE)
    if (sentAt < now - MAX_MAIL_AGE_MS || sentAt > now + MAX_CLOCK_SKEW_MS) return limited(LIMIT_TOO_OLD)

    return { full: true, reason: 'signed_recent_and_addressed' }
}

// What Anna may tell a sender whose mail has only the small tool set.
function describeLimitedEmailAccess(reason) {
    if (reason === LIMIT_NOT_ADDRESSED) return 'Anna is not named in To or CC (blind copy)'
    if (reason === LIMIT_TOO_OLD || reason === LIMIT_NO_DATE) return 'the email is older than one day or has no date'
    if (reason === LIMIT_UNSIGNED_HEADERS) {
        return "the sender's email provider does not sign the recipient and date of the email"
    }
    return ''
}

module.exports = { MAX_MAIL_AGE_MS, describeLimitedEmailAccess, evaluateEmailToolAccess }
