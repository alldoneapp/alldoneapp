import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import { useActiveMeetingRecording } from '../../hooks/useMeetingRecorder'
import useWorkspaceViewport from '../../hooks/useWorkspaceViewport'
import { translate } from '../../i18n/TranslationService'
import URLTrigger from '../../URLSystem/URLTrigger'
import { getDvNoteTabLink } from '../../utils/LinkingHelper'
import meetingRecorderService from '../../utils/meetingRecorderService'
import { getSafeAreaEdgeOffsets } from '../../utils/modalSafeArea'
import NavigationService from '../../utils/NavigationService'
import useWindowSize from '../../utils/useWindowSize'
import { revealWorkspace } from '../../utils/workspaceReveal'
import Icon from '../Icon'
import { getMeetingStatusKey, MEETING_ERROR_KEYS } from '../NotesView/NotesDV/EditorView/MeetingMicrophoneStatus'
import { formatNoteRecordingElapsed } from '../NotesView/NotesDV/EditorView/NoteRecordingButtons'
import styles, { colors } from '../styles/global'
import RecordingWaveform, { RecordingPulseDot } from '../UIControls/RecordingWaveform'

const EDGE_GAP = 8
const DRAG_THRESHOLD = 4

// Where the user moved the bar. For this page only: another window has another free corner.
let movedTo = null

const clamp = (value, min, max) => Math.max(min, Math.min(value, Math.max(min, max)))

