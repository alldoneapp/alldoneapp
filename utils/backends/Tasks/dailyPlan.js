import moment from 'moment'
import v4 from 'uuid/v4'

import { getDb, runHttpsCallableFunction } from '../firestore'
import { reverseUndoAction } from '../../undo/undoActions'

/**
 * AT-3142 — client side of "Plan my day". The server (`applyDailyPlanSecondGen`,
 * functions/Tasks/dailyPlanService.js) decides everything that is written; this only sends the
 * reviewed decisions and reads back the plan record and its undo action.
 */

export const getLocalPlanDateKey = (nowMs = Date.now()) => moment(nowMs).format('YYYY-MM-DD')

/**
 * `tasks` comes from `buildApplyTasks` (utils/dailyPlan/dailyPlanModel.js). One requestId per Apply
 * press makes the write idempotent if the call is retried. Online-only: the callable funnel throws
 * `code: 'offline'` immediately when there is no connection.
 */
export const applyDailyPlan = (tasks, { requestId = v4(), nowMs = Date.now(), budgetMinutes = null } = {}) =>
    runHttpsCallableFunction(
        'applyDailyPlanSecondGen',
        {
            requestId,
            timezoneOffset: moment(nowMs).utcOffset(),
            localDateKey: getLocalPlanDateKey(nowMs),
            tasks,
            budgetMinutes,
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
 * Today's inbox day with the nightly predictions (functions/Tasks/inboxDayDataset.js), or null. The
 * dialog waits for it, so it never rejects and never takes longer than the timeout (offline, slow).
 */
export const loadTodayInboxDay = (userId, nowMs = Date.now()) => {
    let timer
    const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve(null), PREDICTIONS_TIMEOUT_MS)
    })
    const read = getDb()
        .doc(`users/${userId}/inboxDays/${getLocalPlanDateKey(nowMs)}`)
        .get()
        .then(doc => (doc.exists ? doc.data() : null))
        .catch(error => {
            console.warn('[dailyPlan] predictions could not be read', error?.message)
            return null
        })
    return Promise.race([read, timeout]).finally(() => clearTimeout(timer))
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
