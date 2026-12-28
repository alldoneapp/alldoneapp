// The real chats backend, except the parent object read (Firestore is unreachable in the harness).
import { ARTIFACTS } from './artifacts'

export * from '../../utils/backends/Chats/chatsComments.js'
export const getParentObjectData = async (projectId, objectId) => ({
    object: ARTIFACTS[objectId],
    isPublicFor: [0],
    assistantId: 'a1',
    parentObjectCreatorId: 'demo',
    title: ARTIFACTS[objectId]?.title,
})
