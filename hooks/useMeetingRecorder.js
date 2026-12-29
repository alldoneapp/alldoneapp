import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import meetingRecorderService, { IDLE_RECORDING } from '../utils/meetingRecorderService'
import useIosMeetingRecording from './useIosMeetingRecording'

/**
 * The note editor's end of the app-wide recorder (utils/meetingRecorderService.js).
 *
 * `writable`: the user may edit this note. Losing that ends the recording.
 * `ready`: the editor has the note loaded and can take text. Closing the editor ends nothing.
 * Opening a note resumes stored audio, never microphone access.
 */
export default function useMeetingRecorder({
    userId,
    noteId,
    projectId,
    title,
    ready,
    writable,
    persist,
    getInsertionTarget,
    onScreenStarted,
    applyUpdate,
}) {
    const owner = `${userId}:${noteId}`
    const callbacks = useRef({})
    callbacks.current = { persist, getInsertionTarget, onScreenStarted, applyUpdate }
    const attachment = useRef(null)
    const editorState = {
        ready: !!ready,
        writable: !!writable,
        title,
        persist: chunk => callbacks.current.persist(chunk),
        getInsertionTarget: () => callbacks.current.getInsertionTarget?.(),
        onScreenStarted: () => callbacks.current.onScreenStarted?.(),
        applyUpdate: update => callbacks.current.applyUpdate?.(update),
    }

    useEffect(() => {
        if (!userId || !noteId) return undefined
        attachment.current = meetingRecorderService.attachEditor({ userId, noteId, projectId }, editorState)
        return () => {
            attachment.current.detach()
            attachment.current = null
        }
    }, [userId, noteId, projectId])
    useEffect(() => {
        attachment.current?.set(editorState)
    }, [userId, noteId, projectId, ready, writable, title])

    const state = useSyncExternalStore(
        meetingRecorderService.subscribe,
        () => meetingRecorderService.getState(owner),
        () => IDLE_RECORDING
    )
    const otherRecording = useSyncExternalStore(
        meetingRecorderService.subscribe,
        () => meetingRecorderService.isRecordingElsewhere(owner),
        () => false
    )
    const iosRecording = useIosMeetingRecording()
    const actions = useMeetingRecorderActions(owner)
    // Someone who may not edit the note sees nothing of its recordings.
    return { ...(writable ? state : IDLE_RECORDING), otherRecording: otherRecording || !!iosRecording, ...actions }
}

function useMeetingRecorderActions(owner) {
    return useMemo(
        () => ({
            start: source => meetingRecorderService.start(owner, source),
            pause: () => meetingRecorderService.pause(owner),
            resume: () => meetingRecorderService.resume(owner),
            stop: () => meetingRecorderService.stop(owner),
            retry: () => meetingRecorderService.retry(owner),
            discard: () => meetingRecorderService.discard(owner),
            // Getters, not state: a level polled every frame must not render anything (AT-3251).
            getInputLevel: () => meetingRecorderService.getInputLevel(owner),
            getDisplayTrack: () => meetingRecorderService.getDisplayTrack(owner),
        }),
        [owner]
    )
}

/** The recording to show while its note is not on screen, or `null`. */
export function useActiveMeetingRecording() {
    const active = useSyncExternalStore(meetingRecorderService.subscribe, meetingRecorderService.getActive, () => null)
    const actions = useMeetingRecorderActions(active ? `${active.userId}:${active.noteId}` : '')
    const iosRecording = useIosMeetingRecording()
    // The iPhone's own recording has no note yet, and nothing to pause it.
    if (iosRecording) return iosRecording
    return active ? { ...active, ...actions } : null
}
