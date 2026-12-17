import React, { useEffect, useRef, useState } from 'react'
import { getSafeNavigationUrl } from '../../utils/safeUrl'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import Icon from '../Icon'
import styles, { colors, windowTagStyle } from '../styles/global'
import URLsTasksTrigger from '../../URLSystem/Tasks/URLsTasksTrigger'
import URLsPeopleTrigger from '../../URLSystem/People/URLsPeopleTrigger'
import URLsProjectsTrigger from '../../URLSystem/Projects/URLsProjectsTrigger'
import URLsNotesTrigger from '../../URLSystem/Notes/URLsNotesTrigger'
import URLsGoalsTrigger from '../../URLSystem/Goals/URLsGoalsTrigger'
import URLsChatsTrigger from '../../URLSystem/Chats/URLsChatsTrigger'
import URLsAssistantsTrigger from '../../URLSystem/Assistants/URLsAssistantsTrigger'
import URLsArtifactsTrigger from '../../URLSystem/Artifacts/URLsArtifactsTrigger'
import URLsArtifacts, { URL_ARTIFACT_DETAILS, URL_ARTIFACT_DETAILS_CHAT } from '../../URLSystem/Artifacts/URLsArtifacts'
import * as URLsArtifactsConstants from '../../URLSystem/Artifacts/URLsArtifacts'
import URLsSettingsTrigger from '../../URLSystem/Settings/URLsSettingsTrigger'
import URLsSettings, * as URLsSettingsConstants from '../../URLSystem/Settings/URLsSettings'
import { URL_NOT_MATCH } from '../../URLSystem/URLSystemTrigger'
import URLsTasks, {
    URL_ROOT,
    URL_TASK_DETAILS,
    URL_TASK_DETAILS_CHAT,
    URL_TASK_DETAILS_NOTE,
} from '../../URLSystem/Tasks/URLsTasks'
import * as URLsTasksConstants from '../../URLSystem/Tasks/URLsTasks'
import * as URLsAssistantsConstants from '../../URLSystem/Assistants/URLsAssistants'
import URLsPeople, {
    URL_PEOPLE_DETAILS,
    URL_PEOPLE_DETAILS_CHAT,
    URL_PEOPLE_DETAILS_NOTE,
} from '../../URLSystem/People/URLsPeople'
import * as URLsPeopleConstants from '../../URLSystem/People/URLsPeople'
import URLsProjects, { URL_PROJECT_DETAILS } from '../../URLSystem/Projects/URLsProjects'
import * as URLsProjectsConstants from '../../URLSystem/Projects/URLsProjects'
import URLsNotes, { URL_NOTE_DETAILS, URL_NOTE_DETAILS_CHAT } from '../../URLSystem/Notes/URLsNotes'
import * as URLsNotesConstants from '../../URLSystem/Notes/URLsNotes'
import URLsGoals, {
    URL_GOAL_DETAILS,
    URL_GOAL_DETAILS_CHAT,
    URL_GOAL_DETAILS_NOTE,
} from '../../URLSystem/Goals/URLsGoals'
import * as URLsGoalsConstants from '../../URLSystem/Goals/URLsGoals'
import URLsSkills, * as URLsSkillsConstants from '../../URLSystem/Skills/URLsSkills'
import URLsChats, { URL_CHAT_DETAILS, URL_CHAT_DETAILS_NOTE } from '../../URLSystem/Chats/URLsChats'
import * as URLsChatsConstants from '../../URLSystem/Chats/URLsChats'
import Backend from '../../utils/BackendBridge'
import TasksHelper from '../TaskListView/Utils/TasksHelper'
import ProjectHelper from '../SettingsView/ProjectsSettings/ProjectHelper'
import { isPrivateNote } from '../NotesView/NotesHelper'
import { useSelector, useDispatch } from 'react-redux'
import URLTrigger from '../../URLSystem/URLTrigger'
import NavigationService from '../../utils/NavigationService'
import {
    addProtocol,
    checkIfUrlBelongsToProjectInTheList,
    getAppLinkOrigin,
    getAppLinkPathname,
    handleNestedLinks,
    isValidHost,
} from '../../utils/LinkingHelper'
import { getObjectLinkRetryDelay } from '../../utils/backends/objectLinkSnapshot'
import useWindowSize from '../../utils/useWindowSize'
import ReactDOM from 'react-dom'
import { usePrevious } from '../../utils/UsePrevious'
import { getModalParams, TAGS_EDIT_OBJECT_MODAL_ID } from '../ModalsManager/modalsManager'
import ContactsHelper from '../ContactsView/Utils/ContactsHelper'
import FeedHelper from '../FeedView/Utils/FeedHelper'
import { translate } from '../../i18n/TranslationService'
import { URL_CONTACT_DETAILS_CHAT, URL_CONTACT_DETAILS_NOTE } from '../../URLSystem/Contacts/URLsContacts'
import { URL_SKILL_DETAILS, URL_SKILL_DETAILS_NOTE, URL_SKILL_DETAILS_CHAT } from '../../URLSystem/Skills/URLsSkills'
import { isPrivateSkill } from '../SettingsView/Profile/Skills/SkillsHelper'
import URLsSkillsTrigger from '../../URLSystem/Skills/URLsSkillsTrigger'
import { checkIfUserIsGuideAdmin } from '../Guides/guidesHelper'
import URLsAssistants, {
    URL_ASSISTANT_DETAILS,
    URL_ASSISTANT_DETAILS_CHAT,
    URL_ASSISTANT_DETAILS_NOTE,
} from '../../URLSystem/Assistants/URLsAssistants'
import { GLOBAL_PROJECT_ID, getAssistant, isGlobalAssistant } from '../AdminPanel/Assistants/assistantsHelper'
import AssistantAvatar from '../AdminPanel/Assistants/AssistantAvatar'
import { cleanTextMetaData, shrinkTagText } from '../../functions/Utils/parseTextUtils'
import { getAssistantData } from '../../utils/backends/Assistants/assistantsFirestore'
import { resolvePreConfigTaskLink } from '../../utils/preConfigTaskLink'
import { setPreConfigTaskModalData, setIframeModalData } from '../../redux/actions'
import { generateTaskFromPreConfig } from '../../utils/assistantHelper'
import { confirmPreConfigTaskRunFromLink } from '../../utils/preConfigTaskRunConfirmation'
import { getShortExternalUrlText } from './linkTextUtils'
import { getPeopleDocumentDescriptor } from '../../utils/People/peopleDocumentPath'

