import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'
import TasksHelper from '../TaskListView/Utils/TasksHelper'
import { FLAT_LEADING_GAP, FLAT_ROW_INSET, flatListStyles } from '../TaskListView/flatList'
import GoalProgressWrapper from './GoalProgressWrapper'
import { toRingPercent } from './GoalProgressRing'
import { DYNAMIC_PERCENT } from './GoalsHelper'

const URL_REGEX = /\bhttps?:\/\/\S+/gi

/** The goal's name as one line of plain text: no mention codes, and no links unless it is only a link. */
export const getFlatGoalTitle = goal => {
    const text = TasksHelper.getTaskNameWithoutMeta(goal.extendedName || goal.name || '', true)
    const withoutLinks = text.replace(URL_REGEX, ' ').replace(/\s+/g, ' ').trim()
    return withoutLinks || text.trim()
}

/**
 * AT-3448: a goal as one plain row. The ring sits where tasks have their checkbox, the percentage
 * is text on the right. In the goals view the row also says how many tasks the goal has and how
 * often it was postponed. Everything else about the goal is in its edit form and detail view, one
 * press (or swipe) away.
 */
export default function FlatGoalRow({
    goal,
    projectId,
    progress,
    inTaskList,
    inDoneMilestone,
    tasksAmount,
    onPress,
    onTasksPress,
    progressDisabled,
    dragMode,
}) {
    const mobile = useSelector(state => state.smallScreenNavigation)
    const middleScreen = useSelector(state => state.isMiddleScreen)
    const infoBelow = mobile || middleScreen
    const percent = toRingPercent(progress === DYNAMIC_PERCENT ? goal.dynamicProgress : progress)
    const { timesPostponed = 0 } = goal

    const tasksText =
        !inTaskList && tasksAmount > 0 ? `${tasksAmount} ${translate(tasksAmount === 1 ? 'Task' : 'Tasks')}` : null
    const postponedText =
        !inTaskList && timesPostponed >= 3 ? translate('flatList postponed', { count: timesPostponed }) : null

    const info = (tasksText || postponedText) && (
        <View style={[localStyles.info, !infoBelow && localStyles.infoBeside]} testID="flat-goal-info">
            {!!tasksText && (
                <Text style={flatListStyles.info} onPress={onTasksPress} accessibilityRole="link">
                    {tasksText}
                </Text>
            )}
            {!!postponedText && (
                <Text style={flatListStyles.info}>{tasksText ? ` · ${postponedText}` : postponedText}</Text>
            )}
        </View>
    )

    return (
        <View
            testID="flat-goal-row"
            style={[
                localStyles.row,
                inTaskList ? localStyles.rowInTaskList : flatListStyles.divider,
                inTaskList && !mobile && { paddingTop: 14 },
                dragMode && { paddingRight: 44 },
            ]}
        >
            <GoalProgressWrapper
                ring
                goal={goal}
                progress={progress}
                projectId={projectId}
                disabled={progressDisabled}
                inDoneMilestone={inDoneMilestone}
                dynamicProgress={goal.dynamicProgress}
                style={localStyles.ring}
            />
            <TouchableOpacity style={localStyles.content} onPress={onPress} disabled={!onPress}>
                <View style={localStyles.titleColumn}>
                    <Text
                        style={[
                            flatListStyles.title,
                            flatListStyles.goalTitle,
                            !mobile && flatListStyles.titleOnDesktop,
                        ]}
                        numberOfLines={inTaskList || !infoBelow ? 1 : 2}
                        testID="flat-goal-title"
                    >
                        {getFlatGoalTitle(goal)}
                    </Text>
                    {infoBelow && info}
                </View>
                {!infoBelow && info}
                <Text style={[localStyles.percent, !inTaskList && !infoBelow && localStyles.percentColumn]}>
                    {translate('flatList percent', { value: percent })}
                </Text>
            </TouchableOpacity>
        </View>
    )
}

const localStyles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingHorizontal: FLAT_ROW_INSET,
        paddingVertical: 11,
    },
    rowInTaskList: {
        paddingTop: 12,
        paddingBottom: 6,
    },
    // The ring is 24px high and the title line 20px: centre them on each other.
    ring: {
        marginTop: -2,
        marginRight: FLAT_LEADING_GAP,
    },
    // `width: 0` plus grow, never `flexBasis`: web-bundler/index.html resets every flex-basis to auto.
    content: {
        flexGrow: 1,
        flexShrink: 1,
        width: 0,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'flex-start',
    },
    titleColumn: {
        flexGrow: 1,
        flexShrink: 1,
        width: 0,
        minWidth: 0,
    },
    info: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginTop: 1,
    },
    infoBeside: {
        flexWrap: 'nowrap',
        flexShrink: 0,
        marginLeft: 20,
    },
    percent: {
        ...flatListStyles.label,
        fontSize: 14,
        lineHeight: 20,
        marginLeft: 12,
        color: colors.Text02,
    },
    percentColumn: {
        width: 48,
        textAlign: 'right',
    },
})
