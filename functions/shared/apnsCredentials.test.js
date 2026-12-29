'use strict'

const crypto = require('crypto')

jest.mock('../envFunctionsHelper', () => ({ getEnvFunctions: jest.fn() }))
const { getEnvFunctions } = require('../envFunctionsHelper')
const { createProviderToken } = require('../IosWidget/widgetPush')
const { getApnsCredentials } = require('./apnsCredentials')

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })
const secrets = key => ({ APNS_KEY_ID: 'KEY', APNS_TEAM_ID: 'TEAM', APNS_PRIVATE_KEY: key })

describe('APNs credentials', () => {
    it.each([
        ['with line breaks', pem],
        ['with Windows line breaks', pem.replace(/\n/g, '\r\n')],
        ['with escaped line breaks', pem.replace(/\n/g, '\\n')],
        ['with escaped Windows line breaks', pem.replace(/\n/g, '\\r\\n')],
        ['with line breaks escaped twice', pem.replace(/\n/g, '\\\\n')],
        ['with spaces for line breaks', pem.trim().replace(/\n/g, ' ')],
        ['on one line', pem.replace(/\n/g, '')],
        ['in quotes', `"${pem.trim()}"`],
        ['without its first and last line', pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')],
        ['as a base64 file', Buffer.from(pem).toString('base64')],
    ])('sign with a key %s', (_, key) => {
        getEnvFunctions.mockReturnValue(secrets(key))
        const token = createProviderToken(getApnsCredentials(), Date.now())
        const [header, claims, signature] = token.split('.')
        const verified = crypto.verify(
            'sha256',
            Buffer.from(`${header}.${claims}`),
            { key: publicKey, dsaEncoding: 'ieee-p1363' },
            Buffer.from(signature, 'base64url')
        )
        expect(verified).toBe(true)
    })

    it.each(['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY'])('are missing without %s', name => {
        getEnvFunctions.mockReturnValue({ ...secrets(pem), [name]: '' })
        expect(getApnsCredentials()).toBeNull()
    })
})
