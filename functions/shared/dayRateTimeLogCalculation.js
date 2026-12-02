// Day-rate ("Tagessatz") rules, shared by the server, which is the only writer of day-rate days
// (functions/Tasks/dayRateStatistics.js), and the app, which reads the same rules for display.
const DEFAULT_DAY_RATE_TARGET_MINUTES = 480
const DEFAULT_DAY_RATE_TRIGGER_TASKS = 5
const DAY_RATE_TIME_LOG_TYPE = 'dayRateTimeLog'
const DAY_RATE_TIME_LOG_TASK_NAME = 'Time log for day rate'
// Stored next to the per-user catch-up cursor. A cursor written under another version is ignored
// and the user's days are reconciled again from the project start.
const DAY_RATE_BACKFILL_VERSION = 2
const OPEN_STEP = -1
const DONE_STEP = -2

const isDayRateTimeLogTask = task => task?.genericData?.type === DAY_RATE_TIME_LOG_TYPE

function normalizeDayRateTimeLogConfig(config = {}) {
    const targetMinutes = Number(config.targetMinutes)
    const triggerTasks = Number(config.triggerTasks)

    return {
        enabled: config.enabled === true,
        targetMinutes:
            Number.isFinite(targetMinutes) && targetMinutes > 0 ? targetMinutes : DEFAULT_DAY_RATE_TARGET_MINUTES,
        triggerTasks:
            Number.isFinite(triggerTasks) && triggerTasks > 0
                ? Math.floor(triggerTasks)
                : DEFAULT_DAY_RATE_TRIGGER_TASKS,
    }
}

function getDayRateTaskEstimation(task = {}, openStep = OPEN_STEP) {
    const isAllDayCalendarTask = Boolean(task.calendarData?.start?.date && !task.calendarData?.start?.dateTime)
    if (isAllDayCalendarTask) return 0

    const estimations = task.estimations || {}
    const estimation =
        estimations[openStep] ??
        estimations[String(openStep)] ??
        estimations['-1'] ??
        estimations.Open ??
        estimations.open ??
        0
    const numericEstimation = Number(estimation)

    return Number.isFinite(numericEstimation) ? numericEstimation : 0
}

/**
 * The day-rate decision for one user's day in one project.
 *
 * `allowTopUp: false` keeps the top-up for later: a day that is still running is filled up to the
 * target only once it has ended (or when the user marked it worked). The cap never waits.
 */
function calculateDayRateTimeLogAdjustment(
    tasks = [],
    config = {},
    forceWorkedDay = false,
    openStep = OPEN_STEP,
    { allowTopUp = true } = {}
) {
    const normalizedConfig = normalizeDayRateTimeLogConfig(config)
    const realDoneTasks = tasks.filter(task => !task.parentId && !isDayRateTimeLogTask(task))
    const realLoggedMinutes = realDoneTasks.reduce((total, task) => total + getDayRateTaskEstimation(task, openStep), 0)
    const hasManualNonCalendarLoggedTime = realDoneTasks.some(
        task => !task.calendarData && getDayRateTaskEstimation(task, openStep) > 0
    )
    const qualifiesForTopUp =
        forceWorkedDay || (!hasManualNonCalendarLoggedTime && realDoneTasks.length >= normalizedConfig.triggerTasks)
    const shouldLogDay = qualifiesForTopUp && (allowTopUp || forceWorkedDay)
    // A day-rate project bills the day, not the minutes, so the target is a ceiling as well as a
    // floor — but only for CALENDAR time. Overlapping or long events (a workshop, travel, a
    // dinner) are what inflate a day past the target, so calendar time can fill a day only up to
    // it. Time typed onto a non-calendar task is the user's explicit record of the day and is
    // always kept: ten hours logged by hand stay ten hours, and the ceiling rises to meet them.
    // Unlike the top-up, the cap does not wait for the task trigger, a manual "worked day" or the
    // end of the day.
    const manualNonCalendarMinutes = realDoneTasks
        .filter(task => !task.calendarData)
        .reduce((total, task) => total + getDayRateTaskEstimation(task, openStep), 0)
    const dayCeilingMinutes = Math.max(normalizedConfig.targetMinutes, manualNonCalendarMinutes)
    const excessMinutes = Math.max(0, realLoggedMinutes - dayCeilingMinutes)
    const shouldCapDay = excessMinutes > 0

    return {
        adjustmentMinutes: shouldLogDay ? Math.max(0, normalizedConfig.targetMinutes - realLoggedMinutes) : 0,
        manualNonCalendarMinutes,
        dayCeilingMinutes,
        excessMinutes,
        realDoneTasksAmount: realDoneTasks.length,
        realLoggedMinutes,
        hasManualNonCalendarLoggedTime,
        qualifiesForTopUp,
        shouldLogDay,
        shouldCapDay,
        // Pinned means "the day's statistics end at the ceiling whatever the tasks add up to".
        shouldPinDay: shouldLogDay || shouldCapDay,
    }
}

