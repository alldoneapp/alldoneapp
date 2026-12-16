import { cloneDeep } from 'lodash'

import store from '../../../redux/store'
import {
    ACTIVE_GOALS_INDEX,
    AMOUNT_TASKS_INDEX,
    CALENDAR_TASK_INDEX,
    DATE_TASK_INDEX,
    EMPTY_SECTION_INDEX,
    ESTIMATION_TASKS_INDEX,
    MAIN_TASK_INDEX,
    MENTION_TASK_INDEX,
    OBSERVED_TASKS_INDEX,
    STREAM_AND_USER_TASKS_INDEX,
    SUGGESTED_TASK_INDEX,
    TODAY_DATE,
    WORKFLOW_TASK_INDEX,
    isMessageTask,
} from '../../../utils/backends/openTasks'
import { ESTIMATION_0_MIN, getEstimationRealValue } from '../../../utils/EstimationHelper'
import { normalizeTaskPriority, TASK_PRIORITY_NONE } from '../../../utils/TaskPriority'
import { getVmSessionDocId } from '../../../utils/backends/Assistants/vmSessionStatusHelper'
import { checkIfSelectedProject } from '../../SettingsView/ProjectsSettings/ProjectHelper'

// Resolved at call time, NOT at module scope: openTasks.js imports this module
// (for filterOpTasks), so during the circular module init these constants are
// still undefined — capturing them eagerly would freeze [undefined, ...] and
// silently break the filter and the counts.
// AT-2377: the Calendar section is grouped by goal exactly like the main list, so it belongs here.
// This drives the priority/VM filters AND the per-day amount + estimation in the date header, so
// leaving it out would make the header disagree with what the day actually renders.
const getTasksByGoalIndexes = () => [MAIN_TASK_INDEX, MENTION_TASK_INDEX, CALENDAR_TASK_INDEX]
const getTasksByUserIndexes = () => [
    SUGGESTED_TASK_INDEX,
    WORKFLOW_TASK_INDEX,
    OBSERVED_TASKS_INDEX,
    STREAM_AND_USER_TASKS_INDEX,
]

const taskMatchesPriorityFilters = (task, selectedPriorities) =>
    selectedPriorities.includes(normalizeTaskPriority(task.priority))

const getTaskVmSessionKey = (task, projectId) => {
    const taskProjectId = projectId || task.projectId
    return taskProjectId && task.id ? getVmSessionDocId(taskProjectId, task.id) : null
}

const taskMatchesVmStateFilters = (task, selectedVmStates, vmStatesByTask, projectId) =>
    selectedVmStates.includes(vmStatesByTask[getTaskVmSessionKey(task, projectId)])

// A parent counts as matching when one of its subtasks matches, mirroring how
// the hashtag filter matches parents by subtask names — the subtask can only be
// shown through its parent row.
const taskOrSubtasksMatchPriorityFilters = (task, selectedPriorities, subtasksByParentId) => {
    if (taskMatchesPriorityFilters(task, selectedPriorities)) return true
    const subtasks = (subtasksByParentId && subtasksByParentId[task.id]) || []
    return subtasks.some(subtask => taskMatchesPriorityFilters(subtask, selectedPriorities))
}

const taskOrSubtasksMatchVmStateFilters = (task, selectedVmStates, vmStatesByTask, subtasksByParentId, projectId) => {
    if (taskMatchesVmStateFilters(task, selectedVmStates, vmStatesByTask, projectId)) return true
    const subtasks = (subtasksByParentId && subtasksByParentId[task.id]) || []
    return subtasks.some(subtask => taskMatchesVmStateFilters(subtask, selectedVmStates, vmStatesByTask, projectId))
}

const getTaskEstimationValue = (task, isObservedTask, currentUserId) => {
    if (isObservedTask) {
        return task.estimationsByObserverIds?.[currentUserId] || 0
    }
    const stepHistory = task.stepHistory || []
    const currentStepId = stepHistory[stepHistory.length - 1]
    return task.estimations?.[currentStepId] || 0
}

const filterTasksByGoals = (tasksByGoal, taskMatches, typeIndex) => {
    const finalTasks = []
    for (let goalIndex in tasksByGoal) {
        const tasks = tasksByGoal[goalIndex][1].filter(task => taskMatches(task, typeIndex))
        if (tasks.length > 0) finalTasks.push([tasksByGoal[goalIndex][0], tasks])
    }
    return finalTasks
}

const filterTasksByUsers = (tasksByUser, taskMatches, typeIndex) => {
    const finalTasks = []
    for (let userIndex in tasksByUser) {
        const tasks = filterTasksByGoals(tasksByUser[userIndex][1], taskMatches, typeIndex)
        if (tasks.length > 0) finalTasks.push([tasksByUser[userIndex][0], tasks])
    }
    return finalTasks
}

