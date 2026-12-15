import React, { useContext, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { useSelector } from 'react-redux'
import v4 from 'uuid/v4'

import { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'
import { getParentObjectData } from '../../../../utils/backends/Chats/chatsComments'
import { watchTask } from '../../../../utils/backends/Tasks/tasksFirestore'
import { watchGoal } from '../../../../utils/backends/Goals/goalsFirestore'
import { watchSkill } from '../../../../utils/backends/Skills/skillsFirestore'
import { watchChat } from '../../../../utils/backends/Chats/chatsFirestore'
import { unwatch, unwatchNote, watchNote, watchUserData } from '../../../../utils/backends/firestore'
import { watchContactData } from '../../../../utils/backends/Contacts/contactsFirestore'
import ProjectHelper from '../../../SettingsView/ProjectsSettings/ProjectHelper'
import TasksHelper from '../../../TaskListView/Utils/TasksHelper'
import TaskPresentation from '../../../TaskListView/TaskItem/TaskPresentation/TaskPresentation'
import GoalItemPresentation from '../../../GoalsView/GoalItemPresentation'
import ContactItem from '../../../ContactsView/ContactItem'
import NotesItem from '../../../NotesView/NotesItem'
import ChatItem from '../../../ChatsView/ChatItem'
import SkillPresentation from '../../../SettingsView/Profile/Skills/SkillItem/SkillPresentation'
import AssistantPresentation from '../../../AdminPanel/Assistants/AssistantPresentation'
import Header from './Header'
import CommentPopupProjectLine from './CommentPopupProjectLine'
import { getCommentPopupObjectStringKey } from './commentPopupObjectStrings'
import { StatusColumnSlotsContext } from '../../../TopBar/StatusColumn/DetailViewStatusColumn'
import { SHEET_COLUMN_ACTIONS, SHEET_COLUMN_OPEN } from '../../ModalShell/SheetStatusColumn'

/**
 * The task's current workflow step, for the project line while the step buttons stand in the
 * sheet's status column (CommentPopupWorkflowControls): the column has no room for the name.
 * Null when the task shows no workflow.
 */
export const getCommentPopupWorkflowStepLabel = (task, projectId) => {
    if (!task) return null
    // Lazy: the workflow controls pull in the task backends, which this header and its tests do
    // not otherwise load. Only runs in the sheet beside the iPhone Duo's status column.
    const { getCommentPopupWorkflowTargets } = require('./CommentPopupWorkflowControls')
    const { getWorkflowStepName } = require('../../../WorkflowModal/workflowNavigation')
    const { getDelegatedTaskWorkflow } = require('../../../../utils/delegatedTaskWorkflow')
    const owner = TasksHelper.getTaskOwner(task.userId, projectId)
    const workflow = getDelegatedTaskWorkflow(owner?.workflow?.[projectId] || {}, task)
    const targets = getCommentPopupWorkflowTargets(task, workflow)
    return targets ? getWorkflowStepName(workflow, targets.currentStepId) : null
}

const WATCHED_OBJECT_TYPES = {
    tasks: watchTask,
    goals: watchGoal,
    skills: watchSkill,
    topics: watchChat,
}

export const COMMENT_POPUP_OBJECT_LOAD_TIMEOUT_MS = 1500

export default function CommentPopupObjectHeader({
    projectId,
    objectId,
    objectType,
    objectName,
    initialObject,
    compact = false,
    inline = false,
    onOpen,
    onWorkflowTransitionSuccess,
}) {
    const loggedUserProjects = useSelector(state => state.loggedUserProjects)
    const watcherKeyRef = useRef(`comment-popup-object-${v4()}`)
    const lastKnownObjectRef = useRef(initialObject || null)
    const [object, setObject] = useState(initialObject || null)
    const [loading, setLoading] = useState(!initialObject)
    const [reconnecting, setReconnecting] = useState(false)

    useEffect(() => {
        let mounted = true
        let loadTimeout
        const normalizedObjectType = objectType === 'users' ? 'contacts' : objectType

        const updateObject = nextObject => {
            if (mounted) {
                // A transport restart can emit an empty/cache-miss result before the
                // authoritative snapshot returns. Never replace a valid row object with that
                // transient absence; the parent list will remove the popup if deletion is later
                // established by its own authoritative watcher.
                if (nextObject) {
                    lastKnownObjectRef.current = nextObject
                    setObject(nextObject)
                } else if (!lastKnownObjectRef.current) {
                    setObject(null)
                }
                setLoading(false)
                setReconnecting(false)
            }
        }

        const showReconnectFallback = () => {
            if (mounted && !lastKnownObjectRef.current) {
                setLoading(false)
                setReconnecting(true)
            }
        }

        if (!lastKnownObjectRef.current) {
            loadTimeout = setTimeout(showReconnectFallback, COMMENT_POPUP_OBJECT_LOAD_TIMEOUT_MS)
        }

        getParentObjectData(projectId, objectId, normalizedObjectType)
            .then(data => {
                clearTimeout(loadTimeout)
                updateObject(data?.object)
            })
            .catch(error => {
                clearTimeout(loadTimeout)
                console.warn('[CommentPopupObjectHeader] Could not load parent object', {
                    projectId,
                    objectId,
                    objectType: normalizedObjectType,
                    error,
                })
                showReconnectFallback()
            })

        if (normalizedObjectType === 'notes') {
            watchNote(projectId, objectId, updateObject)
        } else if (normalizedObjectType === 'contacts') {
            objectType === 'users'
                ? watchUserData(objectId, false, updateObject, watcherKeyRef.current)
                : watchContactData(projectId, objectId, updateObject, watcherKeyRef.current)
        } else if (WATCHED_OBJECT_TYPES[normalizedObjectType]) {
            WATCHED_OBJECT_TYPES[normalizedObjectType](projectId, objectId, watcherKeyRef.current, updateObject)
        }
        // Artifacts use their own listener rather than the shared watcher registry. Required lazily,
        // like the row below, so the popup does not load the artifact modules for every other type.
        const unwatchArtifact =
            normalizedObjectType === 'artifacts'
                ? require('../../../../utils/backends/Artifacts/artifactsFirestore').watchArtifact(
                      projectId,
                      objectId,
                      updateObject
                  )
                : null

        return () => {
            mounted = false
            clearTimeout(loadTimeout)
            if (unwatchArtifact) unwatchArtifact()
            if (normalizedObjectType === 'notes') {
                unwatchNote(projectId, objectId)
            } else if (normalizedObjectType === 'contacts' || WATCHED_OBJECT_TYPES[normalizedObjectType]) {
                unwatch(watcherKeyRef.current)
            }
        }
    }, [projectId, objectId, objectType])

    // The popup's projectId is the project that owns the object (its comments live under it),
    // so the line names the object's real project, never merely the selected one (AT-2867).
    const columnSlots = useContext(StatusColumnSlotsContext)
    const buttonsInColumn = !!columnSlots?.nodes?.[SHEET_COLUMN_OPEN]
    const workflowStepLabel =
        objectType === 'tasks' && object && columnSlots?.nodes?.[SHEET_COLUMN_ACTIONS]
            ? getCommentPopupWorkflowStepLabel(object, projectId)
            : null
    const projectLine = (
        <CommentPopupProjectLine projectId={projectId} detail={workflowStepLabel} buttonsInColumn={buttonsInColumn} />
    )

    if (loading) {
        return (
            <>
                {projectLine}
                <View
                    style={localStyles.loadingContainer}
                    accessibilityLabel={translate(getCommentPopupObjectStringKey(objectType, 'loading'))}
                >
                    <ActivityIndicator size="small" color={colors.UtilityBlue125} />
                </View>
            </>
        )
    }

    if (!object) {
        return (
            <>
                {projectLine}
                {reconnecting ? (
                    <RecoveringObject objectName={objectName} objectType={objectType} />
                ) : (
                    <UnavailableObject objectName={objectName} objectType={objectType} />
                )}
            </>
        )
    }

    const project = ProjectHelper.getProjectById(projectId)
    const normalizedObjectType = objectType === 'users' ? 'contacts' : objectType
    const projectIndex = loggedUserProjects.findIndex(item => item.id === projectId)
    const isMember = normalizedObjectType === 'contacts' && !!TasksHelper.getUserInProject(projectId, objectId)
    const backgroundColor = colors.Secondary200

    const stopEventPropagation = event => event?.stopPropagation?.()

    return (
        <div
            data-testid={`comment-popup-object-${normalizedObjectType}`}
            onClick={stopEventPropagation}
            onMouseDown={stopEventPropagation}
            onTouchStart={stopEventPropagation}
            style={inline ? { ...inlineHeaderStyle, marginRight: buttonsInColumn ? 0 : 80 } : { width: '100%' }}
        >
            {inline ? <CommentPopupProjectLine projectId={projectId} detail={workflowStepLabel} inline /> : projectLine}
            <View
                testID={`comment-popup-object-surface-${normalizedObjectType}`}
                style={[
                    localStyles.objectContainer,
                    compact && localStyles.compactObject,
                    inline && localStyles.inlineObject,
                    { backgroundColor },
                ]}
            >
                {renderObject({
                    compact,
                    isMember,
                    object,
                    objectType: normalizedObjectType,
                    project,
                    projectId,
                    projectIndex,
                    onOpen,
                    onWorkflowTransitionSuccess,
                })}
            </View>
        </div>
    )
}

const renderObject = ({
    compact,
    isMember,
    object,
    objectType,
    project,
    projectId,
    projectIndex,
    onOpen,
    onWorkflowTransitionSuccess,
}) => {
    switch (objectType) {
        case 'tasks':
            return (
                <TaskPresentation
                    projectId={projectId}
                    task={object}
                    toggleModal={onOpen}
                    toggleSubTaskList={() => {}}
                    subtaskList={[]}
                    inCommentPopup
                    onCommentPopupWorkflowTransitionSuccess={onWorkflowTransitionSuccess}
                />
            )
        case 'goals':
            return (
                <GoalItemPresentation
                    projectId={projectId}
                    goal={object}
                    onPress={onOpen}
                    parentGoaltasks={[]}
                    inCommentPopup
                />
            )
        case 'contacts':
            return projectIndex >= 0 ? (
                <ContactItem
                    projectIndex={projectIndex}
                    contact={object}
                    isMember={isMember}
                    inCommentPopup
                    onPress={onOpen}
                />
            ) : (
                <UnavailableObject objectName={object.displayName} objectType={objectType} />
            )
        case 'notes':
            return project ? (
                <NotesItem project={project} note={object} inCommentPopup onPress={onOpen} />
            ) : (
                <UnavailableObject objectName={object.extendedTitle || object.title} objectType={objectType} />
            )
        case 'topics':
            return project ? (
                <ChatItem project={project} chat={object} inCommentPopup compact={compact} onPress={onOpen} />
            ) : (
                <UnavailableObject objectName={object.title} objectType={objectType} />
            )
        case 'skills':
            return (
                <SkillPresentation
                    projectId={projectId}
                    skill={object}
                    higherSkill={null}
                    onPress={onOpen}
                    inCommentPopup
                />
            )
        case 'assistants':
            return (
                <AssistantPresentation
                    projectId={projectId}
                    assistant={object}
                    project={project}
                    onAssistantClick={onOpen}
                    inCommentPopup
                />
            )
        case 'artifacts': {
            const ArtifactRow = require('../../../ArtifactsView/ArtifactRow').default
            return <ArtifactRow artifact={object} onPress={() => onOpen?.()} inCommentPopup />
        }
        default:
            return <UnavailableObject objectType={objectType} />
    }
}

const UnavailableObject = ({ objectName, objectType }) => (
    <View
        style={localStyles.unavailableContainer}
        accessibilityLabel={translate(getCommentPopupObjectStringKey(objectType, 'unavailable'))}
    >
        <Header title={objectName} />
        <Text style={localStyles.unavailableText}>
            {translate(getCommentPopupObjectStringKey(objectType, 'unavailable_text'))}
        </Text>
    </View>
)

const RecoveringObject = ({ objectName, objectType }) => (
    <View
        style={localStyles.unavailableContainer}
        accessibilityLabel={translate(getCommentPopupObjectStringKey(objectType, 'reconnecting'))}
    >
        <Header title={objectName} />
        <Text style={localStyles.unavailableText}>
            {translate(getCommentPopupObjectStringKey(objectType, 'reconnecting_text'))}
        </Text>
    </View>
)

// Keep the project, task and two fixed 28px buttons on the same line on wide sheets.
const inlineHeaderStyle = { display: 'flex', alignItems: 'flex-start', gap: 16 }

const localStyles = StyleSheet.create({
    inlineObject: { width: 0, flexGrow: 1, minWidth: 0 },
    objectContainer: {
        borderRadius: 4,
        marginBottom: 20,
        width: '100%',
    },
    compactObject: { marginBottom: 8 },
    loadingContainer: {
        alignItems: 'flex-start',
        minHeight: 38,
        marginBottom: 20,
        paddingVertical: 8,
    },
    unavailableContainer: {
        backgroundColor: colors.Secondary250,
        borderColor: colors.Primary350,
        borderRadius: 4,
        borderWidth: 1,
        marginBottom: 20,
        padding: 12,
    },
    unavailableText: {
        color: colors.UtilityBlue125,
        fontSize: 12,
    },
})