/** Nothing on a screen is always free, so the bar can be moved out of the way. */
function useDragging(barRef) {
    const [position, setPosition] = useState(movedTo)
    const drag = useRef(null)
    const suppressClick = useRef(false)

    const onPointerDown = event => {
        const box = barRef.current?.getBoundingClientRect?.()
        if (!box || (event.button ?? 0) !== 0) return
        suppressClick.current = false
        drag.current = { x: event.clientX, y: event.clientY, left: box.left, top: box.top, box, moving: false }
    }
    useEffect(() => {
        const move = event => {
            const start = drag.current
            if (!start) return
            const x = event.clientX - start.x
            const y = event.clientY - start.y
            if (!start.moving && Math.hypot(x, y) < DRAG_THRESHOLD) return
            start.moving = true
            suppressClick.current = true
            movedTo = {
                left: clamp(start.left + x, EDGE_GAP, window.innerWidth - start.box.width - EDGE_GAP),
                top: clamp(start.top + y, EDGE_GAP, window.innerHeight - start.box.height - EDGE_GAP),
            }
            setPosition(movedTo)
        }
        const end = () => {
            drag.current = null
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', end)
        window.addEventListener('pointercancel', end)
        return () => {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', end)
            window.removeEventListener('pointercancel', end)
        }
    }, [])
    // The end of a drag is also a click on whatever is under the finger.
    const unlessDragged = action => () => {
        if (!suppressClick.current) action()
        suppressClick.current = false
    }
    return { position, onPointerDown, unlessDragged }
}

const PauseGlyph = () => (
    <View style={{ flexDirection: 'row' }}>
        <View style={localStyles.pauseLine} />
        <View style={[localStyles.pauseLine, { marginLeft: 4 }]} />
    </View>
)

const BarButton = ({ label, onPress, disabled, children }) => (
    <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={label}
        dataSet={{ recordingBarButton: true }}
        style={[localStyles.button, disabled && { opacity: 0.5 }]}
        onPress={onPress}
        disabled={disabled}
    >
        {children}
    </TouchableOpacity>
)

/**
 * The running recording while its note is not on screen (AT-3398): pause, continue, stop, and the way
 * back to the note. After the end it stays until the last text has reached the note, or says why not.
 */
export default function MeetingRecordingBar() {
    useWindowSize()
    const userId = useSelector(state => state.loggedUser.uid)
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const workspace = useWorkspaceViewport()
    const recording = useActiveMeetingRecording()
    const [dismissed, setDismissed] = useState('')
    const barRef = useRef(null)
    const { position, onPointerDown, unlessDragged } = useDragging(barRef)

    useEffect(() => {
        if (!userId || isAnonymous) return
        meetingRecorderService
            .recover(userId)
            .catch(error => console.warn('Stored recordings could not be read', error))
    }, [userId, isAnonymous])

    if (!recording) return null
    // The note shows its own banner, unless the assistant covers it.
    if (recording.editorOpen && !workspace.hidden) return null

    const { phase, noteId, projectId, title, interrupted } = recording
    const running = phase !== 'idle' && phase !== 'unavailable'
    const error = recording.error || recording.captureError
    const state = `${noteId}:${error}`
    if (!running && dismissed === state) return null

    const openNote = () => {
        revealWorkspace()
        URLTrigger.processUrl(NavigationService, getDvNoteTabLink(projectId, noteId, 'notes'))
    }
    const detail = error
        ? translate(MEETING_ERROR_KEYS[error] || 'Meeting microphone retry error')
        : phase === 'paused' && interrupted
          ? translate('Meeting recording interrupted hint')
          : running && recording.microphoneLost
            ? translate('Meeting recording without microphone')
            : ''
    const { top, left, right } = getSafeAreaEdgeOffsets()
    const place = position
        ? { left: clamp(position.left, EDGE_GAP, window.innerWidth - 120), top: position.top }
        : { left: EDGE_GAP + left, right: EDGE_GAP + right, top: EDGE_GAP + top, alignItems: 'center' }

    return (
        <View style={[localStyles.place, place]} pointerEvents="box-none">
            <View
                ref={barRef}
                role="region"
                aria-label={translate('Meeting recording')}
                testID="meeting-recording-bar"
                style={localStyles.bar}
                onPointerDown={onPointerDown}
            >
                <View style={localStyles.row}>
                    {phase === 'recording' ? (
                        <>
                            <RecordingPulseDot tint={colors.UtilityRed200} size={8} />
                            <RecordingWaveform
                                getInputLevel={recording.getInputLevel}
                                tint={colors.UtilityRed200}
                                barCount={5}
                                height={16}
                                testID="meeting-recording-bar-waveform"
                            />
                        </>
                    ) : (
                        <View style={localStyles.stillDot} />
                    )}
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={translate('Open recorded note')}
                        style={localStyles.note}
                        onPress={unlessDragged(openNote)}
                        disabled={!noteId}
                    >
                        <Text style={[styles.subtitle2, { color: colors.Text01 }]} numberOfLines={1}>
                            {running
                                ? `${phase === 'recording' ? '' : `${translate(getMeetingStatusKey(recording))} · `}${formatNoteRecordingElapsed(recording.elapsed)}`
                                : `${translate(getMeetingStatusKey(recording))}${recording.pending ? ` · ${recording.pending}` : ''}`}
                        </Text>
                        <Text style={[styles.caption2, { color: colors.Text03 }]} numberOfLines={1}>
                            {title || translate('Note')}
                        </Text>
                    </TouchableOpacity>
                    {phase === 'recording' && recording.pause && (
                        <BarButton label={translate('Pause')} onPress={unlessDragged(recording.pause)}>
                            <PauseGlyph />
                        </BarButton>
                    )}
                    {phase === 'paused' && (
                        <BarButton label={translate('Continue')} onPress={unlessDragged(recording.resume)}>
                            <Icon name="mic" size={16} color={colors.Text02} />
                        </BarButton>
                    )}
                    {running && (
                        <BarButton
                            label={translate('Stop')}
                            onPress={unlessDragged(recording.stop)}
                            disabled={phase === 'stopping'}
                        >
                            <View style={localStyles.stopSquare} />
                        </BarButton>
                    )}
                    {!running && (
                        <BarButton label={translate('Close')} onPress={unlessDragged(() => setDismissed(state))}>
                            <Icon name="x" size={16} color={colors.Text02} />
                        </BarButton>
                    )}
                </View>
                {!!detail && (
                    <View style={localStyles.detail} role="status">
                        <Text style={[styles.caption1, { color: colors.Text02 }]}>{detail}</Text>
                        {!!error && (
                            <TouchableOpacity
                                accessibilityRole="button"
                                onPress={unlessDragged(error === 'note-missing' ? recording.discard : recording.retry)}
                            >
                                <Text style={[styles.caption1, { color: colors.UtilityBlue200 }]}>
                                    {translate(error === 'note-missing' ? 'Delete recorded audio' : 'Retry')}
                                </Text>
                            </TouchableOpacity>
                        )}
                    </View>
                )}
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    place: {
        position: 'fixed',
        zIndex: 100001,
    },
    bar: {
        maxWidth: 360,
        borderRadius: 12,
        paddingVertical: 4,
        paddingLeft: 12,
        paddingRight: 4,
        backgroundColor: colors.SurfaceRaised,
        boxShadow: '0px 4px 16px rgba(0,0,0,0.16), 0px 0px 0px 1px rgba(127,137,153,0.24)',
        cursor: 'grab',
        touchAction: 'none',
        userSelect: 'none',
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    note: {
        flexShrink: 1,
        minWidth: 0,
        paddingRight: 4,
    },
    button: {
        width: 40,
        height: 40,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    stillDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: colors.Text03,
    },
    pauseLine: {
        width: 4,
        height: 14,
        borderRadius: 1,
        backgroundColor: colors.Text02,
    },
    stopSquare: {
        width: 14,
        height: 14,
        borderRadius: 2,
        backgroundColor: colors.UtilityRed200,
    },
    detail: {
        paddingRight: 8,
        paddingBottom: 6,
        gap: 4,
    },
})
