import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import { colors } from '../styles/global'
import Icon from '../Icon'
import { translate } from '../../i18n/TranslationService'
import TasksHelper from '../TaskListView/Utils/TasksHelper'
import {
    FLAT_LEADING_GAP,
    FLAT_LEADING_WIDTH,
    FLAT_OVERDUE_COLOR,
    FLAT_ROW_INSET,
    flatListStyles,
} from '../TaskListView/flatList'
import { getFlatMilestoneText } from './flatMilestoneText'
import useMilestoneTaskStatistics from './useMilestoneTaskStatistics'

// "Someday" has no date; its statistics cover everything after the last milestone.
const SOMEDAY_TIMESTAMP = Date.UTC(5000, 0, 1)

/**
 * AT-3448: a milestone, or the "Someday" goals (`milestone` is null), as one slim line above its
 * goals: its date, its name if it has one, and how many tasks fall into it. `children` are the
 * controls on the right.
 */
export default function FlatMilestoneLine({
    projectId,
    milestone,
    previousMilestoneDate,
    onPress,
    disabled = false,
    children,
}) {
    const done = !!milestone?.done
    const { tasksAmount } = useMilestoneTaskStatistics({
        projectId,
        previousMilestoneTimestamp: previousMilestoneDate,
        milestoneTimestamp: milestone ? milestone.date : SOMEDAY_TIMESTAMP,
        inDone: done,
    })
    const { text, overdue } = milestone
        ? getFlatMilestoneText(milestone.date, { withDate: true, done })
        : { text: translate('Someday'), overdue: false }
    const name = milestone ? TasksHelper.getTaskNameWithoutMeta(milestone.extendedName || '', true).trim() : ''
    const color = overdue ? FLAT_OVERDUE_COLOR : colors.Text02

    return (
        <View style={localStyles.container} testID="flat-milestone-line">
            <TouchableOpacity
                style={localStyles.content}
                onPress={onPress}
                disabled={disabled || !onPress}
                accessibilityRole={onPress ? 'button' : undefined}
            >
                <View style={localStyles.icon}>
                    <Icon name={milestone ? 'flag' : 'layers'} size={16} color={color} />
                </View>
                <Text style={[flatListStyles.label, localStyles.text, { color }]} numberOfLines={1}>
                    {text}
                    {!!name && ` · ${name}`}
                    {tasksAmount > 0 && (
                        <Text style={flatListStyles.info}>
                            {`  ${tasksAmount} ${translate(tasksAmount === 1 ? 'Task' : 'Tasks')}`}
                        </Text>
                    )}
                </Text>
            </TouchableOpacity>
            <View style={localStyles.controls}>{children}</View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: FLAT_ROW_INSET,
        paddingRight: 8,
        paddingTop: 6,
        minHeight: 38,
    },
    // `width: 0` plus grow, never `flexBasis`: web-bundler/index.html resets every flex-basis to auto.
    content: {
        flexGrow: 1,
        flexShrink: 1,
        width: 0,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 32,
    },
    icon: {
        width: FLAT_LEADING_WIDTH,
        alignItems: 'center',
        marginRight: FLAT_LEADING_GAP,
    },
    text: {
        flexShrink: 1,
        minWidth: 0,
    },
    controls: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
    },
})
