/**
 * AT-3216 harness fake: the real tasks backend, with the writes the checkbox makes replaced by
 * recorders (no Firestore, no network). Explicit exports win over the `export *` re-export.
 */
export * from '../../../utils/backends/Tasks/tasksFirestore'

const record = (name, args) => {
    window.__calls = window.__calls || []
    window.__calls.push({ name, args })
}

// AT-3216: `window.__failCompletions = n` makes the next n completions fail.
export const moveTasksFromOpen = async (projectId, task, stepToMoveId) => {
    if (window.__failCompletions > 0) {
        window.__failCompletions -= 1
        record('moveTasksFromOpenFailed', { projectId, taskId: task.id, stepToMoveId })
        throw new Error('offline (harness)')
    }
    record('moveTasksFromOpen', { projectId, taskId: task.id, stepToMoveId })
}
export const moveTasksFromMiddleOfWorkflow = async (projectId, task, stepToMoveId) => {
    record('moveTasksFromMiddleOfWorkflow', { projectId, taskId: task.id, stepToMoveId })
}
export const moveTasksFromDone = async (projectId, task, stepToMoveId) => {
    record('moveTasksFromDone', { projectId, taskId: task.id, stepToMoveId })
}
export const setTaskStatus = async (projectId, taskId, done) => {
    record('setTaskStatus', { projectId, taskId, done })
}
