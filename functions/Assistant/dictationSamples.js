'use strict'

/**
 * Keeps dictation recordings and what came out of them, so transcription models and settings can be
 * compared later on the same real audio (2026-12-21).
 *
 * Deliberately narrow, because dictation audio is the user's own voice and content:
 *   - Only the accounts in DICTATION_SAMPLE_USER_IDS are recorded. Everyone else's dictation is
 *     neither stored nor logged, as before. Widening this list is a privacy change (it needs consent
 *     and a privacy-policy note), not a config tweak.
 *   - Samples expire after DICTATION_SAMPLE_RETENTION_DAYS; `cleanupExpiredDictationSamples` runs
 *     daily and removes both the audio files and the documents.
 *   - Audio lives in the default bucket under `dictationSamples/{uid}/`, a folder storage.rules does
 *     not match, so no browser can read it. The documents live in the top-level `dictationSamples`
 *     collection, which firestore.rules does not match either. Only the Admin SDK reaches both.
 *
 * Saving never affects the dictation: every failure is caught and logged without content, and the
 * caller bounds the wait.
 */

const admin = require('firebase-admin')

// Karsten Wysk only (decision 2026-12-21).
const DICTATION_SAMPLE_USER_IDS = new Set(['lejVqrT6FBcMRRCxnBbBhQwPgSg1'])

const DICTATION_SAMPLE_RETENTION_DAYS = 30
const DICTATION_SAMPLE_RETENTION_MS = DICTATION_SAMPLE_RETENTION_DAYS * 24 * 60 * 60 * 1000

const DICTATION_SAMPLES_COLLECTION = 'dictationSamples'
const DICTATION_SAMPLES_STORAGE_PREFIX = 'dictationSamples'

// The rambler response must not wait long for bookkeeping. A 5-minute take is ~1.2 MB at 32 kbps.
const DICTATION_SAMPLE_SAVE_TIMEOUT_MS = 8000

const CLEANUP_BATCH_SIZE = 200

function shouldKeepDictationSample(userId) {
    return typeof userId === 'string' && DICTATION_SAMPLE_USER_IDS.has(userId)
}

function audioExtensionForMimeType(mimeType) {
    const type = typeof mimeType === 'string' ? mimeType.toLowerCase() : ''
    if (type.includes('webm')) return 'webm'
    if (type.includes('mp4') || type.includes('m4a') || type.includes('aac')) return 'm4a'
    if (type.includes('ogg')) return 'ogg'
    if (type.includes('wav')) return 'wav'
    if (type.includes('mpeg') || type.includes('mp3')) return 'mp3'
    return 'bin'
}

function contentTypeForMimeType(mimeType) {
    const type = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : ''
    return /^audio\/[a-z0-9.+-]+$/.test(type) ? type : 'application/octet-stream'
}

/**
 * The document stored for one dictation. Pure, so the shape is pinned by tests. Everything a later
 * comparison needs: which model and language produced the raw transcript, what the cleanup made of
 * it, and where the audio is.
 */
