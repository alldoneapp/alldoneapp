import React, { useState, useEffect } from 'react'
import { useSelector, useDispatch } from 'react-redux'

import LimitModal from '../Premium/LimitModal/LimitModal'
import FreePlanWarning from '../Premium/FreePlanWarning'
import LimitedFeatureModal from '../Premium/LimitedFeatureModal'
import LimitModalPremium from '../Premium/LimitModalPremium/LimitModalPremium'
import LevelUpModal from './FloatModals/LevelUpModal/LevelUpModal'
import ChangeContactInfoModalContainerForNewGuideUsers from './FloatModals/ChangeContactInfoModalContainerForNewGuideUsers'
import BotWarningModal from '../ChatsView/ChatDV/EditorView/BotOption/BotWarningModal'
import RecordVideo from '../MediaBar/RecordVideo/RecordVideo'
import { updateRecordVideoModalData, updateScreenRecordingModalData } from '../../redux/actions'
import NotAvailableScreenRecording from '../MediaBar/ScreenRecording/NotAvailableScreenRecording'
import ScreenRecording from '../MediaBar/ScreenRecording/ScreenRecording'
import TaskSuggestedComment from '../Suggeted/TaskSuggestedComment'
import GlobalSearchModal from '../GlobalSearchAlgolia/GlobalSearchModal'
import AccessDeniedPopup from './AccessDeniedPopup'
import ConfirmPopup, { CONFIRM_POPUP_MANDATORY_NOTIFICATION, CONFIRM_POPUP_TIMEOUT } from './ConfirmPopup'
import WorkspaceOverlayLayer from './WorkspaceOverlayLayer'
import CheatSheetModal from './ShortcutCheatSheet/CheatSheetModal'
import EndCopyProjectNotification from '../ProjectDetailedView/ProjectProperties/CopyProject/EndCopyProjectNotification'
import NotificationModalOptional from './FloatModals/NotificationModalOptional'
import IframeModal from './FloatModals/IframeModal/IframeModal'
import McpAppModal from '../ChatsView/ChatDV/EditorView/McpAppModal'
import GlobalPreConfigTaskModal from './FloatModals/PreConfigTaskGeneratorModal/GlobalPreConfigTaskModal'
import ConnectionStateToast from './FloatModals/ConnectionStateToast'
import ShellUpdateNotice from './FloatModals/ShellUpdateNotice'
import DictationTaskRecoveryModal from './FloatModals/RichCreateTaskModal/DictationTaskRecoveryModal'
import { useAnnaMode } from '../../utils/annaMode'
import MeetingRecordingBar from '../MeetingRecording/MeetingRecordingBar'

