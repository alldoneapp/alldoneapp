import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import moment from 'moment'

import Icon from '../../Icon'
import Button from '../../UIControls/Button'
import styles, { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { getDateFormat } from '../../UIComponents/FloatModals/DateFormatPickerModal'
import {
    EMAIL_FOLLOW_UP_STATUS_CLEARED,
    EMAIL_FOLLOW_UP_STATUS_SURFACED,
    EMAIL_FOLLOW_UP_STATUS_WAITING,
    canExpectReplyOnTask,
    expectEmailReply,
    getOwnFollowUpId,
    stopWaitingForEmailReply,
    watchEmailFollowUp,
} from '../../../utils/Gmail/emailFollowUp'

/**
 * AT-3193: "Waiting for reply" on an email task, for the mailbox owner only. The task's reminder date
 * is the follow-up date (changing it is the per-thread override); this row shows the state and offers
 * the manual overrides "Expect reply" and "Stop waiting". The details (recipient, ask) come from the
 * owner's private users/{uid}/emailFollowUps record, never from the task.
 */
export default function EmailFollowUp({ projectId, task, loggedUserId, disabled }) {
    const followUpId = getOwnFollowUpId(task, loggedUserId)
    const [followUp, setFollowUp] = useState(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => watchEmailFollowUp(loggedUserId, followUpId, setFollowUp), [loggedUserId, followUpId])

    if (!canExpectReplyOnTask(task, loggedUserId) && !followUpId) return null

    const status = followUpId ? followUp?.status || task.emailFollowUp?.status : ''
    const active = status === EMAIL_FOLLOW_UP_STATUS_WAITING || status === EMAIL_FOLLOW_UP_STATUS_SURFACED
    const dueAt = Number(followUp?.manualDueAt) || Number(followUp?.dueAt) || 0
    const recipients = Array.isArray(followUp?.recipients) ? followUp.recipients : []
    const who = recipients.map(entry => entry.name || entry.email).join(', ')

    let stateText = ''
    if (status === EMAIL_FOLLOW_UP_STATUS_WAITING) {
        stateText = dueAt
            ? translate('Waiting for reply until', { date: moment(dueAt).format(getDateFormat()) })
            : translate('Waiting for reply')
    } else if (status === EMAIL_FOLLOW_UP_STATUS_SURFACED) {
        stateText = translate('No reply yet')
    } else if (status === EMAIL_FOLLOW_UP_STATUS_CLEARED) {
        stateText = translate('Reply received')
    }

    const run = async action => {
        if (busy) return
        setBusy(true)
        setError('')
        try {
            await action()
        } catch (actionError) {
            setError(
                actionError?.code === 'offline'
                    ? translate('EmailFollowUpOffline')
                    : actionError?.message || translate('EmailFollowUpActionFailed')
            )
        } finally {
            setBusy(false)
        }
    }

    return (
        <View style={localStyles.container} testID="email-follow-up-property">
            <View style={localStyles.row}>
                <View style={localStyles.icon}>
                    <Icon name="corner-up-left" size={24} color={colors.Text03} />
                </View>
                <View style={localStyles.textColumn}>
                    <Text style={localStyles.label}>{translate('Reply')}</Text>
                    {!!stateText && (
                        <Text style={localStyles.state} numberOfLines={2}>
                            {stateText}
                            {active && who ? ` · ${who}` : ''}
                        </Text>
                    )}
                </View>
                <View style={localStyles.action}>
                    {active ? (
                        <Button
                            title={translate('Stop waiting')}
                            type="ghost"
                            disabled={disabled || busy}
                            processing={busy}
                            onPress={() =>
                                run(() => stopWaitingForEmailReply({ followUpId, projectId, taskId: task.id }))
                            }
                        />
                    ) : (
                        <Button
                            title={translate('Expect reply')}
                            type="ghost"
                            disabled={disabled || busy || !canExpectReplyOnTask(task, loggedUserId)}
                            processing={busy}
                            onPress={() => run(() => expectEmailReply(projectId, task.id))}
                        />
                    )}
                </View>
            </View>
            {!!error && <Text style={localStyles.error}>{error}</Text>}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        paddingLeft: 8,
        paddingVertical: 8,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 40,
    },
    icon: {
        marginRight: 8,
    },
    textColumn: {
        flex: 1,
        minWidth: 0,
    },
    label: {
        ...styles.subtitle2,
        color: colors.Text03,
    },
    state: {
        ...styles.caption2,
        color: colors.Text02,
    },
    action: {
        marginLeft: 8,
    },
    error: {
        ...styles.caption2,
        color: colors.UtilityRed200,
        marginTop: 4,
    },
})
