// The AT-3244 task leaf with the workflow moves recorded instead of written.
export * from '../at3244/tasksFirestoreLeaf'

const record = async (projectId, task, stepId) => {
    window.__moved = [...(window.__moved || []), stepId]
}
export const moveTasksFromOpen = record
export const moveTasksFromMiddleOfWorkflow = record
export const moveTasksFromDone = record