const sumSectionTasks = (section, callback) => {
    getTasksByGoalIndexes().forEach(typeIndex => {
        const tasksByGoal = section[typeIndex] || []
        tasksByGoal.forEach(goalEntry => {
            goalEntry[1].forEach(task => callback(task, false, typeIndex))
        })
    })
    getTasksByUserIndexes().forEach(typeIndex => {
        const tasksByUser = section[typeIndex] || []
        tasksByUser.forEach(userEntry => {
            userEntry[1].forEach(goalEntry => {
                goalEntry[1].forEach(task => callback(task, typeIndex === OBSERVED_TASKS_INDEX, typeIndex))
            })
        })
    })
}

// AT-3208: the task-type filters. A calendar task is one the open-tasks watcher sorted into the
// Calendar section (CALENDAR_TASK_INDEX), so filter and board agree.
// AT-3301: email tasks have no section of their own any more; they are ordinary rows of the main
// list (or Suggested / Mentions). The Messages chip therefore asks the task itself (`isMessageTask`:
// email origin, own task) instead of a bucket. Observed and workstream rows stay "regular", as they
// were when the Messages bucket existed. Resolved at call time for the same circular-import reason.
// A "regular" task is every listed row that is neither a calendar nor a message task, so the three
// types split every row of the day exactly once.
export const TASK_TYPE_FILTER_CALENDAR = 'calendar'
export const TASK_TYPE_FILTER_MESSAGES = 'messages'
export const TASK_TYPE_FILTER_REGULAR = 'regular'
export const TASK_TYPE_FILTER_KEYS = [TASK_TYPE_FILTER_CALENDAR, TASK_TYPE_FILTER_MESSAGES, TASK_TYPE_FILTER_REGULAR]
const getTaskTypeFilterKey = (typeIndex, task) => {
    if (typeIndex === CALENDAR_TASK_INDEX) return TASK_TYPE_FILTER_CALENDAR
    if (typeIndex === OBSERVED_TASKS_INDEX || typeIndex === STREAM_AND_USER_TASKS_INDEX) {
        return TASK_TYPE_FILTER_REGULAR
    }
    if (isMessageTask(task)) return TASK_TYPE_FILTER_MESSAGES
    return TASK_TYPE_FILTER_REGULAR
}

/**
 * Filters the open-tasks date sections down to the tasks matching the selected
 * priorities, recalculating the per-date amount and estimation so the date
 * headers stay accurate. Date sections left without tasks and without goal rows
 * are dropped, except the today section in the selected-project view (it hosts
 * the add-task / empty-inbox UI).
 */
const filterOpenTasksSections = (openTasks, taskMatches) => {
    const { currentUser, selectedProjectIndex } = store.getState()
    const currentUserId = currentUser.uid
    const inSelectedProject = checkIfSelectedProject(selectedProjectIndex)

    const filteredSections = []
    cloneDeep(openTasks).forEach(section => {
        getTasksByGoalIndexes().forEach(typeIndex => {
            section[typeIndex] = filterTasksByGoals(section[typeIndex] || [], taskMatches, typeIndex)
        })
        getTasksByUserIndexes().forEach(typeIndex => {
            section[typeIndex] = filterTasksByUsers(section[typeIndex] || [], taskMatches, typeIndex)
        })

        let amount = 0
        let estimation = ESTIMATION_0_MIN
        sumSectionTasks(section, (task, isObservedTask) => {
            amount++
            estimation += getEstimationRealValue(
                task.projectId,
                getTaskEstimationValue(task, isObservedTask, currentUserId)
            )
        })
        section[AMOUNT_TASKS_INDEX] = amount
        section[ESTIMATION_TASKS_INDEX] = estimation

        const hasGoalRows =
            (section[EMPTY_SECTION_INDEX] || []).length > 0 || (section[ACTIVE_GOALS_INDEX] || []).length > 0
        const keepTodaySection = inSelectedProject && section[DATE_TASK_INDEX] === TODAY_DATE
        if (amount > 0 || hasGoalRows || keepTodaySection) filteredSections.push(section)
    })

    return filteredSections
}

export const filterOpenTasksSectionsByPriority = (openTasks, selectedPriorities, subtasksByParentId) => {
    if (!selectedPriorities || selectedPriorities.length === 0) return openTasks
    return filterOpenTasksSections(openTasks, task =>
        taskOrSubtasksMatchPriorityFilters(task, selectedPriorities, subtasksByParentId)
    )
}

/**
 * AT-3208: keeps only the tasks of the selected types (calendar, messages, regular), like a priority
 * chip keeps only its priority. Several selected types combine with OR; combined with the priority/VM filters (applied one after
 * the other in `filterOpTasks`) the groups combine with AND. Subtasks are not matched separately:
 * a subtask is only reachable through its parent row, which is in exactly one section.
 */
