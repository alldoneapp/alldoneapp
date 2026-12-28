import { useEffect, useMemo, useRef, useState } from 'react'
import moment from 'moment'
import { shallowEqual, useSelector } from 'react-redux'

import { mapTaskData } from '../../utils/backends/firestore'
import { isTaskOnUserPlate } from '../../utils/backends/Tasks/focusTaskEligibility'
import { getTodayOpenTasksQuery } from '../../utils/backends/Tasks/taskNumbers'
import { getGoalsOrderingDataForProject } from '../../utils/backends/Tasks/tasksFirestore'
import { FEED_PUBLIC_FOR_ALL } from '../Feeds/Utils/FeedsConstants'
import { getProjectIdsForAllProjectsTasks } from '../TaskListView/OpenTasksView/openTasksViewProjectScope'
import { buildProjectSections, pickPreviewProjects, slicePreview } from './todayTasksPreview'

/** The projects of "All projects - Open tasks" in its order (the focus task's first) that have tasks today. */
export const selectPreviewProjectIds = state => {
    const { loggedUser, sidebarNumbers, loggedUserProjectsMap } = state
    const focusProjectId = loggedUser.inFocusTaskProjectId || null
    return getProjectIdsForAllProjectsTasks({
        projectIds: loggedUser.projectIds || [],
        guideProjectIds: loggedUser.guideProjectIds || [],
        archivedProjectIds: loggedUser.archivedProjectIds || [],
        templateProjectIds: loggedUser.templateProjectIds || [],
        loggedUserProjectsMap: loggedUserProjectsMap || {},
        loggedUserId: loggedUser.uid,
        inFocusTaskProjectId: focusProjectId,
    }).filter(projectId => {
        // No numbers yet: ask the project itself.
        const numbers = sidebarNumbers?.[projectId]
        return projectId === focusProjectId || !numbers || numbers[loggedUser.uid] > 0
    })
}

/**
 * The next tasks of today for the preview in the assistant's header, grouped and ordered as in the task
 * list (todayTasksPreview.js). Use it only while the preview is open.
 *
 * It does not read the task list's own store: in the assistant the list may show another page, and it
 * loads its projects one after the other. The tasks come from `getTodayOpenTasksQuery`, the very query
 * the sidebar numbers keep open per project, so Firestore answers it from the running listener. Goals
 * come from the store where the list has loaded them, else once from Firestore, and only for the
 * projects that are shown.
 *
 * @returns {{ loading: boolean, projects: Array }}
 */
export default function useTodayTasksPreview() {
    const userId = useSelector(state => state.loggedUser.uid)
    const isAnonymous = useSelector(state => !!state.loggedUser.isAnonymous)
    const focusTaskId = useSelector(state => state.loggedUser.inFocusTaskId || null)
    const projectIds = useSelector(selectPreviewProjectIds, shallowEqual)
    const [tasksByProject, setTasksByProject] = useState({})
    const [loadedGoals, setLoadedGoals] = useState({})

    const projectsKey = projectIds.join()
    useEffect(() => {
        const readerId = isAnonymous ? FEED_PUBLIC_FOR_ALL : userId
        const endOfToday = moment().endOf('day').valueOf()
        const unsubscribers = projectIds.map(projectId => {
            const setTasks = tasks => setTasksByProject(current => ({ ...current, [projectId]: tasks }))
            return getTodayOpenTasksQuery(projectId, readerId, endOfToday).onSnapshot(
                snapshot =>
                    setTasks(
                        snapshot.docs
                            .map(doc => mapTaskData(doc.id, doc.data()))
                            .filter(task => !task.inDone && isTaskOnUserPlate(task, userId))
                    ),
                error => {
                    console.warn('[todayTasksPreview] tasks unavailable', { projectId, code: error?.code })
                    setTasks([])
                }
            )
        })
        return () => unsubscribers.forEach(unsubscribe => unsubscribe())
    }, [projectsKey, userId, isAnonymous])

    const { needed, complete } = useMemo(
        () =>
            pickPreviewProjects(
                projectIds.map(projectId => ({ projectId, tasks: tasksByProject[projectId] || null })),
                focusTaskId
            ),
        [projectsKey, tasksByProject, focusTaskId]
    )

    // Goals and milestones of the shown projects, three entries per project, so that shallowEqual sees changes.
    const storedGoals = useSelector(
        state =>
            needed.flatMap(({ projectId }) => [
                state.openMilestonesByProjectInTasks?.[projectId],
                state.doneMilestonesByProjectInTasks?.[projectId],
                state.goalsByProjectInTasks?.[projectId],
            ]),
        shallowEqual
    )
    const goalDataOf = index => {
        const { projectId, tasks } = needed[index]
        const [openMilestones, doneMilestones, goalsById] = storedGoals.slice(index * 3, index * 3 + 3)
        if (openMilestones && doneMilestones && goalsById) return { openMilestones, doneMilestones, goalsById }
        if (!tasks.some(task => task.parentGoalId)) return {}
        return loadedGoals[projectId]
    }
    const goalData = needed.map((_, index) => goalDataOf(index))
    const missingKey = needed
        .filter((_, index) => !goalData[index])
        .map(({ projectId }) => projectId)
        .join()
    const requestedGoals = useRef(new Set())
    useEffect(() => {
        if (!missingKey) return
        missingKey.split(',').forEach(async projectId => {
            if (requestedGoals.current.has(projectId)) return
            requestedGoals.current.add(projectId)
            // Never rejects: without goals the tasks are shown as general ones, as in the list.
            const data = await getGoalsOrderingDataForProject(projectId, userId)
            setLoadedGoals(current => ({ ...current, [projectId]: data }))
        })
    }, [missingKey, userId])

    if (!complete || missingKey) return { loading: true, projects: [] }
    return {
        loading: false,
        projects: slicePreview(
            needed.map(({ projectId, tasks }, index) => ({
                projectId,
                sections: buildProjectSections({
                    projectId,
                    tasks,
                    userId,
                    focusTaskId,
                    goalData: goalData[index],
                }),
            })),
            focusTaskId
        ),
    }
}