import { themed } from '../../Themes/colorMode'

export const MIN_WIDTH_LINK_TAG = 100

// An artifact is shared with its project when the whole project (0) may read it, like a note.
const isSharedArtifact = data => Array.isArray(data?.isPublicFor) && data.isPublicFor.includes(0)

export default function LinkTag({
    link = '',
    initialTitle,
    style,
    tagStyle,
    inTaskDV,
    useCommentTagStyle,
    onPress,
    disabled = false,
    shortTags,
    expandFullTitle = false,
    expandInNote = false,
    projectId,
    taskId,
    iconSize,
    tagContainerStyle,
    aTagStyle,
    setObjectType,
    setObjectProjectId,
    setObjectData,
    setIsPrivate,
    setUserIsMember,
    avatarSize,
}) {
    const dispatch = useDispatch()
    const [width, height] = useWindowSize()
    const previousWidth = usePrevious(width)
    const [left, setLeft] = useState(0)
    const loggedUser = useSelector(state => state.loggedUser)
    const activeGuideId = useSelector(state => state.activeGuideId)
    const activeTemplateId = useSelector(state => state.activeTemplateId)
    const areArchivedActive = useSelector(state => state.areArchivedActive)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const tablet = useSelector(state => state.isMiddleScreen)
    const textLimit = mobile ? 15 : tablet ? 20 : shortTags ? 25 : 40
    const [enableLink, setEnableLink] = useState(false)
    const [internalLink, setInternalLink] = useState(false)
    const [tagIcon, setTagIcon] = useState('link')
    const [type, setType] = useState(null)
    const [objectId, setObjectId] = useState('')
    const [title, setTitle] = useState(initialTitle || getDomain(link))
    const [linkUrl, setLinkUrl] = useState(addProtocol(link))
    const [shared, setShared] = useState(false)
    const [maxWidth, setMaxWidth] = useState(0)
    const containerRef = useRef()
    let parent
    let tags

    // The clases in this array should be in the same position as its counterpart in the 'matchersList' above,
    // other wise will cause unexpected issues
    const setterList = [
        URLsTasks,
        URLsPeople,
        URLsProjects,
        URLsNotes,
        URLsGoals,
        URLsChats,
        URLsSkills,
        URLsAssistants,
        URLsArtifacts,
        URLsSettings,
    ]

    const matchersList = [
        URLsTasksTrigger,
        URLsPeopleTrigger,
        URLsProjectsTrigger,
        URLsNotesTrigger,
        URLsGoalsTrigger,
        URLsChatsTrigger,
        URLsSkillsTrigger,
        URLsAssistantsTrigger,
        URLsArtifactsTrigger,
        URLsSettingsTrigger,
    ]

    if (expandFullTitle) {
        parent = document.querySelector(`[aria-task-id="${taskId}"]`)
        tags = document.getElementById(`social_tags_${projectId}_${taskId}`)
        if (!parent) {
            parent = document.querySelector('[aria-label="dismissible-edit-item"]')
        }
        if (!parent) {
            parent = document.querySelectorAll(`[data-feed-object="${projectId}_${taskId}"]`)[0]
        }
    } else if (expandInNote) {
        parent = document.getElementById('toolbar')
    }

    const expandTitle = (expandFullTitle || expandInNote) && parent && tagIcon !== 'link'

    useEffect(() => {
        if ((expandFullTitle || expandInNote) && parent) {
            const el = ReactDOM.findDOMNode(containerRef.current)
            const { left } = el.getBoundingClientRect()
            setLeft(getLeft(left))
        }
    }, [])

    useEffect(() => {
        if (expandFullTitle && parent) {
            onLayout()
        } else if (expandInNote && parent) {
            if (width < previousWidth) {
                setMaxWidth(maxWidth - (previousWidth - width) - 50)
            } else {
                onLayout()
            }
        }
    }, [width])

    const getLeft = leftElement => {
        if ((expandFullTitle || expandInNote) && parent) {
            const { left: pLeft } = parent?.getBoundingClientRect()
            return leftElement - pLeft
        }
    }

    const onLayout = () => {
        if (expandFullTitle && parent) {
            const { width: pWidth } = parent?.getBoundingClientRect()
            const { width: tWidth } = tags?.getBoundingClientRect() || { width: 0 }
            let maxWidth = pWidth - left - tWidth - 15
            maxWidth = maxWidth < MIN_WIDTH_LINK_TAG ? pWidth - tWidth - 30 : maxWidth
            setMaxWidth(maxWidth)
        } else if (expandInNote && parent) {
            const { width: pWidth } = parent?.getBoundingClientRect()
            const gutter = 50
            let maxWidth = pWidth - left - gutter
            maxWidth = maxWidth < MIN_WIDTH_LINK_TAG ? pWidth - gutter : maxWidth
            setMaxWidth(maxWidth)
        }
    }

    useEffect(() => {
        const watchId = Backend.getId()
        setTitle(initialTitle || getDomain(link))
        let { objectType, path, projectId, objectId } = processUrl(getPathname(link))

        // Handle preConfigTask separately - no Firestore watching needed
        if (objectType === 'preConfigTask') {
            setObjectId(objectId)
            setType(objectType)
            setLinkUrl(getPathname(link))
            setInternalLink(true)
            setEnableLink(true)
            setObjectType?.(objectType)
            setObjectProjectId?.(projectId)
            return () => {} // No cleanup needed
        }

        // A listener that fails is torn down by the SDK for good, and `permission-denied` is
        // not necessarily a denial (AT-2484: rules-evaluation ERROR bursts during transport
        // restarts). Without a retry one such burst left the chip showing the bare link until
        // the note was reopened (AT-2950). Retries are bounded; a real denial ends as before.
        let failedWatches = 0
        let retryTimeout = null
        let disposed = false

        const onObjectData = (data, _path, _watchId, error) => {
            if (disposed) return
            if (error) {
                Backend.unwatchObjectLTag(objectType, path, watchId)
                const retryDelay = getObjectLinkRetryDelay(failedWatches)
                failedWatches++
                if (retryDelay != null) {
                    clearTimeout(retryTimeout)
                    retryTimeout = setTimeout(() => {
                        if (!disposed) Backend.watchObjectLTag(objectType, path, watchId, onObjectData)
                    }, retryDelay)
                }
                // The title is left as it is: either the one this chip already resolved (the
                // object did not change, only the listener did) or the initial fallback.
                return
            }
            failedWatches = 0
            handleObjectData(data)
        }

        const handleObjectData = data => {
            if (data != null) {
                const peopleDocumentIsMember = objectType === 'people' && path.startsWith('users/')
                setTitleFromObject(objectType, data)
                setSharedFromObject(objectType, data)
                setObjectId(objectId)
                setType(objectType)
                setLinkUrl(getPathname(link))
                setInternalLink(true)
                setEnableLink(true)
                setObjectType?.(objectType)
                setObjectProjectId?.(projectId)
                objectType === 'people' || objectType === 'assistant'
                    ? setObjectData?.({ ...data, uid: objectId })
                    : setObjectData?.({ ...data, id: objectId })
                setIsPrivate?.(
                    objectType === 'people' && !peopleDocumentIsMember
                        ? ContactsHelper.isPrivateContact(data)
                        : getIsPrivate(objectType, data, projectId)
                )
            } else {
                Backend.unwatchObjectLTag(objectType, path, watchId)
                setTitle(initialTitle || getDomain(link))
                setLinkUrl(addProtocol(link))
            }
        }

        if (objectType !== '' && path !== '') {
            Backend.watchObjectLTag(objectType, path, watchId, onObjectData)
        } else {
            // Try to process a generic internal url
            const genericProcess = processGenericUrl(getPathname(link))
            objectType = genericProcess.objectType
            if (objectType !== '') {
                setObjectId(objectId)
                setType(objectType)
                setLinkUrl(getPathname(link))
                setInternalLink(true)
                setEnableLink(true)
            } else {
                setTagIcon('link')
                setEnableLink(true)
                setTitle(getDomain(link))
                setLinkUrl(addProtocol(link))
            }
        }

        return () => {
            disposed = true
            clearTimeout(retryTimeout)
            if (objectType !== '' && path !== '') {
                Backend.unwatchObjectLTag(objectType, path, watchId)
            }
        }
    }, [link, initialTitle])

    const checkIfLinkPointToInactiveGuide = initialUrl => {
        const { realGuideProjectIds } = loggedUser
        const pointingToInactiveGuideId = checkIfUrlBelongsToProjectInTheList(initialUrl, realGuideProjectIds)
        return (
            checkIfUserIsGuideAdmin(loggedUser) &&
            activeGuideId !== pointingToInactiveGuideId &&
            pointingToInactiveGuideId
        )
    }

    const checkIfLinkPointToInactiveTemplate = initialUrl => {
        const { realTemplateProjectIds } = loggedUser
        const pointingToInactiveTemplateId = checkIfUrlBelongsToProjectInTheList(initialUrl, realTemplateProjectIds)
        return activeTemplateId !== pointingToInactiveTemplateId && pointingToInactiveTemplateId
    }

    const checkIfLinkPointToInactivArchived = initialUrl => {
        const { realArchivedProjectIds } = loggedUser
        const pointingToArchivedId =
            !areArchivedActive && checkIfUrlBelongsToProjectInTheList(initialUrl, realArchivedProjectIds)
        return pointingToArchivedId
    }

    const processUrl = pathname => {
        let matchedObj = URL_NOT_MATCH
        let params = null
        let objectType = ''
        let objectId = ''
        let path = ''
        let projectId = ''

        // Handle preConfigTask URLs manually (they don't have a URL trigger)
        const preConfigTaskMatch = pathname.match(/\/projects\/(?<projectId>[\w-]+)\/preConfigTasks\/(?<taskId>[\w-]+)/)
        if (preConfigTaskMatch) {
            const matchParams = preConfigTaskMatch.groups
            setTagIcon('cpu')
            objectType = 'preConfigTask'
            objectId = matchParams.taskId
            projectId = matchParams.projectId
            path = '' // PreConfigTasks don't need Firestore watching

            // Extract task name from URL query params
            try {
                const fullUrl = new URL(link, window.location.origin)
                const taskName = fullUrl.searchParams.get('name')
                if (taskName) {
                    setTitle(decodeURIComponent(taskName))
                }
            } catch (e) {
                // Ignore URL parsing errors
            }

            return { objectType, path, projectId, objectId, matchedObj }
        }

        for (let key in matchersList) {
            matchedObj = matchersList[key].match(pathname)
            if (matchedObj !== URL_NOT_MATCH && matchedObj.key !== URL_ROOT) {
                break
            }
        }

        if (matchedObj !== URL_NOT_MATCH && matchedObj.key !== URL_ROOT) {
            params = matchedObj.matches.groups

            switch (true) {
                // Process task
                case matchedObj.key.indexOf(URL_TASK_DETAILS) >= 0: {
                    setTagIcon('check-square')
                    objectType = 'task'
                    objectId = params.taskId
                    path = `items/${params.projectId}/tasks/${params.taskId}`
                    projectId = params.projectId
                    break
                }
                // Process assistant
                case matchedObj.key.indexOf(URL_ASSISTANT_DETAILS) >= 0: {
                    setTagIcon('cpu')
                    objectType = 'assistant'
                    objectId = params.assistantId
                    path = `assistants/${
                        isGlobalAssistant(params.assistantId) ? GLOBAL_PROJECT_ID : params.projectId
                    }/items/${params.assistantId}`
                    projectId = params.projectId
                    break
                }
                // Process people
                case matchedObj.key.indexOf(URL_PEOPLE_DETAILS) >= 0: {
                    setTagIcon('user')
                    objectType = 'people'
                    objectId = params.userId
                    projectId = params.projectId
                    const projectUserIds = ProjectHelper.getProjectById(projectId)?.userIds
                    const descriptor = getPeopleDocumentDescriptor(projectId, params.userId, projectUserIds)
                    path = descriptor.path
                    setUserIsMember?.(descriptor.isMember)
                    if (!descriptor.isMember) setTagIcon('user-aster')

                    const user = TasksHelper.getUserInProject(projectId, params.userId)
                    if (user?.displayName != null && user?.displayName !== '') {
                        setTitle(user.displayName)
                    } else {
                        const contact = TasksHelper.getContactInProject(projectId, params.userId)
                        if (contact?.displayName != null && contact?.displayName !== '') {
                            setTitle(contact.displayName)
                        }
                    }
                    break
                }
                // Process project
                case matchedObj.key.indexOf(URL_PROJECT_DETAILS) >= 0: {
                    setTagIcon('circle')
                    objectType = 'project'
                    objectId = params.projectId
                    path = `/projects/${params.projectId}`
                    projectId = params.projectId

                    const projectName = ProjectHelper.getProjectNameById(params.projectId)
                    if (projectName != null && projectName !== '') {
                        setTitle(projectName)
                    }
                    break
                }
                // Process note
                case matchedObj.key.indexOf(URL_NOTE_DETAILS) >= 0: {
                    setTagIcon('file-text')
                    objectType = 'note'
                    objectId = params.noteId
                    path = `noteItems/${params.projectId}/notes/${params.noteId}`
                    projectId = params.projectId
                    break
                }
                // Process goal
                case matchedObj.key.indexOf(URL_GOAL_DETAILS) >= 0: {
                    setTagIcon('target')
                    objectType = 'goal'
                    objectId = params.goalId
                    path = `goals/${params.projectId}/items/${params.goalId}`
                    projectId = params.projectId

                    /*const goal = findGoalObject(params.goalId)
                    if (goal?.extendedName != null && goal?.extendedName !== '') {
                        setTitle(goal.extendedName)
                    }*/
                    break
                }
                // Process skill
                case matchedObj.key.indexOf(URL_SKILL_DETAILS) >= 0: {
                    setTagIcon('star')
                    objectType = 'skill'
                    objectId = params.skillId
                    path = `skills/${params.projectId}/items/${params.skillId}`
                    projectId = params.projectId
                    break
                }
                // Process topic
                case matchedObj.key.indexOf(URL_CHAT_DETAILS) >= 0: {
                    setTagIcon('comments-thread')
                    objectType = 'topic'
                    objectId = params.chatId
                    path = `chatObjects/${params.projectId}/chats/${params.chatId}`
                    projectId = params.projectId
                    break
                }
                // Process artifact
                case matchedObj.key.indexOf(URL_ARTIFACT_DETAILS) >= 0: {
                    setTagIcon('layers')
                    objectType = 'artifact'
                    objectId = params.artifactId
                    path = `artifactItems/${params.projectId}/artifacts/${params.artifactId}`
                    projectId = params.projectId
                    break
                }
            }

            // check for object note url
            assignObjectNoteIcon(matchedObj)

            // check for object chat url
            assignObjectChatIcon(matchedObj)
        }

        return { objectType, path, projectId, objectId, matchedObj }
    }

    const processGenericUrl = pathname => {
        let keyMatch = -1
        let matchedObj = URL_NOT_MATCH
        let params = null
        let objectType = ''
        let objectId = ''
        let path = ''
        let projectId = ''

        for (let key in matchersList) {
            matchedObj = matchersList[key].match(pathname)
            keyMatch = key
            if (matchedObj !== URL_NOT_MATCH && matchedObj.key !== URL_ROOT) {
                break
            }
        }

        if (matchedObj !== URL_NOT_MATCH && matchedObj.key !== URL_ROOT) {
            params = matchedObj.matches.groups
            setTitle(
                setterList[keyMatch].setTitle(matchedObj.key, true, ...(params ? Object.values(params) : [])) ||
                    `${translate('Generic internal link')}...`
            )

            switch (true) {
                // Process task
                case Object.values(URLsTasksConstants).includes(matchedObj.key): {
                    setTagIcon('check-square')
                    objectType = 'task'
                    break
                }
                // Process assistant
                case Object.values(URLsAssistantsConstants).includes(matchedObj.key): {
                    setTagIcon('cpu')
                    objectType = 'assistant'
                    break
                }
                // Process people
                case Object.values(URLsPeopleConstants).includes(matchedObj.key): {
                    setTagIcon('users')
                    objectType = 'people'
                    break
                }
                // Process project
                case Object.values(URLsProjectsConstants).includes(matchedObj.key): {
                    setTagIcon('circle')
                    objectType = 'project'
                    break
                }
                // Process note
                case Object.values(URLsNotesConstants).includes(matchedObj.key): {
                    setTagIcon('file-text')
                    objectType = 'note'
                    break
                }
                // Process goal
                case Object.values(URLsGoalsConstants).includes(matchedObj.key): {
                    setTagIcon('target')
                    objectType = 'goal'
                    break
                }
                // Process skill
                case Object.values(URLsSkillsConstants).includes(matchedObj.key): {
                    setTagIcon('star')
                    objectType = 'skill'
                    break
                }
                // Process topic
                case Object.values(URLsChatsConstants).includes(matchedObj.key): {
                    setTagIcon('comments-thread')
                    objectType = 'topic'
                    break
                }
                // Process artifacts
                case Object.values(URLsArtifactsConstants).includes(matchedObj.key): {
                    setTagIcon('layers')
                    objectType = 'artifact'
                    break
                }
                // Process settings
                case Object.values(URLsSettingsConstants).includes(matchedObj.key): {
                    setTagIcon('settings')
                    objectType = 'settings'
                    break
                }
            }

            // check for object note url
            assignObjectNoteIcon(matchedObj)

            // check for object chat url
            assignObjectChatIcon(matchedObj)
        }

        return { objectType, path, projectId, objectId, matchedObj }
    }

    const assignObjectNoteIcon = matchedObj => {
        const notesTabs = [
            URL_TASK_DETAILS_NOTE,
            URL_GOAL_DETAILS_NOTE,
            URL_PEOPLE_DETAILS_NOTE,
            URL_CONTACT_DETAILS_NOTE,
            URL_CHAT_DETAILS_NOTE,
            URL_SKILL_DETAILS_NOTE,
            URL_ASSISTANT_DETAILS_NOTE,
        ]
        if (notesTabs.includes(matchedObj.key)) {
            setTagIcon('file-text')
        }
    }

    const assignObjectChatIcon = matchedObj => {
        const notesTabs = [
            URL_TASK_DETAILS_CHAT,
            URL_GOAL_DETAILS_CHAT,
            URL_NOTE_DETAILS_CHAT,
            URL_PEOPLE_DETAILS_CHAT,
            URL_CONTACT_DETAILS_CHAT,
            URL_SKILL_DETAILS_CHAT,
            URL_ASSISTANT_DETAILS_CHAT,
            URL_ARTIFACT_DETAILS_CHAT,
        ]
        if (notesTabs.includes(matchedObj.key)) {
            setTagIcon('comments-thread')
        }
    }

    const setSharedFromObject = (objectType, data) => {
        setShared(
            (objectType === 'task' && !TasksHelper.isPrivateTask(data)) ||
                (objectType === 'note' && !isPrivateNote(data)) ||
                (objectType === 'artifact' && isSharedArtifact(data))
        )
    }

    const setTitleFromObject = (objectType, data) => {
        switch (objectType) {
            case 'task': {
                const cleanedText = cleanTextMetaData(data.extendedName || data.name)
                setTitle(cleanedText)
                break
            }
            case 'assistant': {
                setTitle(data.displayName)
                break
            }
            case 'people': {
                setTitle(data.displayName)
                break
            }
            case 'project': {
                setTitle(data.name)
                break
            }
            case 'note': {
                const cleanedText = cleanTextMetaData(data.extendedTitle || data.title)
                setTitle(cleanedText)
                break
            }
            case 'goal': {
                const cleanedText = cleanTextMetaData(data.extendedName || data.name)
                setTitle(cleanedText)
                break
            }
            case 'skill': {
                const cleanedText = cleanTextMetaData(data.extendedName)
                setTitle(cleanedText)
                break
            }
            case 'topic': {
                const cleanedText = cleanTextMetaData(data.title)
                setTitle(cleanedText)
                break
            }
            case 'artifact': {
                setTitle(cleanTextMetaData(data.title || ''))
                break
            }
        }
    }

    const getIsPrivate = (objectType, data, objectProjectId) => {
        if (ContactsHelper.findUserInProject(objectProjectId, loggedUser.uid) === null) {
            return true
        } else {
            switch (objectType) {
                case 'task': {
                    return TasksHelper.isPrivateTask(data)
                }
                case 'assistant': {
                    return false
                }
                case 'people': {
                    const projectIndex = ProjectHelper.getProjectIndexById(projectId)
                    return ContactsHelper.isPrivateUser(projectIndex, data)
                }
                case 'project': {
                    return false
                }
                case 'note': {
                    return isPrivateNote(data)
                }
                case 'goal': {
                    return false
                }
                case 'skill': {
                    return isPrivateSkill(data, null)
                }
                case 'topic': {
                    return FeedHelper.isPrivateTopic(data)
                }
                case 'artifact': {
                    return !isSharedArtifact(data)
                }
            }
        }
    }

    const openLink = async () => {
        if (enableLink) {
            // Handle preConfigTask links based on task type
            if (type === 'preConfigTask') {
                try {
                    const resolved = await resolvePreConfigTaskLink(link, projectId)
                    if (resolved) {
                        const { task, assistantId, assistantProjectId, targetProjectId } = resolved
                        const taskType = task.type || 'prompt'

                        // Handle different task types
                        if (taskType === 'prompt' || taskType === 'webhook') {
                            // For prompt/webhook: show modal if has variables, otherwise execute directly
                            if (task.variables && task.variables.length > 0) {
                                // Get assistant from Redux, or fetch from backend
                                let assistant = getAssistant(assistantId)
                                if (!assistant) {
                                    const fetchProjectId = isGlobalAssistant(assistantId)
                                        ? GLOBAL_PROJECT_ID
                                        : assistantProjectId
                                    assistant = await getAssistantData(fetchProjectId, assistantId)
                                }
                                console.log('[LinkTag] Got assistant:', assistant)

                                if (assistant) {
                                    console.log('[LinkTag] Opening PreConfigTaskGeneratorModal for task with variables')
                                    dispatch(setPreConfigTaskModalData(true, task, assistant, targetProjectId))
                                }
                            } else {
                                // No variables - execute directly
                                console.log('[LinkTag] Executing prompt task directly (no variables)')
                                const aiSettings =
                                    task.aiModel || task.aiReasoningEffort !== undefined || task.aiSystemMessage
                                        ? {
                                              model: task.aiModel,
                                              reasoningEffort: task.aiReasoningEffort,
                                              systemMessage: task.aiSystemMessage,
                                          }
                                        : null
                                const taskMetadata = {
                                    ...(task.taskMetadata || {}),
                                    sendWhatsApp: !!task.sendWhatsApp,
                                    executionMode: task.executionMode,
                                }
                                if (!confirmPreConfigTaskRunFromLink(task, loggedUser?.uid)) return
                                generateTaskFromPreConfig(
                                    targetProjectId,
                                    task.name,
                                    assistantId,
                                    task.prompt,
                                    aiSettings,
                                    taskMetadata
                                )
                            }
                        } else if (taskType === 'iframe') {
                            // Open iframe modal
                            console.log('[LinkTag] Opening iframe modal:', task.link)
                            dispatch(setIframeModalData(true, task.link, task.name))
                        } else if (taskType === 'link') {
                            // Open external link in new tab
                            console.log('[LinkTag] Opening external link:', task.link)
                            window.open(task.link, '_blank')
                        } else {
                            // Unknown type - try to open as link
                            console.log('[LinkTag] Unknown task type, opening as link:', taskType)
                            if (task.link) {
                                window.open(task.link, '_blank')
                            }
                        }
                    } else {
                        window.alert(translate('pre_config_task_link_unavailable'))
                    }
                } catch (error) {
                    console.error('[LinkTag] Error opening pre-configured task:', error)
                    window.alert(translate('pre_config_task_link_load_failed'))
                }
                return
            }

            const pointingToInactiveGuideId = checkIfLinkPointToInactiveGuide(linkUrl)
            const pointingToInactiveTemplate = !pointingToInactiveGuideId && checkIfLinkPointToInactiveTemplate(linkUrl)
            const pointingToArchivedGuideId =
                !pointingToInactiveGuideId && !pointingToInactiveTemplate && checkIfLinkPointToInactivArchived(linkUrl)
            if (pointingToInactiveGuideId) {
                window.location.href = linkUrl
            } else if (pointingToInactiveTemplate) {
                window.location.href = linkUrl
            } else if (pointingToArchivedGuideId) {
                window.location.href = linkUrl
            } else if (onPress) {
                onPress()
            } else {
                if (internalLink && getModalParams(TAGS_EDIT_OBJECT_MODAL_ID) == null) {
                    if (!loggedUser.isAnonymous || shared) {
                        URLTrigger.processUrl(NavigationService, linkUrl)
                    }
                } else {
                    window.open(linkUrl, '_blank')
                }
            }
        }
    }

    const getCustomStyle = (customStyle = {}, overwriteStyle = {}) => {
        const baseStyle = inTaskDV
            ? { height: 32, paddingRight: 12, paddingLeft: 7 }
            : useCommentTagStyle
              ? { minHeight: 20, height: 20, paddingRight: 6 }
              : { height: 24 }
        return { ...customStyle, ...baseStyle, ...overwriteStyle }
    }

    const getShrinkTagText = (title, textLimit) => {
        const tagText = handleNestedLinks(title)
        return shrinkTagText(tagText, textLimit)
    }

    const getPreConfigAssistantId = () => {
        if (type === 'preConfigTask') {
            try {
                const fullUrl = new URL(link, window.location.origin)
                return fullUrl.searchParams.get('assistantId') || objectId
            } catch (e) {
                return objectId
            }
        }
        return objectId
    }

    const getAssistantPhotoURL = () => {
        const aId = getPreConfigAssistantId()
        const assistant = getAssistant(aId)
        return assistant ? assistant.photoURL50 : ''
    }

    const assistantPhotoURL = tagIcon === 'cpu' ? getAssistantPhotoURL() : ''
    const assistantIdForAvatar = tagIcon === 'cpu' ? getPreConfigAssistantId() : objectId

    return (
        <TouchableOpacity
            ref={containerRef}
            onLayout={() => onLayout()}
            style={[localStyles.touch, expandTitle && { maxWidth: maxWidth }, tagStyle]}
            disabled={disabled}
        >
            <a
                style={getCustomStyle(
                    expandTitle
                        ? { textDecoration: 'none', maxWidth: maxWidth, cursor: disabled ? 'default' : 'pointer' }
                        : { textDecoration: 'none', cursor: disabled ? 'default' : 'pointer' },
                    aTagStyle
                )}
                href={getLinkTagHref(linkUrl)}
                target="_blank"
                onClick={e => {
                    e.stopPropagation()
                    e.preventDefault()
                    if (!disabled) {
                        openLink()
                    }
                }}
                disabled={disabled}
            >
                <View
                    style={[
                        localStyles.urlTag,
                        getCustomStyle(expandTitle && { maxWidth: maxWidth }),
                        tagContainerStyle,
                    ]}
                >
                    {tagIcon === 'cpu' ? (
                        <AssistantAvatar
                            photoURL={assistantPhotoURL}
                            size={avatarSize ? avatarSize : inTaskDV ? 24 : useCommentTagStyle ? 16 : 20}
                            assistantId={assistantIdForAvatar}
                        />
                    ) : (
                        <Icon
                            size={iconSize || (inTaskDV ? 18 : useCommentTagStyle ? 14 : 16)}
                            name={tagIcon}
                            color={colors.Primary100}
                        />
                    )}

                    <Text
                        style={[
                            localStyles.urlText,
                            inTaskDV && styles.title6,
                            { paddingLeft: inTaskDV ? 7 : useCommentTagStyle ? 2 : 4 },
                            useCommentTagStyle && { ...styles.caption1 },
                            expandTitle && { whiteSpace: 'nowrap', maxWidth: maxWidth },
                            { ...style, color: colors.Primary100 },
                            !inTaskDV && windowTagStyle(),
                        ]}
                        numberOfLines={1}
                    >
                        {expandTitle
                            ? handleNestedLinks(title)
                            : tagIcon === 'link'
                              ? getShortExternalUrlText(title || '', textLimit)
                              : getShrinkTagText(title, textLimit)}
                    </Text>
                </View>
            </a>
        </TouchableOpacity>
    )
}

