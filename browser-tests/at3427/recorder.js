// Same surface as hooks/useRambleRecorder. The words come from window.__speak(text).
import { useRef, useState } from 'react'

export const isDictationSupported = () => true

export default function useRambleRecorder({ onComplete, onLiveText }) {
    const [isRecording, setRecording] = useState(false)
    const recording = useRef(false)
    const liveText = useRef(onLiveText)
    liveText.current = onLiveText
    return {
        isRecording,
        isFinishing: false,
        elapsedSeconds: isRecording ? 7 : 0,
        getInputLevel: () => 0.12,
        start: () => {
            recording.current = true
            setRecording(true)
            liveText.current?.('')
            window.__speak = text => liveText.current?.(text)
        },
        stop: () => {
            if (!recording.current) return false
            recording.current = false
            setRecording(false)
            onComplete({ audioBase64: 'fixture', mimeType: 'audio/webm', durationSeconds: 7 })
            return true
        },
        cancel: () => {
            recording.current = false
            setRecording(false)
        },
    }
}
