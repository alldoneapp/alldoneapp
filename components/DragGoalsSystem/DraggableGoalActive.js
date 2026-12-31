import React from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import GoalItemPresentation from '../GoalsView/GoalItemPresentation'
import { useFlatList } from '../TaskListView/flatList'

import { themed } from '../../Themes/colorMode'

const DraggableGoalActive = ({ projectId, goal, provided, isDragging }) => {
    const flat = useFlatList()
    return (
        <div {...provided.draggableProps} ref={provided.innerRef}>
            <View style={isDragging && localStyle.shadowGoal}>
                <GoalItemPresentation
                    projectId={projectId}
                    goal={goal}
                    activeDragGoalMode={true}
                    flat={flat}
                    provided={provided}
                />
            </View>
        </div>
    )
}

const localStyle = StyleSheet.create({
    shadowGoal: {
        borderRadius: 4,
        backgroundColor: themed.Surface,
        ...Platform.select({
            web: {
                boxShadow: `${0}px ${8}px ${16}px rgba(0,0,0,0.04), ${0}px ${4}px ${8}px rgba(0,0,0,0.04)`,
            },
        }),
    },
})

export default DraggableGoalActive
