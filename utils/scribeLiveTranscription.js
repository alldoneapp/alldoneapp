/**
 * Live dictation transcription with ElevenLabs Scribe v3 Live (2026-12-21).
 *
 * Runs NEXT TO the normal MediaRecorder take, on the same microphone stream: while the user speaks,
 * 16 kHz PCM goes over a WebSocket to ElevenLabs, so the transcript is ready when they stop. The
 * recording is still uploaded as before; if anything here fails, `finish()` resolves to null (or to
 * an empty text) and the server transcribes the recording with Deepgram instead. Nothing in this
 * file may throw into the recorder.
 *
 * The engine of every dictation since AT-3427 (2026-12-30). `onText` reports the text heard so far, so
 * the input can show it while the user speaks. Server side, billing and the token are in
 * `functions/Assistant/scribeRealtime.js`.
 */

export const SCRIBE_SAMPLE_RATE = 16000
// ElevenLabs recommends 0.1–1 s per chunk.
export const SCRIBE_CHUNK_SAMPLES = SCRIBE_SAMPLE_RATE / 4
// Audio captured before the socket is ready (the token callable may be cold) waits here.
export const SCRIBE_MAX_PENDING_CHUNKS = 400
// How long `finish()` waits for the transcript of the last segment after the final commit. With VAD
// commits most of the take is already committed, so a short wait is enough when nothing is pending.
export const SCRIBE_FINAL_COMMIT_TIMEOUT_MS = 4000
export const SCRIBE_IDLE_COMMIT_TIMEOUT_MS = 1200
// Waiting for a slow session to start before giving up on the live path at the end of a take.
export const SCRIBE_START_TIMEOUT_MS = 5000

const SCRIBE_ERROR_TYPES = new Set([
    'error',
    'auth_error',
    'quota_exceeded',
    'commit_throttled',
    'unaccepted_terms',
    'rate_limited',
    'queue_overflow',
    'resource_exhausted',
    'session_time_limit_exceeded',
    'input_error',
    'invalid_request',
    'chunk_size_exceeded',
    'transcriber_error',
])

const PCM_TAP_WORKLET = `
class AlldonePcmTap extends AudioWorkletProcessor {
    process(inputs) {
        const channel = inputs[0] && inputs[0][0]
        if (channel && channel.length) this.port.postMessage(channel.slice(0))
        return true
    }
}
registerProcessor('alldone-pcm-tap', AlldonePcmTap)
`

// Lazy: the recorder hook imports this module, and a static import would pull the whole Firestore
// backend into every host of the hook (and its tests).
function createScribeRealtimeSession() {
    return require('./backends/Rambler/ramblerBackend').createScribeRealtimeSession()
}

/**
 * Streaming linear resampler from the AudioContext rate to 16 kHz, producing Int16 samples. Keeps
 * its fractional position and the last input sample between calls, so chunk borders do not click.
 */
export function createResampler(inputRate, outputRate = SCRIBE_SAMPLE_RATE) {
    const step = inputRate / outputRate
    // The last input sample of the previous call, so interpolation can span the chunk border.
    let carry = null
    // Read position, relative to the start of the current combined buffer.
    let position = 0
    return function resample(input) {
        const offset = carry === null ? 0 : 1
        const combined = new Float32Array(input.length + offset)
        if (offset) combined[0] = carry
        combined.set(input, offset)
        const out = []
        while (position + 1 < combined.length) {
            const base = Math.floor(position)
            const value = combined[base] + (combined[base + 1] - combined[base]) * (position - base)
            const clamped = Math.max(-1, Math.min(1, value))
            out.push(clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff))
            position += step
        }
        if (combined.length) {
            position -= combined.length - 1
            carry = combined[combined.length - 1]
        }
        return Int16Array.from(out)
    }
}

export function int16ToBase64(samples) {
    const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
    let binary = ''
    const STEP = 0x8000
    for (let i = 0; i < bytes.length; i += STEP) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP))
    }
    return btoa(binary)
}

export function buildScribeSocketUrl({ wsUrl, token, modelId, languageCode }) {
    const params = new URLSearchParams({
        model_id: modelId,
        token,
        audio_format: 'pcm_16000',
        commit_strategy: 'vad',
        vad_silence_threshold_secs: '1.2',
    })
    if (languageCode) params.set('language_code', languageCode)
    return `${wsUrl}?${params.toString()}`
}

