import moment from 'moment'

// A display overlay only: Firestore and its undo record remain server-owned.
// Entries are scoped to one actor/project and only to tasks already loaded at selection time.
const entries = new Map()
const listeners = new Set()
export const PROJECT_POSTPONE_ECHO_TIMEOUT_MS = 15000
export const projectPostponeKey = (projectId, userId) => JSON.stringify([projectId, userId])
const notify = () => listeners.forEach(listener => listener())
export const subscribeProjectPostpone = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
export const getProjectPostpone = (projectId, userId) => entries.get(projectPostponeKey(projectId, userId))

export const isProjectPostponeEligible = (task, userId, endOfToday) =>
    task.currentReviewerId === userId &&
    task.inDone === false &&
    task.done !== true &&
    Number.isFinite(task.dueDate) &&
    task.dueDate <= endOfToday

const unchanged = (task, before) =>
    task &&
    ['dueDate', 'sortIndex', 'timesPostponed', 'currentReviewerId', 'inDone', 'done'].every(
        field => task[field] === before[field]
    )

// The project's loaded open tasks and subtasks: the rows a project postpone can preview.
export const loadedProjectTasks = (state, projectId) =>
    Object.values({
        ...state?.openTasksMap?.[projectId],
        ...state?.openSubtasksMap?.[projectId],
    })

// The preview a project postpone would show, without registering it. AT-3188 uses this before the
// write starts, to decide whether the whole All Projects card leaves like a postponed goal section.
export const buildProjectPostponePreview = ({ userId, date, mode, tasks, now = Date.now() }) => {
    const endOfToday = moment(now).endOf('day').valueOf()
    const eligible = tasks.filter(task => isProjectPostponeEligible(task, userId, endOfToday))
    const previews = {}
    // The cloud enforces the authoritative 450-task limit, including unloaded tasks.
    if (eligible.length <= 450) {
        eligible.forEach(task => {
            previews[task.id] = { before: { ...task }, date: mode === 'auto' ? null : date }
        })
    }
    return { endOfToday, previews }
}

export const beginProjectPostpone = ({ projectId, userId, requestId, date, mode, tasks, now = Date.now() }) => {
    const { endOfToday, previews } = buildProjectPostponePreview({ userId, date, mode, tasks, now })
    entries.set(projectPostponeKey(projectId, userId), { requestId, endOfToday, previews, saving: true })
    notify()
}

export const finishProjectPostpone = (projectId, userId, requestId) => {
    const entry = getProjectPostpone(projectId, userId)
    if (!entry || entry.requestId !== requestId) return
    entries.set(projectPostponeKey(projectId, userId), { ...entry, saving: false })
    notify()
}

export const clearProjectPostpone = (projectId, userId, requestId) => {
    const key = projectPostponeKey(projectId, userId)
    if (entries.get(key)?.requestId !== requestId) return
    entries.delete(key)
    notify()
}

export const clearProjectPostponeForUndo = actionId => {
    for (const [key, entry] of entries) {
        if (entry.requestId === actionId) entries.delete(key)
    }
    notify()
}

// Retire each overlay once live data changes, even if the callable is still pending. In
// particular, undo's return to the original date must never reactivate an old overlay.
export const reconcileProjectPostpone = (projectId, userId, requestId, tasksById) => {
    const entry = getProjectPostpone(projectId, userId)
    if (!entry || entry.requestId !== requestId) return
    const previews = { ...entry.previews }
    Object.entries(previews).forEach(([id, preview]) => {
        if (!unchanged(tasksById[id], preview.before)) delete previews[id]
    })
    if (Object.keys(previews).length === Object.keys(entry.previews).length) return
    entries.set(projectPostponeKey(projectId, userId), { ...entry, previews })
    notify()
}

export const projectTaskPreview = (task, entry) => {
    const preview = entry?.previews[task.id]
    if (!preview || !unchanged(task, preview.before)) return { task, hidden: false }
    // Auto always leaves today; its exact per-task ladder is intentionally computed by the cloud.
    if (preview.date === null || preview.date > entry.endOfToday) return { task, hidden: true }
    return { task: { ...task, dueDate: preview.date }, hidden: false }
}

// A row the preview hides, unless one of its subtasks stays (a mixed family keeps its parent mounted).
export const isHiddenByProjectPostpone = (task, entry, subtasks = []) =>
    projectTaskPreview(task, entry).hidden && !subtasks.some(child => !projectTaskPreview(child, entry).hidden)

// AT-3188: a goal section whose every row the preview hides leaves with them, as it does after a
// goal postpone, instead of keeping an empty goal header until the cloud write lands.
export const allTasksHiddenByProjectPostpone = (taskList, entry, subtaskByTask = {}) =>
    !!entry &&
    Array.isArray(taskList) &&
    taskList.length > 0 &&
    taskList.every(task => isHiddenByProjectPostpone(task, entry, subtaskByTask[task.id]))
