'use strict'

/**
 * ElevenLabs Scribe v3 Live as an optional dictation engine (2026-12-21).
 *
 * The default engine is Deepgram Nova-3 on the finished recording (`Notes/deepgramTranscribe.js`).
 * With Scribe selected (Settings → Customizations → "Dictation transcription",
 * `users/{uid}.dictationTranscriptionProvider === 'scribe'`) the browser streams the microphone to
 * ElevenLabs while the user speaks, so the transcript is ready when they stop and only the LLM
 * cleanup is left. The browser never sees the account key:
 *
 *   1. `processRambleSecondGen({ scribeSession: true })` mints a single-use ElevenLabs token (15 minutes, one
 *      connection, session capped at SCRIBE_MAX_SESSION_SECONDS) and records a session document
 *      `scribeSessions/{sessionId}` with its start time. Only the Admin SDK reads that collection.
 *   2. The browser streams 16 kHz PCM to the realtime WebSocket with that token.
 *   3. `processRamble` receives the live transcript plus the sessionId, consumes the session once
 *      (`consumeScribeSession`) and bills the session's wall-clock time at the Scribe rate. Wall
 *      clock is an upper bound of the audio ElevenLabs billed (it bills per second of the open
 *      session), and it is measured on the server, so the client cannot report a shorter take.
 *
 * Any failure on the live path (no key, token refused, socket error, empty live text) falls back
 * to Deepgram on the uploaded recording, which is still sent with every dictation.
 */

const admin = require('firebase-admin')

const SCRIBE_PROVIDER = 'scribe'
const DEEPGRAM_PROVIDER = 'deepgram'
const DICTATION_TRANSCRIPTION_PROVIDERS = [DEEPGRAM_PROVIDER, SCRIBE_PROVIDER]

// Scribe v3 Live since 2026-12-22 (was `scribe_v2_realtime` on 2026-12-21): same price, same token
// endpoint and socket protocol, ElevenLabs reports fewer errors. Checked live against the API with a
// German clip, keyterms and `commit_strategy=vad`. `turn_prediction` is new in v3 but closed the
// socket abnormally (1006) in that test, so the client keeps `vad`. The model id comes from this
// constant through the session callable, so changing it here switches every client.
const SCRIBE_MODEL_ID = 'scribe_v3_live'
const SCRIBE_TOKEN_URL = 'https://api.elevenlabs.io/v1/single-use-token/realtime_scribe'
const SCRIBE_REALTIME_WS_URL = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime'

// Gold per second of an open Scribe session. Deepgram dictation is 0.02 (1.2 Gold/min); Scribe is
// priced higher on purpose (Karsten, 2026-12-21: "kostet halt mehr Gold"), 1.8 Gold/min. Its list
// price is about the same as Deepgram's ($0.22/h + $0.05/h keyterms), so this is a premium, not cost.
const SCRIBE_GOLD_PER_SECOND = 0.03

// The client caps a take at 300 s; the session also covers connecting and the final commit.
const SCRIBE_MAX_SESSION_SECONDS = 330
// ElevenLabs tokens live 15 minutes; a session older than that cannot have produced a transcript.
const SCRIBE_SESSION_MAX_AGE_MS = 15 * 60 * 1000
const SCRIBE_SESSIONS_COLLECTION = 'scribeSessions'

// Realtime keyterm limits: 100 terms, 1000 characters in all.
const SCRIBE_MAX_KEYTERMS = 100
const SCRIBE_MAX_KEYTERM_CHARS = 1000

// A live transcript is user-supplied text; bound what the cleanup is asked to read.
const MAX_LIVE_TRANSCRIPT_CHARS = 20000

const SCRIBE_LANGUAGES = new Set(['en', 'de', 'es'])

function normalizeDictationProvider(value) {
    return value === SCRIBE_PROVIDER ? SCRIBE_PROVIDER : DEEPGRAM_PROVIDER
}

/** ISO-639-1 language for Scribe from the app language, or '' to let Scribe detect it. */
function resolveScribeLanguage(appLanguage) {
    if (typeof appLanguage !== 'string') return ''
    const base = appLanguage.trim().toLowerCase().split(/[-_]/)[0]
    return SCRIBE_LANGUAGES.has(base) ? base : ''
}

