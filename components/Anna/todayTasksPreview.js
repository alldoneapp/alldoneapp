import {
    CALENDAR_TASK_INDEX,
    getTaskTypeIndex,
    MENTION_TASK_INDEX,
    SUGGESTED_TASK_INDEX,
    WORKFLOW_TASK_INDEX,
} from '../../utils/backends/openTasks'
import { compareTasksByCalendarPlacement } from '../../utils/CalendarTaskOrder'
import { sortTasksByPriority } from '../../utils/TaskPriority'
import {
    createTodayTasksPreview,
    SECTION_CALENDAR,
    SECTION_MAIN,
    SECTION_MENTION,
    SECTION_SUGGESTED,
    SECTION_WORKFLOW,
} from '../../functions/shared/todayTasks/todayTasksPreview'

// The grouping, the order and the window are shared with the server: the iOS widget shows the same list.
export {
    PREVIEW_TASKS,
    SECTION_CALENDAR,
    SECTION_MAIN,
    SECTION_MENTION,
    SECTION_SUGGESTED,
    SECTION_WORKFLOW,
    slicePreview,
} from '../../functions/shared/todayTasks/todayTasksPreview'

const SECTION_BY_TYPE = {
    [MENTION_TASK_INDEX]: SECTION_MENTION,
    [SUGGESTED_TASK_INDEX]: SECTION_SUGGESTED,
    [WORKFLOW_TASK_INDEX]: SECTION_WORKFLOW,
    [CALENDAR_TASK_INDEX]: SECTION_CALENDAR,
}

export const { buildProjectSections, pickPreviewProjects } = createTodayTasksPreview({
    sectionOf: task =>
        SECTION_BY_TYPE[getTaskTypeIndex({ ...task, userIds: task.userIds || [] }, false, false)] || SECTION_MAIN,
    sortTasksByPriority,
    compareTasksByCalendarPlacement,
})
