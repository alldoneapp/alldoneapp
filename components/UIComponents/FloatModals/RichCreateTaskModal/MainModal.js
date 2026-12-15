import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'
import useWindowSize from '../../../../utils/useWindowSize'

import { MODAL_WIDTH_L } from '../../../styles/modals'
import { useShortSheetStyle } from '../../ModalShell/ModalShellContext'
import { colors } from '../../../styles/global'
import TaskEditForm from './TaskEditForm'
import { applyPopoverWidth } from '../../../../utils/HelperFunctions'
import ModalHeader from '../ModalHeader'
import AssigneeArea from './AssigneeArea'
import { translate } from '../../../../i18n/TranslationService'
import ProjectFilter from '../../../GlobalSearchAlgolia/Filter/ProjectFilter'
import { getSafeAreaModalMaxHeight } from '../../../../utils/modalSafeArea'
import SelectedGoalRow from './SelectedGoalRow'
import CreateTaskFileDropZone from './CreateTaskFileDropZone'
import { themed } from '../../../../Themes/colorMode'

export default function MainModal({
    projectId,
    closeModal,
    modalTitle,
    task,
    showAssigneeModal,
    showDueDate,
    showRecurring,
    showParentGoal,
    showPrivacy,
    showAssignee,
    showSelectProject,
    createTask,
    setTask,
    showMoreOptions,
    selectedProject,
    activeGoal,
    widthStyle,
    onFilesDropped,
    uploadingDraft,
    draftUploadFailed,
    pushToTalkHandoff,
    claimDictatedTaskInBackground,
}) {
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const sheetStyle = useShortSheetStyle()
    const [windowWidth, windowHeight] = useWindowSize()
    const [mentions, setMentions] = useState([])

    const inline = !!sheetStyle && windowWidth >= MODAL_WIDTH_L
    const title = modalTitle || translate(sheetStyle && !inline ? 'Task' : 'Add task')

    const projectFilter = selectedProject && (
        <ProjectFilter
            setShowSelectProjectModal={() => showSelectProject(true)}
            selectedProject={selectedProject}
            containerStyle={{ marginBottom: activeGoal ? 0 : 16, marginTop: 0 }}
            compact={!!sheetStyle}
            text="Select project"
        />
    )
    const assignee = (
        <AssigneeArea
            projectId={projectId}
            task={task}
            showAssignee={showAssignee}
            compact={!!sheetStyle}
            containerStyle={
                sheetStyle
                    ? { position: 'relative', top: 0, right: 0, marginLeft: 'auto' }
                    : { top: selectedProject ? (activeGoal ? 146 : 106) : 50 }
            }
        />
    )

    return (
        <CreateTaskFileDropZone onFilesDropped={onFilesDropped}>
            <View
                style={[
                    localStyles.container,
                    applyPopoverWidth(),
                    smallScreenNavigation && { minWidth: 315 },
                    { maxHeight: getSafeAreaModalMaxHeight(windowHeight) },
                    // Desktop gets the responsive popup width. A short sheet owns its gutters.
                    widthStyle,
                    sheetStyle,
                ]}
            >
                <ModalHeader
                    closeModal={closeModal}
                    title={title}
                    description=""
                    titleActions={
                        sheetStyle && (
                            <>
                                {projectFilter}
                                {assignee}
                            </>
                        )
                    }
                />
                {!sheetStyle && projectFilter}
                {selectedProject && activeGoal && (
                    <SelectedGoalRow activeGoal={activeGoal} showParentGoal={showParentGoal} compact={!!sheetStyle} />
                )}
                {!sheetStyle && assignee}
                <TaskEditForm
                    compact={!!sheetStyle}
                    inline={inline}
                    projectId={projectId}
                    isAssigneeVisible={showAssigneeModal}
                    task={task}
                    setTask={setTask}
                    onSuccess={createTask}
                    mentions={mentions}
                    setMentions={setMentions}
                    showDueDate={showDueDate}
                    showPrivacy={showPrivacy}
                    showRecurring={showRecurring}
                    showParentGoal={showParentGoal}
                    showMoreOptions={showMoreOptions}
                    uploadingDraft={uploadingDraft}
                    draftUploadFailed={draftUploadFailed}
                    pushToTalkHandoff={pushToTalkHandoff}
                    claimDictatedTaskInBackground={claimDictatedTaskInBackground}
                />
            </View>
        </CreateTaskFileDropZone>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'column',
        paddingHorizontal: 16,
        paddingVertical: 16,
        borderRadius: 4,
        backgroundColor: colors.Secondary400,
        boxShadow: themed.PopupShadow,
        elevation: 3,
        height: 'auto',
    },
})
