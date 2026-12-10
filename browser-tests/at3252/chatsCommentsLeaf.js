// The real chats backend, except the parent object read: Firestore is unreachable in the harness,
// so the popup reads the synthetic briefing topic instead of "this chat is no longer available".
import { getHarnessTopic, HARNESS_TOPIC_ID } from './topicLeaf'

export * from '../../utils/backends/Chats/chatsComments.js'

export const getParentObjectData = async (projectId, objectId, objectType) => {
    if (objectType !== 'topics' || objectId !== HARNESS_TOPIC_ID) return null
    const topic = getHarnessTopic()
    return {
        object: topic,
        isPublicFor: topic.isPublicFor,
        assistantId: topic.assistantId,
        parentObjectCreatorId: topic.creatorId,
        title: topic.title,
    }
}
