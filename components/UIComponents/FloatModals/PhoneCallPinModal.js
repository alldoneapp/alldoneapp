import React, { useEffect, useRef, useState } from 'react'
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
import { runHttpsCallableFunction } from '../../../utils/backends/firestore'

const getErrorText = error =>
    translate(error?.message === 'no_phone' ? 'Phone call PIN no phone match' : 'Phone call PIN error')

/**
 * Creates, replaces and removes the PIN for phone calls (functions/WhatsApp/phoneCallPin.js). The server
 * returns the PIN only when it creates it, so it is on screen only until this popup closes.
 */
export default function PhoneCallPinModal({ phone, closeModal }) {
    const [, height] = useWindowSize()
    // Null until the server has answered.
    const [pin, setPin] = useState(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [copied, setCopied] = useState(false)
    const mounted = useRef(true)

    const run = async action => {
        setBusy(true)
        setError('')
        setCopied(false)
        try {
            const result = await runHttpsCallableFunction('phoneCallPinSecondGen', { action })
            if (mounted.current) setPin(result)
        } catch (requestError) {
            if (mounted.current) setError(getErrorText(requestError))
        }
        if (mounted.current) setBusy(false)
    }

    useEffect(() => {
        mounted.current = true
        run('status')
        return () => {
            mounted.current = false
        }
    }, [])

    const copy = () => {
        copyTextToClipboard(pin.dialString)
        setCopied(true)
    }

    const getStatusText = () => {
        if (!pin) return error ? '' : translate('Loading')
        if (pin.locked) return translate('Phone call PIN locked')
        if (pin.active) return translate('Phone call PIN active')
        return translate(phone ? 'Phone call PIN not set' : 'Phone call PIN needs phone')
    }

    return (
        <View style={[localStyles.container, applyPopoverWidth(), { maxHeight: getSafeAreaModalMaxHeight(height) }]}>
            {/* Outside the scroll view: the close button reaches over its edge, so the content could shift sideways. */}
            <ModalHeader
                closeModal={closeModal}
                title={translate('Phone call PIN')}
                description={translate('Phone call PIN description')}
            />
            <CustomScrollView showsVerticalScrollIndicator={false}>
                {pin?.dialString ? (
                    <View>
                        <Text style={localStyles.text}>{translate('Phone call PIN save contact')}</Text>
                        <Text style={localStyles.dialString} selectable>
                            {pin.dialString}
                        </Text>
                        <Text style={localStyles.hint}>{translate('Phone call PIN shown once')}</Text>
                    </View>
                ) : (
                    <Text style={localStyles.text}>{getStatusText()}</Text>
                )}
                {!!error && (
                    <Text style={localStyles.error} accessibilityLiveRegion="polite">
                        {error}
                    </Text>
                )}
                <View style={localStyles.buttons}>
                    {pin?.dialString ? (
                        <Button
                            icon={copied ? 'check' : 'copy'}
                            title={translate(copied ? 'Copied' : 'Copy number with PIN')}
                            onPress={copy}
                        />
                    ) : (
                        <>
                            {!pin && !!error && (
                                <Button title={translate('Try again')} onPress={() => run('status')} disabled={busy} />
                            )}
                            {pin?.active && (
                                <Button
                                    type={'secondary'}
                                    title={translate('Remove PIN')}
                                    onPress={() => run('remove')}
                                    disabled={busy}
                                    buttonStyle={{ marginRight: 8 }}
                                />
                            )}
                            {!!pin && (pin.active || !!phone) && (
                                <Button
                                    title={translate(pin.active ? 'Create new PIN' : 'Create PIN')}
                                    onPress={() => run('create')}
                                    disabled={busy}
                                />
                            )}
                        </>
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
    text: {
        ...styles.body2,
        color: '#ffffff',
    },
    dialString: {
        ...styles.title6,
        color: '#ffffff',
        textAlign: 'center',
        marginVertical: 16,
    },
    hint: {
        ...styles.caption2,
        color: colors.Text03,
    },
    error: {
        ...styles.caption2,
        color: colors.UtilityRed200,
        marginTop: 8,
    },
    buttons: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        marginTop: 16,
    },
})
