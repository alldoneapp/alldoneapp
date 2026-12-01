import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import AssignedTo from './AssignedTo'
import DueDate from './DueDate'
import AlertTime from './AlertTime'
import Project from './Project'
import Recurring from './Recurring'
import Privacy from './Privacy'
import CreatedBy from './CreatedBy'
import Highlight from './Highlight'
import EmailFollowUp from './EmailFollowUp'
import Workflow from './Workflow'
import DeleteTask from './DeleteTask'
import Backend from '../../../utils/BackendBridge'
import PropertiesHeader from './PropertiesHeader'
import InheritedPropertiesHeader from './InheritedPropertiesHeader'
import URLsTasks, { URL_TASK_DETAILS_PROPERTIES } from '../../../URLSystem/Tasks/URLsTasks'
import { useSelector } from 'react-redux'
import FollowObject from '../../Followers/FollowObject'
import { FOLLOWER_TASKS_TYPE } from '../../Followers/FollowerConstants'
import SubtasksProperties from './SubtasksProperties'
import SubtasksInheritedProperties from './SubtasksInheritedProperties'
import SharedHelper from '../../../utils/SharedHelper'
import { DV_TAB_TASK_PROPERTIES } from '../../../utils/TabNavigationConstants'
import DescriptionField from './DescriptionField'
import { FEED_PUBLIC_FOR_ALL, FEED_TASK_OBJECT_TYPE } from '../../Feeds/Utils/FeedsConstants'
import ParentGoal from './ParentGoal'
import ObjectRevisionHistory from '../../NotesView/NotesDV/PropertiesView/ObjectRevisionHistory'
import MeetingReviewSection from '../../MeetingReview/MeetingReviewSection'
import { RECURRENCE_NEVER, TASK_ASSIGNEE_ASSISTANT_TYPE } from '../../TaskListView/Utils/TasksHelper'
import PostponedAndFollowedCounters from './PostponedAndFollowedCounters'
import RecurrenceCounters from './RecurrenceCounters'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import Premium from './Premium'
import InFocus from './InFocus'
import AssistantProperty from '../../UIComponents/FloatModals/ChangeAssistantModal/AssistantProperty'
import TaskId from './TaskId'
import { isInboxSummaryGmailTask } from '../../../utils/Gmail/gmailTaskUtils'
import Priority from './Priority'
import MergeStatus from './MergeStatus'
import ObjectArtifacts from '../../ArtifactsView/ObjectArtifacts'
import useTaskMergeStatusRefresh from '../../../hooks/useTaskMergeStatusRefresh'

