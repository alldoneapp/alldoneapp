import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSelector } from 'react-redux'

import AppPopover from '../../../UIComponents/ModalShell/AppPopover'
import PhoneCallPinModal from '../../../UIComponents/FloatModals/PhoneCallPinModal'
import Icon from '../../../Icon'
import Button from '../../../UIControls/Button'
import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'

/** Settings → Profile: the PIN that proves to the assistant who is on an ordinary phone call. */
export default function PhoneCallPin({ phone }) {
    const smallScreen = useSelector(state => state.smallScreen)
    const [open, setOpen] = useState(false)

    return (
        <View style={localStyles.settingRow}>
            <View style={localStyles.label}>
                <Icon name={'lock'} size={24} color={colors.Text03} style={{ marginHorizontal: 8 }} />
                <Text style={[styles.subtitle2, { color: colors.Text03 }]} numberOfLines={1}>
                    {translate('Phone call PIN')}
                </Text>
            </View>
            <View style={localStyles.value}>
                <AppPopover
                    content={<PhoneCallPinModal phone={phone} closeModal={() => setOpen(false)} />}
                    onClickOutside={() => setOpen(false)}
                    isOpen={open}
                    position={['bottom', 'left', 'right', 'top']}
                    padding={4}
                    align={'end'}
                    contentLocation={smallScreen ? null : undefined}
                >
                    <Button type={'ghost'} title={translate('Set up phone call PIN')} onPress={() => setOpen(true)} />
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
    value: {
        flexDirection: 'row',
        alignItems: 'center',
    },
})
