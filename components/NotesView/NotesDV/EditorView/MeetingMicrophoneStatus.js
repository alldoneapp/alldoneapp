import React from 'react'
import { translate } from '../../../../i18n/TranslationService'
import './meeting-microphone-status.css'
import { colors } from '../../../styles/global'
import RecordingWaveform, { RecordingPulseDot } from '../../../UIControls/RecordingWaveform'

export const MEETING_ERROR_KEYS = {
    storage: 'Meeting microphone storage error',
    'storage-blocked': 'Meeting microphone storage error',
    'permission-denied': 'Meeting microphone permission error',
    unauthenticated: 'Meeting microphone permission error',
    'another-tab': 'Meeting microphone another tab',
    'capture-interrupted': 'Meeting microphone interrupted',
    'resource-exhausted': 'Meeting microphone gold error',
    'note-pending': 'Meeting microphone note pending',
    'note-insert': 'Meeting microphone insert error',
    offline: 'Meeting microphone offline error',
    internal: 'Meeting microphone service error',
    unavailable: 'Meeting microphone service error',
    'deadline-exceeded': 'Meeting microphone service error',
    'no-shared-audio': 'Please ensure you share audio when selecting the screen/tab.',
    'note-missing': 'Meeting recording note missing',
}

/** The heading of a recording, in the note and in the app-wide bar. */
export const getMeetingStatusKey = recorder =>
    ({
        starting: 'Microphone recording starting',
        resuming: 'Microphone recording starting',
        recording: recorder.source === 'screen' ? 'Meeting tab audio active' : 'Meeting microphone active',
        paused: recorder.interrupted ? 'Meeting recording interrupted' : 'Meeting recording paused',
        stopping: 'Microphone recording stopping',
    })[recorder.phase] || (recorder.pending ? 'Meeting microphone pending' : 'Microphone recording stopped')

const getDescription = (recorder, active, error) => {
    if (error) return translate(MEETING_ERROR_KEYS[error] || 'Meeting microphone retry error')
    if (!active) return translate('Meeting microphone recovery hint')
    if (recorder.phase === 'paused')
        return translate(recorder.interrupted ? 'Meeting recording interrupted hint' : 'Meeting recording paused hint')
    return [
        recorder.source === 'screen' ? null : recorder.device || translate('Microphone'),
        translate(
            recorder.signal
                ? 'Meeting microphone signal'
                : recorder.source === 'screen'
                  ? 'Meeting tab audio no signal'
                  : 'Meeting microphone no signal'
        ),
        recorder.microphoneLost ? translate('Meeting recording without microphone') : null,
        translate('Meeting microphone keep open'),
    ]
        .filter(Boolean)
        .join(' · ')
}

export default function MeetingMicrophoneStatus({ recorder, elapsedLabel, onScreenshot }) {
    const active = !['idle', 'unavailable'].includes(recorder.phase)
    const recording = recorder.phase === 'recording'
    const paused = recorder.phase === 'paused'
    const error = recorder.captureError || recorder.error
    if (!active && !recorder.pending && !error) return null
    return (
        <div role="status" className={`meeting-microphone-status${error ? ' meeting-microphone-status-error' : ''}`}>
            <div className="meeting-microphone-status-content">
                <div className="meeting-microphone-status-heading">
                    {/* AT-3251: the pulsing dot and the live waveform only while the capture is
                        really running; starting/stopping keep a still grey dot so the banner never
                        claims a recording before it begins or after it ends. */}
                    {recording ? (
                        <>
                            <RecordingPulseDot tint={colors.UtilityRed200} size={8} />
                            <RecordingWaveform
                                getInputLevel={recorder.getInputLevel}
                                tint={colors.UtilityRed200}
                                barCount={9}
                                height={16}
                                testID="meeting-microphone-waveform"
                            />
                        </>
                    ) : (
                        active && (
                            <span
                                className="meeting-microphone-status-indicator meeting-microphone-status-indicator-pending"
                                aria-hidden="true"
                            />
                        )
                    )}
                    <span className="meeting-microphone-status-title">
                        {translate(getMeetingStatusKey(recorder))} · {elapsedLabel}
                    </span>
                    {recorder.pending > 0 && (
                        <span className="meeting-microphone-status-pending">
                            {recorder.pending} {translate('Meeting microphone chunks pending')}
                        </span>
                    )}
                </div>
                <div className="meeting-microphone-status-description">{getDescription(recorder, active, error)}</div>
            </div>
            <div className="meeting-microphone-status-actions">
                {recording && recorder.source === 'screen' && onScreenshot && (
                    <button type="button" onClick={onScreenshot}>
                        {translate('Screenshot')}
                    </button>
                )}
                {recording && (
                    <button type="button" onClick={() => recorder.pause()}>
                        {translate('Pause')}
                    </button>
                )}
                {paused && (
                    <button type="button" onClick={() => recorder.resume()}>
                        {translate('Continue')}
                    </button>
                )}
                {active && (
                    <button type="button" onClick={() => recorder.stop()} disabled={recorder.phase === 'stopping'}>
                        {translate('Stop')}
                    </button>
                )}
                {(error || (!active && recorder.pending > 0)) && (
                    <button type="button" onClick={recorder.retry}>
                        {translate('Retry')}
                    </button>
                )}
            </div>
        </div>
    )
}
