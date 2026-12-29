'use strict'

const { onCall, HttpsError } = require('firebase-functions/v2/https')

// Transcribes a finished recording of the iPhone, the widget or the Apple Watch as a whole, with speakers and
// times like the Anna menubar app of alldone.team. The 10-second requests of `transcribeMeeting.js` cannot do
// that: "Speaker 1" of one request is not "Speaker 1" of the next.
//
// The client asks for the transcript, hears which blocks are missing, hands those in and asks again. So an
// interrupted upload goes on where it stopped. The audio is deleted once the transcript is stored.

// Modules load on first use: index.js requires this file on the cold start of every function (AT-3156).

const COST_PER_BLOCK = 0.2 // Gold, as in transcribeMeeting.js
const BLOCK_SECONDS = 10
const SAMPLE_RATE = 16000
const BYTES_PER_SECOND = SAMPLE_RATE * 2
const BLOCK_BYTES = BYTES_PER_SECOND * BLOCK_SECONDS
const WAV_HEADER_BYTES = 44
const MAX_BLOCKS = 5000 // almost 14 hours; the phone stops after 4
const SEGMENT_GAP_SECONDS = 1.5

const TRANSCRIPTION_TIMEOUT_SECONDS = 600
const FUNCTION_TIMEOUT_SECONDS = 900

const AUDIO_PREFIX = 'meetingRecordings'
const AUDIO_RETENTION_MS = 3 * 24 * 60 * 60 * 1000

const isBlockIndex = value => Number.isInteger(value) && value >= 0 && value < MAX_BLOCKS
const isSessionId = value => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value)
const getFolder = (userId, sessionId) => `${AUDIO_PREFIX}/${userId}/${sessionId}/`
const getPath = (userId, sessionId, index) => `${getFolder(userId, sessionId)}${String(index).padStart(5, '0')}.pcm`
const getBucket = () => require('firebase-admin').storage().bucket()

/** The samples of a block as the phone writes it (MeetingAudio.swift): 16 kHz, mono, 16 bit, WAV. */
function readSamples(audioChunk) {
    const { stripDataUrlPrefix } = require('./deepgramTranscribe')
    const wav =
        typeof audioChunk === 'string' && audioChunk.length < BLOCK_BYTES * 2
            ? Buffer.from(stripDataUrlPrefix(audioChunk), 'base64')
            : Buffer.alloc(0)
    const isExpected =
        wav.length > WAV_HEADER_BYTES &&
        wav.length <= WAV_HEADER_BYTES + BLOCK_BYTES &&
        wav.toString('latin1', 0, 4) === 'RIFF' &&
        wav.toString('latin1', 36, 40) === 'data' &&
        wav.readUInt16LE(22) === 1 &&
        wav.readUInt32LE(24) === SAMPLE_RATE &&
        wav.readUInt16LE(34) === 16
    if (!isExpected) throw new HttpsError('invalid-argument', 'A block of the recording is expected')
    return wav.subarray(WAV_HEADER_BYTES)
}

function createWavHeader(bytes) {
    const header = Buffer.alloc(WAV_HEADER_BYTES)
    header.write('RIFF', 0, 'latin1')
    header.writeUInt32LE(36 + bytes, 4)
    header.write('WAVEfmt ', 8, 'latin1')
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(1, 22)
    header.writeUInt32LE(SAMPLE_RATE, 24)
    header.writeUInt32LE(BYTES_PER_SECOND, 28)
    header.writeUInt16LE(2, 32)
    header.writeUInt16LE(16, 34)
    header.write('data', 36, 'latin1')
    header.writeUInt32LE(bytes, 40)
    return header
}

// Read block by block: hours of samples do not belong into memory.
async function* readRecording(files, bytes) {
    yield createWavHeader(bytes)
    for (const file of files) yield* file.createReadStream()
}

/**
 * What one person said without a long pause, as the menubar app cuts it (`buildSegments` in its server):
 * speakers are numbered in the order in which they first speak.
 */
function buildSegments(words, transcript = '') {
    const speakers = new Map()
    const segments = []
    let end = 0
    for (const word of words) {
        const text = String(word.punctuated_word || word.word || '').trim()
        if (!text) continue
        const id = word.speaker ?? 0
        if (!speakers.has(id)) speakers.set(id, speakers.size + 1)
        const speaker = speakers.get(id)
        const start = Number(word.start) || 0
        const current = segments[segments.length - 1]
        if (current?.speaker === speaker && start - end <= SEGMENT_GAP_SECONDS) current.text += ` ${text}`
        else segments.push({ speaker, start: Math.round(start * 100) / 100, text })
        end = Number(word.end) || start
    }
    if (!segments.length && transcript.trim()) segments.push({ speaker: 1, start: 0, text: transcript.trim() })
    return segments
}

async function storeAudio(bucket, userId, data) {
    const { sessionId, chunkIndex, audioChunk } = data || {}
    if (!isSessionId(sessionId) || !isBlockIndex(chunkIndex)) {
        throw new HttpsError('invalid-argument', 'Invalid meeting chunk ID')
    }
    await bucket.file(getPath(userId, sessionId, chunkIndex)).save(readSamples(audioChunk), {
        resumable: false,
        metadata: { contentType: 'application/octet-stream' },
    })
    return { stored: true }
}