/** Trims the shared dictation vocabulary to what a realtime session accepts. */
function limitScribeKeyterms(terms) {
    const result = []
    let chars = 0
    for (const term of Array.isArray(terms) ? terms : []) {
        if (typeof term !== 'string') continue
        const trimmed = term.trim()
        if (!trimmed || trimmed.length > 50) continue
        if (result.length >= SCRIBE_MAX_KEYTERMS || chars + trimmed.length > SCRIBE_MAX_KEYTERM_CHARS) break
        result.push(trimmed)
        chars += trimmed.length
    }
    return result
}

async function mintScribeRealtimeToken(apiKey, { fetchImpl = globalThis.fetch } = {}) {
    if (!apiKey) {
        const error = new Error('ElevenLabs API key is not configured')
        error.code = 'not-configured'
        throw error
    }
    const url = `${SCRIBE_TOKEN_URL}?max_session_duration_seconds=${SCRIBE_MAX_SESSION_SECONDS}`
    const response = await fetchImpl(url, { method: 'POST', headers: { 'xi-api-key': apiKey } })
    if (!response.ok) {
        const error = new Error(`ElevenLabs token request failed with ${response.status}`)
        error.status = response.status
        throw error
    }
    const body = await response.json()
    if (!body || typeof body.token !== 'string' || !body.token) {
        throw new Error('ElevenLabs token response had no token')
    }
    return body.token
}

/**
 * Validates and consumes a session for one dictation. Returns `{ valid: true, billedSeconds }` or
 * `{ valid: false, reason }`. A session can be consumed once, only by its owner, and only while its
 * token could still have been used.
 */
async function consumeScribeSession({ db, userId, sessionId, now = Date.now() }) {
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(sessionId)) {
        return { valid: false, reason: 'invalid-id' }
    }
    const ref = db.collection(SCRIBE_SESSIONS_COLLECTION).doc(sessionId)
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        if (!snapshot.exists) return { valid: false, reason: 'not-found' }
        const data = snapshot.data() || {}
        if (data.userId !== userId) return { valid: false, reason: 'wrong-user' }
        if (data.consumedAt) return { valid: false, reason: 'already-consumed' }
        const startedAtMs = typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : NaN
        if (!Number.isFinite(startedAtMs) || now - startedAtMs > SCRIBE_SESSION_MAX_AGE_MS) {
            return { valid: false, reason: 'expired' }
        }
        const elapsedSeconds = Math.max(1, Math.ceil((now - startedAtMs) / 1000))
        const billedSeconds = Math.min(elapsedSeconds, SCRIBE_MAX_SESSION_SECONDS)
        transaction.update(ref, {
            consumedAt: admin.firestore.Timestamp.fromMillis(now),
            billedSeconds,
        })
        return { valid: true, billedSeconds }
    })
}

/**
 * Handler of `processRambleSecondGen({ scribeSession: true })` (2026-12-22; it was a callable of its
 * own the day before). Served by the dictation function so the instance the recording start warms up
 * also answers this, and no second cold function sits in front of the live session.
 * Returns what the browser needs to open the socket.
 */