async function attachPcmTap(context, source, onSamples) {
    if (context.audioWorklet && typeof AudioWorkletNode !== 'undefined' && typeof Blob !== 'undefined') {
        try {
            const url = URL.createObjectURL(new Blob([PCM_TAP_WORKLET], { type: 'application/javascript' }))
            try {
                await context.audioWorklet.addModule(url)
            } finally {
                URL.revokeObjectURL(url)
            }
            const node = new AudioWorkletNode(context, 'alldone-pcm-tap')
            node.port.onmessage = event => onSamples(event.data)
            source.connect(node)
            // Pulled through the graph; the tap writes nothing to its output, so this is silent.
            node.connect(context.destination)
            return () => {
                node.port.onmessage = null
                node.disconnect()
            }
        } catch (error) {
            // Fall through to the ScriptProcessor below.
        }
    }
    const processor = context.createScriptProcessor(4096, 1, 1)
    processor.onaudioprocess = event => onSamples(event.inputBuffer.getChannelData(0).slice(0))
    source.connect(processor)
    processor.connect(context.destination)
    return () => {
        processor.onaudioprocess = null
        processor.disconnect()
    }
}

/**
 * Starts streaming `stream` to Scribe. Returns `{ finish, cancel }` synchronously:
 *   - `finish()` → `Promise<{ provider: 'scribe', sessionId, text, languageCode, keytermCount } | null>`;
 *     null when no session ever started (nothing was transcribed live and nothing should be billed).
 *   - `cancel()` closes everything and discards the take.
 *
 * `onText(text)` gets the whole text heard so far (committed segments plus the current partial, which
 * may still change) until the take is finished or cancelled.
 */