/** Resolves to `{ segments, language, durationSeconds }`, or to `{ missing }` with the blocks to hand in first. */
async function transcribeRecording(bucket, userId, data) {
    const { sessionId, blocks, projectId, noteId } = data || {}
    if (
        !isSessionId(sessionId) ||
        !Array.isArray(blocks) ||
        !blocks.length ||
        blocks.length > MAX_BLOCKS ||
        !blocks.every(isBlockIndex)
    ) {
        throw new HttpsError('invalid-argument', 'The recording is not described')
    }
    const { withMeetingTranscriptionCache } = require('./meetingTranscriptionCache')
    const paths = [...new Set(blocks)].sort((a, b) => a - b).map(index => getPath(userId, sessionId, index))
    let files = []
    let missing = null

    const run = async idempotencyKey => {
        const [stored] = await bucket.getFiles({ prefix: getFolder(userId, sessionId) })
        const byPath = new Map(stored.map(file => [file.name, file]))
        const absent = paths.filter(path => !byPath.has(path))
        if (absent.length) {
            missing = absent.map(path => Number(path.slice(-9, -4)))
            throw new Error('missing-audio')
        }
        files = paths.map(path => byPath.get(path))
        const bytes = files.reduce((sum, file) => sum + Number(file.metadata.size), 0)

        const { deductGold } = require('../Gold/goldHelper')
        const cost = Math.round(Math.ceil(bytes / BLOCK_BYTES) * COST_PER_BLOCK * 10) / 10
        const gold = await deductGold(userId, cost, {
            source: 'meeting_transcription',
            channel: 'notes',
            idempotencyKey,
            projectId,
            objectId: noteId,
            objectType: 'note',
        })
        if (!gold?.success) {
            if (gold?.message === 'Insufficient Gold') {
                throw new HttpsError('resource-exhausted', 'Insufficient Gold to transcribe audio.')
            }
            throw new Error(gold?.message || 'The Gold could not be deducted')
        }

        const { transcribeRecordingStream } = require('./deepgramTranscribe')
        const { Readable } = require('stream')
        const { words, transcript, detectedLanguages, durationSeconds } = await transcribeRecordingStream(
            () => Readable.from(readRecording(files, bytes), { objectMode: false }),
            { timeoutInSeconds: TRANSCRIPTION_TIMEOUT_SECONDS }
        )
        const segments = buildSegments(words, transcript)
        return {
            // `summarizeMeeting` looks here whether anything was said.
            text: segments
                .map(({ text }) => text)
                .join(' ')
                .slice(0, 1000),
            // As one string: Firestore would index every field of every segment.
            recording: JSON.stringify({
                segments,
                language: detectedLanguages[0] || 'unknown',
                durationSeconds: durationSeconds || bytes / BYTES_PER_SECOND,
            }),
        }
    }

    try {
        const { recording } = await withMeetingTranscriptionCache({
            uid: userId,
            sessionId,
            chunkIndex: 0,
            audioChunk: paths.join(),
            leaseMs: (FUNCTION_TIMEOUT_SECONDS + 30) * 1000,
            run,
        })
        await Promise.all(files.map(file => file.delete({ ignoreNotFound: true }))).catch(error =>
            console.warn('[transcribeRecording] Audio is left for the daily cleanup:', error?.message)
        )
        return JSON.parse(recording)
    } catch (error) {
        if (missing) return { missing }
        throw error
    }
}

/** Audio of recordings whose upload was never finished. */
async function cleanupMeetingRecordings({ bucket = getBucket(), now = Date.now() } = {}) {
    const [files] = await bucket.getFiles({ prefix: `${AUDIO_PREFIX}/` })
    const expired = files.filter(file => Date.parse(file.metadata?.timeCreated) < now - AUDIO_RETENTION_MS)
    for (const file of expired) {
        await file
            .delete({ ignoreNotFound: true })
            .catch(error => console.error('[transcribeRecording] Could not delete old audio:', error?.message))
    }
    return expired.length
}

const callable = (options, run) =>
    onCall({ region: 'europe-west1', cors: true, ...options }, async ({ auth, data }) => {
        if (!auth) throw new HttpsError('unauthenticated', 'Authentication required')
        try {
            return await run(getBucket(), auth.uid, data)
        } catch (error) {
            if (error instanceof HttpsError) throw error
            console.error('[transcribeRecording] Failed:', error)
            throw new HttpsError('internal', 'Failed to transcribe the recording')
        }
    })

module.exports = {
    storeMeetingAudio: callable({ timeoutSeconds: 60, memory: '512MiB' }, storeAudio),
    transcribeMeetingRecording: callable(
        { timeoutSeconds: FUNCTION_TIMEOUT_SECONDS, memory: '1GiB' },
        transcribeRecording
    ),
    cleanupMeetingRecordings,
    __private__: { buildSegments, createWavHeader, storeAudio, transcribeRecording },
}
