import React from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'

import styles, { colors } from '../../../styles/global'
import Button from '../../../UIControls/Button'
import Icon from '../../../Icon'
import { translate } from '../../../../i18n/TranslationService'
import useEscapeKey from '../../../../hooks/useEscapeKey'

export const REMOVAL_PHASES = {
    WORKING: 'working',
    SLOW: 'slow',
    COMPLETED: 'completed',
    FAILED: 'failed',
}

const FAILURE_TEXTS = {
    cleanup_failed: 'memberRemoval error cleanup failed',
    offline: 'memberRemoval error offline',
    already_removed: 'memberRemoval error already removed',
    last_member: 'memberRemoval error last member',
    delete_not_allowed: 'memberRemoval error delete not allowed',
    not_a_member: 'memberRemoval error not allowed',
    'permission-denied': 'memberRemoval error not allowed',
}

export const getFailureText = reason => FAILURE_TEXTS[reason] || 'memberRemoval error generic'

function getTexts({ phase, isSelf, deleteContent, ambiguous, failure }) {
    if (phase === REMOVAL_PHASES.WORKING) {
        return {
            title: isSelf ? 'memberRemoval progress leaving title' : 'memberRemoval progress removing title',
            body: deleteContent ? 'memberRemoval progress deleting body' : 'memberRemoval progress body',
        }
    }
    if (phase === REMOVAL_PHASES.SLOW) {
        return {
            title: 'memberRemoval pending title',
            body: ambiguous ? 'memberRemoval pending connection body' : 'memberRemoval pending body',
        }
    }
    if (phase === REMOVAL_PHASES.COMPLETED) {
        return {
            title: isSelf ? 'memberRemoval done left title' : 'memberRemoval done removed title',
            body: deleteContent ? 'memberRemoval done deleted body' : 'memberRemoval done kept body',
        }
    }
    return {
        title: failure?.membershipRemoved ? 'memberRemoval failed partial title' : 'memberRemoval failed title',
        body: getFailureText(failure?.reason),
    }
}

// AT-3189 follow-up: what the dialog shows once the removal was sent. Success only after the server
// reported the whole operation completed; "pending" (still running, or the connection dropped
// while the server may be working) is not an error; a failure says what to do.
export default function RemovalStatus({ phase, isSelf, deleteContent, ambiguous, failure, onClose, onRetry, onDone }) {
    const busy = phase === REMOVAL_PHASES.WORKING
    const { title, body } = getTexts({ phase, isSelf, deleteContent, ambiguous, failure })

    useEscapeKey(
        () => {
            if (phase === REMOVAL_PHASES.COMPLETED) onDone()
            else onClose()
        },
        { enabled: !busy }
    )

    const isFailure = phase === REMOVAL_PHASES.FAILED
    const showSpinner = busy || phase === REMOVAL_PHASES.SLOW

    return (
        <View style={localStyles.container}>
            <View
                style={localStyles.message}
                // Screen readers announce progress politely and a failure at once.
                role={isFailure ? 'alert' : 'status'}
                aria-live={isFailure ? 'assertive' : 'polite'}
                aria-busy={showSpinner}
                testID="kick-user-removal-status"
            >
                <View style={localStyles.titleRow}>
                    {showSpinner ? (
                        <ActivityIndicator
                            size="small"
                            color={colors.Primary100}
                            style={localStyles.icon}
                            accessibilityLabel={translate('memberRemoval progress a11y')}
                        />
                    ) : (
                        <View style={localStyles.icon}>
                            <Icon
                                name={isFailure ? 'alert-triangle' : 'check-circle'}
                                size={20}
                                color={isFailure ? colors.UtilityRed200 : colors.UtilityGreen200}
                            />
                        </View>
                    )}
                    <Text style={[styles.title7, localStyles.title]}>{translate(title)}</Text>
                </View>
                <Text style={[styles.body2, { color: colors.Text03 }]}>{translate(body)}</Text>
            </View>
            <View style={localStyles.footer}>
                {phase === REMOVAL_PHASES.COMPLETED ? (
                    <Button title={translate('memberRemoval done button')} type={'primary'} onPress={onDone} />
                ) : (
                    <>
                        <Button
                            title={translate('Close')}
                            type={'secondary'}
                            onPress={onClose}
                            disabled={busy}
                            buttonStyle={isFailure && failure?.retryable ? { marginRight: 16 } : null}
                        />
                        {isFailure && failure?.retryable && (
                            <Button title={translate('memberRemoval retry button')} type={'danger'} onPress={onRetry} />
                        )}
                    </>
                )}
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        width: '100%',
    },
    message: {
        paddingTop: 16,
        paddingHorizontal: 16,
    },
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 4,
    },
    icon: {
        marginRight: 8,
    },
    title: {
        color: '#ffffff',
        flex: 1,
    },
    footer: {
        flexDirection: 'row',
        padding: 16,
        justifyContent: 'center',
    },
})
