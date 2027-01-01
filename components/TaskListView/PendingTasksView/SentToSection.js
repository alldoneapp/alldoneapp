import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import ParentTaskContainer from '../ParentTaskContainer'
import { NO_SUBTASKS } from '../Utils/emptyLists'
import { flatListStyles, useFlatList } from '../flatList'
import WorkflowHeader from '../Header/WorkflowHeader'
import { translate } from '../../../i18n/TranslationService'

export default function SendToSection({ taskList, subtaskByTask, projectId, currentStepId, currentStep, assignee }) {
    const flat = useFlatList()
    const usersInProject = useSelector(state => state.projectUsers[projectId])

    const reviewer = usersInProject?.find(user => user.uid === currentStep.reviewerUid)

    return (
        <View style={[localStyles.container, flat && flatListStyles.group, flat && { marginLeft: 0 }]}>
            <WorkflowHeader
                reviewer={reviewer}
                assignee={assignee}
                projectId={projectId}
                currentStepId={currentStepId}
                workflowDirectionText={translate('sent to')}
                task={taskList[0]}
            />
            {taskList.map(task => {
                const subtaskList = subtaskByTask[task.id] || NO_SUBTASKS
                return (
                    <ParentTaskContainer
                        key={task.id}
                        task={task}
                        projectId={projectId}
                        subtaskList={subtaskList}
                        isPending={true}
                    />
                )
            })}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'column',
        marginLeft: 2,
    },
})
