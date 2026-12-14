import React from 'react'
import { Image, StyleSheet, View } from 'react-native'
import TaskTitle, { TITLE_TASK } from './TaskTitle'
import Indicator from './Indicator'
import TagList from './TagList'
import { colors } from '../../styles/global'
import BackButton from './BackButton'
import SharedHelper from '../../../utils/SharedHelper'
import DVHamburgButton from '../../UIControls/DVHamburgButton'
import SVGGenericUser from '../../../assets/svg/SVGGenericUser'
import { WORKSTREAM_ID_PREFIX } from '../../Workstreams/WorkstreamHelper'
import Icon from '../../Icon'
import { useSelector } from 'react-redux'
import { DV_TAB_TASK_CHAT } from '../../../utils/TabNavigationConstants'
import BotLine from '../../ChatsView/ChatDV/BotLine/BotLine'
import { TASK_HEADER_BOTTOM_PADDING, TASK_HEADER_TITLE_GAP } from './headerLayout'
import { useTaskChatShowsWorkflowBar } from '../TaskChatWorkflowControls'

import { themed } from '../../../Themes/colorMode'
import DetailViewStatusColumn, {
    DETAIL_COLUMN_BACK,
    StatusColumnSlot,
} from '../../TopBar/StatusColumn/DetailViewStatusColumn'

const Header = ({
    projectId,
    task,
    assistantId,
    setAssistantId,
    navigation,
    isFullscreen,
    setFullscreen,
    updateObjectState,
}) => {
    const loggedUser = useSelector(state => state.loggedUser)
    const photoURL = useSelector(state => state.assignee.photoURL)
    const inlineBackButton = useSelector(state => state.isMiddleScreen || state.smallScreenNavigation)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const taskTitleInEditMode = useSelector(state => state.taskTitleInEditMode)
    const selectedTab = useSelector(state => state.selectedNavItem)
    const accessGranted = SharedHelper.accessGranted(loggedUser, projectId)
    const showsWorkflowBar = useTaskChatShowsWorkflowBar(projectId, task)
    // The fullscreen chat's assistant line (close, assistant, gold) gives way to the workflow bar
    // right under it: with workflow buttons there, the header is just the title.
    const showAssistantLine = isFullscreen && selectedTab === DV_TAB_TASK_CHAT && accessGranted && !showsWorkflowBar
    return (
        <DetailViewStatusColumn enabled={!isFullscreen}>
            <View
                style={[
                    localStyles.container,
                    isFullscreen && { paddingBottom: 8 },
                    // AT-3081: only the fullscreen assistant line still reserves its height; the regular
                    // header is exactly as tall as its two rows.
                    showAssistantLine && localStyles.fullscreenAssistantContainer,
                ]}
            >
                <View style={[localStyles.upperHeader, isFullscreen && { paddingBottom: showAssistantLine ? 16 : 8 }]}>
                    {inlineBackButton && accessGranted && (
                        <StatusColumnSlot slot={DETAIL_COLUMN_BACK}>
                            {columnButtonSize =>
                                columnButtonSize ? (
                                    <BackButton projectId={projectId} task={task} columnButtonSize={columnButtonSize} />
                                ) : (
                                    <View style={localStyles.backButtonMobile}>
                                        <BackButton projectId={projectId} task={task} />
                                    </View>
                                )
                            }
                        </StatusColumnSlot>
                    )}

                    {mobile && loggedUser.isAnonymous && (
                        <View style={localStyles.backButtonMobile}>
                            <DVHamburgButton navigation={navigation} />
                        </View>
                    )}

                    <View style={{ marginRight: 'auto', flex: 1 }}>
                        <TaskTitle
                            projectId={projectId}
                            task={task}
                            title={task.extendedName || task.name}
                            object={task}
                            titleType={TITLE_TASK}
                        />
                    </View>
                    <View>{!taskTitleInEditMode ? <Indicator isSubtask={task.parentId} /> : null}</View>
                </View>

                {!isFullscreen && (
                    <View style={localStyles.bottomHeader}>
                        {task?.userId?.startsWith(WORKSTREAM_ID_PREFIX) ? (
                            <Icon size={24} name="workstream" color={colors.Text03} style={localStyles.userImage} />
                        ) : photoURL != null && photoURL !== '' ? (
                            <Image style={localStyles.userImage} source={{ uri: photoURL }} />
                        ) : (
                            <View style={localStyles.userImage}>
                                <SVGGenericUser width={24} height={24} svgid={`ci_p_task_h_${projectId}`} />
                            </View>
                        )}
                        <TagList
                            projectId={projectId}
                            task={task}
                            assistantId={assistantId}
                            setAssistantId={setAssistantId}
                            updateObjectState={updateObjectState}
                        />
                    </View>
                )}
                {showAssistantLine && (
                    <View style={localStyles.bottomHeader}>
                        <BotLine
                            setFullscreen={setFullscreen}
                            objectId={task.id}
                            assistantId={assistantId}
                            setAssistantId={setAssistantId}
                            projectId={projectId}
                            objectType={'tasks'}
                            parentObject={task}
                        />
                    </View>
                )}
            </View>
        </DetailViewStatusColumn>
    )
}

export default Header

const localStyles = StyleSheet.create({
    // Compact header (AT-3081): row 1 is the title, row 2 the avatar, project, task ID and the
    // primary actions. The old 140px floor and 32px/24px paddings are gone.
    container: {
        minHeight: 0,
        flexDirection: 'column',
        justifyContent: 'space-between',
        paddingBottom: TASK_HEADER_BOTTOM_PADDING,
    },
    fullscreenAssistantContainer: {
        minHeight: 140,
    },
    upperHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingBottom: TASK_HEADER_TITLE_GAP,
    },
    bottomHeader: {
        flexDirection: 'row',
    },
    userImage: {
        backgroundColor: themed.Surface,
        height: 24,
        width: 24,
        borderRadius: 100,
        marginRight: 12,
        overflow: 'hidden',
    },
    backButtonMobile: {
        left: -16,
    },
})
