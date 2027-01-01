import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'
import moment from 'moment'

import MyDayDateLine from '../MyDayDateLine'
import ParentTaskContainer from '../../../TaskListView/ParentTaskContainer'
import { NO_SUBTASKS } from '../../../TaskListView/Utils/emptyLists'
import useSelectorHashtagFilters from '../../../HashtagFilters/UseSelectorHashtagFilters'
import { taskMatchHashtagFilters } from '../../../HashtagFilters/FilterHelpers/FilterTasks'

export default function MyDayDoneTasksList() {
    const myDayDoneTasks = useSelector(state => state.myDayDoneTasks)
    const myDayDoneSubtasksMap = useSelector(state => state.myDayDoneSubtasksMap)
    const [filters, filtersArray] = useSelectorHashtagFilters()

    const lastTaskIndex = myDayDoneTasks.length - 1

    const filteredTasks =
        filtersArray.length > 0 ? myDayDoneTasks.filter(task => taskMatchHashtagFilters(task)) : myDayDoneTasks

    return (
        <>
            <MyDayDateLine tasks={myDayDoneTasks} date={moment().format('YYYYMMDD')} />
            <View style={{ marginTop: 16 }}>
                {filteredTasks.map((task, index) => {
                    const { projectId } = task
                    const subtaskList = myDayDoneSubtasksMap[projectId]?.[task.id] || NO_SUBTASKS
                    const containerStyle = lastTaskIndex === index ? localStyles.lastRow : localStyles.row
                    return (
                        <ParentTaskContainer
                            key={task.id}
                            task={task}
                            projectId={projectId}
                            subtaskList={subtaskList}
                            containerStyle={containerStyle}
                        />
                    )
                })}
            </View>
        </>
    )
}

const localStyles = StyleSheet.create({
    row: { marginHorizontal: 8, marginBottom: 16 },
    lastRow: { marginHorizontal: 8, marginBottom: 0 },
})
