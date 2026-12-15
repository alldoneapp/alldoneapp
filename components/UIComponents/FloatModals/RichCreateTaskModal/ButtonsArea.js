import React from 'react'
import { StyleSheet, View } from 'react-native'

import DueDate from './DueDate'
import Privacy from './Privacy'
import DoneButton from './DoneButton'
import ParentGoal from './ParentGoal'
import MoreOptions from './MoreOptions'
import Recurring from './Recurring'
import { themed } from '../../../../Themes/colorMode'

export default function ButtonsArea({
    compact,
    inline,
    projectId,
    task,
    showDueDate,
    showPrivacy,
    showParentGoal,
    showMoreOptions,
    showRecurring,
    done,
    uploadingDraft,
}) {
    // Enter is handled once, by TaskEditForm's document listener. This area used
    // to register a second identical listener, so a single Return ran the whole
    // creation twice.
    const { name, isPrivate, parentGoalId } = task
    const disabled = name.trim() === ''

    return (
        <View
            style={[
                localStyles.buttonsContainer,
                compact && { paddingVertical: 4 },
                inline && { backgroundColor: 'transparent' },
            ]}
        >
            <View style={inline ? { flexDirection: 'row' } : localStyles.buttonsLeft}>
                <DueDate showDueDate={showDueDate} disabled={disabled} />
                <Privacy isPrivate={isPrivate} showPrivacy={showPrivacy} disabled={disabled} />
                <ParentGoal parentGoalId={parentGoalId} showParentGoal={showParentGoal} disabled={disabled} />
                <Recurring showRecurring={showRecurring} disabled={disabled} />
                <MoreOptions showMoreOptions={showMoreOptions} disabled={disabled} />
            </View>
            <View style={inline && { marginLeft: 8 }}>
                <DoneButton done={done} disabled={disabled} uploading={uploadingDraft} />
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    buttonsContainer: {
        flexDirection: 'row',
        backgroundColor: themed.PopupField,
        paddingVertical: 8,
        paddingHorizontal: 8,
    },
    buttonsLeft: {
        flexDirection: 'row',
        flex: 1,
    },
})
