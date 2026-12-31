import { useEffect, useRef, useState } from 'react'
import moment from 'moment'

import Backend from '../../utils/BackendBridge'
import { subscribePageVisible } from '../../utils/appResume'

// The numbers come from an aggregation query, not a live listener, so they are re-asked
// periodically while the page is visible and whenever it becomes visible again.
export const MILESTONE_STATISTICS_REFRESH_MS = 2 * 60 * 1000

const NO_STATISTICS = { tasksAmount: 0, storyPointsAmount: null }

/**
 * Tasks and story points between the previous milestone and this one. `storyPointsAmount` is null
 * while unknown (the sum could not be answered); it is then left out, never shown as 0.
 * `enabled: false` asks nothing, for a place that shows the numbers only on wide screens.
 */
export default function useMilestoneTaskStatistics({
    projectId,
    previousMilestoneTimestamp,
    milestoneTimestamp,
    inDone = false,
    enabled = true,
}) {
    const [statistics, setStatistics] = useState(NO_STATISTICS)
    const requestIdRef = useRef(0)

    const milestoneEndTimestamp = moment(milestoneTimestamp).endOf('day').valueOf()
    const milestoneInitialTimestamp =
        previousMilestoneTimestamp > 0 ? moment(previousMilestoneTimestamp).endOf('day').valueOf() : 0

    useEffect(() => {
        if (!enabled) return undefined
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
                ({ tasksAmount, storyPointsAmount }) => {
                    // A slower earlier request must not overwrite a newer answer.
                    if (cancelled || requestId !== requestIdRef.current) return
                    setStatistics({ tasksAmount, storyPointsAmount })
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
    }, [projectId, milestoneInitialTimestamp, milestoneEndTimestamp, inDone, enabled])

    return statistics
}
