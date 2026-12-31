import React from 'react'
import { FLAT_ROW_INSET, useFlatList } from '../TaskListView/flatList'
import { View } from 'react-native'

import DismissibleItem from '../UIComponents/DismissibleItem'
import AddGoalsPresentation from './AddGoalsPresentation'
import EditGoal from './EditGoal'
import SortModeActiveInfo from './SortModeActiveInfo'

export default function AddGoals({
    projectId,
    setDismissibleRefs,
    openEdition,
    closeEdition,
    milestoneId,
    milestoneDate,
    milestoneType,
    refId,
    activeDragGoalMode,
    containerStyle,
    // AT-3448: the flat list adds through the plus in the project's strip and shows this line only
    // where there is nothing else yet. It stays mounted: the board opens its editor by `refId`.
    showLineInFlatList = false,
}) {
    const flat = useFlatList()
    const setRef = ref => {
        setDismissibleRefs(ref, refId)
    }

    const openEditionMode = () => {
        openEdition(refId)
    }

    const closeEditionMode = () => {
        closeEdition(refId)
    }

    return (
        <View style={containerStyle}>
            {activeDragGoalMode ? (
                <SortModeActiveInfo containerStyle={flat && { paddingLeft: FLAT_ROW_INSET }} />
            ) : (
                <DismissibleItem
                    ref={setRef}
                    defaultComponent={
                        (!flat || showLineInFlatList) && <AddGoalsPresentation onPress={openEditionMode} />
                    }
                    modalComponent={
                        <EditGoal
                            projectId={projectId}
                            onCancelAction={closeEditionMode}
                            adding={true}
                            milestoneId={milestoneId}
                            milestoneDate={milestoneDate}
                            milestoneType={milestoneType}
                        />
                    }
                />
            )}
        </View>
    )
}
