// The real chats backend, except the parent object read: Firestore is unreachable in the harness,
// so the popup reads the synthetic task instead of "this task is no longer available".
import { getHarnessTask, HARNESS_TASK_ID } from './taskLeaf'

export * from '../../utils/backends/Chats/chatsComments.js'

export const getParentObjectData = async (projectId, objectId, objectType) => {
    if (objectType !== 'tasks' || objectId !== HARNESS_TASK_ID) return null
    const task = getHarnessTask()
    return {
        object: task,
        isPublicFor: task.isPublicFor,
        assistantId: task.assistantId,
        parentObjectCreatorId: task.creatorId,
        title: task.extendedName,
    }
}
