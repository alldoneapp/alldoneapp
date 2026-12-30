import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSelector } from 'react-redux'

import AppPopover from '../../../UIComponents/ModalShell/AppPopover'
import AssistantPhoneNumberModal from '../../../UIComponents/FloatModals/AssistantPhoneNumberModal'
import Icon from '../../../Icon'
import Button from '../../../UIControls/Button'
import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'

/** Settings → Profile: the number to call the assistant, with the user's own PIN. */
export default function AssistantPhoneNumber({ phone }) {
    const smallScreen = useSelector(state => state.smallScreen)
    const [open, setOpen] = useState(false)

    return (
        <View style={localStyles.settingRow}>
            <View style={localStyles.label}>
                <Icon name={'phone-call'} size={24} color={colors.Text03} style={{ marginHorizontal: 8 }} />
                <Text style={[styles.subtitle2, localStyles.labelText]} numberOfLines={1}>
                    {translate('Assistant phone number')}
                </Text>
            </View>
            <View style={localStyles.value}>
                <AppPopover
                    content={<AssistantPhoneNumberModal phone={phone} closeModal={() => setOpen(false)} />}
                    onClickOutside={() => setOpen(false)}
                    isOpen={open}
                    position={['bottom', 'left', 'right', 'top']}
                    padding={4}
                    align={'end'}
                    contentLocation={smallScreen ? null : undefined}
                >
                    <Button type={'ghost'} title={translate('Show number')} onPress={() => setOpen(true)} />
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
    label: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 1,
        minWidth: 0,
    },
    labelText: {
        color: colors.Text03,
        flexShrink: 1,
        minWidth: 0,
    },
    value: {
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: 8,
    },
})
