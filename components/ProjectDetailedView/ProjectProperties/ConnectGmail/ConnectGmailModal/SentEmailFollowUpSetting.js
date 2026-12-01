import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { useSelector } from 'react-redux'

import { translate } from '../../../../../i18n/TranslationService'
import {
    EMAIL_FOLLOW_UP_DELAY_MAX,
    EMAIL_FOLLOW_UP_DELAY_MIN,
    getFollowUpDelay,
    parseFollowUpDelay,
    updateEmailFollowUpDelay,
} from '../../../../../utils/Gmail/emailFollowUp'

/**
 * AT-3193: "Remind me after N business days" for sent emails that wait for a reply. A setting of the
 * user (users/{uid}.emailFollowUpSettings), saved at once through the server, which validates it and
 * re-plans the follow-ups that are still waiting. `sharedStyles` are the labeling settings' styles,
 * so the row looks like the inputs around it.
 */
export default function SentEmailFollowUpSetting({ disabled, sharedStyles }) {
    const stored = useSelector(state => state.loggedUser.emailFollowUpSettings)
    const current = getFollowUpDelay(stored)
    const [value, setValue] = useState(String(current))
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const [message, setMessage] = useState('')

    useEffect(() => {
        setValue(String(current))
    }, [current])

    const save = async () => {
        if (saving) return
        setError('')
        setMessage('')
        const parsed = parseFollowUpDelay(value)
        if (parsed === null) {
            setError(
                translate('EmailFollowUpDelayInvalid', {
                    min: EMAIL_FOLLOW_UP_DELAY_MIN,
                    max: EMAIL_FOLLOW_UP_DELAY_MAX,
                })
            )
            return
        }
        if (parsed === current) {
            setValue(String(parsed))
            return
        }
        setSaving(true)
        try {
            const result = await updateEmailFollowUpDelay(parsed)
            setMessage(translate('EmailFollowUpDelaySaved', { count: Number(result?.recomputed) || 0 }))
        } catch (saveError) {
            setValue(String(current))
            setError(
                saveError?.code === 'offline'
                    ? translate('EmailFollowUpDelayOffline')
                    : translate('EmailFollowUpDelaySaveFailed')
            )
        } finally {
            setSaving(false)
        }
    }

    return (
        <View style={sharedStyles.section} testID="sent-email-follow-up-setting">
            <Text style={sharedStyles.inputLabel}>{translate('EmailFollowUpDelayLabel')}</Text>
            <View style={localStyles.row}>
                <TextInput
                    value={value}
                    onChangeText={text => {
                        setValue(text.replace(/[^0-9]/g, '').slice(0, 2))
                        setError('')
                        setMessage('')
                    }}
                    onBlur={save}
                    onSubmitEditing={save}
                    editable={!disabled && !saving}
                    style={[sharedStyles.input, localStyles.input]}
                    keyboardType="numeric"
                    accessibilityLabel={translate('EmailFollowUpDelayLabel')}
                    testID="sent-email-follow-up-delay-input"
                />
                <Text style={[sharedStyles.helperText, localStyles.unit]}>{translate('business days')}</Text>
            </View>
            <Text style={sharedStyles.helperText}>{translate('EmailFollowUpDelayDescription')}</Text>
            {!!error && <Text style={sharedStyles.errorText}>{error}</Text>}
            {!!message && <Text style={sharedStyles.successText}>{message}</Text>}
        </View>
    )
}

const localStyles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    input: {
        width: 72,
        marginRight: 8,
    },
    unit: {
        marginBottom: 10,
    },
})
