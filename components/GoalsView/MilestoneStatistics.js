import React, { useEffect, useRef, useState } from 'react'
import moment from 'moment'

import { StyleSheet, Text, View } from 'react-native'
import styles, { colors } from '../styles/global'
import Backend from '../../utils/BackendBridge'
import { translate } from '../../i18n/TranslationService'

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
    const [storyPointsAmount, setStoryPointsAmount] = useState(0)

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
                    if (error?.code !== 'offline' && process.env.NODE_ENV !== 'production') {
                        console.warn('Milestone statistics failed:', error)
                    }
                }
            )
        }

        refresh()
        const intervalId = setInterval(refresh, MILESTONE_STATISTICS_REFRESH_MS)
        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') refresh()
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange)

        return () => {
            cancelled = true
            clearInterval(intervalId)
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisibilityChange)
            }
        }
    }, [projectId, milestoneInitialTimestamp, milestoneEndTimestamp, inDone])

    const daysLeft = inDone ? 0 : getDaysLeft()
    const amountTasks = tasksAmount + ` ${translate(tasksAmount !== 1 ? 'Tasks' : 'Task')}`
    const amountStoryPoints =
        storyPointsAmount + ` ${translate(storyPointsAmount !== 1 ? 'Story Points' : 'Story Point')}`
    const amountDaysLeft = daysLeft + ` ${translate(daysLeft !== 1 ? 'Days Left' : 'Day Left')}`
    const text =
        inDone || inBacklog
            ? `${amountTasks} · ${amountStoryPoints}`
            : `${amountTasks} · ${amountStoryPoints} · ${amountDaysLeft}`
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
