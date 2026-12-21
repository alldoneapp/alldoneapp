import React, { useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import AppPopover from '../../../UIComponents/ModalShell/AppPopover'
import styles, { colors } from '../../../styles/global'
import Icon from '../../../Icon'
import Button from '../../../UIControls/Button'
import { setUserDictationTranscriptionProvider } from '../../../../utils/backends/Users/usersFirestore'
import { translate } from '../../../../i18n/TranslationService'
import { themed } from '../../../../Themes/colorMode'

/**
 * Settings → Customizations: which engine turns a dictation into text (2026-12-21).
 *
 * Deepgram Nova-3 transcribes the finished recording; ElevenLabs Scribe v2 Realtime transcribes
 * while the user speaks, so only the cleanup is left when they stop, and costs more Gold. The rates
 * shown here are the server's (`TRANSCRIPTION_GOLD_PER_SECOND` in processRamble.js and
 * `SCRIBE_GOLD_PER_SECOND` in scribeRealtime.js); DictationTranscription.test.js keeps them in step.
 * Stored on the user doc (unlike the microphone row) because it is a per-person choice that should
 * follow the account to every device.
 */

export const DICTATION_TRANSCRIPTION_OPTIONS = [
    {
        value: 'deepgram',
        nameKey: 'Deepgram Nova-3',
        descriptionKey: 'Transcribes the recording after you stop.',
        goldPerMinute: 1.2,
    },
    {
        value: 'scribe',
        nameKey: 'ElevenLabs Scribe v2 Realtime',
        descriptionKey: 'Transcribes live while you speak, so the text is ready sooner.',
        goldPerMinute: 1.8,
    },
]

export default function DictationTranscription({ userId }) {
    const mobile = useSelector(state => state.smallScreen)
    const stored = useSelector(state => state.loggedUser.dictationTranscriptionProvider)
    const [open, setOpen] = useState(false)

    const selected = DICTATION_TRANSCRIPTION_OPTIONS.find(option => option.value === stored)
        ? stored
        : DICTATION_TRANSCRIPTION_OPTIONS[0].value
    const current = DICTATION_TRANSCRIPTION_OPTIONS.find(option => option.value === selected)

    const onSelect = value => {
        setUserDictationTranscriptionProvider(userId, value)
        setOpen(false)
    }

    return (
        <View style={localStyles.settingRow}>
            <View style={[localStyles.settingRowSection, localStyles.settingRowLeft]}>
                <Icon name={'file-text'} size={24} color={colors.Text03} style={{ marginHorizontal: 8 }} />
                <Text style={[styles.subtitle2, { color: colors.Text03 }]} numberOfLines={1}>
                    {translate('Dictation transcription')}
                </Text>
            </View>
            <View style={[localStyles.settingRowSection, localStyles.settingRowRight]}>
                <Text style={[styles.body1, localStyles.currentValue]} numberOfLines={1}>
                    {translate(current.nameKey)}
                </Text>
                <AppPopover
                    content={
                        <View style={localStyles.popover}>
                            <Text style={[styles.title7, localStyles.title]}>
                                {translate('Dictation transcription')}
                            </Text>
                            <Text style={[styles.body2, localStyles.helpText]}>
                                {translate('Which engine turns your dictation into text.')}
                            </Text>
                            {DICTATION_TRANSCRIPTION_OPTIONS.map(option => {
                                const active = option.value === selected
                                return (
                                    <TouchableOpacity
                                        key={option.value}
                                        accessibilityRole={'button'}
                                        accessibilityState={{ selected: active }}
                                        style={[localStyles.option, active && localStyles.optionActive]}
                                        onPress={() => onSelect(option.value)}
                                    >
                                        <Text
                                            style={[
                                                styles.subtitle2,
                                                localStyles.optionName,
                                                active && localStyles.optionNameActive,
                                            ]}
                                        >
                                            {translate(option.nameKey)}
                                        </Text>
                                        <Text style={[styles.body2, localStyles.optionDescription]}>
                                            {translate(option.descriptionKey)}
                                        </Text>
                                        <Text style={[styles.caption2, localStyles.optionDescription]}>
                                            {translate('Gold per minute of dictation', {
                                                gold: option.goldPerMinute,
                                            })}
                                        </Text>
                                    </TouchableOpacity>
                                )
                            })}
                        </View>
                    }
                    onClickOutside={() => setOpen(false)}
                    isOpen={open}
                    position={['bottom', 'left', 'right', 'top']}
                    padding={4}
                    align={'end'}
                    contentLocation={mobile ? null : undefined}
                >
                    <Button icon={'edit-2'} type={'ghost'} onPress={() => setOpen(true)} />
                </AppPopover>
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    settingRow: {
        height: 56,
        justifyContent: 'space-between',
        alignItems: 'center',
        flexDirection: 'row',
    },
    settingRowSection: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    settingRowLeft: {
        flex: 1,
        justifyContent: 'flex-start',
    },
    settingRowRight: {
        justifyContent: 'flex-end',
        maxWidth: '65%',
    },
    currentValue: {
        marginRight: 8,
        flexShrink: 1,
    },
    popover: {
        width: 320,
        backgroundColor: colors.Secondary400,
        borderRadius: 4,
        padding: 16,
        boxShadow: themed.PopupShadow,
        elevation: 3,
    },
    title: {
        color: '#ffffff',
    },
    helpText: {
        color: colors.Text03,
        marginTop: 4,
        marginBottom: 12,
    },
    option: {
        borderWidth: 1,
        borderColor: colors.Grey400,
        backgroundColor: colors.Secondary300,
        borderRadius: 4,
        padding: 10,
        marginTop: 8,
    },
    optionActive: {
        borderColor: colors.Primary500,
    },
    optionName: {
        color: '#ffffff',
    },
    optionNameActive: {
        color: colors.Primary500,
    },
    optionDescription: {
        color: colors.Text03,
        marginTop: 2,
    },
})
