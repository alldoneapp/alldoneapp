/**
 * Dictation samples (2026-12-21): only allowlisted accounts are recorded, the stored shape carries
 * what a later model comparison needs, nothing ever throws into the dictation, and the retention
 * sweep removes documents, their audio and orphaned audio after 30 days.
 */

jest.mock('firebase-admin', () => ({
    firestore: Object.assign(jest.fn(), {
        Timestamp: { fromMillis: ms => ({ toMillis: () => ms, ms }) },
    }),
    storage: jest.fn(),
}))

const {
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
} = require('./dictationSamples')

const KEPT_USER = [...DICTATION_SAMPLE_USER_IDS][0]
const NOW = Date.UTC(2026, 11, 21, 12, 0, 0)

function makeDeps({ uploadError, setError } = {}) {
    const saved = []
    const docs = []
    const bucket = {
        name: 'test-bucket',
        file: jest.fn(path => ({
            save: jest.fn(async (buffer, options) => {
                if (uploadError) throw uploadError
                saved.push({ path, buffer, options })
            }),
        })),
    }
    const docRef = {
        id: 'sample-1',
        set: jest.fn(async doc => {
            if (setError) throw setError
            docs.push(doc)
        }),
    }
    const db = { collection: jest.fn(() => ({ doc: jest.fn(() => docRef) })) }
    return { deps: { db, bucket, now: NOW }, saved, docs, bucket, db }
}

const BASE = {
    userId: KEPT_USER,
    projectId: 'project-1',
    audioBase64: 'data:audio/webm;codecs=opus;base64,AAECAw==',
    mimeType: 'audio/webm;codecs=opus',
    clientDurationSeconds: 4.2,
    targetKind: 'note',
    appLanguage: 'de',
    transcription: {
        model: 'nova-3',
        language: 'de',
        detectedLanguages: [],
        confidence: 0.87,
        durationSeconds: 4.1,
        keytermCount: 12,
        keytermFallback: false,
        providerRequestId: 'req-1',
    },
    transcript: 'ähm also das ist der rohe text',
    text: 'Das ist der Rohtext.',
    cleanupModelKey: 'MODEL_GPT6_LUNA',
    cleanupFailed: false,
    timings: { transcriptionMs: 800, cleanupMs: 600 },
}

describe('who is recorded', () => {
    test('only the allowlisted account, 30 days', () => {
        expect(DICTATION_SAMPLE_USER_IDS.size).toBe(1)
        expect(shouldKeepDictationSample(KEPT_USER)).toBe(true)
        expect(shouldKeepDictationSample('someone-else')).toBe(false)
        expect(shouldKeepDictationSample(undefined)).toBe(false)
        expect(DICTATION_SAMPLE_RETENTION_DAYS).toBe(30)
    })

    test('nothing is touched for anyone else', async () => {
        const { deps, db, bucket } = makeDeps()
        await expect(saveDictationSample({ ...BASE, userId: 'someone-else', deps })).resolves.toBeNull()
        await expect(saveDictationSampleBounded({ ...BASE, userId: 'someone-else', deps })).resolves.toBeNull()
        expect(db.collection).not.toHaveBeenCalled()
        expect(bucket.file).not.toHaveBeenCalled()
    })
})

describe('file naming', () => {
    test('maps recorder mime types to extensions and safe content types', () => {
        expect(audioExtensionForMimeType('audio/webm;codecs=opus')).toBe('webm')
        expect(audioExtensionForMimeType('audio/mp4')).toBe('m4a')
        expect(audioExtensionForMimeType('')).toBe('bin')
        expect(contentTypeForMimeType('audio/webm;codecs=opus')).toBe('audio/webm')
        expect(contentTypeForMimeType('text/html')).toBe('application/octet-stream')
        expect(contentTypeForMimeType(undefined)).toBe('application/octet-stream')
    })
})

