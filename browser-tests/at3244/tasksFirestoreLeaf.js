// The real tasks backend, except the task listener, which answers with the synthetic task.
import { getHarnessTask, HARNESS_TASK_ID } from './taskLeaf'

export * from '../../utils/backends/Tasks/tasksFirestore.js'

export async function watchTask(projectId, taskId, watcherKey, callback) {
    setTimeout(() => callback(taskId === HARNESS_TASK_ID ? getHarnessTask() : null))
}
