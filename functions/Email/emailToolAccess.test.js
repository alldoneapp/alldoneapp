'use strict'

const { evaluateEmailToolAccess } = require('./emailToolAccess')

const NOW = Date.UTC(2026, 11, 30, 18)
const HOUR = 60 * 60 * 1000

function mail(overrides = {}, signature = {}) {
    return {
        fromEmail: 'owner@example.com',
        toEmails: ['anna@alldoneapp.com'],
        ccEmails: [],
        sentAt: NOW - HOUR,
        senderAuthentication: {
            version: 1,
            dkim: [
                {
                    domain: 'example.com',
                    algorithm: 'rsa-sha256',
                    result: 'pass',
                    signedHeaders: ['from', 'to', 'date', 'message-id', 'subject'],
                    ...signature,
                },
            ],
        },
        ...overrides,
    }
}
const access = payload => evaluateEmailToolAccess(payload, { now: NOW })

describe('evaluateEmailToolAccess', () => {
    test('gives all tools to a recent mail whose signature covers date, id and Anna as recipient', () => {
        expect(access(mail()).full).toBe(true)
    })

    test('counts Anna in CC when CC is signed', () => {
        const inCc = { toEmails: ['guest@example.org'], ccEmails: ['anna@alldoneapp.com'] }
        expect(access(mail(inCc))).toEqual({ full: false, reason: 'headers_not_signed' })
        expect(access(mail(inCc, { signedHeaders: ['from', 'to', 'cc', 'date', 'message-id'] })).full).toBe(true)
    })

    test('a mail written to somebody else and passed on to Anna keeps the small tool set', () => {
        expect(access(mail({ toEmails: ['guest@example.org'] }))).toEqual({
            full: false,
            reason: 'not_addressed_to_anna',
        })
    })

    test.each(['from', 'to', 'date', 'message-id'])('needs a signature over %s', name => {
        const signedHeaders = ['from', 'to', 'date', 'message-id'].filter(header => header !== name)
        expect(access(mail({}, { signedHeaders })).reason).toBe('headers_not_signed')
    })

    test('needs the proving signature itself, not just any signature', () => {
        expect(access(mail({}, { domain: 'attacker.test' })).full).toBe(false)
        expect(access(mail({}, { algorithm: 'ed25519-sha256' })).full).toBe(false)
        expect(access(mail({}, { result: 'fail' })).full).toBe(false)
        expect(access(mail({}, { signedHeaders: undefined })).full).toBe(false)
        expect(access(mail({ senderAuthentication: { version: 1, dkim: [], spf: { result: 'pass' } } })).full).toBe(
            false
        )
    })

    test('refuses mail that is old, dated in the future or undated', () => {
        expect(access(mail({ sentAt: NOW - 25 * HOUR })).reason).toBe('too_old')
        expect(access(mail({ sentAt: NOW + HOUR })).reason).toBe('too_old')
        expect(access(mail({ sentAt: null })).reason).toBe('no_date')
    })

    test('accepts a configured address of Anna', () => {
        const payload = mail({ toEmails: ['anna@custom.example'] })
        expect(evaluateEmailToolAccess(payload, { now: NOW }).full).toBe(false)
        expect(
            evaluateEmailToolAccess(payload, { now: NOW, assistantEmailAddresses: ['anna@custom.example'] }).full
        ).toBe(true)
    })
})
