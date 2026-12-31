import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'
import TasksHelper from '../TaskListView/Utils/TasksHelper'
import FlatHeading from '../TaskListView/FlatHeading'
import { FLAT_LEADING_GAP, FLAT_ROW_INSET, FLAT_ROW_PADDING, flatListStyles } from '../TaskListView/flatList'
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
 * AT-3448: a goal in the flat list. Above its tasks it is a quiet heading in the project's colour,
 * so that the tasks stand out and visibly belong to it. In the goals view it is a row itself: the
 * ring sits where tasks have their checkbox, and it says how many tasks the goal has and how often
 * it was postponed. Everything else about the goal is in its edit form and detail view, one press
 * (or swipe) away.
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
    // The ring says "nothing yet" and "finished" by itself.
    const percentText = percent > 0 && percent < 100 ? translate('flatList percent', { value: percent }) : null
    const { timesPostponed = 0 } = goal

    const ring = (
        <GoalProgressWrapper
            ring={inTaskList ? 'small' : true}
            goal={goal}
            progress={progress}
            projectId={projectId}
            disabled={progressDisabled}
            inDoneMilestone={inDoneMilestone}
            dynamicProgress={goal.dynamicProgress}
            style={inTaskList ? localStyles.headingRing : localStyles.ring}
        />
    )

    if (inTaskList) {
        return (
            <FlatHeading
                leading={ring}
                detail={percentText}
                onPress={onPress}
                style={dragMode && localStyles.dragMode}
                testID="flat-goal-heading"
            >
                {getFlatGoalTitle(goal)}
            </FlatHeading>
        )
    }

    const tasksText = tasksAmount > 0 ? `${tasksAmount} ${translate(tasksAmount === 1 ? 'Task' : 'Tasks')}` : null
    const postponedText = timesPostponed >= 3 ? translate('flatList postponed', { count: timesPostponed }) : null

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
        <View testID="flat-goal-row" style={[localStyles.row, dragMode && localStyles.dragMode]}>
            {ring}
            <TouchableOpacity style={localStyles.content} onPress={onPress} disabled={!onPress}>
                <View style={localStyles.titleColumn}>
                    <Text style={flatListStyles.title} numberOfLines={infoBelow ? 2 : 1} testID="flat-goal-title">
                        {getFlatGoalTitle(goal)}
                    </Text>
                    {infoBelow && info}
                </View>
                {!infoBelow && info}
                {(!!percentText || !infoBelow) && (
                    <Text style={[localStyles.percent, !infoBelow && localStyles.percentColumn]}>{percentText}</Text>
                )}
            </TouchableOpacity>
        </View>
    )
}

const localStyles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingHorizontal: FLAT_ROW_INSET,
        paddingVertical: FLAT_ROW_PADDING,
    },
    // Room for the drag handle.
    dragMode: {
        paddingRight: 44,
    },
    // As high as a title line, so the two need no alignment.
    ring: {
        marginRight: FLAT_LEADING_GAP,
    },
    headingRing: {
        marginRight: 8,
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
        marginTop: 4,
    },
    infoBeside: {
        flexWrap: 'nowrap',
        flexShrink: 0,
        marginTop: 2,
        marginLeft: 20,
    },
    percent: {
        ...flatListStyles.headingText,
        lineHeight: 22,
        marginLeft: 12,
        color: colors.Text03,
    },
    percentColumn: {
        width: 48,
        textAlign: 'right',
    },
})
