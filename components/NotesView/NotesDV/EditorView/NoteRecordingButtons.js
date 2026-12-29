import React from 'react'
import { Text } from 'react-native'
import EditorToolbarButton from './EditorToolbarButton'
import Icon from '../../../Icon'
import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'

export const formatNoteRecordingElapsed = seconds =>
    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

export default function NoteRecordingButtons({
    microphoneVisible,
    screenVisible,
    recorder,
    disabled,
    compact,
    onMicrophone,
    onScreen,
}) {
    const active = !['idle', 'unavailable'].includes(recorder.phase)
    const microphoneActive = active && recorder.source !== 'screen'
    const screenActive = active && recorder.source === 'screen'
    // Recording or paused: the button ends it. In between it waits.
    const canStop = ['recording', 'paused'].includes(recorder.phase)
    const canStart = recorder.phase === 'idle' && !recorder.otherRecording
    const hint = recorder.otherRecording ? 'Meeting recording in another note' : 'Meeting microphone keep open'
    return (
        <>
            {microphoneVisible && (
                <span className="ql-toolbar-item">
                    <EditorToolbarButton
                        type="button"
                        title={translate(hint)}
                        aria-label={translate(
                            microphoneActive && canStop ? 'Stop microphone recording' : 'Record audio'
                        )}
                        aria-pressed={microphoneActive}
                        disabled={disabled || !(microphoneActive ? canStop : canStart)}
                        onClick={onMicrophone}
                        style={{ paddingLeft: 6, paddingRight: 6 }}
                    >
                        <Icon name="mic" size={18} color={microphoneActive ? colors.Red200 : colors.Text03} />
                        {!compact && (
                            <Text
                                style={[
                                    styles.caption1,
                                    { marginLeft: 4, color: microphoneActive ? colors.Red200 : colors.Text03 },
                                ]}
                            >
                                {microphoneActive
                                    ? formatNoteRecordingElapsed(recorder.elapsed)
                                    : translate('Record audio')}
                            </Text>
                        )}
                    </EditorToolbarButton>
                </span>
            )}
            {screenVisible && (
                <span className="ql-toolbar-item">
                    <EditorToolbarButton
                        type="button"
                        aria-label={translate(screenActive && canStop ? 'Stop screen audio' : 'Screen/tab audio')}
                        aria-pressed={screenActive}
                        title={translate(recorder.otherRecording ? hint : 'Screen/tab audio')}
                        disabled={disabled || !(screenActive ? canStop : canStart)}
                        onClick={onScreen}
                        style={{ paddingLeft: 6, paddingRight: 6 }}
                    >
                        <Icon name="video-meeting" size={18} color={screenActive ? colors.Red200 : colors.Text03} />
                        {!compact && (
                            <Text
                                style={[
                                    styles.caption1,
                                    { marginLeft: 4, color: screenActive ? colors.Red200 : colors.Text03 },
                                ]}
                            >
                                {screenActive
                                    ? formatNoteRecordingElapsed(recorder.elapsed)
                                    : translate('Screen/tab audio')}
                            </Text>
                        )}
                    </EditorToolbarButton>
                </span>
            )}
        </>
    )
}
