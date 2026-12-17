// The real tasks backend, except the task listener: the chat's own task and the tasks the generated
// cards show come from synthetic data (nothing reaches Firestore).
import { mapTaskData } from '../../utils/backends/firestore'

export * from '../../utils/backends/Tasks/tasksFirestore.js'

const base = { userId: 'user-1', userIds: ['user-1'], creatorId: 'user-1', isPublicFor: [0, 'user-1'] }
const RAW = {
    'task-1': {
        ...base,
        name: 'Generative Task-Karten in allen Chats öffnen',
        assistantId: 'cto',
        isAssistantEnabled: true,
        humanReadableId: 'AT-1',
        commentsData: { amount: 2, lastComment: 'Offene Aufgaben für den Release' },
    },
    'task-a': { ...base, name: 'Release-Notizen schreiben', humanReadableId: 'AT-2' },
    'task-b': { ...base, name: 'Design-Review vorbereiten', humanReadableId: 'AT-3' },
    'task-c': { ...base, name: 'Beta-Einladungen verschicken', humanReadableId: 'AT-4', done: true },
}

export const HARNESS_TASK_ID = 'task-1'
export const getHarnessTask = (taskId = HARNESS_TASK_ID) =>
    RAW[taskId]
        ? mapTaskData(taskId, { extendedName: RAW[taskId].name, created: Date.now() - 3600000, ...RAW[taskId] })
        : null

export async function watchTask(projectId, taskId, watcherKey, callback) {
    setTimeout(() => callback(getHarnessTask(taskId)))
}
