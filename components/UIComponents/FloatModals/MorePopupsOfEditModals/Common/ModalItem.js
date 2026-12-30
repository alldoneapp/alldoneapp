import React from 'react'
import Hotkeys from 'react-hot-keys'
import { useSelector } from 'react-redux'

import { TouchableOpacity as GestureTouchableOpacity } from 'react-native-gesture-handler'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import styles from '../../../../styles/global'
import Shortcut, { SHORTCUT_LIGHT } from '../../../../UIControls/Shortcut'
import Icon from '../../../../Icon'
import { translate } from '../../../../../i18n/TranslationService'
import { useModalShellPresentation } from '../../../ModalShell/ModalShellContext'

// `checked` (true or false) makes the item one option of a choice: the active one shows a check. The caller groups
// the options in a `radiogroup`. An option is a plain touchable, not the gesture handler's: that one drops touches
// shorter than about 100ms (AT-3439) and passes no `aria-checked` on.
export default function ModalItem({ icon, text, notTranslatedText, shortcut, onPress, disabled, checked }) {
    const mobile = useSelector(state => state.smallScreenNavigation)
    const inSheet = useModalShellPresentation() === 'sheet'

    const label = notTranslatedText || translate(text)
    const isOption = checked !== undefined
    const Touchable = isOption ? TouchableOpacity : GestureTouchableOpacity
    const touchableProps = isOption
        ? { accessibilityRole: 'radio', 'aria-checked': checked, accessibilityLabel: label }
        : { accessible: false }

    return (
        <View>
            <Hotkeys keyName={shortcut} onKeyDown={(sht, event) => !disabled && onPress(event)} filter={e => true}>
                <Touchable
                    style={disabled ? [localStyles.sectionItem, { opacity: 0.4 }] : localStyles.sectionItem}
                    onPress={disabled ? undefined : onPress}
                    disabled={disabled}
                    {...touchableProps}
                >
                    <View style={localStyles.sectionItem}>
                        <View style={localStyles.sectionItemText}>
                            <Icon name={icon} size={24} color={'#ffffff'} style={localStyles.icon} />
                            <Text style={[styles.subtitle1, { color: '#ffffff' }]}>{label}</Text>
                        </View>
                        {checked && <Icon name="check" size={24} color={'#ffffff'} style={localStyles.check} />}
                        <View style={localStyles.sectionItemShortcut}>
                            {!mobile && !inSheet && <Shortcut text={shortcut} theme={SHORTCUT_LIGHT} />}
                        </View>
                    </View>
                </Touchable>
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
    check: {
        marginRight: 4,
    },
    sectionItemShortcut: {
        justifyContent: 'flex-end',
    },
})