export const getDomain = link => {
    const safeLink = String(link || '').trim()
    if (!safeLink) return ''

    // Remove trailing punctuation that often appears in natural text.
    const cleanedLink = safeLink.replace(/[.,;:!?]+$/, '')
    const normalizedLink = /^[a-z][a-z0-9+.-]*:\/\//i.test(cleanedLink) ? cleanedLink : `https://${cleanedLink}`

    try {
        const parsed = new URL(normalizedLink)
        const host = parsed.hostname.replace(/^www\./i, '')
        const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : ''
        const search = parsed.search || ''
        const hash = parsed.hash || ''
        return `${host}${path}${search}${hash}`
    } catch (e) {
        let hostname = cleanedLink
        if (hostname.indexOf('//') > -1) {
            hostname = hostname.split('//').slice(1).join('//')
        }
        return hostname.replace(/^www\./i, '')
    }
}

/**
 * The chip's `<a href>`, or undefined when the link may not be opened (utils/safeUrl.js).
 *
 * An internal chip keeps only the route (`/projects/p/tasks/t/chat`), which a browser resolves
 * against the page. The iOS shell serves the app from `capacitor://localhost`, not a navigable
 * scheme, so there the relative route failed the safe URL check and the chip had no href at all
 * (AT-3316). Anna's link interception only sees `a[href]`, so a tap on a task chip in Anna's chat
 * never reached it: the chip navigated the hidden app behind Anna instead, and on the iPhone Duo
 * the tap looked like it did nothing. Such a route is anchored at the app's link origin (the
 * hosting URL in the shell), as stored links are. The click itself is still handled by `openLink`
 * (or by Anna); the href only lets the interception (and a long press) see the link.
 */
