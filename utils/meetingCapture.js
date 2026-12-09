import { acquireDictationStream, rememberLastUsedInputDevice } from '../hooks/rambleMicCapture'
import { keepScreenAwake } from './screenWakeLock'
import { createMeetingChunker, MEETING_WORKLET } from './meetingAudio'

// The worklet posts 100ms of PCM at a time. A level older than this means the capture stopped
// delivering samples, and the recording waveform must then stop claiming to hear anything.
export const MEETING_LEVEL_STALE_MS = 600

/** Peak of one PCM window, 0..1 (16-bit samples). */
export function meetingPcmPeak(pcm) {
    let peak = 0
    for (let index = 0; index < pcm.length; index += 1) {
        const amplitude = Math.abs(pcm[index])
        if (amplitude > peak) peak = amplitude
    }
    return Math.min(1, peak / 32768)
}

export function isMeetingCaptureSupported() {
    return (
        typeof window !== 'undefined' &&
        !!window.AudioWorkletNode &&
        !!window.AudioContext &&
        !!navigator.mediaDevices?.getUserMedia &&
        !!navigator.locks?.request &&
        typeof indexedDB !== 'undefined'
    )
}

export function createMeetingCapture({ onChunk, onError, onStopped, onLevel }) {
    let stopped = false
    let stream, context, source, node, releaseWakeLock, timer, moduleUrl
    let stopPromise
    let resolveFlush
    let signal = false
    // AT-3251: the live level for the recording waveform, read from the PCM the worklet already
    // posts — no second analyser and no second microphone. `null` until samples arrive.
    let level = null
    let levelAt = 0
    const chunker = createMeetingChunker(onChunk)
    const fail = code => {
        onError(code)
        stop()
    }
    const stop = () => {
        if (stopPromise) return stopPromise
        stopped = true
        clearInterval(timer)
        // Flush the worklet BEFORE disconnecting/stopping tracks, then flush the last WAV.
        stopPromise = (async () => {
            if (node && context.state === 'running') {
                await new Promise(resolve => {
                    const timeout = setTimeout(() => {
                        onError('capture-interrupted')
                        resolve()
                    }, 2000)
                    resolveFlush = () => {
                        clearTimeout(timeout)
                        resolve()
                    }
                    node.port.postMessage('stop')
                })
            }
            chunker.flush()
            node?.disconnect()
            source?.disconnect()
            stream?.getTracks().forEach(track => track.stop())
            releaseWakeLock?.()
            if (context && context.state !== 'closed') await context.close().catch(() => {})
            if (moduleUrl) URL.revokeObjectURL(moduleUrl)
            onStopped()
        })()
        return stopPromise
    }

    return {
        stop,
        /** Live peak 0..1 of the last PCM window; `null` when it cannot be known (see above). */
        getLevel() {
            if (stopped || level === null || Date.now() - levelAt > MEETING_LEVEL_STALE_MS) return null
            return level
        },
        async start() {
            try {
                context = new window.AudioContext()
                await context.resume()
                const acquired = await acquireDictationStream({
                    requestStream: audio => navigator.mediaDevices.getUserMedia({ audio }),
                })
                stream = acquired.stream
                acquired.monitor?.close()
                if (stopped) {
                    stream.getTracks().forEach(track => track.stop())
                    return false
                }
                rememberLastUsedInputDevice({ deviceId: acquired.deviceId, label: acquired.deviceLabel })
                moduleUrl = URL.createObjectURL(new Blob([MEETING_WORKLET], { type: 'text/javascript' }))
                await context.audioWorklet.addModule(moduleUrl)
                if (stopped) return false
                node = new window.AudioWorkletNode(context, 'meeting-pcm')
                source = context.createMediaStreamSource(stream)
                node.port.onmessage = ({ data }) => {
                    if (data.stopped) return resolveFlush?.()
                    if (!data.pcm) return
                    const pcm = data.pcm
                    chunker.push(pcm)
                    signal = signal || pcm.some(value => Math.abs(value) > 100)
                    level = meetingPcmPeak(pcm)
                    levelAt = Date.now()
                }
                node.onprocessorerror = () => fail('capture-interrupted')
                stream.getAudioTracks().forEach(track => {
                    track.onended = () => fail('capture-interrupted')
                    track.onmute = () => fail('capture-interrupted')
                })
                context.onstatechange = () => {
                    if (!stopped && context.state !== 'running') fail('capture-interrupted')
                }
                // The processor writes no output, so the graph stays alive without mic playback.
                source.connect(node)
                node.connect(context.destination)
                releaseWakeLock = keepScreenAwake()
                timer = setInterval(() => {
                    onLevel?.(signal)
                    signal = false
                    if (stream.getAudioTracks().some(track => track.readyState !== 'live')) fail('capture-interrupted')
                }, 1000)
                return acquired.deviceLabel || ''
            } catch (error) {
                if (!stopped) fail(error.name === 'NotAllowedError' ? 'permission-denied' : 'capture-interrupted')
                await stop()
                return false
            }
        },
    }
}
