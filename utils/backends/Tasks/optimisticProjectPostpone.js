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

const BACKLOG_DATE = Number.MAX_SAFE_INTEGER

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

const reminderOf = (goal, userId) => goal?.assigneesReminderDate?.[userId]

// AT-3188 follow-up: a goal on the actor's Today list because of the actor's OWN reminder. The cloud
// (`isGoalOnActorsToday` in projectPostponeService.js) moves exactly these reminders; the board's goal
// watcher has already applied the owner, visibility and completion gates to the goals loaded here.
export const isProjectPostponeGoalEligible = (goal, userId, endOfToday) => {
    const reminder = reminderOf(goal, userId)
    return (
        Array.isArray(goal?.assigneesIds) &&
        goal.assigneesIds.includes(userId) &&
        Number.isFinite(reminder) &&
        reminder !== BACKLOG_DATE &&
        reminder <= endOfToday
    )
}

// The goals the project's own board holds as Today goals (its unfiltered open-tasks store). A project
// postpone is only offered while the board shows the logged-in user, so its instance key is fixed.
// Callers pass `ACTIVE_GOALS_INDEX`: importing openTasks.js here would pull the board's Firestore
// graph into the light undo module that also imports this file.
export const loadedProjectGoals = (state, projectId, userId, activeGoalsIndex) => {
    const byId = {}
    ;(state?.openTasksStore?.[projectId + userId] || []).forEach(day => {
        ;(day?.[activeGoalsIndex] || []).forEach(goal => {
            if (goal?.id) byId[goal.id] = goal
        })
    })
    return Object.values(byId)
}

// The preview a project postpone would show, without registering it. AT-3188 uses this before the
// write starts, to decide whether the whole All Projects card leaves like a postponed goal section.
export const buildProjectPostponePreview = ({ userId, date, mode, tasks, goals = [], now = Date.now() }) => {
    const endOfToday = moment(now).endOf('day').valueOf()
    const eligible = tasks.filter(task => isProjectPostponeEligible(task, userId, endOfToday))
    const eligibleGoals = goals.filter(goal => isProjectPostponeGoalEligible(goal, userId, endOfToday))
    const previews = {}
    const goalPreviews = {}
    // Auto always leaves today; each goal's exact ladder step is computed by the cloud.
    const target = mode === 'auto' ? null : date
    // The cloud enforces the authoritative 450-object limit (tasks and goals), including unloaded ones.
    if (eligible.length + eligibleGoals.length <= 450) {
        eligible.forEach(task => {
            previews[task.id] = { before: { ...task }, date: target }
        })
        eligibleGoals.forEach(goal => {
            goalPreviews[goal.id] = { before: reminderOf(goal, userId), date: target }
        })
    }
    return { userId, endOfToday, previews, goalPreviews }
}

export const beginProjectPostpone = ({ projectId, userId, requestId, date, mode, tasks, goals, now = Date.now() }) => {
    const preview = buildProjectPostponePreview({ userId, date, mode, tasks, goals, now })
    entries.set(projectPostponeKey(projectId, userId), { requestId, ...preview, saving: true })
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
export const reconcileProjectPostpone = (projectId, userId, requestId, tasksById, goalsById) => {
    const entry = getProjectPostpone(projectId, userId)
    if (!entry || entry.requestId !== requestId) return
    const previews = { ...entry.previews }
    Object.entries(previews).forEach(([id, preview]) => {
        if (!unchanged(tasksById[id], preview.before)) delete previews[id]
    })
    // A goal preview retires once the board no longer holds the goal with the reminder it had: the
    // echo of the postpone (or any other edit, e.g. undo's return to the old date) is then live.
    const goalPreviews = { ...entry.goalPreviews }
    if (goalsById) {
        Object.entries(goalPreviews).forEach(([id, preview]) => {
            if (reminderOf(goalsById[id], userId) !== preview.before) delete goalPreviews[id]
        })
    }
    const size = object => Object.keys(object || {}).length
    if (size(previews) === size(entry.previews) && size(goalPreviews) === size(entry.goalPreviews)) return
    entries.set(projectPostponeKey(projectId, userId), { ...entry, previews, goalPreviews })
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

// AT-3188 follow-up: a Today goal the running project postpone moves out of Today. It disappears at
// once, like after a goal-row postpone, and does not come back as an empty goal once the tasks land.
// Any change to its reminder (the cloud echo, undo, another edit) ends the preview for that goal.
export const isGoalHiddenByProjectPostpone = (goal, entry) => {
    const preview = goal?.id ? entry?.goalPreviews?.[goal.id] : null
    if (!preview || reminderOf(goal, entry.userId) !== preview.before) return false
    return preview.date === null || preview.date > entry.endOfToday
}

// True when this goal stays on Today through the running preview on its own reminder: either it is
// not part of the postpone (out of scope), or its preview keeps it today (a same-day date).
export const goalStaysTodayThroughProjectPostpone = (goal, entry) => {
    if (!entry) return false
    const reminder = reminderOf(goal, entry.userId)
    const today = Number.isFinite(reminder) && reminder !== BACKLOG_DATE && reminder <= entry.endOfToday
    return today && !isGoalHiddenByProjectPostpone(goal, entry)
}
