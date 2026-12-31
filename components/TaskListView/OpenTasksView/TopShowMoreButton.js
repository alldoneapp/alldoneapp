import React from 'react'
import { useDispatch, useSelector } from 'react-redux'

import ShowMoreButton from '../../UIControls/ShowMoreButton'
import { useFlatList } from '../flatList'
import LaterTasksRow, { AllProjectsLinksSlot } from './laterTasksRow'
import {
    hideFloatPopup,
    setLaterTasksExpanded,
    setTaskListSingleLoading,
    setSomedayTasksExpanded,
    hideWebSideBar,
    pressShowLaterTasksInAllProjects,
} from '../../../redux/actions'
import ProjectHelper, { checkIfSelectedProject } from '../../SettingsView/ProjectsSettings/ProjectHelper'
import { watchOpenTasks, contractOpenTasks, updateOpTasks } from '../../../utils/backends/openTasks'
import store from '../../../redux/store'
import { dismissAllPopups } from '../../../utils/HelperFunctions'

export default function TopShowMoreButton({ instanceKey, projectIndex, setProjectsHaveTasksInFirstDay }) {
    const dispatch = useDispatch()
    const flat = useFlatList()
    const projectId = useSelector(state => state.loggedUserProjects[projectIndex]?.id)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const laterTasksExpanded = useSelector(state => state.laterTasksExpanded)

    const updateTaks = (initialTasks, initialLoadingInOpenTasks) => {
        const { selectedProjectIndex } = store.getState()
        const inSelectedProject = checkIfSelectedProject(selectedProjectIndex)
        updateOpTasks(
            projectId,
            instanceKey,
            initialTasks,
            initialLoadingInOpenTasks,
            setProjectsHaveTasksInFirstDay,
            inSelectedProject
        )
    }

    const expandTasks = () => {
        const { thereAreLaterOpenTasks, thereAreLaterEmptyGoals, selectedProjectIndex } = store.getState()
        const inSelectedProject = checkIfSelectedProject(selectedProjectIndex)

        const thereAreLaterObjects = thereAreLaterOpenTasks[projectId] || thereAreLaterEmptyGoals[projectId]

        if (inSelectedProject) {
            const expansionActions = [setTaskListSingleLoading(instanceKey, true), setLaterTasksExpanded(true)]
            if (!thereAreLaterObjects) expansionActions.push(setSomedayTasksExpanded(true))
            dispatch(expansionActions)
            watchOpenTasks(projectId, updateTaks, true, !thereAreLaterObjects, true, instanceKey)
        } else {
            const { loggedUser } = store.getState()
            const projectType = ProjectHelper.getTypeOfProject(loggedUser, projectId)
            dismissAllPopups(true, true, true)
            const actionsToDispatch = [hideFloatPopup(), setTaskListSingleLoading(instanceKey, true)]

            if (smallScreenNavigation) actionsToDispatch.push(hideWebSideBar())
            dispatch(actionsToDispatch)
            dispatch(pressShowLaterTasksInAllProjects(projectIndex, projectType, projectId, thereAreLaterObjects))
        }
    }

    const logContractState = () => {
        if (process.env.NODE_ENV !== 'production') {
            const { laterTasksExpanded: expandedState, laterTasksExpandState } = store.getState()
            console.debug('[OpenTasks] Contract later tasks toggle', {
                projectId,
                instanceKey,
                expandedState,
                laterTasksExpandState,
            })
        }
    }

    const contractTasks = () => {
        logContractState()
        const openTasksStore = store.getState().openTasksStore[instanceKey]
        const openTasks = openTasksStore ? openTasksStore : []
        contractOpenTasks(projectId, instanceKey, openTasks, updateTaks)
    }

    const link = {
        expanded: laterTasksExpanded,
        contract: contractTasks,
        expand: expandTasks,
        expandText: 'later tasks',
        contractText: 'hide later tasks',
    }

    if (!flat) {
        return (
            <ShowMoreButton
                {...link}
                style={{ flex: 1, flexDirection: 'row', justifyContent: 'center', marginTop: 8 }}
            />
        )
    }

    return (
        <LaterTasksRow>
            <ShowMoreButton {...link} inRow />
            <AllProjectsLinksSlot projectId={projectId} />
        </LaterTasksRow>
    )
}
