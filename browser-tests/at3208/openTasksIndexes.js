// Copied from utils/backends/openTasks.js (the section layout of one date entry).
export const TODAY_DATE = '0'
export const DATE_TASK_INDEX = 0
export const AMOUNT_TASKS_INDEX = 1
export const ESTIMATION_TASKS_INDEX = 2
export const MAIN_TASK_INDEX = 3
export const MENTION_TASK_INDEX = 4
export const SUGGESTED_TASK_INDEX = 5
export const WORKFLOW_TASK_INDEX = 6
export const OBSERVED_TASKS_INDEX = 7
export const STREAM_AND_USER_TASKS_INDEX = 8
export const ACTIVE_GOALS_INDEX = 9
export const CALENDAR_TASK_INDEX = 10
export const EMPTY_SECTION_INDEX = 11
// AT-3301: no Messages bucket any more; the Messages chip asks the task (same rule as openTasks.js).
export const isMessageTask = task => !!task && !!task.gmailData && (task.userIds || []).length <= 1