function buildDictationSampleDoc({
    sampleId,
    userId,
    projectId,
    targetKind,
    appLanguage,
    audio,
    transcription,
    transcript,
    text,
    cleanupModelKey,
    cleanupFailed,
    timings,
    comparisonTranscription,
    now,
}) {
    const createdAtMs = typeof now === 'number' ? now : Date.now()
    return {
        sampleId,
        userId,
        projectId,
        targetKind: targetKind || 'generic',
        appLanguage: typeof appLanguage === 'string' ? appLanguage : '',
        createdAt: admin.firestore.Timestamp.fromMillis(createdAtMs),
        expiresAt: admin.firestore.Timestamp.fromMillis(createdAtMs + DICTATION_SAMPLE_RETENTION_MS),
        audio: {
            storagePath: audio?.storagePath || null,
            bucket: audio?.bucket || null,
            mimeType: audio?.mimeType || '',
            bytes: Number.isFinite(audio?.bytes) ? audio.bytes : 0,
            clientDurationSeconds: Number.isFinite(audio?.clientDurationSeconds) ? audio.clientDurationSeconds : null,
            saveError: audio?.saveError || null,
        },
        transcription: {
            provider: transcription?.provider || 'deepgram',
            model: transcription?.model || '',
            language: transcription?.language || '',
            detectedLanguages: Array.isArray(transcription?.detectedLanguages) ? transcription.detectedLanguages : [],
            confidence: Number.isFinite(transcription?.confidence) ? transcription.confidence : null,
            durationSeconds: Number.isFinite(transcription?.durationSeconds) ? transcription.durationSeconds : 0,
            keytermCount: Number.isFinite(transcription?.keytermCount) ? transcription.keytermCount : 0,
            keytermFallback: transcription?.keytermFallback === true,
            emptyTranscriptRetried: transcription?.emptyTranscriptRetried === true,
            providerRequestId: transcription?.providerRequestId || null,
            scribeSessionId: transcription?.scribeSessionId || null,
            scribeSeconds: Number.isFinite(transcription?.scribeSeconds) ? transcription.scribeSeconds : null,
        },
        // When Scribe produced the text, the same audio through Deepgram (unbilled) for comparison.
        comparison: comparisonTranscription
            ? {
                  provider: 'deepgram',
                  model: comparisonTranscription.model || '',
                  language: comparisonTranscription.language || '',
                  confidence: Number.isFinite(comparisonTranscription.confidence)
                      ? comparisonTranscription.confidence
                      : null,
                  rawTranscript:
                      typeof comparisonTranscription.transcript === 'string' ? comparisonTranscription.transcript : '',
              }
            : null,
        rawTranscript: typeof transcript === 'string' ? transcript : '',
        cleanedText: typeof text === 'string' ? text : '',
        cleanup: {
            modelKey: cleanupModelKey || null,
            failed: cleanupFailed === true,
        },
        timings: timings && typeof timings === 'object' ? { ...timings } : {},
    }
}

/**
 * Uploads the audio and writes the sample document. Resolves to the sample id, or null when the
 * user is not recorded or anything failed. Never throws.
 */
async function saveDictationSample({
    userId,
    projectId,
    audioBase64,
    mimeType,
    clientDurationSeconds,
    targetKind,
    appLanguage,
    transcription,
    transcript,
    text,
    cleanupModelKey,
    cleanupFailed,
    timings,
    comparisonTranscription,
    deps = {},
}) {
    if (!shouldKeepDictationSample(userId)) return null
    try {
        const comparison = await Promise.resolve(comparisonTranscription).catch(() => null)
        const db = deps.db || admin.firestore()
        const bucket = deps.bucket || admin.storage().bucket()
        const docRef = db.collection(DICTATION_SAMPLES_COLLECTION).doc()
        const sampleId = docRef.id
        const now = typeof deps.now === 'number' ? deps.now : Date.now()

        const audio = {
            mimeType: typeof mimeType === 'string' ? mimeType : '',
            clientDurationSeconds: Number(clientDurationSeconds),
            bucket: bucket.name || null,
            storagePath: null,
            bytes: 0,
            saveError: null,
        }
        try {
            const { stripDataUrlPrefix } = require('../Notes/deepgramTranscribe')
            const buffer = Buffer.from(stripDataUrlPrefix(audioBase64 || ''), 'base64')
            const storagePath = `${DICTATION_SAMPLES_STORAGE_PREFIX}/${userId}/${sampleId}.${audioExtensionForMimeType(
                mimeType
            )}`
            await bucket.file(storagePath).save(buffer, {
                resumable: false,
                metadata: {
                    contentType: contentTypeForMimeType(mimeType),
                    metadata: { sampleId, userId },
                },
            })
            audio.storagePath = storagePath
            audio.bytes = buffer.length
        } catch (error) {
            // Keep the transcript record even without audio; the error says why it is missing.
            audio.saveError = String(error?.code || error?.message || 'upload-failed').slice(0, 200)
            console.error('[dictationSamples] Audio upload failed', { sampleId, error: audio.saveError })
        }

        await docRef.set(
            buildDictationSampleDoc({
                sampleId,
                userId,
                projectId,
                targetKind,
                appLanguage,
                audio,
                transcription,
                transcript,
                text,
                cleanupModelKey,
                cleanupFailed,
                timings,
                comparisonTranscription: comparison,
                now,
            })
        )
        return sampleId
    } catch (error) {
        console.error('[dictationSamples] Saving sample failed:', error?.message || error)
        return null
    }
}

