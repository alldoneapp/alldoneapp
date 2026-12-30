import { sortTasksByPriority } from '../../../utils/TaskPriority'

/**
 * AT-3440: a task tapped in the iOS widget or in the task pill's preview opens All projects at its row
 * (`showFocusTask` in AnnaShell), without becoming the focus task. So nothing lifts it to the top of the
 * list, and it can be behind "show more". The day's sections therefore render as far as that task, in
 * their usual order. `taskShownInList` in the store lasts until another task is tapped or All projects
 * is left.
 */
export const selectShownTaskId = (state, projectId) =>
    state.taskShownInList?.projectId === projectId ? state.taskShownInList.taskId : null

/**
 * How many rows the main list must render to include the task, 0 when it is not in it. `sections`:
 * `[[goalId, tasks | goal]]` in render order; a goal without tasks takes one row. Inside a section the
 * order is TasksList's.
 */
export const countRowsUpToTask = (sections, taskId, focusTaskId = null) => {
    let rows = 0
    for (const [, content] of sections) {
        if (!Array.isArray(content)) {
            rows += 1
            continue
        }
        const index = sortTasksByPriority(content, focusTaskId).findIndex(task => task.id === taskId)
        if (index >= 0) return rows + index + 1
        rows += content.length
    }
    return 0
}
