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

/** Tab/screen audio additionally needs display capture, which phones do not have. */
export function isMeetingScreenCaptureSupported() {
    return isMeetingCaptureSupported() && !!navigator.mediaDevices?.getDisplayMedia
}

// Without a user gesture (the automatic resume after a call) iOS can leave `resume()` pending forever.
const CONTEXT_RESUME_TIMEOUT_MS = 3000
const FLUSH_TIMEOUT_MS = 2000
export const MICROPHONE_REATTACH_DELAY_MS = 1500
// A phone call mutes the track instead of ending it. One that was already muted when it was opened
// never reports `mute`, so the state is checked as well.
const MUTED_CHECKS_BEFORE_INTERRUPTION = 2

const stopTracks = stream => stream?.getTracks().forEach(track => track.stop())

async function resumeContext(context) {
    let timeout
    await Promise.race([
        context.resume(),
        new Promise(resolve => {
            timeout = setTimeout(resolve, CONTEXT_RESUME_TIMEOUT_MS)
        }),
    ])
    clearTimeout(timeout)
    if (context.state !== 'running') throw new Error('capture-interrupted')
}

/**
 * One recording, from the microphone or from a shared tab/screen mixed with the microphone.
 *
 * `pause()` hands over the audio captured so far and lets go of the microphone; `resume()` opens it
 * again. A shared tab stays shared while paused, because picking it again needs the user.
 * An interruption (a phone call, an unplugged device) is a pause nobody asked for: `onInterrupted`,
 * and the caller decides when to resume. Only `stop()`, the end of the shared tab and a failed
 * `start()` end the recording (`onStopped`).
 */