describe('saveDictationSample', () => {
    test('uploads the decoded audio and stores transcript, cleaned text and settings', async () => {
        const { deps, saved, docs } = makeDeps()

        await expect(saveDictationSample({ ...BASE, deps })).resolves.toBe('sample-1')

        expect(saved).toHaveLength(1)
        expect(saved[0].path).toBe(`dictationSamples/${KEPT_USER}/sample-1.webm`)
        expect([...saved[0].buffer]).toEqual([0, 1, 2, 3])
        expect(saved[0].options.metadata.contentType).toBe('audio/webm')

        expect(docs).toHaveLength(1)
        const doc = docs[0]
        expect(doc).toEqual(
            expect.objectContaining({
                sampleId: 'sample-1',
                userId: KEPT_USER,
                projectId: 'project-1',
                targetKind: 'note',
                appLanguage: 'de',
                rawTranscript: BASE.transcript,
                cleanedText: BASE.text,
                cleanup: { modelKey: 'MODEL_GPT6_LUNA', failed: false },
            })
        )
        expect(doc.audio).toEqual(
            expect.objectContaining({
                storagePath: `dictationSamples/${KEPT_USER}/sample-1.webm`,
                bucket: 'test-bucket',
                bytes: 4,
                clientDurationSeconds: 4.2,
                saveError: null,
            })
        )
        expect(doc.transcription).toEqual(
            expect.objectContaining({ provider: 'deepgram', model: 'nova-3', language: 'de', confidence: 0.87 })
        )
        expect(doc.expiresAt.ms - doc.createdAt.ms).toBe(DICTATION_SAMPLE_RETENTION_MS)
    })

    test('a failed upload still records the transcripts, with the reason', async () => {
        const { deps, docs } = makeDeps({ uploadError: Object.assign(new Error('nope'), { code: 403 }) })
        jest.spyOn(console, 'error').mockImplementation(() => {})

        await expect(saveDictationSample({ ...BASE, deps })).resolves.toBe('sample-1')

        expect(docs[0].audio.storagePath).toBeNull()
        expect(docs[0].audio.saveError).toBe('403')
        expect(docs[0].rawTranscript).toBe(BASE.transcript)
    })

    test('never throws, and never logs the dictated words', async () => {
        const { deps } = makeDeps({ setError: new Error('firestore down') })
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {})

        await expect(saveDictationSample({ ...BASE, deps })).resolves.toBeNull()

        const logged = JSON.stringify(errors.mock.calls)
        expect(logged).not.toContain('rohe text')
        expect(logged).not.toContain('Rohtext')
    })

    test('the bounded variant gives up after the timeout', async () => {
        jest.useFakeTimers()
        const hanging = {
            db: { collection: () => ({ doc: () => ({ id: 'x', set: () => new Promise(() => {}) }) }) },
            bucket: { name: 'b', file: () => ({ save: () => new Promise(() => {}) }) },
        }
        const pending = saveDictationSampleBounded({ ...BASE, deps: hanging }, 50)
        jest.advanceTimersByTime(60)
        await expect(pending).resolves.toBeNull()
        jest.useRealTimers()
    })
})

describe('buildDictationSampleDoc', () => {
    test('tolerates a missing transcription result', () => {
        const doc = buildDictationSampleDoc({ sampleId: 's', userId: 'u', projectId: 'p', now: NOW })
        expect(doc.transcription).toEqual(
            expect.objectContaining({ model: '', language: '', confidence: null, durationSeconds: 0 })
        )
        expect(doc.rawTranscript).toBe('')
        expect(doc.targetKind).toBe('generic')
    })
})

describe('cleanupExpiredDictationSamples', () => {
    test('deletes expired documents with their audio, and orphaned old audio', async () => {
        const deletedFiles = []
        const fileFor = name => ({
            name,
            delete: jest.fn(async () => deletedFiles.push(name)),
        })
        const expiredDoc = {
            id: 'old',
            data: () => ({ audio: { storagePath: 'dictationSamples/u/old.webm' } }),
            ref: { delete: jest.fn(async () => {}) },
        }
        const getQuery = jest.fn().mockResolvedValueOnce({ empty: false, size: 1, docs: [expiredDoc] })
        const where = jest.fn(() => ({ limit: () => ({ get: getQuery }) }))
        const db = { collection: jest.fn(() => ({ where })) }
        const oldIso = new Date(NOW - DICTATION_SAMPLE_RETENTION_MS - 1000).toISOString()
        const freshIso = new Date(NOW - 1000).toISOString()
        const bucket = {
            file: jest.fn(fileFor),
            getFiles: jest.fn(async () => [
                [
                    { ...fileFor('dictationSamples/u/orphan.webm'), metadata: { timeCreated: oldIso } },
                    { ...fileFor('dictationSamples/u/fresh.webm'), metadata: { timeCreated: freshIso } },
                ],
            ]),
        }
        jest.spyOn(console, 'log').mockImplementation(() => {})

        const result = await cleanupExpiredDictationSamples({ deps: { db, bucket, now: NOW } })

        expect(where).toHaveBeenCalledWith('expiresAt', '<=', expect.objectContaining({ ms: NOW }))
        expect(expiredDoc.ref.delete).toHaveBeenCalled()
        expect(bucket.getFiles).toHaveBeenCalledWith({ prefix: 'dictationSamples/' })
        expect(deletedFiles).toEqual(['dictationSamples/u/old.webm', 'dictationSamples/u/orphan.webm'])
        expect(result).toEqual({ deletedDocs: 1, deletedFiles: 2 })
    })
})
