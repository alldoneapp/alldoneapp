/**
 * @jest-environment jsdom
 *
 * Scribe v3 Live client (2026-12-21): resampling to 16 kHz PCM, the socket protocol (keyterms
 * after session_started, audio buffered until then, a final commit), and every failure resolving
 * to "no live transcript" instead of throwing into the recorder.
 */

jest.mock('./backends/Rambler/ramblerBackend', () => ({ createScribeRealtimeSession: jest.fn() }))

import {
    createResampler,
    int16ToBase64,
    buildScribeSocketUrl,
    startScribeLiveTranscription,
    SCRIBE_CHUNK_SAMPLES,
} from './scribeLiveTranscription'

const SESSION = {
    sessionId: 's1',
    token: 'sutkn_1',
    wsUrl: 'wss://api.elevenlabs.io/v1/speech-to-text/realtime',
    modelId: 'scribe_v3_live',
    languageCode: 'de',
    keyterms: ['Alldone'],
}

class FakeSocket {
    static instances = []
    constructor(url) {
        this.url = url
        this.readyState = 1
        this.sent = []
        FakeSocket.instances.push(this)
    }
    send(data) {
        const message = JSON.parse(data)
        this.sent.push(message)
        if (message.commit && this.autoCommitText !== undefined) {
            setTimeout(() => this.receive({ message_type: 'committed_transcript', text: this.autoCommitText }), 0)
        }
    }
    close() {
        this.readyState = 3
    }
    receive(message) {
        this.onmessage?.({ data: JSON.stringify(message) })
    }
}

let tap
class FakeAudioContext {
    constructor() {
        this.sampleRate = 48000
        this.destination = {}
        this.closed = false
    }
    resume() {
        return Promise.resolve()
    }
    createMediaStreamSource() {
        return { connect: () => {} }
    }
    createScriptProcessor() {
        const processor = { connect: () => {}, disconnect: () => {} }
        tap = samples => processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } })
        return processor
    }
    close() {
        this.closed = true
    }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function start(overrides = {}) {
    return startScribeLiveTranscription({
        stream: {},
        requestSession: jest.fn(async () => SESSION),
        WebSocketImpl: FakeSocket,
        AudioContextImpl: FakeAudioContext,
        ...overrides,
    })
}

beforeEach(() => {
    FakeSocket.instances = []
    tap = null
})

describe('audio conversion', () => {
    test('downsamples 48 kHz to 16 kHz Int16 across chunk borders', () => {
        const resample = createResampler(48000)
        const first = resample(new Float32Array(4800).fill(0.5))
        const second = resample(new Float32Array(4800).fill(0.5))
        // 9600 input samples at 3:1 → 3200 outputs, give or take the border sample.
        expect(first.length + second.length).toBeGreaterThanOrEqual(3199)
        expect(first.length + second.length).toBeLessThanOrEqual(3200)
        expect(Array.from(second).every(value => value === Math.round(0.5 * 0x7fff))).toBe(true)
    })

    test('clamps out-of-range samples', () => {
        const resample = createResampler(16000)
        const out = resample(Float32Array.from([2, -2, 0, 0]))
        expect(out[0]).toBe(0x7fff)
        expect(out[1]).toBe(-0x8000)
    })

    test('encodes little-endian PCM as base64', () => {
        expect(int16ToBase64(Int16Array.from([1, -1]))).toBe(btoa(String.fromCharCode(1, 0, 255, 255)))
    })

    test('builds the socket URL with token, model, 16 kHz PCM, VAD commits and the language', () => {
        const url = new URL(buildScribeSocketUrl(SESSION))
        expect(url.origin + url.pathname).toBe(SESSION.wsUrl)
        expect(url.searchParams.get('token')).toBe('sutkn_1')
        expect(url.searchParams.get('model_id')).toBe('scribe_v3_live')
        expect(url.searchParams.get('audio_format')).toBe('pcm_16000')
        expect(url.searchParams.get('commit_strategy')).toBe('vad')
        expect(url.searchParams.get('language_code')).toBe('de')
        expect(new URL(buildScribeSocketUrl({ ...SESSION, languageCode: '' })).searchParams.has('language_code')).toBe(
            false
        )
    })
})

