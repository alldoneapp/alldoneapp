import { useCallback, useEffect } from 'react'
import { useSelector } from 'react-redux'

import store from '../../../redux/store'
import useProjectPostponePreview from '../../../hooks/useProjectPostponePreview'
import {
    ACTIVE_GOALS_INDEX,
    CALENDAR_TASK_INDEX,
    DATE_TASK_INDEX,
    EMPTY_SECTION_INDEX,
    MAIN_TASK_INDEX,
    MENTION_TASK_INDEX,
    MESSAGE_TASK_INDEX,
    OBSERVED_TASKS_INDEX,
    STREAM_AND_USER_TASKS_INDEX,
    SUGGESTED_TASK_INDEX,
    TODAY_DATE,
    WORKFLOW_TASK_INDEX,
} from '../../../utils/backends/openTasks'
import {
    buildProjectPostponePreview,
    isGoalHiddenByProjectPostpone,
    isHiddenByProjectPostpone,
    loadedProjectGoals,
    loadedProjectTasks,
} from '../../../utils/backends/Tasks/optimisticProjectPostpone'
import useSectionPostponeExitMotion, { NO_POSTPONE_MOTION } from './sectionPostponeExitMotion'
import {
    postponeProjectWithMotion,
    registerProjectPostponeMotion,
    resetProjectPostponeMotionRegistry,
} from './projectPostponeMotionRegistry'

/**
 * AT-3188 — postponing from the project row looks like postponing from a goal row.
 *
 * A goal postpone slides the goal section out, releases its space and only then writes
 * (`goalPostponeMotion.js`). A project postpone used to hide the rows but left the card, its goal
 * headers and a spinner on screen until the cloud callable answered (a cold start takes up to a
 * minute). When the postpone empties the card's Today list in All Projects, the card now plays the
 * same exit and stays out of layout while the callable runs. A failure restores it (the overlay is
 * cleared) and the picker reports the error. Anything that keeps the card on Today (a task the
 * postpone does not cover, a goal reminder outside its scope, a suggestion, an unloaded or filtered
 * view) keeps the previous row-level preview. Since the follow-up the postpone also moves the user's
 * own Today goal reminders, so such a goal no longer keeps the card.
 */

const countGroups = (groups, entry, subtaskByTask, hideable) => {
    let left = 0
    ;(groups || []).forEach(group => {
        const tasks = Array.isArray(group?.[1]) ? group[1] : []
        tasks.forEach(task => {
            if (!hideable || !isHiddenByProjectPostpone(task, entry, subtaskByTask[task?.id])) left++
        })
    })
    return left
}

const countNestedGroups = (groups, entry, subtaskByTask) =>
    (groups || []).reduce(
        (sum, group) => sum + countGroups(Array.isArray(group?.[1]) ? group[1] : [], entry, subtaskByTask, false),
        0
    )

// Empty goals are a subset of the active (Today) goals; count each goal once.
const countGoals = (day, entry) => {
    const goals = {}
    ;[...(day[ACTIVE_GOALS_INDEX] || []), ...(day[EMPTY_SECTION_INDEX] || [])].forEach(goal => {
        if (goal) goals[goal.id] = goal
    })
    return Object.values(goals).filter(goal => !isGoalHiddenByProjectPostpone(goal, entry)).length
}

/**
 * How many entries would stay on a project's Today section with this preview applied. Lists the
 * row preview never hides (tasks to review, suggestions, mentions, observed and workstream tasks)
 * always count, and so do goals with their own reminder unless the postpone moves that reminder.
 * A missing section has nothing left.
 */
export const countTodayItemsLeftAfterProjectPostpone = (day, entry, subtaskByTask = {}) => {
    if (!day) return 0
    if (day[DATE_TASK_INDEX] !== TODAY_DATE) return Infinity
    const goalsLeft = countGoals(day, entry)
    return (
        goalsLeft +
        countGroups(day[MAIN_TASK_INDEX], entry, subtaskByTask, true) +
        countGroups(day[CALENDAR_TASK_INDEX], entry, subtaskByTask, true) +
        countGroups(day[MESSAGE_TASK_INDEX], entry, subtaskByTask, true) +
        countNestedGroups(day[WORKFLOW_TASK_INDEX], entry, subtaskByTask) +
        countNestedGroups(day[SUGGESTED_TASK_INDEX], entry, subtaskByTask) +
        countNestedGroups(day[MENTION_TASK_INDEX], entry, subtaskByTask) +
        countNestedGroups(day[OBSERVED_TASKS_INDEX], entry, subtaskByTask) +
        countNestedGroups(day[STREAM_AND_USER_TASKS_INDEX], entry, subtaskByTask)
    )
}

const readToday = (state, instanceKey) => state.filteredOpenTasksStore?.[instanceKey]?.[0]

export default function useProjectPostponeMotion({ enabled = false, projectId, instanceKey }) {
    const { begin, reset, sectionStyle, spaceReleased } = useSectionPostponeExitMotion(enabled)
    const postponeEntry = useProjectPostponePreview(projectId)
    const itemsLeft = useSelector(state =>
        spaceReleased && postponeEntry
            ? countTodayItemsLeftAfterProjectPostpone(
                  readToday(state, instanceKey),
                  postponeEntry,
                  state.subtaskByTaskStore?.[instanceKey]
              )
            : 0
    )

    const beginForPostpone = useCallback(
        ({ date, mode }) => {
            const state = store.getState()
            const today = readToday(state, instanceKey)
            if (!today) return NO_POSTPONE_MOTION
            // What `postponeProjectTasks` is about to preview, from the same loaded tasks.
            const userId = state.loggedUser?.uid
            const preview = buildProjectPostponePreview({
                userId,
                date,
                mode,
                tasks: loadedProjectTasks(state, projectId),
                goals: loadedProjectGoals(state, projectId, userId, ACTIVE_GOALS_INDEX),
            })
            const left = countTodayItemsLeftAfterProjectPostpone(
                today,
                preview,
                state.subtaskByTaskStore?.[instanceKey]
            )
            if (left !== 0) return NO_POSTPONE_MOTION
            const run = begin()
            // Release the space one microtask later, after the write has registered its preview:
            // the card may only stay out of layout while that preview is live (see below).
            return { ...run, releaseSpace: () => Promise.resolve().then(() => run.releaseSpace?.()) }
        },
        [begin, instanceKey, projectId]
    )

    useEffect(() => {
        if (!enabled) return undefined
        return registerProjectPostponeMotion(projectId, beginForPostpone)
    }, [beginForPostpone, enabled, projectId])

    // The card stays out of layout only while its postpone preview is live and still empties Today.
    // A failure clears the preview (the card returns), as does the end of the echo window; a task
    // that arrives meanwhile brings the card back at once. Once the cloud write lands the board
    // drops the card itself.
    useEffect(() => {
        if (spaceReleased && (!postponeEntry || itemsLeft > 0)) reset()
    }, [itemsLeft, postponeEntry, reset, spaceReleased])

    useEffect(() => {
        if (!enabled && spaceReleased) reset()
    }, [enabled, reset, spaceReleased])

    return { sectionStyle }
}

export { postponeProjectWithMotion, resetProjectPostponeMotionRegistry }
