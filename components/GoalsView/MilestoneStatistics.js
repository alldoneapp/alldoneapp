import React from 'react'
import moment from 'moment'

import { StyleSheet, Text, View } from 'react-native'
import styles, { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'
import useMilestoneTaskStatistics from './useMilestoneTaskStatistics'

export { MILESTONE_STATISTICS_REFRESH_MS } from './useMilestoneTaskStatistics'

export default function MilestoneStatistics({
    projectId,
    previousMilestoneTimestamp,
    milestoneTimestamp,
    inDone,
    inBacklog,
}) {
    const { tasksAmount, storyPointsAmount } = useMilestoneTaskStatistics({
        projectId,
        previousMilestoneTimestamp,
        milestoneTimestamp,
        inDone,
    })

    const todayDate = moment().startOf('day')
    const todayTimestampStartOfDay = todayDate.valueOf()

    const milestoneDate = moment(milestoneTimestamp).endOf('day')
    const milestoneEndTimestamp = milestoneDate.valueOf()

    const getDaysLeft = () => {
        if (milestoneEndTimestamp > todayTimestampStartOfDay) {
            const ONE_DAY_MILLISECONDS = 86400000
            const dateMillisecondsDifference = milestoneDate.diff(todayDate)
            const daysDifference = Math.floor(dateMillisecondsDifference / ONE_DAY_MILLISECONDS)
            return daysDifference
        }
        return 0
    }

    const daysLeft = inDone ? 0 : getDaysLeft()
    const amountTasks = tasksAmount + ` ${translate(tasksAmount !== 1 ? 'Tasks' : 'Task')}`
    const amountStoryPoints =
        storyPointsAmount === null
            ? null
            : storyPointsAmount + ` ${translate(storyPointsAmount !== 1 ? 'Story Points' : 'Story Point')}`
    const amountDaysLeft = daysLeft + ` ${translate(daysLeft !== 1 ? 'Days Left' : 'Day Left')}`
    const text = [amountTasks, amountStoryPoints, inDone || inBacklog ? null : amountDaysLeft]
        .filter(Boolean)
        .join(' · ')
    return (
        <View style={[localStyles.container, inBacklog && { marginLeft: 0 }]}>
            <Text style={localStyles.text}>{text}</Text>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        marginLeft: 8,
        height: 20,
        justifyContent: 'flex-end',
    },
    text: {
        ...styles.caption2,
        color: colors.Text02,
    },
})
