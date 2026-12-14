import React, { useEffect, useRef, useState } from 'react'
import moment from 'moment'

import { StyleSheet, Text, View } from 'react-native'
import styles, { colors } from '../styles/global'
import Backend from '../../utils/BackendBridge'
import { translate } from '../../i18n/TranslationService'
import { subscribePageVisible } from '../../utils/appResume'

// The numbers come from an aggregation query, not a live listener, so they are re-asked
// periodically while the page is visible and whenever it becomes visible again.
export const MILESTONE_STATISTICS_REFRESH_MS = 2 * 60 * 1000

export default function MilestoneStatistics({
    projectId,
    previousMilestoneTimestamp,
    milestoneTimestamp,
    inDone,
    inBacklog,
}) {
    const [tasksAmount, setTasksAmount] = useState(0)
    // null = unknown (the sum could not be answered); the segment is then left out, never shown as 0.
    const [storyPointsAmount, setStoryPointsAmount] = useState(null)

    const todayDate = moment().startOf('day')
    const todayTimestampStartOfDay = todayDate.valueOf()

    const milestoneDate = moment(milestoneTimestamp).endOf('day')
    const milestoneEndTimestamp = milestoneDate.valueOf()

    let milestoneInitialTimestamp = 0
    if (previousMilestoneTimestamp > 0) {
        const previousMilestoneDate = moment(previousMilestoneTimestamp).endOf('day')
        milestoneInitialTimestamp = previousMilestoneDate.valueOf()
    }

    const getDaysLeft = () => {
        if (milestoneEndTimestamp > todayTimestampStartOfDay) {
            const ONE_DAY_MILLISECONDS = 86400000
            const dateMillisecondsDifference = milestoneDate.diff(todayDate)
            const daysDifference = Math.floor(dateMillisecondsDifference / ONE_DAY_MILLISECONDS)
            return daysDifference
        }
        return 0
    }

    const requestIdRef = useRef(0)

    useEffect(() => {
        let cancelled = false

        const refresh = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
            const requestId = ++requestIdRef.current
            Backend.getMilestoneTasksStatistics(
                projectId,
                milestoneInitialTimestamp,
                milestoneEndTimestamp,
                inDone
            ).then(
                statistics => {
                    // A slower earlier request must not overwrite a newer answer.
                    if (cancelled || requestId !== requestIdRef.current) return
                    setTasksAmount(statistics.tasksAmount)
                    setStoryPointsAmount(statistics.storyPointsAmount)
                },
                error => {
                    // Offline or a failed read keeps the last numbers rather than showing 0.
                    // Logged in production too: the first version swallowed a failing query here
                    // and every header silently read "0 Tasks".
                    if (error?.code !== 'offline') console.warn('[Milestone statistics] failed:', error)
                }
            )
        }

        refresh()
        const intervalId = setInterval(refresh, MILESTONE_STATISTICS_REFRESH_MS)
        // The app's single lifecycle owner reports a return to the page (PT-4660).
        const unsubscribeVisible = subscribePageVisible(refresh)

        return () => {
            cancelled = true
            clearInterval(intervalId)
            unsubscribeVisible()
        }
    }, [projectId, milestoneInitialTimestamp, milestoneEndTimestamp, inDone])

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