export default function GlobalModalsContainerApp() {
    const dispatch = useDispatch()
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const showUserInfoModalWhenUserJoinsToGuide = useSelector(state => state.showUserInfoModalWhenUserJoinsToGuide)
    const showLimitQuotaModal = useSelector(state => state.limitQuotaModalData.visible)
    const showLimitPremiumQuotaModal = useSelector(state => state.showLimitPremiumQuotaModal)
    const showLimitedFeatureModal = useSelector(state => state.showLimitedFeatureModal)
    const newEarnedSkillPoints = useSelector(state => state.loggedUser.newEarnedSkillPoints)
    const showNotificationAboutTheBotBehavior = useSelector(state => state.showNotificationAboutTheBotBehavior)
    const recordVideoModalData = useSelector(state => state.recordVideoModalData)
    const screenRecordingModalData = useSelector(state => state.screenRecordingModalData)
    const taskSuggestedCommentModalData = useSelector(state => state.taskSuggestedCommentModalData)
    const showGlobalSearchPopup = useSelector(state => state.showGlobalSearchPopup)
    const assistantMode = useAnnaMode()
    const showAccessDeniedPopup = useSelector(state => state.showAccessDeniedPopup)
    const confirmPopupDataVisible = useSelector(state => state.showConfirmPopupData.visible)
    const confirmPopupTrigger = useSelector(state => state.showConfirmPopupData.trigger)
    const isReloadConfirmation =
        confirmPopupTrigger === CONFIRM_POPUP_MANDATORY_NOTIFICATION || confirmPopupTrigger === CONFIRM_POPUP_TIMEOUT
    const showCheatSheet = useSelector(state => state.showCheatSheet)
    const showEndCopyProjectPopupData = useSelector(state => state.endCopyProjectPopupData.visible)
    const showOptionalVersionNotification = useSelector(state => state.showOptionalVersionNotification)
    const [showLevelUpModal, setShowLevelUpModal] = useState(false)

    useEffect(() => {
        if (newEarnedSkillPoints > 0 && !showLevelUpModal) setShowLevelUpModal(true)
    }, [newEarnedSkillPoints])

    return (
        <>
            {/* Reload prompts must remain reachable when the assistant hides the workspace. */}
            <WorkspaceOverlayLayer visibleWhenWorkspaceHidden>
                {showOptionalVersionNotification && <NotificationModalOptional />}
            </WorkspaceOverlayLayer>
            <WorkspaceOverlayLayer visibleWhenWorkspaceHidden={isReloadConfirmation}>
                {confirmPopupDataVisible && <ConfirmPopup />}
            </WorkspaceOverlayLayer>
            <WorkspaceOverlayLayer>
                {showEndCopyProjectPopupData && <EndCopyProjectNotification />}
                {showCheatSheet && !smallScreenNavigation && <CheatSheetModal />}
                {showAccessDeniedPopup && <AccessDeniedPopup />}
                {showGlobalSearchPopup && !assistantMode && <GlobalSearchModal />}
                {taskSuggestedCommentModalData.visible && (
                    <TaskSuggestedComment
                        projectId={taskSuggestedCommentModalData.projectId}
                        task={taskSuggestedCommentModalData.task}
                        taskName={taskSuggestedCommentModalData.taskName}
                    />
                )}
                {recordVideoModalData.visible && (
                    <RecordVideo
                        projectId={recordVideoModalData.projectId}
                        closeModal={() => {
                            dispatch(updateRecordVideoModalData(false, ''))
                        }}
                    />
                )}
                {screenRecordingModalData.visible === true && (
                    <ScreenRecording
                        projectId={screenRecordingModalData.projectId}
                        closeModal={() => {
                            dispatch(updateScreenRecordingModalData(false, ''))
                        }}
                    />
                )}
                {screenRecordingModalData.visible === 'NotAvailable' && (
                    <NotAvailableScreenRecording
                        onPress={() => {
                            dispatch(updateScreenRecordingModalData(false, ''))
                        }}
                    />
                )}
                {showNotificationAboutTheBotBehavior && <BotWarningModal />}
                {showUserInfoModalWhenUserJoinsToGuide && <ChangeContactInfoModalContainerForNewGuideUsers />}
                {showLimitPremiumQuotaModal && <LimitModalPremium />}
                {showLimitQuotaModal && <LimitModal />}
                {loggedUserId && !isAnonymous && <FreePlanWarning />}
                {showLimitedFeatureModal && <LimitedFeatureModal />}
                {showLevelUpModal && !isAnonymous && <LevelUpModal setShowLevelUpModal={setShowLevelUpModal} />}
                <IframeModal />
                {/* MCP Apps views (e.g. Judy) opened from a chat outside Anna's assistant shell. */}
                <McpAppModal />
                <GlobalPreConfigTaskModal />
                {/* PT-5425: a dictated task whose background creation failed comes back here. */}
                <DictationTaskRecoveryModal />
                <ConnectionStateToast />
            </WorkspaceOverlayLayer>
            {/* AT-3368: in assistant mode search opens over the whole window: the Alldone pane, where it
                belongs in the app, is hidden behind the chat or only a part of the window (Both). */}
            <WorkspaceOverlayLayer fullWindow>
                {showGlobalSearchPopup && assistantMode && <GlobalSearchModal />}
            </WorkspaceOverlayLayer>
            {/* A recording goes on wherever the user is, the assistant included (AT-3398). */}
            <WorkspaceOverlayLayer fullWindow>
                <MeetingRecordingBar />
            </WorkspaceOverlayLayer>
            {/* The whole app waits for the switch, the assistant included. Last, so it covers the rest. */}
            <WorkspaceOverlayLayer fullWindow>
                <ShellUpdateNotice />
            </WorkspaceOverlayLayer>
        </>
    )
}
