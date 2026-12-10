// The real chats backend, except the chat object listener, which answers with the synthetic topic.
import { getHarnessTopic, HARNESS_TOPIC_ID } from './topicLeaf'

export * from '../../utils/backends/Chats/chatsFirestore.js'

export const watchChat = (projectId, chatId, watcherKey, callback) => {
    setTimeout(() => callback(chatId === HARNESS_TOPIC_ID ? getHarnessTopic() : undefined, { fromCache: false }))
}