export const filterOpenTasksSectionsByType = (openTasks, selectedTypes) => {
    if (!selectedTypes || selectedTypes.length === 0) return openTasks
    return filterOpenTasksSections(openTasks, (task, typeIndex) =>
        selectedTypes.includes(getTaskTypeFilterKey(typeIndex, task))
    )
}

export const filterOpenTasksSectionsByVmState = (
    openTasks,
    selectedVmStates,
    vmStatesByTask,
    subtasksByParentId,
    projectId
) => {
    if (!selectedVmStates || selectedVmStates.length === 0) return openTasks
    return filterOpenTasksSections(openTasks, task =>
        taskOrSubtasksMatchVmStateFilters(task, selectedVmStates, vmStatesByTask, subtasksByParentId, projectId)
    )
}

/**
 * Counts the tasks per priority across a list of project instances, each a
 * `{ sections, subtasksByParentId }` pair. Subtasks of listed parents count by
 * their own priority, since a prioritized subtask is reachable through the
 * filter (it shows its parent row). `prioritized` is the number of tasks with
 * a real priority — the filter line only shows itself when it is above zero.
 */
export const collectTaskPriorityCounts = instances => {
    const counts = {}
    let total = 0
    const countTask = task => {
        const priority = normalizeTaskPriority(task.priority)
        counts[priority] = (counts[priority] || 0) + 1
        total++
    }
    instances.forEach(instance => {
        if (!instance) return
        const { sections, subtasksByParentId } = instance
        ;(sections || []).forEach(section => {
            sumSectionTasks(section, task => {
                countTask(task)
                const subtasks = (subtasksByParentId && subtasksByParentId[task.id]) || []
                subtasks.forEach(countTask)
            })
        })
    })
    const prioritized = total - (counts[TASK_PRIORITY_NONE] || 0)
    return { counts, total, prioritized }
}

/**
 * AT-3208: counts the calendar, message and regular task rows across a list of project instances.
 * Fed with the UNFILTERED sections (openTasksStore), like the priority counts, so a type chip stays
 * visible while its type is filtered — or filtered out by another chip — and can always be switched
 * back. `available` is the number of calendar + message rows only: the type chips show while it is
 * above zero. Regular rows alone do not make the group appear — on a day without calendar or message
 * tasks a "Regular tasks" chip would select every row, so the line stays as it was (decided with the
 * product owner for the AT-3208 follow-up).
 */
export const collectTaskTypeCounts = instances => {
    const counts = {}
    let available = 0
    instances.forEach(instance => {
        if (!instance) return
        ;(instance.sections || []).forEach(section => {
            sumSectionTasks(section, (task, isObservedTask, typeIndex) => {
                const typeKey = getTaskTypeFilterKey(typeIndex, task)
                counts[typeKey] = (counts[typeKey] || 0) + 1
                if (typeKey !== TASK_TYPE_FILTER_REGULAR) available++
            })
        })
    })
    return { counts, available }
}

export const collectTaskVmStateCounts = (instances, vmStatesByTask) => {
    const counts = {}
    let total = 0
    let available = 0
    const countTask = (task, projectId) => {
        const vmState = vmStatesByTask[getTaskVmSessionKey(task, projectId)]
        if (vmState) {
            counts[vmState] = (counts[vmState] || 0) + 1
            available++
        }
        total++
    }
    instances.forEach(instance => {
        if (!instance) return
        const { projectId, sections, subtasksByParentId } = instance
        ;(sections || []).forEach(section => {
            sumSectionTasks(section, task => {
                countTask(task, projectId)
                const subtasks = (subtasksByParentId && subtasksByParentId[task.id]) || []
                subtasks.forEach(subtask => countTask(subtask, projectId))
            })
        })
    })
    return { counts, total, available }
}

export const collectTaskVmSessionRefs = instances => {
    const refsByKey = {}
    const collectTask = (task, projectId) => {
        // Only a task whose thread hosted a VM job can have a session (AT-2907). Watching every
        // open task cost about a hundred listeners per tab for a few dozen sessions in total.
        if (task.hasVmSession !== true) return
        const taskProjectId = projectId || task.projectId
        if (!taskProjectId || !task.id) return
        const key = getVmSessionDocId(taskProjectId, task.id)
        refsByKey[key] = { key, projectId: taskProjectId, taskId: task.id }
    }
    instances.forEach(instance => {
        if (!instance) return
        const { projectId, sections, subtasksByParentId } = instance
        ;(sections || []).forEach(section => {
            sumSectionTasks(section, task => {
                collectTask(task, projectId)
                const subtasks = (subtasksByParentId && subtasksByParentId[task.id]) || []
                subtasks.forEach(subtask => collectTask(subtask, projectId))
            })
        })
    })
    return Object.values(refsByKey)
}
