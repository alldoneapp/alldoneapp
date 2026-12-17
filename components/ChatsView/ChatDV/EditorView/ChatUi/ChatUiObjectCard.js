import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import { colors } from '../../../../styles/global'
import Icon from '../../../../Icon'
import { translate } from '../../../../../i18n/TranslationService'
import { OBJECT_CARD_TYPES } from './chatUiModel'
import ChatUiArtifactCard from './ChatUiArtifactCard'
import { taskCardStateOf, taskWorkflowStatusText } from './chatUiTaskWorkflow'

// Lazy for the same reason as chatUiReply.js: tests that render a message need no Firebase client.
const tasksBackend = () => require('../../../../../utils/backends/Tasks/tasksFirestore')
const goalsBackend = () => require('../../../../../utils/backends/Goals/goalsFirestore')
const firestoreBackend = () => require('../../../../../utils/backends/firestore')
const contactsBackend = () => require('../../../../../utils/backends/Contacts/contactsFirestore')
const openInApp = path => {
    const URLTrigger = require('../../../../../URLSystem/URLTrigger').default
    const NavigationService = require('../../../../../utils/NavigationService').default
    URLTrigger.processUrl(NavigationService, path)
}
const dvLink = (projectId, objectId, collection) =>
    require('../../../../../utils/LinkingHelper').getDvMainTabLink(projectId, objectId, collection)

let watcherSequence = 0

// Reads the object with the VIEWER's own access, never with what the model wrote: a reader who may
// not see the task gets "Not available", whatever the card says. Tasks and goals stay live.
function useObject(objectType, projectId, objectId) {
    const [state, setState] = useState({ status: 'loading', object: null })
    useEffect(() => {
        if (!OBJECT_CARD_TYPES[objectType] || !projectId || !objectId) {
            setState({ status: 'missing', object: null })
            return undefined
        }
        let active = true
        const done = object => active && setState({ status: object ? 'ready' : 'missing', object })
        const failed = () => active && setState({ status: 'missing', object: null })
        if (objectType === 'task' || objectType === 'goal') {
            const watcherKey = `chatUiObject_${objectType}_${objectId}_${++watcherSequence}`
            try {
                if (objectType === 'task') tasksBackend().watchTask(projectId, objectId, watcherKey, done, failed)
                else goalsBackend().watchGoal(projectId, objectId, watcherKey, done)
            } catch (_) {
                failed()
            }
            return () => {
                active = false
                try {
                    firestoreBackend().unwatch(watcherKey)
                } catch (_) {}
            }
        }
        const read =
            objectType === 'note'
                ? firestoreBackend().getNote(projectId, objectId)
                : contactsBackend().getContactData(projectId, objectId)
        Promise.resolve(read).then(done, failed)
        return () => {
            active = false
        }
    }, [objectType, projectId, objectId])
    return state
}

const titleOf = (objectType, object) => {
    if (!object) return ''
    if (objectType === 'task' || objectType === 'goal') return object.extendedName || object.name || ''
    if (objectType === 'note') return object.extendedTitle || object.title || ''
    return object.displayName || object.name || ''
}

function ChatUiStoredObjectCard({ objectType, projectId, objectId }) {
    const { status, object } = useObject(objectType, projectId, objectId)
    const type = OBJECT_CARD_TYPES[objectType]
    if (!type) return null

    if (status !== 'ready') {
        return (
            <View style={[styles.row, styles.muted]} testID="chat-ui-object-unavailable">
                <Icon name={type.icon} size={16} color={colors.Text03} />
                <Text style={styles.mutedText}>
                    {status === 'loading' ? translate('Loading') : translate('chat_ui_not_available')}
                </Text>
            </View>
        )
    }

    const done = objectType === 'task' && !!object.done
    // AT-3241: a task card says where the task stands in its workflow, live (the watcher above), also
    // on answers written long before the task moved.
    const workflowStatus =
        objectType === 'task' && !done
            ? taskWorkflowStatusText(taskCardStateOf(projectId, object), currentUserId())
            : ''
    return (
        <TouchableOpacity
            style={styles.row}
            onPress={() => openInApp(dvLink(projectId, objectId, type.collection))}
            accessibilityRole="link"
            accessibilityLabel={
                workflowStatus ? `${titleOf(objectType, object)}. ${workflowStatus}` : titleOf(objectType, object)
            }
            testID="chat-ui-object-card"
        >
            <Icon name={done ? 'check-circle' : type.icon} size={16} color={done ? colors.Text03 : colors.Primary100} />
            <View style={styles.body}>
                <Text style={[styles.title, done && styles.doneTitle]} numberOfLines={2}>
                    {titleOf(objectType, object)}
                </Text>
                {!!workflowStatus && (
                    <Text style={styles.status} numberOfLines={2} testID="chat-ui-task-workflow-status">
                        {workflowStatus}
                    </Text>
                )}
            </View>
            <Text style={styles.open}>{translate('chat_ui_open_object')}</Text>
        </TouchableOpacity>
    )
}

const currentUserId = () => {
    try {
        return require('../../../../../redux/store').default.getState().loggedUser?.uid || ''
    } catch (_) {
        return ''
    }
}

// An artifact is a preview, not a row (AT-3209): ChatUiArtifactCard, pinned to `versionId`.
export default function ChatUiObjectCard({ objectType, projectId, objectId, versionId, cardCreatedAt }) {
    if (objectType === 'artifact') {
        return (
            <ChatUiArtifactCard
                projectId={projectId}
                artifactId={objectId}
                versionId={versionId}
                cardCreatedAt={cardCreatedAt}
            />
        )
    }
    return <ChatUiStoredObjectCard objectType={objectType} projectId={projectId} objectId={objectId} />
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.Surface,
    },
    muted: {
        opacity: 0.7,
    },
    mutedText: {
        marginLeft: 8,
        color: colors.Text03,
        fontSize: 13,
    },
    // Grows from zero (index.html resets flex-basis to auto, see CLAUDE.md), so a long title wraps
    // instead of pushing "Open" out of the row.
    body: {
        width: 0,
        flexGrow: 1,
        marginLeft: 8,
    },
    title: {
        color: colors.Text01,
        fontSize: 14,
    },
    status: {
        marginTop: 2,
        color: colors.Text03,
        fontSize: 12,
    },
    doneTitle: {
        color: colors.Text03,
        textDecorationLine: 'line-through',
    },
    open: {
        marginLeft: 8,
        color: colors.Primary100,
        fontSize: 13,
    },
})