// One generated task per user and local day: `dayKey` is YYYYMMDD in the user's timezone.
function getDayRateTimeLogTaskId(userId, dayKey) {
    return `${DAY_RATE_TIME_LOG_TYPE}_${String(userId).replace(/\//g, '_')}_${dayKey}`
}

/**
 * The generated "Time log for day rate" task: a private, done task of the owner that carries the
 * day's top-up as its estimation and the trimmed calendar minutes as `genericData.cappedMinutes`.
 */
function buildDayRateTimeLogTask({
    projectId,
    userId,
    dayKey,
    completed,
    adjustmentMinutes = 0,
    cappedMinutes = 0,
    manual = false,
    now = Date.now(),
}) {
    return {
        projectId,
        name: DAY_RATE_TIME_LOG_TASK_NAME,
        extendedName: DAY_RATE_TIME_LOG_TASK_NAME,
        description: '',
        userId,
        userIds: [userId],
        currentReviewerId: DONE_STEP,
        observersIds: [],
        dueDateByObserversIds: {},
        estimationsByObserverIds: {},
        stepHistory: [OPEN_STEP],
        hasStar: '#FFFFFF',
        created: now,
        creatorId: userId,
        dueDate: completed,
        completed,
        done: true,
        inDone: true,
        isPrivate: true,
        isPublicFor: [userId],
        parentId: null,
        isSubtask: false,
        subtaskIds: [],
        subtaskNames: [],
        recurrence: 'never',
        lastEditorId: userId,
        lastEditionDate: now,
        linkBack: '',
        estimations: { [String(OPEN_STEP)]: adjustmentMinutes },
        comments: [],
        genericData: {
            type: DAY_RATE_TIME_LOG_TYPE,
            projectId,
            day: dayKey,
            manual: manual === true,
            cappedMinutes,
        },
        sortIndex: now,
        linkedParentNotesIds: [],
        linkedParentTasksIds: [],
        linkedParentContactsIds: [],
        linkedParentProjectsIds: [],
        linkedParentGoalsIds: [],
        linkedParentSkillsIds: [],
        linkedParentAssistantIds: [],
        parentDone: false,
        suggestedBy: null,
        parentGoalId: null,
        parentGoalIsPublicFor: null,
        noteId: null,
        containerNotesIds: [],
        calendarData: null,
        gmailData: null,
        timesPostponed: 0,
        timesFollowed: 0,
        timesDoneInExpectedDay: 0,
        timesDone: 0,
        isPremium: false,
        lockKey: '',
        assigneeType: 'USER',
        assistantId: '',
        commentsData: null,
        autoEstimation: null,
        completedTime: null,
        humanReadableId: null,
    }
}

module.exports = {
    DEFAULT_DAY_RATE_TARGET_MINUTES,
    DEFAULT_DAY_RATE_TRIGGER_TASKS,
    DAY_RATE_TIME_LOG_TYPE,
    DAY_RATE_TIME_LOG_TASK_NAME,
    DAY_RATE_BACKFILL_VERSION,
    isDayRateTimeLogTask,
    normalizeDayRateTimeLogConfig,
    getDayRateTaskEstimation,
    calculateDayRateTimeLogAdjustment,
    getDayRateTimeLogTaskId,
    buildDayRateTimeLogTask,
}