export function createMeetingCapture({
    source = 'microphone',
    onChunk,
    onError,
    onInterrupted,
    onMicrophoneLost,
    onStopped,
    onLevel,
}) {
    const screen = source === 'screen'
    let stopped = false
    let graph = null
    let microphone = null
    let display = null
    let closing = Promise.resolve()
    let stopPromise
    // AT-3251: the live level for the recording waveform, read from the PCM the worklet already
    // posts — no second analyser and no second microphone. `null` until samples arrive.
    let level = null
    let levelAt = 0
    const chunker = createMeetingChunker(onChunk)

    const closeGraph = current => {
        if (!current || current.closing) return closing
        current.closing = true
        if (graph === current) graph = null
        clearInterval(current.timer)
        clearTimeout(current.reattachTimer)
        navigator.mediaDevices?.removeEventListener?.('devicechange', current.reattach)
        // Flush the worklet BEFORE disconnecting/stopping tracks, then flush the last WAV.
        closing = (async () => {
            if (current.node && current.context.state === 'running') {
                await new Promise(resolve => {
                    const timeout = setTimeout(() => {
                        if (stopped) onError('capture-interrupted')
                        resolve()
                    }, FLUSH_TIMEOUT_MS)
                    current.flushed = () => {
                        clearTimeout(timeout)
                        resolve()
                    }
                    current.node.port.postMessage('stop')
                })
            }
            chunker.flush()
            level = null
            current.node?.disconnect()
            current.inputs.forEach(input => input.disconnect())
            stopTracks(microphone)
            microphone = null
            if (stopped) {
                stopTracks(display)
                display = null
            } else display?.getAudioTracks().forEach(track => (track.enabled = false))
            current.releaseWakeLock?.()
            if (current.context.state !== 'closed') await current.context.close().catch(() => {})
            if (current.moduleUrl) URL.revokeObjectURL(current.moduleUrl)
        })()
        return closing
    }

    const stop = () => {
        if (stopPromise) return stopPromise
        stopped = true
        stopPromise = (async () => {
            await closeGraph(graph)
            // Paused: the microphone is already closed, the shared tab is not.
            stopTracks(microphone)
            stopTracks(display)
            microphone = display = null
            onStopped()
        })()
        return stopPromise
    }

    const interrupt = current => {
        if (stopped || graph !== current) return
        onInterrupted?.()
        closeGraph(current)
    }

    const connect = (current, stream) => {
        const input = current.context.createMediaStreamSource(stream)
        input.connect(current.node)
        current.inputs.push(input)
        return input
    }

    const watchMicrophone = current => {
        microphone.getAudioTracks().forEach(track => {
            track.onended = () => {
                if (!screen) return interrupt(current)
                if (graph !== current) return
                // The shared tab still records. Say that the own voice is missing and get it back.
                stopTracks(microphone)
                microphone = null
                onMicrophoneLost?.(true)
                current.reattach()
            }
            if (!screen) track.onmute = () => interrupt(current)
        })
    }

    // Resolves to the device label, or to `null` when the recording ended meanwhile.
    const acquire = async current => {
        const alive = () => !stopped && graph === current
        if (!screen) {
            const acquired = await acquireDictationStream({
                requestStream: audio => navigator.mediaDevices.getUserMedia({ audio }),
            })
            acquired.monitor?.close()
            if (!alive()) {
                stopTracks(acquired.stream)
                return null
            }
            microphone = acquired.stream
            rememberLastUsedInputDevice({ deviceId: acquired.deviceId, label: acquired.deviceLabel })
            return acquired.deviceLabel || ''
        }
        let voice
        if (display) {
            voice = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null)
        } else {
            // Both prompts at once: the display picker needs the user's click, and waiting for one
            // prompt before showing the other could outlive it.
            const voiceRequest = navigator.mediaDevices.getUserMedia({ audio: true }).catch(error => {
                console.warn('Could not get microphone access', error)
                return null
            })
            let shared
            try {
                shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
            } catch (error) {
                voiceRequest.then(stopTracks)
                throw error
            }
            voice = await voiceRequest
            if (!alive() || !shared.getAudioTracks().length) {
                stopTracks(shared)
                stopTracks(voice)
                if (alive()) throw new Error('no-shared-audio')
                return null
            }
            display = shared
            // Ended from the browser's own "Stop sharing", or the tab was closed.
            display.getTracks().forEach(track => (track.onended = stop))
        }
        if (!alive()) {
            stopTracks(voice)
            return null
        }
        display.getAudioTracks().forEach(track => (track.enabled = true))
        microphone = voice
        onMicrophoneLost?.(!voice)
        return display.getAudioTracks()[0]?.label || ''
    }

    // Resolves to the device label, or to `false` when the recording was stopped or paused meanwhile.
    const open = async () => {
        const current = { context: new window.AudioContext(), inputs: [] }
        graph = current
        const alive = () => !stopped && graph === current
        try {
            await resumeContext(current.context)
            const label = await acquire(current)
            if (label === null || !alive()) return false
            current.moduleUrl = URL.createObjectURL(new Blob([MEETING_WORKLET], { type: 'text/javascript' }))
            await current.context.audioWorklet.addModule(current.moduleUrl)
            if (!alive()) return false
            const node = new window.AudioWorkletNode(current.context, 'meeting-pcm')
            current.node = node
            let signal = false
            node.port.onmessage = ({ data }) => {
                if (data.stopped) return current.flushed?.()
                if (!data.pcm) return
                const pcm = data.pcm
                chunker.push(pcm)
                signal = signal || pcm.some(value => Math.abs(value) > 100)
                level = meetingPcmPeak(pcm)
                levelAt = Date.now()
            }
            node.onprocessorerror = () => interrupt(current)
            current.context.onstatechange = () => {
                if (current.context.state !== 'running') interrupt(current)
            }
            current.reattach = () => {
                clearTimeout(current.reattachTimer)
                current.reattachTimer = setTimeout(async () => {
                    if (graph !== current || microphone) return
                    const voice = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null)
                    if (!voice) return
                    if (graph !== current || microphone) return stopTracks(voice)
                    microphone = voice
                    connect(current, voice)
                    watchMicrophone(current)
                    onMicrophoneLost?.(false)
                }, MICROPHONE_REATTACH_DELAY_MS)
            }
            if (screen) {
                navigator.mediaDevices.addEventListener?.('devicechange', current.reattach)
                // Only the sound: the worklet sums its inputs like a mixer.
                connect(current, new window.MediaStream(display.getAudioTracks()))
            }
            if (microphone) {
                connect(current, microphone)
                watchMicrophone(current)
            }
            // The processor writes no output, so the graph stays alive without mic playback.
            node.connect(current.context.destination)
            current.releaseWakeLock = keepScreenAwake()
            let mutedChecks = 0
            current.timer = setInterval(() => {
                onLevel?.(signal)
                signal = false
                if (screen) return
                const tracks = microphone?.getAudioTracks() || []
                mutedChecks = tracks.some(track => track.muted) ? mutedChecks + 1 : 0
                if (
                    mutedChecks >= MUTED_CHECKS_BEFORE_INTERRUPTION ||
                    tracks.some(track => track.readyState !== 'live')
                )
                    interrupt(current)
            }, 1000)
            return label
        } catch (error) {
            if (!alive()) return false
            await closeGraph(current)
            throw error
        }
    }

    return {
        stop,
        /** Live peak 0..1 of the last PCM window; `null` when it cannot be known (see above). */
        getLevel() {
            if (!graph || level === null || Date.now() - levelAt > MEETING_LEVEL_STALE_MS) return null
            return level
        },
        /** The picture of the shared tab/screen, for a screenshot. */
        getDisplayTrack: () => display?.getVideoTracks()[0] || null,
        pause: () => closeGraph(graph),
        /** Resolves to the device label, or to `false` when the microphone is still not available. */
        async resume() {
            await closing
            if (stopped || graph) return false
            try {
                return await open()
            } catch (error) {
                return false
            }
        },
        async start() {
            try {
                return await open()
            } catch (error) {
                if (!stopped) {
                    onError(
                        error.name === 'NotAllowedError'
                            ? 'permission-denied'
                            : error.message === 'no-shared-audio'
                              ? 'no-shared-audio'
                              : 'capture-interrupted'
                    )
                }
                await stop()
                return false
            }
        },
    }
}
