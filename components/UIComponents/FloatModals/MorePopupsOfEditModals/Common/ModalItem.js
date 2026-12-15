import React from 'react'
import Hotkeys from 'react-hot-keys'
import { useSelector } from 'react-redux'

import { TouchableOpacity } from 'react-native-gesture-handler'
import { StyleSheet, Text, View } from 'react-native'
import styles from '../../../../styles/global'
import Shortcut, { SHORTCUT_LIGHT } from '../../../../UIControls/Shortcut'
import Icon from '../../../../Icon'
import { translate } from '../../../../../i18n/TranslationService'
import { useModalShellPresentation } from '../../../ModalShell/ModalShellContext'

export default function ModalItem({ icon, text, notTranslatedText, shortcut, onPress, disabled }) {
    const mobile = useSelector(state => state.smallScreenNavigation)
    const inSheet = useModalShellPresentation() === 'sheet'

    return (
        <View>
            <Hotkeys keyName={shortcut} onKeyDown={(sht, event) => !disabled && onPress(event)} filter={e => true}>
                <TouchableOpacity
                    style={disabled ? [localStyles.sectionItem, { opacity: 0.4 }] : localStyles.sectionItem}
                    onPress={disabled ? undefined : onPress}
                    disabled={disabled}
                    accessible={false}
                >
                    <View style={localStyles.sectionItem}>
                        <View style={localStyles.sectionItemText}>
                            <Icon name={icon} size={24} color={'#ffffff'} style={localStyles.icon} />
                            <Text style={[styles.subtitle1, { color: '#ffffff' }]}>
                                {notTranslatedText || translate(text)}
                            </Text>
                        </View>
                        <View style={localStyles.sectionItemShortcut}>
                            {!mobile && !inSheet && <Shortcut text={shortcut} theme={SHORTCUT_LIGHT} />}
                        </View>
                    </View>
                </TouchableOpacity>
            </Hotkeys>
        </View>
    )
}

const localStyles = StyleSheet.create({
    sectionItem: {
        flex: 1,
        height: 40,
        flexDirection: 'row',
        alignItems: 'center',
        overflow: 'hidden',
    },
    sectionItemText: {
        flexDirection: 'row',
        flexGrow: 1,
    },
    icon: {
        marginRight: 8,
    },
    sectionItemShortcut: {
        justifyContent: 'flex-end',
    },
})
