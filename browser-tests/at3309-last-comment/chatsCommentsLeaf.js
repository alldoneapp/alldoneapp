// The real chats backend, except its Firestore edges: the comment listener (the in-page thread),
// the parent task read (the synthetic AT-3244 task), the write and the read-clear. Marking the chat
// read empties its unread state in the store after `?readMs` (default 300ms), as the activity
// summary listener does. The store comes through `window` (set by the entry): importing it here
// would close an import cycle, since the store imports this module.
import { appendToThread, listenComments } from './thread'
import { getParentObjectData as getTask } from '../at3244/chatsCommentsLeaf'
import { globalWatcherUnsub } from '../../utils/backends/firestore'

export * from '../../utils/backends/Chats/chatsComments.js'
// Named on purpose: the store's chat-notification reducer calls it, and `export *` from the real
// module, still half-initialised inside the store's import cycle, would leave it undefined.
export {
    ASSISTANT_LAST_COMMENT_ALL_PROJECTS_KEY,
    getProjectChatLastNotification,
} from '../../utils/backends/Chats/chatNotificationPriority'

const params = new URLSearchParams(window.location.search)
const READ_MS = params.has('readMs') ? Number(params.get('readMs')) : 300

export const watchComments = (projectId, chatType, chatId, watcherKey, amountCommentsToGet, callback) => {
    if (projectId !== 'proj-1' || chatId !== 'task-1') {
        globalWatcherUnsub[watcherKey] = () => {}
        setTimeout(() => callback([], { fromCache: false }))
        return
    }
    globalWatcherUnsub[watcherKey] = listenComments(amountCommentsToGet, callback)
}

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
        READ_MS
    )
}

export const getChatCommentsWithLinkedEmails = async () => []

export const createObjectMessage = async (projectId, objectId, comment) => {
    appendToThread({ creatorId: 'user-1', commentText: comment })
}
