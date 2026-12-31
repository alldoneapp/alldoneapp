import React from 'react'
import { View } from 'react-native'
import { Draggable } from '@hello-pangea/dnd'
import GoalItemPresentation from '../GoalsView/GoalItemPresentation'
import { useFlatList } from '../TaskListView/flatList'

import { themed } from '../../Themes/colorMode'

const DraggableGoal = ({ projectId, goal, index }) => {
    const flat = useFlatList()
    return (
        <Draggable draggableId={goal.id} index={index}>
            {provided => (
                <div {...provided.draggableProps} ref={provided.innerRef} {...provided.dragHandleProps}>
                    <View style={{ backgroundColor: themed.Surface }}>
                        <GoalItemPresentation
                            projectId={projectId}
                            goal={goal}
                            activeDragGoalMode={true}
                            flat={flat}
                            provided={provided}
                        />
                    </View>
                </div>
            )}
        </Draggable>
    )
}

export default DraggableGoal