export default function PropertiesView({
    project,
    task,
    loggedUser,
    taskProjectMoveHandoff,
    taskProjectMoveHandoffActive,
    taskProjectMovePending,
    onTaskProjectMoveStarted,
    onTaskProjectMoveEnqueued,
    onTaskProjectMoveEnqueueFailed,
}) {
    const [creator, setCreator] = useState({})
    const isUnmountedRef = useRef(false)
    const smallScreen = useSelector(state => state.smallScreen)
    const selectedTab = useSelector(state => state.selectedNavItem)
    const loggedUserProjects = useSelector(state => state.loggedUserProjects)
    const accessGranted = SharedHelper.accessGranted(loggedUser, project.id)

    useTaskMergeStatusRefresh(project.id, task)

    useEffect(() => {
        if (loggedUser.isAnonymous) {
            afterCreatorFetch(SharedHelper.createAnonymousResourceUser(task.creatorId))
        } else {
            Backend.getUserOrContactBy(project.id, task.creatorId).then(afterCreatorFetch)
        }
        writeBrowserURL()
        return () => {
            isUnmountedRef.current = true
        }
    }, [])

    const afterCreatorFetch = user => {
        if (!isUnmountedRef.current) {
            setCreator(user)
        }
    }

    const writeBrowserURL = () => {
        if (selectedTab === DV_TAB_TASK_PROPERTIES) {
            const data = { projectId: project.id, task: task.id }
            URLsTasks.push(URL_TASK_DETAILS_PROPERTIES, data, project.id, task.id)
        }
    }

    const projectId = project.id
    const loggedUserId = loggedUser.uid
    const hidePrivacyButton = !task.isSubtask && !task.done && task.userIds.length > 1
    const isRecurrentTask = task.recurrence !== RECURRENCE_NEVER

    const loggedUserIsTaskOwner = task.userId === loggedUserId || task.creatorId === loggedUserId
    const loggedUserCanUpdateObject =
        loggedUserIsTaskOwner || !ProjectHelper.checkIfLoggedUserIsNormalUserInGuide(projectId)

    const isAssistant = task.assigneeType === TASK_ASSIGNEE_ASSISTANT_TYPE
    const isLockedGmailTask = isInboxSummaryGmailTask(task)

    return (
        <View style={{ flexDirection: 'column', marginBottom: 92 }}>
            <PropertiesHeader />

            {task.parentId ? (
                <View>
                    <SubtasksProperties
                        project={project}
                        task={task}
                        loggedUser={loggedUser}
                        creator={creator}
                        loggedUserCanUpdateObject={loggedUserCanUpdateObject}
                        accessGranted={accessGranted}
                    />
                    <InheritedPropertiesHeader />
                    <SubtasksInheritedProperties
                        project={project}
                        task={task}
                        loggedUserProjects={loggedUserProjects}
                        loggedUserCanUpdateObject={loggedUserCanUpdateObject}
                    />
                </View>
            ) : (
                <View style={smallScreen ? localStyles.panelsContainerMobile : localStyles.panelsContainer}>
                    <View style={smallScreen ? localStyles.leftContainerMobile : localStyles.leftContainer}>
                        <AssignedTo projectId={projectId} task={task} disabled={!accessGranted} />
                        <DueDate
                            projectId={projectId}
                            task={task}
                            disabled={!accessGranted || isLockedGmailTask || !loggedUserCanUpdateObject}
                        />
                        <Priority
                            projectId={projectId}
                            task={task}
                            disabled={!accessGranted || !loggedUserCanUpdateObject}
                        />
                        <AlertTime
                            projectId={projectId}
                            task={task}
                            disabled={!accessGranted || isLockedGmailTask || !loggedUserCanUpdateObject}
                        />
                        <Project
                            item={{ type: 'task', data: task }}
                            project={project}
                            disabled={!accessGranted || isLockedGmailTask || isAssistant}
                            taskProjectMoveHandoff={taskProjectMoveHandoff}
                            taskProjectMoveHandoffActive={taskProjectMoveHandoffActive}
                            taskProjectMovePending={taskProjectMovePending}
                            onTaskProjectMoveStarted={onTaskProjectMoveStarted}
                            onTaskProjectMoveEnqueued={onTaskProjectMoveEnqueued}
                            onTaskProjectMoveEnqueueFailed={onTaskProjectMoveEnqueueFailed}
                        />
                        <Highlight
                            task={task}
                            projectId={projectId}
                            disabled={!accessGranted || !loggedUserCanUpdateObject}
                        />
                        {!task.isSubtask && (
                            <EmailFollowUp
                                projectId={projectId}
                                task={task}
                                loggedUserId={loggedUserId}
                                disabled={!accessGranted}
                            />
                        )}
                        <Workflow
                            projectId={projectId}
                            task={task}
                            disabled={
                                !accessGranted || isLockedGmailTask || task.calendarData || !loggedUserCanUpdateObject
                            }
                        />
                        {!isRecurrentTask && (
                            <ParentGoal
                                projectId={projectId}
                                task={
                                    !task.parentGoalIsPublicFor ||
                                    task.parentGoalIsPublicFor.includes(FEED_PUBLIC_FOR_ALL) ||
                                    task.parentGoalIsPublicFor.includes(loggedUser.uid)
                                        ? task
                                        : { ...task, parentGoalId: null, parentGoalIsPublicFor: null }
                                }
                                disabled={!accessGranted || !loggedUserCanUpdateObject || isAssistant}
                            />
                        )}
                        {isRecurrentTask && <PostponedAndFollowedCounters task={task} />}
                        {!task.done && loggedUserId === task.currentReviewerId && loggedUserId === task.userId && (
                            <InFocus
                                projectId={projectId}
                                taskId={task.id}
                                disabled={!accessGranted || !loggedUserCanUpdateObject}
                                task={task}
                            />
                        )}
                    </View>

                    <View style={smallScreen ? localStyles.rightContainerMobile : localStyles.rightContainer}>
                        <AssistantProperty
                            projectId={projectId}
                            assistantId={task.assistantId}
                            disabled={!accessGranted || !loggedUserCanUpdateObject}
                            objectId={task.id}
                            objectType={'tasks'}
                        />
                        {isRecurrentTask && (
                            <ParentGoal
                                projectId={projectId}
                                task={
                                    !task.parentGoalIsPublicFor ||
                                    task.parentGoalIsPublicFor.includes(FEED_PUBLIC_FOR_ALL) ||
                                    task.parentGoalIsPublicFor.includes(loggedUser.uid)
                                        ? task
                                        : { ...task, parentGoalId: null, parentGoalIsPublicFor: null }
                                }
                                disabled={!accessGranted || !loggedUserCanUpdateObject}
                            />
                        )}
                        <Privacy
                            projectId={projectId}
                            task={task}
                            disabled={!accessGranted || hidePrivacyButton || !loggedUserCanUpdateObject || isAssistant}
                        />
                        <Recurring
                            projectId={projectId}
                            task={task}
                            disabled={
                                !accessGranted ||
                                isLockedGmailTask ||
                                task.calendarData ||
                                !loggedUserCanUpdateObject ||
                                isAssistant
                            }
                        />
                        {false && (
                            <Premium
                                projectId={projectId}
                                task={task}
                                disabled={!accessGranted || hidePrivacyButton || !loggedUserCanUpdateObject}
                            />
                        )}
                        {isRecurrentTask && <RecurrenceCounters task={task} />}
                        {!isRecurrentTask && <PostponedAndFollowedCounters task={task} />}
                        {accessGranted && (
                            <FollowObject
                                projectId={projectId}
                                followObjectsType={FOLLOWER_TASKS_TYPE}
                                followObjectId={task.id}
                                loggedUserId={loggedUserId}
                                object={task}
                                disabled={!accessGranted}
                            />
                        )}

                        <CreatedBy createdDate={task.created} creator={creator} />
                        <MergeStatus mergeRequest={task.vmMergeRequest} />
                        <TaskId task={task} />
                    </View>
                </View>
            )}

            <DescriptionField
                projectId={projectId}
                object={task}
                disabled={!accessGranted || task.calendarData || !loggedUserCanUpdateObject || isAssistant}
                objectType={FEED_TASK_OBJECT_TYPE}
                calendarDataTask={task.calendarData}
            />

            <ObjectArtifacts projectId={projectId} objectType="tasks" objectId={task.id} />

            {!!task.calendarData && <MeetingReviewSection task={task} projectId={projectId} />}

            {accessGranted && loggedUserCanUpdateObject && (
                <View style={localStyles.deleteButtonContainer}>
                    <ObjectRevisionHistory projectId={projectId} noteId={task.noteId} />
                    <DeleteTask projectId={projectId} task={task} />
                </View>
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    panelsContainer: {
        flex: 1,
        flexDirection: 'row',
        position: 'relative',
        zIndex: 50,
    },
    panelsContainerMobile: {
        flex: 1,
        flexDirection: 'column',
        position: 'relative',
        zIndex: 50,
    },
    leftContainer: {
        flex: 1,
        flexDirection: 'column',
        paddingRight: 36,
    },
    leftContainerMobile: {
        flex: 1,
        flexDirection: 'column',
    },
    rightContainer: {
        flex: 1,
        flexDirection: 'column',
        paddingLeft: 36,
    },
    rightContainerMobile: {
        flex: 1,
        flexDirection: 'column',
    },
    deleteButtonContainer: {
        marginTop: 24,
    },
})
