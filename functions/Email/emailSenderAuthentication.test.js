'use strict'

const {
    LEGACY_WORKER_GRACE_UNTIL_MS,
    evaluateSenderAuthentication: evaluate,
    isAlignedDomain,
    readFromHeaderAddress,
} = require('./emailSenderAuthentication')

const verdict = (dkim = [], spf = null) => ({ version: 1, dkim, spf })
const rsa = (domain, result = 'pass', keyBits = 2048) => ({ domain, algorithm: 'rsa-sha256', result, keyBits })
const ed25519 = (domain, result = 'pass') => ({ domain, algorithm: 'ed25519-sha256', result })

// Mail whose From header names the envelope sender, unless a test says otherwise.
const evaluateSenderAuthentication = (payload, options) =>
    evaluate({ headers: { from: `Sender <${payload.fromEmail}>` }, ...payload }, options)

describe('evaluateSenderAuthentication (NV-06)', () => {
    test('accepts a verified DKIM signature aligned with the envelope sender', () => {
        expect(
            evaluateSenderAuthentication({
                fromEmail: 'karsten@mail.example.com',
                senderAuthentication: verdict([rsa('attacker.test'), rsa('example.com')]),
            })
        ).toMatchObject({
            authenticated: true,
            method: 'dkim',
            domain: 'example.com',
            algorithm: 'rsa-sha256',
            keyBits: 2048,
        })
    })

    test('refuses a valid signature from an unrelated domain', () => {
        expect(
            evaluateSenderAuthentication({
                fromEmail: 'victim@example.com',
                senderAuthentication: verdict([rsa('attacker.test')]),
            })
        ).toMatchObject({ authenticated: false, reason: 'dkim_pass_not_aligned' })
    })

    test('refuses a failed, missing or temporarily unverifiable signature', () => {
        for (const result of ['fail', 'temperror', 'permerror']) {
            expect(
                evaluateSenderAuthentication({
                    fromEmail: 'victim@example.com',
                    senderAuthentication: verdict([rsa('example.com', result)]),
                }).authenticated
            ).toBe(false)
        }
        expect(
            evaluateSenderAuthentication({ fromEmail: 'victim@example.com', senderAuthentication: verdict() })
        ).toMatchObject({ authenticated: false, reason: 'no_dkim_signature' })
    })

    // AT-3205: after the NSA advisory of 2026-12-01 a 256-bit curve is no longer enough on its own.
    test('an aligned Ed25519 pass alone does not prove the sender', () => {
        const result = evaluateSenderAuthentication({
            fromEmail: 'victim@example.com',
            senderAuthentication: verdict([ed25519('example.com')]),
        })
        expect(result).toMatchObject({ authenticated: false, reason: 'dkim_algorithm_not_accepted' })
        expect(result.dkim).toEqual([
            { domain: 'example.com', algorithm: 'ed25519-sha256', result: 'pass', keyBits: null },
        ])
    })

    test('a dual-signed message is proven by its RSA signature', () => {
        expect(
            evaluateSenderAuthentication({
                fromEmail: 'karsten@example.com',
                senderAuthentication: verdict([ed25519('example.com'), rsa('example.com')]),
            })
        ).toMatchObject({ authenticated: true, algorithm: 'rsa-sha256' })
    })

    test('a pass that names no algorithm, or one other than rsa-sha256, proves nothing', () => {
        for (const algorithm of [undefined, '', 'rsa-sha1', 'ed25519-sha256']) {
            expect(
                evaluateSenderAuthentication({
                    fromEmail: 'victim@example.com',
                    senderAuthentication: verdict([{ domain: 'example.com', algorithm, result: 'pass' }]),
                }).authenticated
            ).toBe(false)
        }
    })

    test('reports the strongest aligned RSA key, and no size from a worker that does not send one', () => {
        expect(
            evaluateSenderAuthentication({
                fromEmail: 'karsten@example.com',
                senderAuthentication: verdict([rsa('example.com', 'pass', 1024), rsa('example.com', 'pass', 2048)]),
            }).keyBits
        ).toBe(2048)
        expect(
            evaluateSenderAuthentication({
                fromEmail: 'karsten@example.com',
                senderAuthentication: verdict([{ domain: 'example.com', algorithm: 'RSA-SHA256', result: 'pass' }]),
            })
        ).toMatchObject({ authenticated: true, keyBits: null })
    })

    test('accepts a forwarded SPF pass only for exactly the sender domain', () => {
        const pass = domain => verdict([], { result: 'pass', domain })
        expect(
            evaluateSenderAuthentication({ fromEmail: 'a@example.com', senderAuthentication: pass('example.com') })
                .authenticated
        ).toBe(true)
        expect(
            evaluateSenderAuthentication({ fromEmail: 'a@example.com', senderAuthentication: pass('mail.example.com') })
                .authenticated
        ).toBe(false)
        expect(
            evaluateSenderAuthentication({
                fromEmail: 'a@example.com',
                senderAuthentication: verdict([], { result: 'softfail', domain: 'example.com' }),
            }).authenticated
        ).toBe(false)
    })

    test('an unknown verdict version is not trusted', () => {
        expect(
            evaluateSenderAuthentication({
                fromEmail: 'a@example.com',
                senderAuthentication: { version: 2, dkim: [rsa('example.com')] },
            }).authenticated
        ).toBe(false)
    })

    test('a payload from the old worker is accepted only until the rollout deadline', () => {
        const payload = { fromEmail: 'a@example.com' }
        expect(evaluateSenderAuthentication(payload, { now: LEGACY_WORKER_GRACE_UNTIL_MS - 1 })).toMatchObject({
            authenticated: true,
            legacy: true,
        })
        expect(evaluateSenderAuthentication(payload, { now: LEGACY_WORKER_GRACE_UNTIL_MS })).toMatchObject({
            authenticated: false,
            reason: 'missing_verdict',
        })
    })

    test('alignment is relaxed but never crosses to an unrelated or bare domain', () => {
        expect(isAlignedDomain('example.com', 'example.com')).toBe(true)
        expect(isAlignedDomain('example.com', 'mail.example.com')).toBe(true)
        expect(isAlignedDomain('mail.example.com', 'example.com')).toBe(true)
        expect(isAlignedDomain('notexample.com', 'example.com')).toBe(false)
        expect(isAlignedDomain('bob.github.io', 'alice.github.io')).toBe(false)
        expect(isAlignedDomain('com', 'example.com')).toBe(false)
    })

    // Everybody with an address at a freemail provider gets a valid signature of its domain.
    test('refuses a domain proof when From names another address than the envelope sender', () => {
        const proofs = [verdict([rsa('example.com')]), verdict([], { result: 'pass', domain: 'example.com' })]
        for (const senderAuthentication of proofs) {
            const check = headers => evaluate({ fromEmail: 'victim@example.com', headers, senderAuthentication })
            expect(check({ from: 'Victim <Victim@Example.com>' }).authenticated).toBe(true)
            expect(check({ from: 'attacker@example.com' })).toEqual({
                authenticated: false,
                reason: 'from_header_mismatch',
            })
            for (const headers of [undefined, {}, { from: '' }, { from: 'victim@example.com, attacker@example.com' }]) {
                expect(check(headers)).toEqual({ authenticated: false, reason: 'from_header_unreadable' })
            }
        }
    })

    test.each([
        ['a@x.test', 'a@x.test'],
        ['<A@X.test>', 'a@x.test'],
        ['Wysk, Karsten <a@x.test>', 'a@x.test'],
        ['a@x.test <a@x.test>', 'a@x.test'],
        ['=?UTF-8?Q?J=C3=B6rg?= <a@x.test>', 'a@x.test'],
        // The display name and comments are free text and never name the sender.
        ['"victim@x.test" <a@x.test>', 'a@x.test'],
        ['"x \\" <victim@x.test>" <a@x.test>', 'a@x.test'],
        ['a@x.test (victim@x.test (nested))', 'a@x.test'],
        // Anything that could be read in two ways names nobody.
        ['victim@x.test <a@x.test>', ''],
        ['<victim@x.test> <a@x.test>', ''],
        ['victim@x.test " <a@x.test>', ''],
        ['victim@x.test ( <a@x.test>', ''],
        ['victim@x.test ) <a@x.test>', ''],
        ['Karsten', ''],
    ])('reads the From header %s', (from, expected) => {
        expect(readFromHeaderAddress({ from })).toBe(expected)
    })

    test('two From headers under differently cased names are two addresses', () => {
        expect(readFromHeaderAddress({ From: 'a@x.test', from: 'victim@x.test' })).toBe('')
    })
})