describe('session lifecycle', () => {
    test('buffers audio until session_started, sends keyterms first, and returns the committed text', async () => {
        const live = start()
        await flush()
        await flush()
        const socket = FakeSocket.instances[0]
        // Audio captured before the session is ready waits.
        tap(new Float32Array(SCRIBE_CHUNK_SAMPLES * 3).fill(0.1))
        expect(socket.sent).toHaveLength(0)

        socket.receive({ message_type: 'session_started', session_id: 'x' })
        expect(socket.sent[0]).toEqual({ message_type: 'update_keyterms', keyterms: ['Alldone'] })
        expect(socket.sent.slice(1).every(m => m.message_type === 'input_audio_chunk' && !m.commit)).toBe(true)
        expect(socket.sent.length).toBeGreaterThan(1)

        socket.receive({ message_type: 'committed_transcript', text: 'Hallo Welt.' })
        socket.receive({ message_type: 'partial_transcript', text: 'das ist' })
        socket.autoCommitText = 'Das ist ein Test.'

        const result = await live.finish()

        expect(socket.sent[socket.sent.length - 1]).toEqual(
            expect.objectContaining({ message_type: 'input_audio_chunk', audio_base_64: '', commit: true })
        )
        expect(result).toEqual({
            provider: 'scribe',
            sessionId: 's1',
            text: 'Hallo Welt. Das ist ein Test.',
            languageCode: 'de',
            keytermCount: 1,
        })
        expect(socket.readyState).toBe(3)
    })

    test('reports the text heard so far, partials included, until the take is over (AT-3427)', async () => {
        const onText = jest.fn()
        const live = start({ onText })
        await flush()
        await flush()
        const socket = FakeSocket.instances[0]
        socket.receive({ message_type: 'session_started' })
        socket.receive({ message_type: 'partial_transcript', text: 'Hallo' })
        socket.receive({ message_type: 'partial_transcript', text: 'Hallo Welt' })
        socket.receive({ message_type: 'committed_transcript', text: 'Hallo Welt.' })
        socket.receive({ message_type: 'partial_transcript', text: 'Das' })
        expect(onText.mock.calls.map(([text]) => text)).toEqual([
            'Hallo',
            'Hallo Welt',
            'Hallo Welt.',
            'Hallo Welt. Das',
        ])

        live.cancel()
        socket.receive({ message_type: 'partial_transcript', text: 'Das ist' })
        expect(onText).toHaveBeenCalledTimes(4)
    })

    test('a throwing preview never costs the transcript', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        const live = start({
            onText: () => {
                throw new Error('render failed')
            },
        })
        await flush()
        await flush()
        const socket = FakeSocket.instances[0]
        socket.receive({ message_type: 'session_started' })
        socket.autoCommitText = 'Hallo.'
        socket.receive({ message_type: 'partial_transcript', text: 'Hallo' })
        await expect(live.finish()).resolves.toEqual(expect.objectContaining({ text: 'Hallo.' }))
    })

    test('no session (token refused) resolves to null so Deepgram transcribes', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        const live = start({ requestSession: jest.fn(async () => Promise.reject({ code: 'unavailable' })) })
        await flush()
        await expect(live.finish()).resolves.toBeNull()
        expect(FakeSocket.instances).toHaveLength(0)
    })

    test('a server error mid-take drops the partial transcript so Deepgram gets the whole take', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        const live = start()
        await flush()
        await flush()
        const socket = FakeSocket.instances[0]
        socket.receive({ message_type: 'session_started' })
        socket.receive({ message_type: 'committed_transcript', text: 'Erster Satz.' })
        socket.receive({ message_type: 'quota_exceeded', error: 'quota' })

        const result = await live.finish()
        expect(result).toEqual(expect.objectContaining({ sessionId: 's1', text: '' }))
    })

    test('without AudioContext or WebSocket it never asks for a session', async () => {
        const requestSession = jest.fn()
        const live = start({ requestSession, AudioContextImpl: null })
        await expect(live.finish()).resolves.toBeNull()
        expect(requestSession).not.toHaveBeenCalled()
    })

    test('cancel closes the socket and finish afterwards returns nothing', async () => {
        const live = start()
        await flush()
        await flush()
        const socket = FakeSocket.instances[0]
        socket.receive({ message_type: 'session_started' })
        live.cancel()
        expect(socket.readyState).toBe(3)
        await expect(live.finish()).resolves.toBeNull()
    })
})
