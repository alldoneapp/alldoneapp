// The real chats backend, except the parent object read (the synthetic AT-3244 task) and the write:
// a sent comment lands in the in-page thread and, as the assistant is on, an answer follows.
import { appendToThread } from './thread'

export * from '../../utils/backends/Chats/chatsComments.js'
export { getParentObjectData } from '../at3244/chatsCommentsLeaf'

export const markChatMessagesAsRead = async () => {}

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
