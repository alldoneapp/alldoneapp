import { useEffect } from 'react'

import useSectionPostponeExitMotion, { runWithPostponeMotion } from './sectionPostponeExitMotion'

/**
 * AT-2541 — the whole-section counterpart of `taskPostponeMotion`.
 *
 * A goal's swipe popup is mounted globally, while the thing that must move is the already rendered
 * goal row plus every task, control and spacer below it. The registry gives that popup a short-lived
 * handle to the section without putting animation state in Redux or rebuilding every goal row.
 *
 * The write deliberately starts after the exit has finished. That keeps the section in the tree
 * for the complete run, prevents live task snapshots from tearing rows out halfway through, and
 * gives a rejected write one stable section to restore. Once the exit finishes, the section leaves
 * layout immediately while persistence continues. Keeping it mounted lets a rejected write restore
 * whatever the live list still contains. Layout dimensions are never animated.
 *
 * The animation itself lives in `sectionPostponeExitMotion.js` since AT-3188, which reuses it for
 * the project row so both postpones look the same.
 */

const motionByGoal = new Map()

const keyFor = (projectId, goalId) => `${projectId}:${goalId}`

const registerGoalPostponeMotion = (projectId, goalId, begin) => {
    if (!projectId || !goalId || typeof begin !== 'function') return () => {}
    const key = keyFor(projectId, goalId)
    motionByGoal.set(key, begin)
    return () => {
        if (motionByGoal.get(key) === begin) motionByGoal.delete(key)
    }
}

export const postponeGoalWithMotion = ({ projectId, goal, targetDate }, write) =>
    runWithPostponeMotion(motionByGoal.get(keyFor(projectId, goal?.id)), targetDate, write)

export default function useGoalPostponeMotion({ enabled = false, projectId, goalId } = {}) {
    const { begin, sectionStyle, exiting } = useSectionPostponeExitMotion(enabled)

    useEffect(() => {
        if (!enabled) return undefined
        return registerGoalPostponeMotion(projectId, goalId, begin)
    }, [begin, enabled, goalId, projectId])

    return { sectionStyle, exiting }
}

/** Test seam. */
export const resetGoalPostponeMotionRegistry = () => {
    motionByGoal.clear()
}