/** saveDictationSample, but the caller waits at most `timeoutMs`. Resolves to the id or null. */
function saveDictationSampleBounded(params, timeoutMs = DICTATION_SAMPLE_SAVE_TIMEOUT_MS) {
    if (!shouldKeepDictationSample(params?.userId)) return Promise.resolve(null)
    let timer
    return Promise.race([
        saveDictationSample(params),
        new Promise(resolve => {
            timer = setTimeout(() => resolve(null), timeoutMs)
        }),
    ]).finally(() => clearTimeout(timer))
}

/**
 * Daily retention sweep. Deletes expired sample documents with their audio, then any audio file
 * older than the retention period that has no document left (a failed document write, or a sample
 * whose document was removed by hand). Returns counts.
 */
async function cleanupExpiredDictationSamples({ deps = {} } = {}) {
    const db = deps.db || admin.firestore()
    const bucket = deps.bucket || admin.storage().bucket()
    const now = typeof deps.now === 'number' ? deps.now : Date.now()
    const cutoff = admin.firestore.Timestamp.fromMillis(now)

    let deletedDocs = 0
    let deletedFiles = 0
    for (;;) {
        const snapshot = await db
            .collection(DICTATION_SAMPLES_COLLECTION)
            .where('expiresAt', '<=', cutoff)
            .limit(CLEANUP_BATCH_SIZE)
            .get()
        if (snapshot.empty) break
        for (const doc of snapshot.docs) {
            const storagePath = doc.data()?.audio?.storagePath
            if (storagePath) {
                try {
                    await bucket.file(storagePath).delete({ ignoreNotFound: true })
                    deletedFiles++
                } catch (error) {
                    console.error('[dictationSamples] Deleting audio failed', { sampleId: doc.id })
                }
            }
            await doc.ref.delete()
            deletedDocs++
        }
        if (snapshot.size < CLEANUP_BATCH_SIZE) break
    }

    const fileCutoffMs = now - DICTATION_SAMPLE_RETENTION_MS
    const [files] = await bucket.getFiles({ prefix: `${DICTATION_SAMPLES_STORAGE_PREFIX}/` })
    for (const file of files || []) {
        const createdMs = Date.parse(file?.metadata?.timeCreated || '')
        if (!Number.isFinite(createdMs) || createdMs > fileCutoffMs) continue
        try {
            await file.delete({ ignoreNotFound: true })
            deletedFiles++
        } catch (error) {
            console.error('[dictationSamples] Deleting orphaned audio failed', { name: file?.name })
        }
    }

    console.log('[dictationSamples] Retention sweep', { deletedDocs, deletedFiles })
    return { deletedDocs, deletedFiles }
}

module.exports = {
    shouldKeepDictationSample,
    audioExtensionForMimeType,
    contentTypeForMimeType,
    buildDictationSampleDoc,
    saveDictationSample,
    saveDictationSampleBounded,
    cleanupExpiredDictationSamples,
    DICTATION_SAMPLE_USER_IDS,
    DICTATION_SAMPLE_RETENTION_DAYS,
    DICTATION_SAMPLE_RETENTION_MS,
    DICTATION_SAMPLES_COLLECTION,
    DICTATION_SAMPLES_STORAGE_PREFIX,
}
