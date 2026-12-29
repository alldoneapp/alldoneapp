import { useSyncExternalStore } from 'react'

import { IDLE_RECORDING } from '../utils/meetingRecorderService'

// AT-3399: kept apart from utils/iosMeetingRecorder.js, which feeds it and pulls in much more.
let current = IDLE_RECORDING
const listeners = new Set()
const subscribe = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

export const setIosMeetingRecording = next => {
    if (Object.keys(next).every(key => next[key] === current[key])) return
    current = next
    listeners.forEach(listener => listener())
}

/** The meeting the iPhone is recording right now, for the bar and the note's own buttons, or `null`. */
export default function useIosMeetingRecording() {
    const state = useSyncExternalStore(
        subscribe,
        () => current,
        () => IDLE_RECORDING
    )
    return state.phase === 'idle' ? null : state
}
