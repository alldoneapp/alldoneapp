import React, { useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import AppPopover from '../../../UIComponents/ModalShell/AppPopover'
import Icon from '../../../Icon'
import Button from '../../../UIControls/Button'
import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'
import { setUserHomeMode } from '../../../../utils/backends/Users/usersFirestore'
import { HOME_MODE_APP, HOME_MODE_ASSISTANT } from '../../../../utils/homeMode'
import { themed } from '../../../../Themes/colorMode'

export const homeModeOptions = [
    { value: HOME_MODE_ASSISTANT, label: 'Home mode assistant', icon: 'message-circle' },
    { value: HOME_MODE_APP, label: 'Home mode app', icon: 'check-square' },
]

/** Settings row (AT-3356): what the Home button opens and the app starts in. The only way to change it. */
export default function HomeMode({ userId, homeMode }) {
    const mobile = useSelector(state => state.smallScreen)
    const [open, setOpen] = useState(false)

    const currentOption = homeModeOptions.find(option => option.value === homeMode) || homeModeOptions[0]

    const select = value => {
        setUserHomeMode(userId, value)
        setOpen(false)
    }

    return (
        <View style={localStyles.settingRow}>
            <View style={[localStyles.settingRowSection, localStyles.settingRowLeft]}>
                <Icon name={'home'} size={24} color={colors.Text03} style={{ marginHorizontal: 8 }} />
                <Text style={[styles.subtitle2, { color: colors.Text03 }]} numberOfLines={1}>
                    {translate('Home opens')}
                </Text>
            </View>

            <View style={[localStyles.settingRowSection, localStyles.settingRowRight]}>
                <AppPopover
                    content={
                        <View style={localStyles.optionsContainer}>
                            {homeModeOptions.map(option => {
                                const selected = option.value === currentOption.value
                                return (
                                    <TouchableOpacity
                                        key={option.value}
                                        style={localStyles.optionItem}
                                        onPress={() => select(option.value)}
                                        accessibilityRole={'menuitem'}
                                        accessibilityState={{ selected }}
                                    >
                                        <View style={localStyles.optionLabel}>
                                            <Icon
                                                name={option.icon}
                                                size={20}
                                                color={'#ffffff'}
                                                style={{ marginRight: 8 }}
                                            />
                                            <Text style={[styles.subtitle1, localStyles.optionText]}>
                                                {translate(option.label)}
                                            </Text>
                                        </View>
                                        {selected && <Icon name={'check'} size={20} color={'#ffffff'} />}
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
                    <Button
                        icon={currentOption.icon}
                        type={'ghost'}
                        title={translate(currentOption.label)}
                        onPress={() => setOpen(true)}
                    />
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
    },
    optionsContainer: {
        backgroundColor: colors.Secondary400,
        borderRadius: 4,
        minWidth: 260,
        paddingVertical: 8,
        boxShadow: themed.PopupShadow,
        elevation: 3,
    },
    optionItem: {
        height: 40,
        paddingHorizontal: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    optionLabel: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    optionText: {
        color: '#ffffff',
    },
})
