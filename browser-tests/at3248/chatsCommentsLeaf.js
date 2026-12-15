// The real chats backend, except the parent object read (the synthetic AT-3244 task) and the write:
// a sent comment lands in the in-page thread and, as the assistant is on, an answer follows.
import { appendToThread, getThread } from './thread'

import { getParentObjectData as getTask } from '../at3244/chatsCommentsLeaf'

export * from '../../utils/backends/Chats/chatsComments.js'

export const getParentObjectData = async (projectId, objectId, type) => {
    if (type !== 'topics') return getTask(projectId, objectId, type)
    const object = {
        id: objectId,
        title:
            new URLSearchParams(window.location.search).get('topic') === 'discussion'
                ? 'Projektplanung für Dezember und nächste Schritte für das gesamte Team'
                : 'Tägliche Zusammenfassung',
        type: 'topics',
        members: ['user-1', 'cto'],
        stickyData: { days: 0 },
        lastEditionDate: Date.now(),
        assistantId: 'cto',
        commentsData: { lastCommentOwnerId: 'cto', lastComment: 'Vorschautext zum Ausblenden' },
    }
    return { object, title: object.title, assistantId: object.assistantId }
}

export const markChatMessagesAsRead = async () => {}

// The bulk action must include mail older than the five messages rendered in the popup.
export const getChatCommentsWithLinkedEmails = async () => [
    { id: 'older', gmailData: { messageId: 'older-email', connectionId: 'test-mail' } },
    ...getThread(),
]

export const createObjectMessage = async (projectId, objectId, comment, objectType, type, x, y, z, assistant) => {
    window.__sent = [...(window.__sent || []), comment]
    appendToThread({ creatorId: 'user-1', commentText: comment })
    if (assistant) {
        setTimeout(() => {
            appendToThread({
                creatorId: 'cto',
                fromAssistant: true,
                commentText:
                    'Antwort des Assistenten (neueste Nachricht): Erledigt. Der Kommentar steht jetzt direkt über dem Eingabefeld.',
            })
        }, 6000)
    }
}
