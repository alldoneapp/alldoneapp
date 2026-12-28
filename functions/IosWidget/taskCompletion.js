'use strict'

const { getUserLocalDayBounds } = require('../Assistant/contextTimestampHelper')

const OPEN_STEP = -1
const SOMEDAY = Number.MAX_SAFE_INTEGER

const isCalendarDate = value => Number.isFinite(value) && value > 0 && value < SOMEDAY

// The app asks from which date a postponed or overdue recurring task repeats
// (recurringTaskDateBasis.js in the app).
function asksForRecurrenceDate(task, userData, now) {
    const recurrence = task.recurrence && typeof task.recurrence === 'object' ? task.recurrence.type : task.recurrence
    if (!recurrence || recurrence === 'never') return false
    const dayOf = timestamp => getUserLocalDayBounds(userData, timestamp).startOfDay
    const isOverdue = isCalendarDate(task.dueDate) && task.dueDate < dayOf(now)
    const isPostponed =
        isCalendarDate(task.recurrenceOriginalDueDate) &&
        (!isCalendarDate(task.dueDate) || dayOf(task.dueDate) !== dayOf(task.recurrenceOriginalDueDate))
    return isOverdue || isPostponed
}

/**
 * Whether ticking the task needs no further answer. Everything the app asks something for (the meeting
 * rating, archiving the email, accepting a suggestion, a review step, the date of a recurring task) is
 * opened in the app instead. Same rules as CheckBoxWrapper.js in the app.
 */
function canCompleteInWidget(task, userId, userData, now) {
    const step = Array.isArray(task.stepHistory) && task.stepHistory.length ? task.stepHistory.at(-1) : OPEN_STEP
    return (
        !task.done &&
        !task.inDone &&
        !task.parentId &&
        task.userId === userId &&
        (!task.currentReviewerId || task.currentReviewerId === userId) &&
        (task.userIds || []).length <= 1 &&
        Number(step) === OPEN_STEP &&
        !task.calendarData &&
        !task.gmailData &&
        !task.suggestedBy &&
        !asksForRecurrenceDate(task, userData, now)
    )
}

module.exports = { canCompleteInWidget }
