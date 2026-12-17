// The real chats backend, except the parent object read (the synthetic AT-3244 task), the write and
// the read-clear: marking the chat read empties its unread state in the store after a short round
// trip, as the Firestore listener does. The store comes through `window` (set by the entry): importing
// it here would close an import cycle, since the store imports this module.
import { appendToThread } from './thread'
import { getParentObjectData as getTask } from '../at3244/chatsCommentsLeaf'

export * from '../../utils/backends/Chats/chatsComments.js'
// Named on purpose: the store's chat-notification reducer calls it, and `export *` from the real
// module, still half-initialised inside the store's import cycle, would leave it undefined.
export {
    ASSISTANT_LAST_COMMENT_ALL_PROJECTS_KEY,
    getProjectChatLastNotification,
} from '../../utils/backends/Chats/chatNotificationPriority'

export const getParentObjectData = (projectId, objectId, type) => getTask(projectId, objectId, type)

export const markChatMessagesAsRead = async projectId => {
    window.__readClears = (window.__readClears || 0) + 1
    setTimeout(
        () =>
            window.__harnessStore.dispatch({
                type: 'Set chat notifications in projects',
                projectId,
                notifications: [],
            }),
        300
    )
}

export const getChatCommentsWithLinkedEmails = async () => []

export const createObjectMessage = async (projectId, objectId, comment) => {
    appendToThread({ creatorId: 'user-1', commentText: comment })
}
