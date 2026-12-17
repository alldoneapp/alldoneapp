// The real chats backend, except the chat document listener: the synthetic task chat.
export * from '../../utils/backends/Chats/chatsFirestore.js'
import { globalWatcherUnsub } from '../../utils/backends/firestore'

export const CHAT = { id: 'task-1', title: 'Assistant-Taskkarten: Aktionen kompakter gestalten', assistantId: 'cto' }

export const watchChat = (projectId, chatId, watcherKey, callback) => {
    const timer = setTimeout(() =>
        callback(chatId === CHAT.id ? { ...CHAT, type: 'tasks' } : null, { fromCache: false })
    )
    globalWatcherUnsub[watcherKey] = () => clearTimeout(timer)
}
