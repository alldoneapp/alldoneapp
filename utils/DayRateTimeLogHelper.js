import moment from 'moment'

import {
    DAY_RATE_TIME_LOG_TASK_NAME,
    DAY_RATE_TIME_LOG_TYPE,
    DEFAULT_DAY_RATE_TARGET_MINUTES,
    DEFAULT_DAY_RATE_TRIGGER_TASKS,
    isDayRateTimeLogTask,
    normalizeDayRateTimeLogConfig,
} from '../functions/shared/dayRateTimeLogCalculation'
import { runHttpsCallableFunction } from './backends/firestore'

// Day-rate ("Tagessatz") days are written only by the server (functions/Tasks/dayRateStatistics.js,
// docs/claude/notes-tasks-feeds.md): the statistics trigger caps a day as soon as it runs over, and
// an hourly job tops up every member's finished days. The app only asks the server to do that work
// now, for the signed-in user's own days, so the new-day popup and the statistics view show the
// final figures without waiting for the next hourly run.
export {
    DAY_RATE_TIME_LOG_TASK_NAME,
    DAY_RATE_TIME_LOG_TYPE,
    DEFAULT_DAY_RATE_TARGET_MINUTES,
    DEFAULT_DAY_RATE_TRIGGER_TASKS,
    isDayRateTimeLogTask,
    normalizeDayRateTimeLogConfig,
}

const DAY_RATE_CALLABLE = 'reconcileDayRateDaysSecondGen'
// The server stops between days after eight minutes; a long reset is continued by the next call or
// the hourly run, so the app never waits longer than the function itself may run.
const LONG_RUN_TIMEOUT_MS = 9 * 60 * 1000

const requestDayRate = (data, options) => runHttpsCallableFunction(DAY_RATE_CALLABLE, data, options)

// Every ended day since the user's last catch-up in this project.
export function catchUpDayRateDays(projectId) {
    return requestDayRate({ projectId, action: 'catchUp' }, { timeout: LONG_RUN_TIMEOUT_MS })
}

// Every day since the project started again, e.g. after the target or trigger changed.
export function resetDayRateDays(projectId) {
    return requestDayRate({ projectId, action: 'reset' }, { timeout: LONG_RUN_TIMEOUT_MS })
}

// Tops up the chosen day at once, even below the task trigger or before the day has ended. The day
// travels as the calendar date the user picked, the same local date the app keys statistics by.
export function markDayRateDayWorked(projectId, timestamp) {
    return requestDayRate({ projectId, action: 'markWorked', day: moment(timestamp).format('YYYY-MM-DD') })
}
