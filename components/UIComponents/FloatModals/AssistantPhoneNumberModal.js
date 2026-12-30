import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import ModalHeader from './ModalHeader'
import Button from '../../UIControls/Button'
import CustomScrollView from '../../UIControls/CustomScrollView'
import styles, { colors } from '../../styles/global'
import { themed } from '../../../Themes/colorMode'
import { translate } from '../../../i18n/TranslationService'
import useWindowSize from '../../../utils/useWindowSize'
import { applyPopoverWidth, copyTextToClipboard } from '../../../utils/HelperFunctions'
import { getSafeAreaModalMaxHeight } from '../../../utils/modalSafeArea'
import useAssistantPhoneNumber, { getAssistantPhoneNumberHint } from '../../../hooks/useAssistantPhoneNumber'

/** The number to call the assistant, and the way to replace its PIN. */
export default function AssistantPhoneNumberModal({ phone, closeModal }) {
    const [, height] = useWindowSize()
    const { status, display, dialString, retry, renew } = useAssistantPhoneNumber(phone)
    const [copied, setCopied] = useState('')

    const copy = () => {
        copyTextToClipboard(dialString)
        setCopied(dialString)
    }
    const isCopied = !!dialString && copied === dialString

    return (
        <View style={[localStyles.container, applyPopoverWidth(), { maxHeight: getSafeAreaModalMaxHeight(height) }]}>
            {/* Outside the scroll view: the close button reaches over its edge, so the content could shift sideways. */}
            <ModalHeader
                closeModal={closeModal}
                title={translate('Assistant phone number')}
                description={translate('Assistant phone number description')}
            />
            <CustomScrollView showsVerticalScrollIndicator={false}>
                {!!dialString && (
                    <Text style={localStyles.number} selectable>
                        {display}
                    </Text>
                )}
                <Text style={localStyles.text}>{translate(getAssistantPhoneNumberHint(status, phone))}</Text>
                {!!dialString && <Text style={localStyles.hint}>{translate('Assistant phone number private')}</Text>}
                <View style={localStyles.buttons}>
                    {status === 'error' && (
                        <Button title={translate('Try again')} onPress={retry} buttonStyle={localStyles.button} />
                    )}
                    {(status === 'active' || status === 'locked') && (
                        <Button
                            type={status === 'locked' ? 'primary' : 'secondary'}
                            title={translate('Create new number')}
                            onPress={renew}
                            buttonStyle={localStyles.button}
                        />
                    )}
                    {!!dialString && (
                        <Button
                            icon={isCopied ? 'check' : 'copy'}
                            title={translate(isCopied ? 'Copied' : 'Copy number')}
                            onPress={copy}
                            buttonStyle={localStyles.button}
                        />
                    )}
                </View>
            </CustomScrollView>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        backgroundColor: colors.Secondary400,
        borderRadius: 4,
        boxShadow: themed.PopupShadow,
        elevation: 3,
        padding: 16,
    },
    number: {
        ...styles.title6,
        color: '#ffffff',
        textAlign: 'center',
        marginBottom: 16,
    },
    text: {
        ...styles.body2,
        color: '#ffffff',
    },
    hint: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 8,
    },
    buttons: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        marginTop: 8,
    },
    button: {
        marginTop: 8,
        marginLeft: 8,
    },
})
