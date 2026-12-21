import moment from 'moment'
import v4 from 'uuid/v4'

import { getDb, runHttpsCallableFunction } from '../firestore'
import { reverseUndoAction } from '../../undo/undoActions'
import { THROUGHPUT_DAYS, toDayNumber } from '../../dailyPlan/dailyThroughput'

/**
 * AT-3142 — client side of "Plan my day". The server (`applyDailyPlanSecondGen`,
 * functions/Tasks/dailyPlanService.js) decides everything that is written; this only sends the
 * reviewed decisions and reads back the plan record and its undo action.
 */

export const getLocalPlanDateKey = (nowMs = Date.now()) => moment(nowMs).format('YYYY-MM-DD')

/**
 * `tasks` comes from `buildMustRequest` (utils/dailyPlan/dailyPlanModel.js). One requestId per press makes
 * the write idempotent if the call is retried. Online-only: the callable funnel throws `code: 'offline'`
 * immediately when there is no connection.
 */
export const applyDailyPlan = (tasks, { requestId = v4(), nowMs = Date.now() } = {}) =>
    runHttpsCallableFunction(
        'applyDailyPlanSecondGen',
        {
            requestId,
            timezoneOffset: moment(nowMs).utcOffset(),
            localDateKey: getLocalPlanDateKey(nowMs),
            mode: 'must',
            tasks,
        },
        { timeout: 120000 }
    )

/**
 * AT-3177 — postpones only the confirmed rows of the postpone block; the user goes on planning.
 * `tasks` and `offered` come from `buildSuggestionRequest` (utils/dailyPlan/dailyPlanSuggestions.js).
 */
export const applyPostponeSuggestions = ({ tasks, offered }, { requestId = v4(), nowMs = Date.now() } = {}) =>
    runHttpsCallableFunction(
        'applyDailyPlanSecondGen',
        {
            requestId,
            timezoneOffset: moment(nowMs).utcOffset(),
            localDateKey: getLocalPlanDateKey(nowMs),
            mode: 'suggestions',
            tasks,
            offered,
        },
        { timeout: 120000 }
    )

const PREDICTIONS_TIMEOUT_MS = 4000

/**
 * Today's inbox day with the nightly predictions (functions/Tasks/inboxDayDataset.js), or null when it
 * cannot be read. Before it is recorded only the number of measured days (`predictionDays`). The
 * dialog waits for it, so it never rejects and never takes longer than the timeout (offline, slow).
 */
export const loadTodayInboxDay = (userId, nowMs = Date.now()) => {
    let timer
    const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve(null), PREDICTIONS_TIMEOUT_MS)
    })
    const readDay = dayMs =>
        getDb()
            .doc(`users/${userId}/inboxDays/${getLocalPlanDateKey(dayMs)}`)
            .get()
            .then(doc => (doc.exists ? doc.data() : null))
    // Not recorded yet: a new user, or the first hour of the day. Yesterday's record tells them apart.
    const readWithoutToday = async () => {
        const yesterday = await readDay(moment(nowMs).subtract(1, 'day').valueOf())
        return { tasks: [], predictionDays: yesterday ? yesterday.predictionDays : 0 }
    }
    const read = readDay(nowMs)
        .then(today => today || readWithoutToday())
        .catch(error => {
            console.warn('[dailyPlan] predictions could not be read', error?.message)
            return null
        })
    return Promise.race([read, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Finished tasks per day over all of the user's projects, today included: `{ [YYYYMMDD]: count }`. The same
 * documents as the statistics modal, one small range per project. Null when any project cannot be read,
 * because a partial sum would understate the day.
 */
export const loadDoneTasksByDay = async (userId, projectIds, nowMs = Date.now()) => {
    try {
        const snapshots = await Promise.all(
            projectIds.map(projectId =>
                getDb()
                    .collection(`statistics/${projectId}/${userId}`)
                    .where('day', '>=', toDayNumber(moment(nowMs).subtract(THROUGHPUT_DAYS, 'days')))
                    .where('day', '<=', toDayNumber(nowMs))
                    .get()
            )
        )
        const doneByDay = {}
        snapshots.forEach(snapshot =>
            snapshot.forEach(doc => {
                const { day, doneTasks } = doc.data() || {}
                if (day) doneByDay[day] = (doneByDay[day] || 0) + (Number(doneTasks) || 0)
            })
        )
        return doneByDay
    } catch (error) {
        console.warn('[dailyPlan] statistics could not be read', error?.message)
        return null
    }
}

/** Today's applied plan record (null when none). Owner-readable, server-written. */
export const watchDailyPlan = (userId, dateKey, callback) =>
    getDb()
        .doc(`users/${userId}/dailyPlans/${dateKey}`)
        .onSnapshot(
            doc => callback(doc.exists ? doc.data() : null),
            error => {
                console.warn('[dailyPlan] plan record could not be read', error?.message)
                callback(null)
            }
        )

/** 'applied' | 'undone' | null (expired or missing) for the plan's undo record. */
export const watchDailyPlanUndoStatus = (userId, actionId, callback) =>
    getDb()
        .doc(`users/${userId}/undoActions/${actionId}`)
        .onSnapshot(
            doc => callback(doc.exists ? doc.data()?.status || null : null),
            () => callback(null)
        )

/** Same path as the Undo bar: the server restores only what the plan changed. */
export const undoDailyPlan = actionId => reverseUndoAction(actionId, 'undo')
