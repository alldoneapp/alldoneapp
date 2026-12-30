import React, { useState, useCallback } from 'react'
import { Image, Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import AppPopover from '../../../UIComponents/ModalShell/AppPopover'
import { useSelector } from 'react-redux'

import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'
import { themed } from '../../../../Themes/colorMode'
import ChangePhoneModal from '../../../UIComponents/FloatModals/ChangePhoneModal'
import { setUserPhone } from '../../../../utils/backends/Users/usersFirestore'
import { copyTextToClipboard } from '../../../../utils/HelperFunctions'
import useAssistantPhoneNumber, { getAssistantPhoneNumberHint } from '../../../../hooks/useAssistantPhoneNumber'
import Icon from '../../../Icon'
import AssistantVoiceCallButton from '../../../UIComponents/AssistantVoiceCallButton'

const WHATSAPP_LINK = 'https://wa.me/4915128061330'
const WHATSAPP_NUMBER_DISPLAY = '+49 1512 8061330'
const ANNA_EMAIL_ADDRESS = 'anna@alldoneapp.com'
const ANNA_EMAIL_LINK = `mailto:${ANNA_EMAIL_ADDRESS}`

function openWhatsAppLink() {
    if (Platform.OS === 'web') {
        window.open(WHATSAPP_LINK, '_blank')
    } else {
        Linking.openURL(WHATSAPP_LINK)
    }
}

function openEmailLink() {
    if (Platform.OS === 'web') {
        window.open(ANNA_EMAIL_LINK, '_blank')
    } else {
        Linking.openURL(ANNA_EMAIL_LINK)
    }
}

export default function WhatsAppAssistantLine({ assistant, projectId }) {
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const phone = useSelector(state => state.loggedUser.phone)
    const assistantEmailEnabled = useSelector(state => state.loggedUser.assistantEmailEnabled === true)
    const smallScreen = useSelector(state => state.smallScreen)
    const [open, setOpen] = useState(false)
    const [phoneOpen, setPhoneOpen] = useState(false)
    const [copied, setCopied] = useState('')
    const { status, display, dialString, retry, renew } = useAssistantPhoneNumber(phone)

    const isCopied = !!dialString && copied === dialString
    const phoneAction = {
        active: {
            label: isCopied ? 'Copied' : 'Copy number',
            onPress: () => {
                copyTextToClipboard(dialString)
                setCopied(dialString)
            },
        },
        locked: { label: 'Create new number', onPress: renew },
        no_phone: { label: 'Edit phone', onPress: () => setPhoneOpen(true) },
        error: { label: 'Try again', onPress: retry },
    }[status]

    const handlePress = useCallback(() => {
        if (phone) {
            openWhatsAppLink()
        } else {
            setOpen(true)
        }
    }, [phone])

    const handleSavePhone = useCallback(
        async newPhone => {
            await setUserPhone(loggedUserId, newPhone)
            openWhatsAppLink()
        },
        [loggedUserId]
    )

    return (
        <View style={localStyles.container}>
            <AppPopover
                content={
                    <ChangePhoneModal
                        closePopover={() => setOpen(false)}
                        onSaveData={handleSavePhone}
                        currentPhone={phone}
                    />
                }
                onClickOutside={() => setOpen(false)}
                isOpen={open}
                position={['bottom', 'left', 'right', 'top']}
                padding={4}
                align={'end'}
                contentLocation={smallScreen ? null : undefined}
            >
                <TouchableOpacity
                    style={localStyles.row}
                    onPress={handlePress}
                    accessible
                    accessibilityLabel="Chat with Anna on WhatsApp"
                >
                    <Image source={require('../../../../assets/whatsapp.png')} style={localStyles.icon} />
                    <Text style={localStyles.text}>
                        {translate('Chat with Anna on WhatsApp')}: {WHATSAPP_NUMBER_DISPLAY}
                    </Text>
                </TouchableOpacity>
            </AppPopover>
            <AssistantVoiceCallButton
                variant="link"
                assistant={assistant}
                projectId={projectId}
                title={`${translate('Call Anna')}: ${display}`}
                buttonStyle={localStyles.callRow}
                iconStyle={localStyles.icon}
                textStyle={localStyles.text}
            />
            <AppPopover
                content={
                    <ChangePhoneModal
                        closePopover={() => setPhoneOpen(false)}
                        onSaveData={newPhone => setUserPhone(loggedUserId, newPhone)}
                        currentPhone={phone}
                    />
                }
                onClickOutside={() => setPhoneOpen(false)}
                isOpen={phoneOpen}
                position={['bottom', 'top', 'left', 'right']}
                padding={4}
                align={'start'}
                contentLocation={smallScreen ? null : undefined}
            >
                <TouchableOpacity
                    style={[localStyles.row, localStyles.callRow]}
                    onPress={phoneAction?.onPress}
                    disabled={!phoneAction}
                    accessibilityRole="button"
                >
                    <Icon
                        name={dialString ? (isCopied ? 'check' : 'copy') : 'lock'}
                        size={24}
                        color={colors.Text03}
                        style={localStyles.icon}
                    />
                    <Text style={[localStyles.text, localStyles.wrappingText]}>
                        {translate(getAssistantPhoneNumberHint(status, phone))}{' '}
                        {!!phoneAction && <Text style={localStyles.link}>{translate(phoneAction.label)}</Text>}
                    </Text>
                </TouchableOpacity>
            </AppPopover>
            {assistantEmailEnabled && (
                <TouchableOpacity
                    style={[localStyles.row, localStyles.emailRow]}
                    onPress={openEmailLink}
                    accessible
                    accessibilityLabel="Reach Anna by email"
                >
                    <Icon name="mail" size={24} color={colors.Text03} style={localStyles.icon} />
                    <Text style={localStyles.text}>
                        {translate('Reach Anna by email')}: {ANNA_EMAIL_ADDRESS}
                    </Text>
                </TouchableOpacity>
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        width: '100%',
        backgroundColor: colors.Grey200,
        borderRadius: 4,
        marginBottom: 24,
        paddingLeft: 10,
        paddingRight: 16,
        paddingVertical: 10,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    emailRow: {
        marginTop: 10,
    },
    callRow: {
        marginTop: 10,
    },
    icon: {
        width: 24,
        height: 24,
        marginRight: 12,
    },
    text: {
        ...styles.body2,
        color: colors.Text03,
    },
    wrappingText: {
        flexShrink: 1,
        minWidth: 0,
    },
    link: {
        color: themed.AccentText,
    },
})
