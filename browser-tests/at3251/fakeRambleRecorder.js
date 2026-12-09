import { useCallback, useEffect, useRef, useState } from 'react'
import { syntheticLevel } from './level'

// Same surface as hooks/useRambleRecorder. `start()` takes 350ms to "open the microphone" — the
// window in which the UI must NOT show a recording yet — and then records until stop/cancel.
export const RAMBLE_MAX_DURATION_SECONDS = 300
export const isDictationSupported = () => true

const OPEN_MS = 350

export default function useRambleRecorder({ onComplete }) {
    const [isRecording, setIsRecording] = useState(false)
    const [elapsedSeconds, setElapsedSeconds] = useState(0)
    const recordingRef = useRef(false)
    const timerRef = useRef(null)
    const openingRef = useRef(null)
    const startedAtRef = useRef(0)
    const onCompleteRef = useRef(onComplete)
    onCompleteRef.current = onComplete

    const publish = state => {
        window.__recorderState = state
    }
    useEffect(() => {
        publish('idle')
        return () => {
            clearInterval(timerRef.current)
            clearTimeout(openingRef.current)
        }
    }, [])

    const halt = () => {
        clearInterval(timerRef.current)
        clearTimeout(openingRef.current)
        openingRef.current = null
        recordingRef.current = false
        setIsRecording(false)
        setElapsedSeconds(0)
    }

    const start = useCallback(() => {
        if (recordingRef.current || openingRef.current) return
        publish('opening')
        openingRef.current = setTimeout(() => {
            openingRef.current = null
            recordingRef.current = true
            startedAtRef.current = Date.now()
            setIsRecording(true)
            publish('recording')
            const initial = Number(new URLSearchParams(window.location.search).get('elapsed') || 0)
            setElapsedSeconds(initial)
            timerRef.current = setInterval(() => setElapsedSeconds(previous => previous + 1), 1000)
        }, OPEN_MS)
    }, [])

    const stop = useCallback((options = {}) => {
        if (openingRef.current) {
            halt()
            publish('idle')
            return false
        }
        if (!recordingRef.current) return false
        if (options.minDurationMs && Date.now() - startedAtRef.current < options.minDurationMs) {
            halt()
            publish('idle')
            return false
        }
        halt()
        publish('stopped')
        setTimeout(
            () =>
                onCompleteRef.current?.({
                    audioBase64: 'data:audio/webm;base64,AAAA',
                    mimeType: 'audio/webm',
                    durationSeconds: 4,
                }),
            0
        )
        return true
    }, [])

    const cancel = useCallback(() => {
        halt()
        publish('idle')
    }, [])

    const getInputLevel = useCallback(() => (recordingRef.current ? syntheticLevel() : null), [])

    return { isRecording, elapsedSeconds, start, stop, cancel, getInputLevel }
}