export const getLinkTagHref = linkUrl => {
    const value = typeof linkUrl === 'string' ? linkUrl.trim() : ''
    const safe = getSafeNavigationUrl(value)
    if (safe) return safe
    const route = value.startsWith('/') && !value.startsWith('//')
    return (route && getSafeNavigationUrl(`${getAppLinkOrigin()}${value}`)) || undefined
}

export const getPathname = url => {
    // Links stored by the iOS shell carry its `capacitor://localhost` origin, which the
    // `addProtocol` + `new URL` path below misreads as an external host named `capacitor`
    // (AT-2950).
    const appPathname = getAppLinkPathname(url)
    if (appPathname) return appPathname

    let tmpURL = addProtocol(url)
    try {
        const obj = new URL(tmpURL)
        return obj.host === window.location.host || isValidHost(obj.host) ? obj.pathname : url
    } catch (e) {
        // Not a parseable URL even with a protocol prepended (a template placeholder, a
        // bare word, a blank). The caller gets the raw value back and renders it as an
        // external link, which is the designed fallback — it is not worth a console entry,
        // and Sentry's console instrumentation reported every one as an error.
    }

    return url
}

const localStyles = StyleSheet.create({
    touch: {
        display: 'inline-flex',
        flexDirection: 'row',
        alignItems: 'center',
        maxWidth: '100%',
    },
    urlTag: {
        backgroundColor: themed.UtilityBlue112,
        paddingLeft: 4,
        paddingRight: 8,
        borderRadius: 50,
        flexDirection: 'row',
        alignItems: 'center',
    },
    urlText: {
        ...styles.subtitle2,
        color: colors.Primary100,
    },
})