async function createScribeRealtimeSession({ auth, deps = {} }) {
    const { HttpsError } = require('firebase-functions/v2/https')
    if (!auth?.uid) throw new HttpsError('permission-denied', 'Authentication required')

    const db = deps.db || admin.firestore()
    const userDoc = await db.doc(`users/${auth.uid}`).get()
    if (!userDoc.exists) throw new HttpsError('permission-denied', 'User not found')
    const userData = userDoc.data() || {}
    // Same pre-check as processRamble: an empty account opens no paid session.
    if (typeof userData.gold === 'number' && userData.gold <= 0) {
        throw new HttpsError('resource-exhausted', 'Insufficient Gold to process dictation.')
    }

    const getEnv = deps.getEnvFunctions || require('../envFunctionsHelper').getEnvFunctions
    let token
    try {
        token = await mintScribeRealtimeToken(getEnv()?.ELEVENLABS_API_KEY, { fetchImpl: deps.fetchImpl })
    } catch (error) {
        console.error('[scribeRealtime] Token request failed:', error?.status || error?.code || error?.message)
        throw new HttpsError('unavailable', 'Live transcription is not available right now.')
    }

    let keyterms = []
    try {
        const { getTranscriptionKeyterms, PRODUCT_KEYTERMS } = require('../shared/transcriptionVocabulary')
        const { getUserVocabularyTerms } = deps.userVoiceVocabulary || require('../shared/userVoiceVocabulary')
        const vocabulary = await getUserVocabularyTerms({
            db,
            userId: auth.uid,
            userData,
            excludeTerms: PRODUCT_KEYTERMS,
        })
        keyterms = limitScribeKeyterms(getTranscriptionKeyterms(vocabulary?.terms || []))
    } catch (error) {
        console.error('[scribeRealtime] Vocabulary unavailable:', error?.message || error)
    }

    const sessionRef = db.collection(SCRIBE_SESSIONS_COLLECTION).doc()
    const now = typeof deps.now === 'number' ? deps.now : Date.now()
    await sessionRef.set({
        userId: auth.uid,
        createdAt: admin.firestore.Timestamp.fromMillis(now),
        expiresAt: admin.firestore.Timestamp.fromMillis(now + SCRIBE_SESSION_MAX_AGE_MS),
        modelId: SCRIBE_MODEL_ID,
    })

    return {
        sessionId: sessionRef.id,
        token,
        wsUrl: SCRIBE_REALTIME_WS_URL,
        modelId: SCRIBE_MODEL_ID,
        languageCode: resolveScribeLanguage(userData.language),
        keyterms,
        maxSessionSeconds: SCRIBE_MAX_SESSION_SECONDS,
    }
}

/** Normalizes the `liveTranscription` field of a processRamble request, or returns null. */
function parseLiveTranscription(value) {
    if (!value || typeof value !== 'object') return null
    if (value.provider !== SCRIBE_PROVIDER) return null
    if (typeof value.sessionId !== 'string' || !value.sessionId) return null
    const text = typeof value.text === 'string' ? value.text.trim().slice(0, MAX_LIVE_TRANSCRIPT_CHARS) : ''
    // Metadata only (logged and kept with samples), never used for billing or access.
    const languageCode = typeof value.languageCode === 'string' ? value.languageCode.slice(0, 8) : ''
    const keytermCount = Number.isFinite(value.keytermCount) ? Math.max(0, Math.min(100, value.keytermCount)) : 0
    return { provider: SCRIBE_PROVIDER, sessionId: value.sessionId, text, languageCode, keytermCount }
}

/** Daily sweep of session documents older than a token can live. */
async function cleanupExpiredScribeSessions({ deps = {} } = {}) {
    const db = deps.db || admin.firestore()
    const now = typeof deps.now === 'number' ? deps.now : Date.now()
    let deleted = 0
    for (;;) {
        const snapshot = await db
            .collection(SCRIBE_SESSIONS_COLLECTION)
            .where('expiresAt', '<=', admin.firestore.Timestamp.fromMillis(now - 24 * 60 * 60 * 1000))
            .limit(400)
            .get()
        if (snapshot.empty) break
        const batch = db.batch()
        snapshot.docs.forEach(doc => batch.delete(doc.ref))
        await batch.commit()
        deleted += snapshot.size
        if (snapshot.size < 400) break
    }
    return { deleted }
}

module.exports = {
    createScribeRealtimeSession,
    consumeScribeSession,
    mintScribeRealtimeToken,
    parseLiveTranscription,
    normalizeDictationProvider,
    resolveScribeLanguage,
    limitScribeKeyterms,
    cleanupExpiredScribeSessions,
    SCRIBE_PROVIDER,
    DEEPGRAM_PROVIDER,
    DICTATION_TRANSCRIPTION_PROVIDERS,
    SCRIBE_MODEL_ID,
    SCRIBE_GOLD_PER_SECOND,
    SCRIBE_MAX_SESSION_SECONDS,
    SCRIBE_SESSION_MAX_AGE_MS,
    SCRIBE_SESSIONS_COLLECTION,
    SCRIBE_TOKEN_URL,
    SCRIBE_REALTIME_WS_URL,
    MAX_LIVE_TRANSCRIPT_CHARS,
}
