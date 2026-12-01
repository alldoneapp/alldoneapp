import React, { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'

import Button from '../../../UIControls/Button'
import { translate } from '../../../../i18n/TranslationService'

export default function ButtonsArea({
    executeTrigger,
    inProgress,
    hidePopup,
    onBack,
    proceedTitle = 'Proceed',
    submitOnEnter = true,
    disabled,
}) {
    const onKeyDown = e => {
        if (inProgress) return
        if (e.key === 'Escape') {
            if (onBack) onBack()
            else hidePopup(e)
        } else if (e.key === 'Enter' && submitOnEnter && !disabled) {
            executeTrigger()
        }
    }

    useEffect(() => {
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('keydown', onKeyDown)
        }
    })

    return (
        <View style={localStyles.footer}>
            <Button
                title={translate(onBack ? 'Back' : 'Cancel')}
                type={'secondary'}
                onPress={onBack || hidePopup}
                buttonStyle={{ marginRight: 16 }}
                disabled={inProgress}
            />
            <Button
                title={translate(proceedTitle)}
                onPress={executeTrigger}
                type={'danger'}
                processing={inProgress}
                processingTitle={`${translate('memberRemoval removing')}...`}
                disabled={inProgress || disabled}
            />
        </View>
    )
}

const localStyles = StyleSheet.create({
    footer: {
        flex: 0,
        flexDirection: 'row',
        padding: 16,
    },
})
