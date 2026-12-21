/**
 * Scribe v2 Realtime dictation (2026-12-21): the token callable never hands out the account key,
 * sessions are consumed once by their owner and billed by server-measured time, and every
 * malformed live payload is ignored rather than trusted.
 */

jest.mock('firebase-admin', () => ({
    firestore: Object.assign(jest.fn(), {
        Timestamp: { fromMillis: ms => ({ toMillis: () => ms, ms }) },
    }),
}))

jest.mock('firebase-functions/v2/https', () => ({
    HttpsError: class HttpsError extends Error {
        constructor(code, message) {
            super(message)
            this.code = code
        }
    },
}))

const {
    createScribeRealtimeSession,
    consumeScribeSession,
    mintScribeRealtimeToken,
    parseLiveTranscription,
    normalizeDictationProvider,
    resolveScribeLanguage,
    limitScribeKeyterms,
    SCRIBE_MAX_SESSION_SECONDS,
    SCRIBE_SESSION_MAX_AGE_MS,
    SCRIBE_TOKEN_URL,
    SCRIBE_MODEL_ID,
    SCRIBE_GOLD_PER_SECOND,
} = require('./scribeRealtime')

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0)

function okFetch(body = { token: 'sutkn_1' }) {
    return jest.fn(async () => ({ ok: true, status: 200, json: async () => body }))
}

function makeDb({ user = { gold: 10, language: 'de' }, userExists = true } = {}) {
    const sessions = []
    const db = {
        doc: jest.fn(() => ({ get: async () => ({ exists: userExists, data: () => user }) })),
        collection: jest.fn(() => ({
            doc: jest.fn(() => ({
                id: 'session-1',
                set: jest.fn(async data => sessions.push(data)),
            })),
        })),
    }
    return { db, sessions }
}

const vocabulary = { getUserVocabularyTerms: async () => ({ terms: ['Somova'] }) }

describe('settings values', () => {
    test('only scribe switches the engine; everything else is Deepgram', () => {
        expect(normalizeDictationProvider('scribe')).toBe('scribe')
        expect(normalizeDictationProvider('deepgram')).toBe('deepgram')
        expect(normalizeDictationProvider(undefined)).toBe('deepgram')
        expect(normalizeDictationProvider('other')).toBe('deepgram')
    })

    test('Scribe is priced above Deepgram dictation', () => {
        expect(SCRIBE_GOLD_PER_SECOND).toBeGreaterThan(0.02)
        expect(SCRIBE_MODEL_ID).toBe('scribe_v2_realtime')
    })

    test('language follows the app language, else Scribe detects it', () => {
        expect(resolveScribeLanguage('de')).toBe('de')
        expect(resolveScribeLanguage('es-ES')).toBe('es')
        expect(resolveScribeLanguage('fr')).toBe('')
        expect(resolveScribeLanguage(null)).toBe('')
    })

    test('keyterms stay inside the realtime limits', () => {
        const many = Array.from({ length: 150 }, (_, i) => `Term${i}`)
        expect(limitScribeKeyterms(many)).toHaveLength(100)
        const long = Array.from({ length: 40 }, (_, i) => `${'x'.repeat(40)}${i}`)
        expect(limitScribeKeyterms(long).join('').length).toBeLessThanOrEqual(1000)
        expect(limitScribeKeyterms(['', '  ', 5, 'Alldone'])).toEqual(['Alldone'])
    })
})

describe('mintScribeRealtimeToken', () => {
    test('posts with the account key header and a capped session', async () => {
        const fetchImpl = okFetch()
        await expect(mintScribeRealtimeToken('xi-key', { fetchImpl })).resolves.toBe('sutkn_1')
        const [url, options] = fetchImpl.mock.calls[0]
        expect(url).toBe(`${SCRIBE_TOKEN_URL}?max_session_duration_seconds=${SCRIBE_MAX_SESSION_SECONDS}`)
        expect(options).toEqual({ method: 'POST', headers: { 'xi-api-key': 'xi-key' } })
    })

    test('fails without a key or on a refused request', async () => {
        await expect(mintScribeRealtimeToken('', { fetchImpl: okFetch() })).rejects.toMatchObject({
            code: 'not-configured',
        })
        const refused = jest.fn(async () => ({ ok: false, status: 401 }))
        await expect(mintScribeRealtimeToken('k', { fetchImpl: refused })).rejects.toMatchObject({ status: 401 })
        await expect(mintScribeRealtimeToken('k', { fetchImpl: okFetch({}) })).rejects.toThrow('no token')
    })
})

