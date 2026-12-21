/**
 * The auto-postpone ladder of a task: 3 days, 1 week, 1 month, 3 months, 6 months, 1 year, Someday.
 *
 * AT-3177: `task.postponeStep` is the option the ladder offers next. Every postpone sets it from the
 * distance the task was really moved, by hand or automatically: the first option that is further away
 * than the new date. Moved by 7 days → next is 1 month; moved to tomorrow → next is 3 days. Tasks without
 * the field (last moved before it existed) use `timesPostponed`, which counts every postpone and
 * stays what the UI shows; it must not be rewritten to steer the ladder.
 *
 * Keep in step with utils/postponeLadder.js (functions cannot import app code); the test runs both.
 */
const BACKLOG_DATE = Number.MAX_SAFE_INTEGER
const LADDER_OFFSETS = [
    [3, 'days'],
    [1, 'week'],
    [1, 'month'],
    [3, 'months'],
    [6, 'months'],
    [1, 'year'],
]
const SOMEDAY_STEP = LADDER_OFFSETS.length

const hasPostponeStep = task =>
    Number.isInteger(task?.postponeStep) && task.postponeStep >= 0 && task.postponeStep <= SOMEDAY_STEP

/** The ladder option (0 … 6 = Someday) to offer next for a task. */
const getPostponeStep = task =>
    hasPostponeStep(task) ? task.postponeStep : Math.min(Number(task?.timesPostponed) || 0, SOMEDAY_STEP)

/**
 * The step after moving a task to `dueDate`. `today` is a moment in the user's time zone. Null when
 * the date is not after today: that is no postpone, so the ladder stays where it is.
 */
const getStepAfterPostpone = (dueDate, today) => {
    if (dueDate >= BACKLOG_DATE) return SOMEDAY_STEP
    const endOfDueDay = today
        .clone()
        .add(dueDate - today.valueOf(), 'milliseconds')
        .endOf('day')
    if (!endOfDueDay.isAfter(today, 'day')) return null
    const step = LADDER_OFFSETS.findIndex(offset =>
        today
            .clone()
            .add(...offset)
            .isAfter(endOfDueDay, 'day')
    )
    return step === -1 ? SOMEDAY_STEP : step
}

/** The write for a postpone: `{ postponeStep }`, or nothing. Spread it next to `timesPostponed`. */
const getPostponeStepUpdate = (dueDate, today) => {
    const postponeStep = getStepAfterPostpone(dueDate, today)
    return postponeStep === null ? {} : { postponeStep }
}

module.exports = {
    LADDER_OFFSETS,
    SOMEDAY_STEP,
    hasPostponeStep,
    getPostponeStep,
    getStepAfterPostpone,
    getPostponeStepUpdate,
}
