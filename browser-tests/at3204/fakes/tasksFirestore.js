/**
 * AT-3204 harness fake: the real tasks backend, with the writes the checkbox makes replaced by
 * recorders (no Firestore, no network). Explicit exports win over the `export *` re-export.
 */
export * from '../../../utils/backends/Tasks/tasksFirestore'

const record = (name, args) => {
    window.__calls = window.__calls || []
    window.__calls.push({ name, args })
}

export const moveTasksFromOpen = async (projectId, task, stepToMoveId) => {
    record('moveTasksFromOpen', { projectId, taskId: task.id, stepToMoveId })
}
export const moveTasksFromDone = async (projectId, task, stepToMoveId) => {
    record('moveTasksFromDone', { projectId, taskId: task.id, stepToMoveId })
}
export const setTaskStatus = async (projectId, taskId, done) => {
    record('setTaskStatus', { projectId, taskId, done })
}
