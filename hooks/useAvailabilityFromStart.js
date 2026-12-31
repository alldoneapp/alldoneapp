import { useEffect } from 'react'
import { useSelector } from 'react-redux'

import { readRememberedAvailability, rememberAvailability } from '../utils/rememberedAvailability'

/**
 * Whether a "show more" link should be on screen, from the first render on.
 *
 * `available` is the live answer: true, false, or undefined while the server has not answered.
 * Until then the last known answer counts, and `fallback` when there is none.
 */
export const useAvailabilityFromStart = (key, available, fallback = true) => {
    const loggedUserId = useSelector(state => state.loggedUser.uid)

    useEffect(() => {
        if (available !== undefined) rememberAvailability(loggedUserId, key, available)
    }, [loggedUserId, key, available])

    return available !== undefined ? available : (readRememberedAvailability(loggedUserId, key) ?? fallback)
}

/** true as soon as one is; false only when all four checks have said no. */
export const getLaterTasksAvailability = (state, projectId) => {
    const answers = [
        state.thereAreLaterOpenTasks[projectId],
        state.thereAreLaterEmptyGoals[projectId],
        state.thereAreSomedayOpenTasks[projectId],
        state.thereAreSomedayEmptyGoals[projectId],
    ]
    if (answers.some(Boolean)) return true
    return answers.includes(undefined) ? undefined : false
}

/** Whether the project has tasks after today, for the "later tasks" link under its list. */
export const useLaterTasksAvailable = (projectId, fallback = true) => {
    const boardUserId = useSelector(state => state.currentUser.uid)
    const available = useSelector(state => getLaterTasksAvailability(state, projectId))
    return useAvailabilityFromStart(`tasks:${projectId}:${boardUserId}`, available, fallback)
}

/** The same for the one link below all projects. */
export const useLaterTasksAvailableInProjects = projectIds => {
    const available = useSelector(state => {
        const answers = projectIds.map(projectId => getLaterTasksAvailability(state, projectId))
        if (answers.includes(true)) return true
        return answers.includes(undefined) ? undefined : false
    })
    return useAvailabilityFromStart('tasks:all', available)
}