export function startScribeLiveTranscription({
    stream,
    onText,
    requestSession = createScribeRealtimeSession,
    WebSocketImpl = typeof WebSocket !== 'undefined' ? WebSocket : null,
    AudioContextImpl = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null,
    now = () => Date.now(),
} = {}) {
    let session = null
    let socket = null
    let started = false
    let failed = false
    let closed = false
    let context = null
    let detachTap = null
    let resample = null
    let accumulator = []
    const pending = []
    const committed = []
    let partial = ''
    let lastCommitAt = 0
    const waiters = new Set()

    const currentText = () => [...committed, partial.trim()].filter(Boolean).join(' ').trim()
    const reportText = () => {
        if (closed) return
        try {
            onText?.(currentText())
        } catch (error) {
            // The preview is decoration: it must never cost the user the transcript.
            console.warn('[rambler] live text handler failed', error)
        }
    }

    const notify = () => waiters.forEach(waiter => waiter())
    const waitFor = (predicate, timeoutMs) =>
        new Promise(resolve => {
            if (predicate()) return resolve(true)
            const check = () => {
                if (!predicate()) return
                cleanupWaiter()
                resolve(true)
            }
            const timer = setTimeout(() => {
                cleanupWaiter()
                resolve(false)
            }, timeoutMs)
            const cleanupWaiter = () => {
                clearTimeout(timer)
                waiters.delete(check)
            }
            waiters.add(check)
        })

    const send = message => {
        try {
            socket.send(JSON.stringify(message))
        } catch (error) {
            failed = true
        }
    }

    const sendChunk = audioBase64 => {
        if (started && socket && socket.readyState === 1) {
            send({ message_type: 'input_audio_chunk', audio_base_64: audioBase64, commit: false, sample_rate: 16000 })
        } else if (!failed && pending.length < SCRIBE_MAX_PENDING_CHUNKS) {
            pending.push(audioBase64)
        }
    }

    const flushAccumulator = (force = false) => {
        while (accumulator.length >= SCRIBE_CHUNK_SAMPLES || (force && accumulator.length > 0)) {
            const take = accumulator.slice(0, SCRIBE_CHUNK_SAMPLES)
            accumulator = accumulator.slice(take.length)
            sendChunk(int16ToBase64(Int16Array.from(take)))
        }
    }

    const onSamples = floats => {
        if (closed || !resample) return
        const pcm = resample(floats)
        for (let i = 0; i < pcm.length; i++) accumulator.push(pcm[i])
        flushAccumulator(false)
    }

    const stopAudio = () => {
        try {
            detachTap?.()
        } catch (error) {}
        detachTap = null
        try {
            context?.close?.()
        } catch (error) {}
        context = null
    }

    const closeSocket = () => {
        try {
            if (socket && socket.readyState <= 1) socket.close()
        } catch (error) {}
    }

    const onMessage = event => {
        let message
        try {
            message = JSON.parse(event.data)
        } catch (error) {
            return
        }
        const type = message?.message_type
        if (type === 'session_started') {
            started = true
            const keyterms = session?.keyterms || []
            if (keyterms.length) send({ message_type: 'update_keyterms', keyterms })
            while (pending.length) {
                send({
                    message_type: 'input_audio_chunk',
                    audio_base_64: pending.shift(),
                    commit: false,
                    sample_rate: 16000,
                })
            }
        } else if (type === 'partial_transcript') {
            partial = typeof message.text === 'string' ? message.text : ''
            reportText()
        } else if (type === 'committed_transcript' || type === 'committed_transcript_with_timestamps') {
            const text = typeof message.text === 'string' ? message.text.trim() : ''
            if (text) committed.push(text)
            partial = ''
            lastCommitAt = now()
            reportText()
        } else if (SCRIBE_ERROR_TYPES.has(type)) {
            failed = true
            console.warn('[rambler] Scribe live transcription error', { type })
        }
        notify()
    }

    // Audio capture starts immediately, before the session exists, so no speech is lost to the
    // token round trip.
    try {
        if (!AudioContextImpl || !WebSocketImpl) throw new Error('not-supported')
        context = new AudioContextImpl()
        context.resume?.().catch?.(() => {})
        resample = createResampler(context.sampleRate || 48000)
        const source = context.createMediaStreamSource(stream)
        attachPcmTap(context, source, onSamples)
            .then(detach => {
                if (closed) detach()
                else detachTap = detach
            })
            .catch(() => {
                failed = true
            })
    } catch (error) {
        failed = true
    }

    if (!failed) {
        Promise.resolve()
            .then(() => requestSession())
            .then(result => {
                if (closed) return
                session = result
                socket = new WebSocketImpl(buildScribeSocketUrl(result))
                socket.onmessage = onMessage
                socket.onerror = () => {
                    failed = true
                    notify()
                }
                socket.onclose = () => {
                    if (!closed) failed = true
                    notify()
                }
            })
            .catch(error => {
                failed = true
                console.warn('[rambler] Scribe session unavailable, Deepgram will transcribe', {
                    code: error?.code || null,
                })
                notify()
            })
    }

    const result = () => ({
        provider: 'scribe',
        sessionId: session.sessionId,
        text: currentText(),
        languageCode: session.languageCode || '',
        keytermCount: Array.isArray(session.keyterms) ? session.keyterms.length : 0,
    })

    const finish = async () => {
        if (closed) return null
        flushAccumulator(true)
        stopAudio()
        if (!failed && !started) {
            await waitFor(() => started || failed, SCRIBE_START_TIMEOUT_MS)
        }
        if (!started || !session) {
            closed = true
            closeSocket()
            return null
        }
        if (!failed && socket && socket.readyState === 1) {
            const commitsBefore = committed.length
            const sentAt = now()
            const nothingPending = !partial.trim()
            send({ message_type: 'input_audio_chunk', audio_base_64: '', commit: true, sample_rate: 16000 })
            await waitFor(
                () => failed || committed.length > commitsBefore || (lastCommitAt >= sentAt && !partial),
                nothingPending ? SCRIBE_IDLE_COMMIT_TIMEOUT_MS : SCRIBE_FINAL_COMMIT_TIMEOUT_MS
            )
        }
        closed = true
        closeSocket()
        // A session that broke mid-take has an incomplete transcript. Hand back the session (it was
        // used, so it is billed) with no text, so the server transcribes the full recording.
        if (failed) return { ...result(), text: '' }
        return result()
    }

    const cancel = () => {
        if (closed) return
        closed = true
        stopAudio()
        closeSocket()
        notify()
    }

    return { finish, cancel }
}
