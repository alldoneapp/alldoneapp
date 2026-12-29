/** @jest-environment node */
jest.mock('firebase-functions/v2/https', () => ({
    onCall: (_, handler) => handler,
    HttpsError: class extends Error {
        constructor(code, message) {
            super(message)
            this.code = code
        }
    },
}))
jest.mock('./deepgramTranscribe', () => ({
    stripDataUrlPrefix: value => value.replace(/^data:.*;base64,/, ''),
    transcribeRecordingStream: jest.fn(),
}))
jest.mock('../Gold/goldHelper', () => ({ deductGold: jest.fn() }))
jest.mock('firebase-admin', () => {
    const { Readable } = require('stream')
    const docs = new Map()
    const files = new Map()
    const file = name => ({
        name,
        metadata: { size: String(files.get(name)?.data.length), timeCreated: files.get(name)?.timeCreated },
        save: async data => files.set(name, { data, timeCreated: new Date().toISOString() }),
        createReadStream: () => Readable.from([files.get(name).data]),
        delete: async () => files.delete(name),
    })
    const bucket = {
        file,
        getFiles: async ({ prefix }) => [[...files.keys()].filter(name => name.startsWith(prefix)).map(file)],
    }
    const firestore = () => ({
        doc: path => ({ path }),
        runTransaction: async callback =>
            callback({
                get: async ref => ({ data: () => docs.get(ref.path) }),
                set: (ref, data) => docs.set(ref.path, { ...docs.get(ref.path), ...data }),
            }),
    })
    return { firestore, storage: () => ({ bucket: () => bucket }), docs, files }
})

const {
    storeMeetingAudio,
    transcribeMeetingRecording,
    cleanupMeetingRecordings,
    __private__: { buildSegments, createWavHeader },
} = require('./transcribeRecording')
const { transcribeRecordingStream } = require('./deepgramTranscribe')
const { deductGold } = require('../Gold/goldHelper')
const { docs, files } = require('firebase-admin')

const wav = (value, bytes = 320000) => Buffer.concat([createWavHeader(bytes), Buffer.alloc(bytes, value)])
const toDataUrl = audio => `data:audio/wav;base64,${audio.toString('base64')}`
const store = (chunkIndex, audio = wav(chunkIndex + 1), uid = 'u') =>
    storeMeetingAudio({ auth: { uid }, data: { sessionId: 's', chunkIndex, audioChunk: toDataUrl(audio) } })
const transcribe = (blocks = [0, 1], uid = 'u') =>
    transcribeMeetingRecording({ auth: { uid }, data: { sessionId: 's', projectId: 'p', noteId: 'n', blocks } })

const words = [
    { punctuated_word: 'Moin.', start: 0.5, end: 1, speaker: 3 },
    { punctuated_word: 'Hallo', start: 1.2, end: 1.5, speaker: 0 },
    { punctuated_word: 'Karsten.', start: 1.6, end: 2, speaker: 0 },
    { punctuated_word: 'Und?', start: 4, end: 4.2, speaker: 0 },
]
const result = {
    segments: [
        { speaker: 1, start: 0.5, text: 'Moin.' },
        { speaker: 2, start: 1.2, text: 'Hallo Karsten.' },
        { speaker: 2, start: 4, text: 'Und?' },
    ],
    language: 'de',
    durationSeconds: 15,
}
let sent

beforeEach(() => {
    docs.clear()
    files.clear()
    jest.clearAllMocks()
    sent = []
    deductGold.mockResolvedValue({ success: true })
    transcribeRecordingStream.mockImplementation(async openAudio => {
        const parts = []
        for await (const part of openAudio()) parts.push(part)
        sent.push(Buffer.concat(parts))
        return { words, transcript: '', detectedLanguages: ['de'], durationSeconds: 15 }
    })
})

test('says which blocks are missing, then transcribes them as one WAV and deletes the audio', async () => {
    expect(await transcribe()).toEqual({ missing: [0, 1] })
    await store(1, wav(2, 160000))
    expect(await transcribe()).toEqual({ missing: [0] })
    expect(deductGold).not.toHaveBeenCalled()
    await store(0)
    expect(await transcribe()).toEqual(result)

    expect(sent[0].subarray(0, 44)).toEqual(createWavHeader(480000))
    expect(sent[0].subarray(44)).toEqual(Buffer.concat([Buffer.alloc(320000, 1), Buffer.alloc(160000, 2)]))
    expect(deductGold).toHaveBeenCalledWith(
        'u',
        0.4,
        expect.objectContaining({ source: 'meeting_transcription', projectId: 'p', objectId: 'n' })
    )
    expect(files.size).toBe(0)
})

test('a lost answer costs nothing again, and the summary finds the text', async () => {
    await store(0)
    await transcribe([0])
    expect(await transcribe([0])).toEqual(result)
    expect(transcribeRecordingStream).toHaveBeenCalledTimes(1)
    expect(deductGold).toHaveBeenCalledTimes(1)
    expect([...docs.values()][0].text).toBe('Moin. Hallo Karsten. Und?')
})

test('a failure keeps the audio and charges with the same key again', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    await store(0)
    transcribeRecordingStream.mockRejectedValueOnce(new Error('network'))
    await expect(transcribe([0])).rejects.toMatchObject({ code: 'internal' })
    expect(await transcribe([0])).toEqual(result)
    const [first, second] = deductGold.mock.calls
    expect(first[2].idempotencyKey).toBe(second[2].idempotencyKey)
    jest.restoreAllMocks()
})

test('without Gold nothing is sent', async () => {
    await store(0)
    deductGold.mockResolvedValue({ success: false, message: 'Insufficient Gold' })
    await expect(transcribe([0])).rejects.toMatchObject({ code: 'resource-exhausted' })
    expect(transcribeRecordingStream).not.toHaveBeenCalled()
    expect(files.size).toBe(1)
})

test('another person neither sees nor uses the audio', async () => {
    await store(0)
    expect(await transcribe([0], 'other')).toEqual({ missing: [0] })
    await expect(transcribeMeetingRecording({ data: {} })).rejects.toMatchObject({ code: 'unauthenticated' })
})

test('refuses what is not a block of the phone', async () => {
    const stereo = wav(1)
    stereo.writeUInt16LE(2, 22)
    await expect(store(0, stereo)).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(store(0, wav(1, 320002))).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(store(0, Buffer.from('no audio'))).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(store(-1)).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(transcribe([])).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(transcribe(['../x'])).rejects.toMatchObject({ code: 'invalid-argument' })
    expect(files.size).toBe(0)
})

test('silence has no segments; words without speakers are one', () => {
    expect(buildSegments([])).toEqual([])
    expect(buildSegments([], ' Nur Text ')).toEqual([{ speaker: 1, start: 0, text: 'Nur Text' }])
})

test('audio of an upload that never ended goes after three days', async () => {
    await store(0)
    await store(1)
    files.get('meetingRecordings/u/s/00000.pcm').timeCreated = new Date(Date.now() - 4 * 86400000).toISOString()
    expect(await cleanupMeetingRecordings()).toBe(1)
    expect([...files.keys()]).toEqual(['meetingRecordings/u/s/00001.pcm'])
})
