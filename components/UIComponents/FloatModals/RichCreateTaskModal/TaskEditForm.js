import React, { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { MENTION_MODAL_ID } from '../../../ModalsManager/modalsManager'
import TasksHelper from '../../../TaskListView/Utils/TasksHelper'
import store from '../../../../redux/store'
import Backend from '../../../../utils/BackendBridge'
import InputArea from './InputArea'
import ButtonsArea from './ButtonsArea'
import DraftAttachmentStatus from './DraftAttachmentStatus'
import { themed } from '../../../../Themes/colorMode'

export default function TaskEditForm({
    compact,
    inline,
    projectId,
    isAssigneeVisible,
    task,
    setTask,
    onSuccess,
    mentions,
    setMentions,
    showDueDate,
    showPrivacy,
    showRecurring,
    showParentGoal,
    showMoreOptions,
    uploadingDraft,
    draftUploadFailed,
    pushToTalkHandoff,
    // PT-5425: closes the popup on a push-to-talk release and creates the task in the background.
    claimDictatedTaskInBackground,
}) {
    const [mentionsModalActive, setMentionsModalActive] = useState(false)
    const [linkedParentNotesUrl, setLinkedParentNotesUrl] = useState([])
    const [linkedParentTasksUrl, setLinkedParentTasksUrl] = useState([])
    const [linkedParentContactsUrl, setLinkedParentContactsUrl] = useState([])
    const [linkedParentProjectsUrl, setLinkedParentProjectsUrl] = useState([])
    const [linkedParentGoalsUrl, setLinkedParentGoalsUrl] = useState([])
    const [linkedParentSkillsUrl, setLinkedParentSkillsUrl] = useState([])
    const [linkedParentAssistantsUrl, setLinkedParentAssistantsUrl] = useState([])
    const [linkedParentArtifactsUrl, setLinkedParentArtifactsUrl] = useState([])

    const onChangeInputText = (
        text,
        linkedParentNotesUrl,
        linkedParentTasksUrl,
        linkedParentContactsUrl,
        linkedParentProjectsUrl,
        linkedParentGoalsUrl,
        linkedParentSkillsUrl,
        linkedParentAssistantsUrl,
        linkedParentArtifactsUrl
    ) => {
        if (text) {
            setLinkedParentContactsUrl(linkedParentContactsUrl)
            setLinkedParentGoalsUrl(linkedParentGoalsUrl)
            setLinkedParentNotesUrl(linkedParentNotesUrl)
            setLinkedParentProjectsUrl(linkedParentProjectsUrl)
            setLinkedParentSkillsUrl(linkedParentSkillsUrl)
            setLinkedParentAssistantsUrl(linkedParentAssistantsUrl)
            setLinkedParentArtifactsUrl(linkedParentArtifactsUrl)
            setLinkedParentTasksUrl(linkedParentTasksUrl)
        }
        setTaskProperty('name', text.replace(/\r?\n|\r/g, ''))
    }

    const trySetLinkedObjects = task => {
        Backend.setLinkedParentObjects(
            projectId,
            {
                linkedParentNotesUrl,
                linkedParentTasksUrl,
                linkedParentContactsUrl,
                linkedParentProjectsUrl,
                linkedParentGoalsUrl,
                linkedParentSkillsUrl,
                linkedParentAssistantsUrl,
                linkedParentArtifactsUrl,
            },
            { type: 'task', id: task.id }
        )
    }

    const setTaskProperty = (property, value) => {
        if (property === 'name') {
            setTask({ ...task, extendedName: value, name: TasksHelper.getTaskNameWithoutMeta(value) })
        } else {
            setTask({ ...task, [property]: value })
        }
    }

    // PT-5425: the same guards as Enter (an open mention picker, tag editor or assignee popup means
    // the user is not done with this popup), then hand over. Returning null keeps the interactive
    // path. Mentioned objects in the final title are linked exactly as Enter links them.
    const claimDictationBackgroundSubmit = () => {
        if (!claimDictatedTaskInBackground) return null
        const { isQuillTagEditorOpen, openModals } = store.getState()
        if (isQuillTagEditorOpen || openModals[MENTION_MODAL_ID] || mentionsModalActive || isAssigneeVisible) {
            return null
        }
        return claimDictatedTaskInBackground((createdTask, composed) =>
            Backend.setLinkedParentObjects(
                projectId,
                {
                    linkedParentNotesUrl: composed?.linkedNotesUrls || [],
                    linkedParentTasksUrl: composed?.linkedTasksUrls || [],
                    linkedParentContactsUrl: composed?.linkedContactsUrls || [],
                    linkedParentProjectsUrl: composed?.linkedProjectsUrls || [],
                    linkedParentGoalsUrl: composed?.linkedGoalsUrls || [],
                    linkedParentSkillsUrl: composed?.linkedSkillsUrls || [],
                    linkedParentAssistantsUrl: composed?.linkedAssistantUrls || [],
                    linkedParentArtifactsUrl: composed?.linkedArtifactsUrls || [],
                },
                { type: 'task', id: createdTask.id }
            )
        )
    }

    const done = () => {
        if (onSuccess) onSuccess(trySetLinkedObjects)
    }

    const enterKeyAction = event => {
        const { isQuillTagEditorOpen, openModals } = store.getState()
        if (!isQuillTagEditorOpen && !openModals[MENTION_MODAL_ID]) {
            if (!mentionsModalActive && !isAssigneeVisible) {
                done()
                if (event) event.preventDefault()
            }
        }
    }

    const onKeyDown = event => {
        const { key } = event
        if (key !== 'Enter') return
        // Holding Return down repeats the keydown event, and an IME commit
        // reports its own Enter. Neither is a second intended submission.
        if (event.repeat || event.isComposing || event.keyCode === 229) return
        enterKeyAction(event)
    }

    useEffect(() => {
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('keydown', onKeyDown)
        }
    })

    return (
        <View style={[localStyles.container, inline && { flexDirection: 'row', alignItems: 'center' }]}>
            <View style={inline && { flex: 1, minWidth: 0 }}>
                <InputArea
                    compact={compact}
                    projectId={projectId}
                    task={task}
                    mentions={mentions}
                    setMentions={setMentions}
                    onChangeInputText={onChangeInputText}
                    enterKeyAction={enterKeyAction}
                    setMentionsModalActive={setMentionsModalActive}
                    pushToTalkHandoff={pushToTalkHandoff}
                    claimDictationBackgroundSubmit={
                        claimDictatedTaskInBackground ? claimDictationBackgroundSubmit : undefined
                    }
                />
                <DraftAttachmentStatus
                    uploadingDraft={uploadingDraft}
                    uploadFailed={draftUploadFailed}
                    description={task.description}
                />
            </View>
            <ButtonsArea
                compact={compact}
                inline={inline}
                projectId={projectId}
                task={task}
                showDueDate={showDueDate}
                showPrivacy={showPrivacy}
                showRecurring={showRecurring}
                showParentGoal={showParentGoal}
                showMoreOptions={showMoreOptions}
                done={done}
                uploadingDraft={uploadingDraft}
            />
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        borderWidth: 1,
        borderColor: themed.PopupFieldBorder,
        backgroundColor: themed.PopupFieldFill,
        borderRadius: 4,
    },
})
