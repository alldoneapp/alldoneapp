import { useEffect } from 'react'
import { useDispatch, useSelector } from 'react-redux'

import {
    updateFilteredOpenTasks,
    updateInitialLoadingEndObservedTasks,
    updateInitialLoadingEndOpenTasks,
    updateOpenTasks,
} from '../../redux/actions'

// In place of the Firestore listeners: a project's tasks arrive some time after its listeners started,
// and they only start once the real board lets the project load.
export default function OpenTasksByProjectHandler({ projectIndex, taskWatchersEnabled }) {
    const dispatch = useDispatch()
    const projectId = useSelector(state => state.loggedUserProjects[projectIndex]?.id)
    const instanceKey = projectId + useSelector(state => state.currentUser.uid)
    useEffect(() => {
        if (!taskWatchersEnabled || window.__loaded.includes(projectId)) return undefined
        const timer = setTimeout(() => {
            window.__loaded.push(projectId)
            const days = window.__days[projectId]
            dispatch([
                updateOpenTasks(instanceKey, days),
                updateFilteredOpenTasks(instanceKey, days),
                updateInitialLoadingEndOpenTasks(instanceKey, true),
                updateInitialLoadingEndObservedTasks(instanceKey, true),
            ])
        }, 300)
        return () => clearTimeout(timer)
    }, [projectId, taskWatchersEnabled])
    return null
}