describe('createScribeRealtimeSession', () => {
    test('returns a token and socket settings, never the account key, and records the session', async () => {
        const { db, sessions } = makeDb()
        const result = await createScribeRealtimeSession({
            auth: { uid: 'user-1' },
            deps: {
                db,
                fetchImpl: okFetch(),
                getEnvFunctions: () => ({ ELEVENLABS_API_KEY: 'secret-key' }),
                userVoiceVocabulary: vocabulary,
                now: NOW,
            },
        })
        expect(result).toEqual(
            expect.objectContaining({
                sessionId: 'session-1',
                token: 'sutkn_1',
                modelId: 'scribe_v2_realtime',
                languageCode: 'de',
                maxSessionSeconds: SCRIBE_MAX_SESSION_SECONDS,
            })
        )
        expect(result.keyterms).toEqual(expect.arrayContaining(['Alldone', 'Somova']))
        expect(JSON.stringify(result)).not.toContain('secret-key')
        expect(sessions).toEqual([
            expect.objectContaining({ userId: 'user-1', createdAt: expect.objectContaining({ ms: NOW }) }),
        ])
    })

    test('refuses unauthenticated callers and empty accounts before minting', async () => {
        const fetchImpl = okFetch()
        await expect(createScribeRealtimeSession({ auth: null, deps: { fetchImpl } })).rejects.toMatchObject({
            code: 'permission-denied',
        })
        const { db } = makeDb({ user: { gold: 0 } })
        await expect(
            createScribeRealtimeSession({ auth: { uid: 'u' }, deps: { db, fetchImpl, getEnvFunctions: () => ({}) } })
        ).rejects.toMatchObject({ code: 'resource-exhausted' })
        expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('a missing key surfaces as unavailable, so the client falls back to Deepgram', async () => {
        const { db } = makeDb()
        jest.spyOn(console, 'error').mockImplementation(() => {})
        await expect(
            createScribeRealtimeSession({
                auth: { uid: 'u' },
                deps: { db, fetchImpl: okFetch(), getEnvFunctions: () => ({}) },
            })
        ).rejects.toMatchObject({ code: 'unavailable' })
    })
})

describe('consumeScribeSession', () => {
    function sessionDb(data, exists = true) {
        const update = jest.fn()
        const db = {
            collection: () => ({ doc: id => ({ id }) }),
            runTransaction: async fn =>
                fn({
                    get: async () => ({ exists, data: () => data }),
                    update,
                }),
        }
        return { db, update }
    }

    test('bills the server-measured session time, rounded up, once', async () => {
        const { db, update } = sessionDb({ userId: 'u', createdAt: { toMillis: () => NOW - 12300 } })
        await expect(consumeScribeSession({ db, userId: 'u', sessionId: 's1', now: NOW })).resolves.toEqual({
            valid: true,
            billedSeconds: 13,
        })
        expect(update).toHaveBeenCalledWith({ id: 's1' }, expect.objectContaining({ billedSeconds: 13 }))
    })

    test('caps the billed time at the session limit', async () => {
        const { db } = sessionDb({ userId: 'u', createdAt: { toMillis: () => NOW - 600000 } })
        const result = await consumeScribeSession({ db, userId: 'u', sessionId: 's1', now: NOW })
        expect(result.billedSeconds).toBe(SCRIBE_MAX_SESSION_SECONDS)
    })

    test.each([
        ['someone else', { userId: 'other', createdAt: { toMillis: () => NOW } }, true, 'wrong-user'],
        ['used', { userId: 'u', createdAt: { toMillis: () => NOW }, consumedAt: {} }, true, 'already-consumed'],
        [
            'too old',
            { userId: 'u', createdAt: { toMillis: () => NOW - SCRIBE_SESSION_MAX_AGE_MS - 1 } },
            true,
            'expired',
        ],
        ['missing', {}, false, 'not-found'],
    ])('rejects a session that is %s', async (_, data, exists, reason) => {
        const { db, update } = sessionDb(data, exists)
        await expect(consumeScribeSession({ db, userId: 'u', sessionId: 's1', now: NOW })).resolves.toEqual({
            valid: false,
            reason,
        })
        expect(update).not.toHaveBeenCalled()
    })

    test('rejects a malformed id without touching Firestore', async () => {
        const db = { collection: jest.fn(), runTransaction: jest.fn() }
        await expect(consumeScribeSession({ db, userId: 'u', sessionId: '../x' })).resolves.toEqual({
            valid: false,
            reason: 'invalid-id',
        })
        expect(db.runTransaction).not.toHaveBeenCalled()
    })
})

describe('parseLiveTranscription', () => {
    test('accepts a scribe payload and bounds the text', () => {
        const parsed = parseLiveTranscription({
            provider: 'scribe',
            sessionId: 's1',
            text: `  ${'a'.repeat(30000)}  `,
            languageCode: 'de',
            keytermCount: 500,
        })
        expect(parsed.text).toHaveLength(20000)
        expect(parsed.keytermCount).toBe(100)
        expect(parsed.languageCode).toBe('de')
    })

    test('ignores anything else', () => {
        expect(parseLiveTranscription(null)).toBeNull()
        expect(parseLiveTranscription('text')).toBeNull()
        expect(parseLiveTranscription({ provider: 'deepgram', sessionId: 's' })).toBeNull()
        expect(parseLiveTranscription({ provider: 'scribe' })).toBeNull()
    })
})
