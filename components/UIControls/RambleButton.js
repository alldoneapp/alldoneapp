import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ActivityIndicator, Animated, StyleSheet, Text, TouchableOpacity } from 'react-native'

import Icon from '../Icon'
import styles, { colors } from '../styles/global'
import useRambleRecorder from '../../hooks/useRambleRecorder'
import useEscapeKey from '../../hooks/useEscapeKey'
import usePushToTalkGesture from '../../hooks/usePushToTalkGesture'
import RambleHoldOverlay from './RambleHoldOverlay'
import RecordingWaveform, { RecordingPulseDot } from './RecordingWaveform'
import { HAPTIC_CANCEL_ARMED_MS, HAPTIC_CANCEL_DISARMED_MS, vibrate } from '../../utils/haptics'
import {
    POINTER_CLICK_SUPPRESSION_MS,
    PUSH_TO_TALK_DISCARD,
    PUSH_TO_TALK_MIN_RECORDING_MS,
    PUSH_TO_TALK_STOP,
    PUSH_TO_TALK_SUBMIT,
    isCancelArmed,
    resolveCancelProgress,
    resolvePushToTalkRelease,
} from './pushToTalk'
import { processRamble } from '../../utils/backends/Rambler/ramblerBackend'
import { warmRambleBackend } from '../../utils/ramblerWarmup'
import { runWithLoading } from '../../utils/redux/loadingOperation'
import { translate } from '../../i18n/TranslationService'
import { swallowNextClick } from '../../utils/swallowNextClick'
import store from '../../redux/store'
import { setShowLimitedFeatureModal } from '../../redux/actions'

// A pointer press leaves a trailing `click`; react-native-web turns that into `onPress`, which
// would toggle the recorder a second time right after the gesture already handled the release.
// Defined in the pure pushToTalk module so lightweight hosts (AddTaskTag) can share it.
export { POINTER_CLICK_SUPPRESSION_MS }

/**
 * How long a press has to last before the hold overlay (AT-2408) appears. Comfortably above an
 * intentional tap (~80-150ms) so tapping the mic to start a normal dictation does not flash a ring
 * across the screen, and comfortably below `PUSH_TO_TALK_HOLD_MS` (400) so the overlay is always
 * already up by the time the press counts as a hold.
 */
export const RAMBLE_HOLD_OVERLAY_DELAY_MS = 200

export const RAMBLE_PHASE_IDLE = 'idle'
export const RAMBLE_PHASE_RECORDING = 'recording'
export const RAMBLE_PHASE_PROCESSING = 'processing'

export function formatRambleElapsed(elapsedSeconds) {
    const minutes = Math.floor(elapsedSeconds / 60)
    const seconds = elapsedSeconds % 60
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`
}

/**
 * Tells the user why a recorded take produced no text. Shared by the in-place path and the
 * background path (PT-5424), which runs after the input that recorded it is gone.
 */
export function reportRambleProcessingError(error, deviceLabel) {
    console.error('Ramble processing error:', error)
    if (error?.code === 'offline') {
        // The recording cannot be queued; the connection toast already explains offline.
    } else if (
        error?.code === 'functions/resource-exhausted' ||
        error?.code === 'resource-exhausted' ||
        error?.message?.includes('Insufficient Gold')
    ) {
        store.dispatch(
            setShowLimitedFeatureModal({
                title: translate('Not enough Gold'),
                description: translate(
                    'You do not have enough Gold to transcribe this audio. Please upgrade or buy more Gold.'
                ),
            })
        )
    } else if (error?.message?.includes('EMPTY_TRANSCRIPT')) {
        // A microphone can be alive and still be the WRONG one: it records the room while the user
        // talks into another device, which passes every local check and only fails here. Naming the
        // device we listened to is the difference between a dead end and an obvious fix.
        alert(
            deviceLabel
                ? translate('No speech detected on the microphone', { device: deviceLabel })
                : translate('No speech detected')
        )
    } else {
        alert(translate('Could not process dictation'))
    }
}

/**
 * PT-5424: transcribe a take whose input is already gone and hand the text to `submit` (for the
 * floating "+" that is "create the task"). Runs under the app's bottom-left loading spinner, so the
 * board shows that something is still on its way while the user can already hold "+" again for the
 * next task. Every failure is reported — a closed popup must never mean a silently lost task.
 */
export function runDetachedRambleSubmit({
    projectId,
    targetKind,
    currentText = '',
    audioBase64,
    mimeType,
    durationSeconds,
    deviceLabel,
    liveTranscription,
    submit,
    // PT-5425: told when no text could be handed to `submit` (the transcription failed or came back
    // empty) or `submit` threw, after the user has been told why — the host puts its draft back.
    onFailed,
}) {
    const fail = () => {
        try {
            onFailed?.()
        } catch (error) {
            console.error('Background dictation failure handler failed:', error)
        }
    }
    return runWithLoading('dictated-background-submit', async () => {
        let result
        try {
            result = await processRamble({
                projectId,
                audio: audioBase64,
                mimeType,
                targetKind,
                currentText,
                durationSeconds,
                language: store.getState().loggedUser?.language,
                liveTranscription,
            })
        } catch (error) {
            reportRambleProcessingError(error, deviceLabel)
            fail()
            return
        }
        if (!result?.text) {
            fail()
            return
        }
        // The submit reports its own failures: it is the only layer that knows what "send" means.
        // This catch is only the backstop for one that throws instead.
        try {
            await submit(result.text)
        } catch (error) {
            console.error('Background dictation submit failed:', error)
            alert(translate('Could not process dictation'))
            fail()
        }
    })
}

/**
 * Records a ramble, sends it through `processRambleSecondGen`, and hands the cleaned text to the
 * caller. Shared between the CustomTextInput3 overlay button and the notes editor toolbar, which
 * render their own chrome around the same phases.
 */
export function useRambleController({
    projectId,
    targetKind = 'generic',
    getCurrentText,
    onTextReady,
    onSubmit,
    claimBackgroundSubmit,
    onLiveTextChange,
}) {
    const [processing, setProcessing] = useState(false)
    // AT-3427: what Scribe has heard so far. It stays up until the cleaned text takes its place.
    const [heardText, setHeardText] = useState('')
    const onLiveTextChangeRef = useRef(onLiveTextChange)
    onLiveTextChangeRef.current = onLiveTextChange

    // Armed by a push-to-talk release and consumed by the completion below, so that only the take
    // the user actually held for is submitted. A tap-started take that happens to finish while a
    // hold is in flight must not inherit the arming, which is why it is cleared on every exit path
    // (success, error, cancel) rather than only on success.
    const submitOnCompleteRef = useRef(false)
    const onSubmitRef = useRef(onSubmit)
    onSubmitRef.current = onSubmit
    // PT-5424: set when a push-to-talk release hands its take to a background submit (see
    // `handlePressEnd`). The input this mic belongs to is closed by then, so the completion must not
    // insert into it or press its Enter — it transcribes and calls `submit` instead.
    // `{ submit, onFailed?, currentText }`; `currentText` is captured at release, while the input
    // still exists.
    const detachedSubmitRef = useRef(null)
    // PT-5425: a host whose input can be closed on a push-to-talk release ON THIS MIC (the add-task
    // popup) — as opposed to a hold handed over from the floating "+", whose opener does the
    // closing. Read through a ref: the release is a raw DOM event.
    const claimBackgroundSubmitRef = useRef(claimBackgroundSubmit)
    claimBackgroundSubmitRef.current = claimBackgroundSubmit
    const getCurrentTextRef = useRef(getCurrentText)
    getCurrentTextRef.current = getCurrentText

    // 'silent-input*' means the microphone handed the browser silence (AT-2357) — the recording was
    // never uploaded, so these messages replace a Gold charge and a misleading "No speech detected".
    const handleRecorderError = useCallback((code, details = {}) => {
        // A take that failed is never submitted; drop the arming so a later tap-started recording
        // cannot inherit it.
        submitOnCompleteRef.current = false
        const detached = detachedSubmitRef.current
        detachedSubmitRef.current = null
        if (code === 'permission-denied') {
            alert(translate('Microphone access was denied. Please allow microphone access in your browser settings.'))
        } else if (code === 'silent-input-retry') {
            alert(translate('No sound came from your microphone. Switched recording mode, please try again.'))
        } else if (code === 'silent-input') {
            const deviceLabel = details?.deviceLabel
            // Naming only the device we used reads as an accusation when the user has already picked
            // a different one in macOS — the browser keeps its OWN microphone choice, and that gap
            // is the whole confusion in this failure, so the message has to name it and say where
            // to override it. Listing what else was tried prevents "it didn't even look".
            const triedLabels = (details?.triedDeviceLabels || []).filter(label => label !== deviceLabel)
            if (triedLabels.length) {
                alert(
                    translate('No sound came from any microphone', {
                        device: deviceLabel,
                        devices: triedLabels.join(', '),
                    })
                )
            } else if (deviceLabel) {
                alert(translate('No sound came from the browser microphone', { device: deviceLabel }))
            } else {
                alert(translate('No sound came from your microphone. Check your system input device.'))
            }
        } else if (code !== 'not-supported') {
            alert(translate('Could not process dictation'))
        }
        // PT-5425: the input of a background take is already closed. The message above told the
        // user why; the host now gets its draft back.
        if (detached?.onFailed) {
            try {
                detached.onFailed()
            } catch (error) {
                console.error('Background dictation failure handler failed:', error)
            }
        }
    }, [])

    const handleRecordingComplete = useCallback(
        async ({ audioBase64, mimeType, durationSeconds, deviceLabel, liveTranscription }) => {
            const shouldSubmit = submitOnCompleteRef.current
            submitOnCompleteRef.current = false
            const detachedSubmit = detachedSubmitRef.current
            detachedSubmitRef.current = null
            if (shouldSubmit && detachedSubmit) {
                const currentText = (detachedSubmit.currentText || '').slice(0, 2000)
                return runDetachedRambleSubmit({
                    projectId,
                    targetKind,
                    currentText,
                    audioBase64,
                    mimeType,
                    durationSeconds,
                    deviceLabel,
                    liveTranscription,
                    submit: detachedSubmit.submit,
                    onFailed: detachedSubmit.onFailed,
                })
            }
            setProcessing(true)
            try {
                const requestStartedAt = Date.now()
                const currentText = getCurrentText ? (getCurrentText() || '').slice(0, 2000) : ''
                const result = await processRamble({
                    projectId,
                    audio: audioBase64,
                    mimeType,
                    targetKind,
                    currentText,
                    durationSeconds,
                    language: store.getState().loggedUser?.language,
                    liveTranscription,
                })
                // requestMs minus the server totalMs ≈ network + cold start; see the matching
                // '[processRamble] timing' line in the function logs for the server breakdown.
                console.log('[rambler] timing', {
                    requestMs: Date.now() - requestStartedAt,
                    audioSeconds: durationSeconds,
                    liveTranscription: liveTranscription ? 'scribe' : null,
                    ...(result?.timings || {}),
                })
                if (result?.text) {
                    // Before the insertion, not with the next render: the preview and the finished
                    // text must never be on screen together.
                    onLiveTextChangeRef.current?.('')
                    onTextReady(result.text)
                    // Push-to-talk: the transcript is inserted AND sent, with no review step
                    // (AT-2405). Submitting is the host's job — it is the only layer that knows
                    // what "send" means for this input (post a comment, create a task, save a
                    // goal) and what guards apply (an open popup, an in-flight submit).
                    if (shouldSubmit) onSubmitRef.current?.(result.text)
                }
            } catch (error) {
                reportRambleProcessingError(error, deviceLabel)
            } finally {
                setProcessing(false)
            }
        },
        [projectId, targetKind, getCurrentText, onTextReady]
    )

    const { isRecording, isFinishing, elapsedSeconds, start, stop, cancel, getInputLevel } = useRambleRecorder({
        onComplete: handleRecordingComplete,
        onError: handleRecorderError,
        onLiveText: setHeardText,
    })
    // The last live words arrive after the microphone closed; the take is still being worked on.
    const busy = processing || !!isFinishing

    // Escape discards the recording without leaving the input; LIFO stack keeps popups unaffected.
    const discard = useCallback(() => {
        submitOnCompleteRef.current = false
        cancel()
    }, [cancel])
    useEscapeKey(discard, { enabled: isRecording })

    const phase = busy ? RAMBLE_PHASE_PROCESSING : isRecording ? RAMBLE_PHASE_RECORDING : RAMBLE_PHASE_IDLE
    const liveText = phase === RAMBLE_PHASE_IDLE ? '' : heardText

    const toggle = useCallback(() => {
        if (busy) return
        if (isRecording) stop()
        else {
            warmRambleBackend(projectId)
            start()
        }
    }, [busy, isRecording, projectId, start, stop])

    // Read through a ref rather than the `isRecording` state: press-down and release are raw DOM
    // events, so they can both land inside a single React commit and would otherwise both see the
    // stale pre-press value.
    const recordingRef = useRef(false)
    recordingRef.current = isRecording
    const pressStartedRecordingRef = useRef(false)
    const processingRef = useRef(false)
    processingRef.current = busy

    /**
     * Press-down ALWAYS starts a recording if one is not already running — a tap and a hold are
     * the same gesture until the user lets go. See `pushToTalk.js` for why the recording cannot
     * wait for the hold threshold to elapse.
     *
     * @returns {boolean} whether THIS press started a recording. The hold overlay (AT-2408) is
     *   shown only then: a press that landed on an already-running tap-started take is the toggle's
     *   second tap, and for it sliding away does NOT cancel — drawing a cancel ring over a gesture
     *   that does not cancel would be a lie.
     */
    const handlePressStart = useCallback(() => {
        if (processingRef.current) {
            pressStartedRecordingRef.current = false
            return false
        }
        if (recordingRef.current) {
            pressStartedRecordingRef.current = false
            return false
        }
        pressStartedRecordingRef.current = true
        submitOnCompleteRef.current = false
        // Warm up the Cloud Run instance, vocabulary and cleanup context while the user speaks.
        warmRambleBackend(projectId)
        start()
        return true
    }, [projectId, start])

    /**
     * The background submit that takes over a submitting release, or `null` for the interactive
     * path. A hold handed over from the floating "+" (PT-5424) brings the one its popup registered;
     * a hold on this mic itself asks the host (PT-5425), which may decline.
     */
    const resolveBackgroundSubmit = (handedOver, backgroundSubmitOnRelease) => {
        if (handedOver) {
            return typeof backgroundSubmitOnRelease === 'function' ? { submit: backgroundSubmitOnRelease } : null
        }
        const claim = claimBackgroundSubmitRef.current
        if (typeof claim !== 'function') return null
        let claimed = null
        try {
            claimed = claim()
        } catch (error) {
            console.error('[rambler] background submit could not be claimed', error)
            return null
        }
        return claimed && typeof claimed.submit === 'function' ? claimed : null
    }

    const handlePressEnd = useCallback(
        ({ heldMs, releasedInside, cancelled, distance, kind, handedOver, backgroundSubmitOnRelease }) => {
            const pressStartedRecording = pressStartedRecordingRef.current
            pressStartedRecordingRef.current = false
            if (processingRef.current && !pressStartedRecording) return

            const outcome = resolvePushToTalkRelease({
                heldMs,
                releasedInside,
                distance,
                cancelled,
                pressStartedRecording,
            })

            if (outcome === PUSH_TO_TALK_SUBMIT) {
                // Captured now: the input that holds this text may be gone by the time the audio is
                // ready (the popup closes on release).
                const currentText = getCurrentTextRef.current ? getCurrentTextRef.current() || '' : ''
                const background = resolveBackgroundSubmit(!!handedOver, backgroundSubmitOnRelease)
                // Arm BEFORE stopping: `stop()` can run the recorder's `onstop` synchronously.
                submitOnCompleteRef.current = true
                detachedSubmitRef.current = background ? { ...background, currentText } : null
                // The recorder vetoes a take with too little audio in it (an accidental hold, or
                // one that released before the microphone finished opening) and says so by
                // returning false — in which case nothing was captured to submit. A background
                // take is `detach`ed so it survives this mic unmounting with its popup (PT-5424).
                if (
                    !stop(
                        background
                            ? { minDurationMs: PUSH_TO_TALK_MIN_RECORDING_MS, detach: true }
                            : { minDurationMs: PUSH_TO_TALK_MIN_RECORDING_MS }
                    )
                ) {
                    // Nothing to submit: a claimed host is never dismissed, so its input stays open.
                    submitOnCompleteRef.current = false
                    detachedSubmitRef.current = null
                    return
                }
                if (background?.dismiss) {
                    // PT-5425: the take is safely stopped and promised to the completion, so the host
                    // may close its input now. A mouse/pen press still owes the page its trailing
                    // `click`, which must not land on whatever was under the popup.
                    if (kind && kind !== 'touch') swallowNextClick(POINTER_CLICK_SUPPRESSION_MS)
                    try {
                        background.dismiss()
                    } catch (error) {
                        console.error('[rambler] background submit could not close its input', error)
                    }
                }
            } else if (outcome === PUSH_TO_TALK_STOP) {
                stop()
            } else if (outcome === PUSH_TO_TALK_DISCARD) {
                submitOnCompleteRef.current = false
                cancel()
            }
            // PUSH_TO_TALK_KEEP_RECORDING: a tap. The recording runs on until the next tap, which
            // is exactly the behaviour the mic has always had.
        },
        // `resolveBackgroundSubmit` reads everything mutable through refs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [stop, cancel]
    )

    /** A take nobody pressed this button for (PT-5866). `submit` sends it when it is stopped, like a hold. */
    const startRequested = useCallback(
        ({ submit = false } = {}) => {
            if (processingRef.current || recordingRef.current) return
            submitOnCompleteRef.current = submit
            warmRambleBackend(projectId)
            start()
        },
        [projectId, start]
    )

    return {
        phase,
        liveText,
        elapsedSeconds,
        toggle,
        cancel,
        discard,
        startRequested,
        getInputLevel,
        handlePressStart,
        handlePressEnd,
    }
}

/**
 * The overlay variant used inside CustomTextInput3: a quiet mic icon that becomes a red timer chip
 * while recording. Positioning comes from the host via `style`; the button never affects layout.
 *
 * `variant="send"` (AT-3025) is the same control drawn as a blue, filled button for the slot of an
 * empty composer's send button (see composerMicSlot.js). Only the idle look differs: recording and
 * processing render exactly like the quiet mic, so the timer chip reads the same in both places.
 *
 * The host toggles `visible` (focus/hover), but the component stays MOUNTED either way — an active
 * recording or in-flight processing keeps rendering regardless of `visible`, so a hover change can
 * never tear down the recorder mid-ramble.
 */
export default function RambleButton({
    projectId,
    targetKind,
    getCurrentText,
    onTextReady,
    onSubmit,
    onPhaseChange,
    getOverlayViewport,
    disabled,
    visible = true,
    style,
    // AT-2823: a press-and-hold that started on another control (the task board's floating "+")
    // and is handed to this mic while the finger is still down. See pushToTalkHandoff.js.
    pushToTalkHandoff,
    // PT-5425: lets the host close its input on a push-to-talk release on this mic and finish in the
    // background. `() => null | { dismiss, submit(text), onFailed }`; see useRambleController.
    claimBackgroundSubmit,
    // 'inline' (quiet icon) | 'send' (blue filled button in a composer's send slot, AT-3025).
    variant = 'inline',
    // Extra style for the idle send-variant only (e.g. a host whose send button is another blue).
    sendIdleStyle,
    testID,
    // PT-5866: `{ id, submit }` starts one take without a press here (the iOS widget's microphone).
    // The host clears it in `onStartRequestHandled`, so a remount never opens the microphone again.
    startRequest,
    onStartRequestHandled,
    // AT-3427: `(text) => void`, the words heard so far for the host to preview in its input; '' when
    // there is nothing to show. During a hold they are in the hold overlay instead.
    onLiveTextChange,
}) {
    const {
        phase,
        liveText,
        elapsedSeconds,
        toggle,
        discard,
        startRequested,
        getInputLevel,
        handlePressStart,
        handlePressEnd,
    } = useRambleController({
        projectId,
        targetKind,
        getCurrentText,
        onTextReady,
        onSubmit,
        claimBackgroundSubmit,
        onLiveTextChange,
    })
    // Hosts can disable other microphone actions before the recording UI paints.
    useLayoutEffect(() => {
        onPhaseChange?.(phase)
    }, [onPhaseChange, phase])

    // A requested take is sent on stop, and a phone has no Escape key, so it shows its own way out.
    const [requestedTake, setRequestedTake] = useState(false)
    const startRequestId = disabled ? null : startRequest?.id
    useEffect(() => {
        if (!startRequestId) return
        onStartRequestHandled?.(startRequestId)
        setRequestedTake(true)
        startRequested({ submit: startRequest.submit })
        // Keyed on the request: it starts one take, whatever changes while it runs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [startRequestId])
    useEffect(() => {
        if (phase === RAMBLE_PHASE_PROCESSING) setRequestedTake(false)
    }, [phase])

    // The node is held in state, not a ref: this button unmounts whenever it is hidden while idle,
    // so the gesture effect has to re-run against the new node when it comes back. TouchableOpacity
    // forwards its ref to the host DOM node (useMergeRefs), so the raw listeners and react-native-
    // web's own press handling coexist on the same element.
    const [buttonNode, setButtonNode] = useState(null)
    const [pressed, setPressed] = useState(false)
    const gestureEndedAtRef = useRef(0)

    // --- hold overlay state (AT-2408) -------------------------------------------------------
    // Where the ring is drawn, and whether it is drawn at all. `hold.origin === null` covers a
    // press we could not locate (a synthetic event with no coordinates); the recording still runs,
    // it just gets no ring, which is strictly better than a ring in the top-left corner.
    const [hold, setHold] = useState(null)
    const [cancelArmed, setCancelArmed] = useState(false)
    // Written on every pointermove. An Animated.Value rather than state on purpose: a number in
    // state would re-render this button — and through it the host input — at pointer-event rate.
    const cancelProgress = useRef(new Animated.Value(0)).current
    const cancelArmedRef = useRef(false)
    const holdTimerRef = useRef(null)

    const previewText = hold ? '' : liveText
    const onLiveTextChangeRef = useRef(onLiveTextChange)
    onLiveTextChangeRef.current = onLiveTextChange
    // Two mics can share one input, so a mic only clears a preview it showed itself.
    const previewShownRef = useRef(false)
    useLayoutEffect(() => {
        if (!previewText && !previewShownRef.current) return
        previewShownRef.current = !!previewText
        onLiveTextChangeRef.current?.(previewText)
    }, [previewText])
    // A torn-down mic leaves no words behind in the input.
    useLayoutEffect(
        () => () => {
            if (previewShownRef.current) onLiveTextChangeRef.current?.('')
        },
        []
    )

    const clearHoldTimer = () => {
        if (holdTimerRef.current) {
            clearTimeout(holdTimerRef.current)
            holdTimerRef.current = null
        }
    }
    useEffect(() => clearHoldTimer, [])

    // The gesture stops the press from propagating (a mic can sit inside a draggable task row), so
    // react-native-web's responder never grants and its own `activeOpacity` never runs. Holding a
    // button with no feedback at all reads as a dead control, so the pressed state is driven here.
    const onGesturePressStart = useCallback(
        (point, { immediateOverlay = false } = {}) => {
            setPressed(true)
            const startedRecording = handlePressStart()
            if (startedRecording) setRequestedTake(false)
            cancelProgress.setValue(0)
            cancelArmedRef.current = false
            setCancelArmed(false)
            clearHoldTimer()
            if (!startedRecording || !point) return
            // A handed-over hold (AT-2823) is a hold by definition — it only exists once the
            // press on the "+" already passed the hold threshold — so there is no tap to protect
            // from a flashing ring, and the ring goes up at once.
            if (immediateOverlay) {
                setHold({ x: point.clientX, y: point.clientY })
                return
            }
            // Deliberately delayed. A tap is 80–150ms and also comes through here, so showing the
            // ring on press-down would flash a 190px circle over the screen every time somebody
            // taps the mic to start a normal dictation. The delay is still well under the 400ms
            // hold threshold, so by the time the press COUNTS as a hold the overlay is already up.
            holdTimerRef.current = setTimeout(() => {
                holdTimerRef.current = null
                setHold({ x: point.clientX, y: point.clientY })
            }, RAMBLE_HOLD_OVERLAY_DELAY_MS)
        },
        [handlePressStart, cancelProgress]
    )

    const onGesturePressMove = useCallback(
        ({ distance }) => {
            cancelProgress.setValue(resolveCancelProgress(distance))
            const armed = isCancelArmed(distance)
            if (armed === cancelArmedRef.current) return
            cancelArmedRef.current = armed
            setCancelArmed(armed)
            // The thumb is on top of the control and the eyes are usually on the text, so crossing
            // the boundary is the one moment a buzz says something the screen cannot. Decoration
            // only — the ring and the card already changed.
            vibrate(armed ? HAPTIC_CANCEL_ARMED_MS : HAPTIC_CANCEL_DISARMED_MS)
        },
        [cancelProgress]
    )

    const onGesturePressEnd = useCallback(
        release => {
            setPressed(false)
            clearHoldTimer()
            setHold(null)
            setCancelArmed(false)
            cancelArmedRef.current = false
            cancelProgress.setValue(0)
            gestureEndedAtRef.current = Date.now()
            handlePressEnd(release)
        },
        [handlePressEnd, cancelProgress]
    )

    // AT-2823: take over a hold handed in from another control. From here on it is the ordinary
    // push-to-talk path: press-start now, the forwarded moves drive the cancel ring, and the
    // forwarded release decides submit / discard exactly as a release on this button would. The
    // handoff can only be claimed once, so a remount cannot open the microphone a second time.
    useEffect(() => {
        if (!pushToTalkHandoff || disabled) return undefined
        if (pushToTalkHandoff.isEnded?.()) {
            // Released before this mic could take over: nothing was recorded, nothing to do.
            pushToTalkHandoff.claim({ onEnd: () => {} })
            return undefined
        }
        let started = false
        const stopListening = pushToTalkHandoff.claim({
            onMove: travel => {
                if (started) onGesturePressMove(travel)
            },
            onEnd: release => {
                if (!started) return
                started = false
                // PT-5424: the opener closes this popup on release, so a submitting take is handed
                // to the host's background submit instead of being typed in here.
                onGesturePressEnd({
                    ...release,
                    handedOver: true,
                    backgroundSubmitOnRelease: pushToTalkHandoff.getBackgroundSubmit?.() || null,
                })
            },
        })
        if (!stopListening) return undefined
        started = true
        onGesturePressStart(pushToTalkHandoff.origin, { immediateOverlay: true })
        const lastMove = pushToTalkHandoff.getLastMove?.()
        if (lastMove) onGesturePressMove(lastMove)
        return stopListening
        // Keyed on the handoff object only: the gesture callbacks are stable for the lifetime of a
        // hold, and re-running on their identity would re-claim (and be refused).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pushToTalkHandoff, disabled])

    usePushToTalkGesture(buttonNode, {
        enabled: phase !== RAMBLE_PHASE_PROCESSING,
        onPressStart: onGesturePressStart,
        onPressMove: onGesturePressMove,
        onPressEnd: onGesturePressEnd,
    })

    if (disabled) return null
    if (!visible && phase === RAMBLE_PHASE_IDLE) return null

    const sendVariantIdle = variant === 'send' && phase === RAMBLE_PHASE_IDLE && !cancelArmed

    return (
        <>
            {/* Mounted only for the duration of a hold: it portals out of the input, listens for
                resizes and runs an animation frame, none of which a resting mic should pay for. */}
            {hold ? (
                <RambleHoldOverlay
                    visible
                    originX={hold.x}
                    originY={hold.y}
                    progress={cancelProgress}
                    armed={cancelArmed}
                    elapsedLabel={formatRambleElapsed(elapsedSeconds)}
                    getInputLevel={getInputLevel}
                    liveText={liveText}
                    getViewport={getOverlayViewport}
                />
            ) : null}
            {requestedTake && phase === RAMBLE_PHASE_RECORDING ? (
                <TouchableOpacity
                    testID={testID ? `${testID}-discard` : 'ramble-discard'}
                    style={localStyles.discard}
                    onPress={() => {
                        setRequestedTake(false)
                        discard()
                    }}
                    accessibilityLabel={translate('Cancel')}
                >
                    <Icon name="x" size={20} color={colors.Text03} />
                </TouchableOpacity>
            ) : null}
            <TouchableOpacity
                ref={setButtonNode}
                testID={testID}
                style={[
                    localStyles.container,
                    sendVariantIdle && localStyles.sendContainer,
                    phase === RAMBLE_PHASE_RECORDING && localStyles.recordingContainer,
                    cancelArmed && localStyles.cancelArmedContainer,
                    pressed && localStyles.pressedContainer,
                    style,
                    sendVariantIdle && sendIdleStyle,
                ]}
                // Mouse and touch are owned by the gesture above. react-native-web still fires
                // `onPress` from the trailing `click`, so a pointer press is filtered out here by
                // the timestamp; what is left is keyboard activation (Enter/Space), which keeps
                // plain tap-to-toggle semantics and never auto-submits — holding a key is not a
                // gesture, and dictation has to stay usable without one.
                onPress={() => {
                    if (Date.now() - gestureEndedAtRef.current < POINTER_CLICK_SUPPRESSION_MS) return
                    toggle()
                }}
                accessibilityLabel={translate(
                    cancelArmed ? 'Release to cancel' : phase === RAMBLE_PHASE_RECORDING ? 'Stop dictation' : 'Dictate'
                )}
                disabled={phase === RAMBLE_PHASE_PROCESSING}
            >
                {phase === RAMBLE_PHASE_PROCESSING ? (
                    <ActivityIndicator size={14} color={colors.Text03} />
                ) : phase === RAMBLE_PHASE_RECORDING && !cancelArmed && hold ? (
                    // A held take keeps the button's size: the hold overlay around the finger already
                    // shows the timer and the level. The full pill grew the button under the finger,
                    // so it jumped away from it (2026-12-14, comment popup on the iPhone Duo).
                    <RecordingPulseDot tint={colors.UtilityRed200} size={8} />
                ) : phase === RAMBLE_PHASE_RECORDING && !cancelArmed ? (
                    // AT-3251: the live recording pill. Only in RECORDING — the phase starts once the
                    // MediaRecorder is running and ends on stop — so nothing here can suggest a
                    // recording before the microphone opened or after it closed. The bars follow the
                    // measured level and lie flat when there is none (see RecordingWaveform).
                    <>
                        <RecordingPulseDot tint={colors.UtilityRed200} size={8} />
                        <RecordingWaveform
                            getInputLevel={getInputLevel}
                            tint={colors.UtilityRed200}
                            barCount={7}
                            height={14}
                            style={localStyles.waveform}
                            testID={testID ? `${testID}-waveform` : 'ramble-recording-waveform'}
                        />
                        <Text style={[styles.caption1, localStyles.elapsedText]}>
                            {formatRambleElapsed(elapsedSeconds)}
                        </Text>
                    </>
                ) : (
                    <>
                        <Icon
                            // The finger is on top of this, so the swap is not the feedback — the
                            // ring and the card are. It matters for the frame after the release,
                            // and for a mouse hold, where the pointer does not hide the button.
                            name={cancelArmed ? 'trash-2' : 'mic'}
                            size={sendVariantIdle ? 20 : 16}
                            color={
                                cancelArmed
                                    ? colors.UtilityRed300
                                    : phase === RAMBLE_PHASE_RECORDING
                                      ? colors.Red200
                                      : sendVariantIdle
                                        ? '#ffffff'
                                        : colors.Text03
                            }
                        />
                        {phase === RAMBLE_PHASE_RECORDING && (
                            <Text style={[styles.caption1, localStyles.elapsedText]}>
                                {formatRambleElapsed(elapsedSeconds)}
                            </Text>
                        )}
                    </>
                )}
            </TouchableOpacity>
        </>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 24,
        height: 24,
        paddingHorizontal: 4,
        borderRadius: 12,
    },
    discard: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 40,
        height: 40,
        flexShrink: 0,
    },
    // The blue of a primary Button (Button.js `buttonPrimary`), which is what the send button is.
    sendContainer: {
        backgroundColor: colors.Primary300,
    },
    // A red tint rather than the old grey: the whole pill now says "recording", not just the timer.
    // `UtilityRed100` is a themed token, derived for the dark surface in dark mode.
    recordingContainer: {
        backgroundColor: colors.UtilityRed100,
        paddingHorizontal: 8,
    },
    waveform: {
        marginLeft: 6,
    },
    cancelArmedContainer: {
        backgroundColor: colors.UtilityRed100,
    },
    pressedContainer: {
        opacity: 0.5,
    },
    elapsedText: {
        color: colors.Red200,
        marginLeft: 4,
    },
})
