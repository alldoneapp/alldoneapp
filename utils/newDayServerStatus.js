import moment from 'moment'
import { needToAcknowledgeNewDay } from './NewDayModalHelper'

/**
 * The server-confirmed day status that gates the "new day" popup (AT-3326).
 *
 * `statisticsModalDate` reaches the popup first from this device's caches (`UserDataCache`, the
 * optimistic boot, the Firestore SDK cache). On a cold start after the day was already started on
 * another computer those still say "yesterday", so the popup used to flash up until the
 * independent server read (`readNewDayAcknowledgement`) or the next user snapshot corrected it.
 *
 * The popup now opens only when a server answer for THIS account and THIS local calendar day says
 * the day has not been started. A cached or initial value, a read that is still running, a device
 * that is offline and a read that failed all leave the popup closed. Nothing else is shown in its
 * place. The day-boundary rule itself stays in `needToAcknowledgeNewDay`.
 */

/** Local calendar day the answer belongs to; a day change invalidates it. */
export const getNewDayStatusDayKey = (now = Date.now()) => moment(now).format('YYYY-MM-DD')

/**
 * Pauses before re-reading after a failed status read while the device is online. Quiet: no
 * popup, no message. Coming back online and returning to the page also read at once.
 */
export const NEW_DAY_STATUS_RETRY_DELAYS_MS = [5000, 15000, 30000, 60000, 120000, 300000]

export const getNewDayStatusRetryDelay = failures =>
    NEW_DAY_STATUS_RETRY_DELAYS_MS[Math.min(Math.max(failures, 1), NEW_DAY_STATUS_RETRY_DELAYS_MS.length) - 1]

/**
 * Builds the record kept after a successful server read. `serverDate` is the account's stored
 * `statisticsModalDate` as the server returned it.
 */
export const createNewDayServerStatus = ({ userId, serverDate, now = Date.now() }) => ({
    userId,
    dayKey: getNewDayStatusDayKey(now),
    serverDate: Number(serverDate) || 0,
})

/**
 * True only when the server answer belongs to `userId` and to today's local calendar day and,
 * together with everything known locally (`acknowledgedDate`: the redux value combined with this
 * device's own queued confirmation), the day still needs to be started.
 */
export const isNewDayConfirmedByServer = (status, { userId, acknowledgedDate, now = Date.now() } = {}) => {
    if (!status || !userId || status.userId !== userId) return false
    if (status.dayKey !== getNewDayStatusDayKey(now)) return false
    const effectiveDate = Math.max(Number(status.serverDate) || 0, Number(acknowledgedDate) || 0)
    return needToAcknowledgeNewDay(effectiveDate, now)
}

/** Milliseconds until shortly after the next local midnight. */
export const getMsUntilNextNewDayCheck = (now = Date.now(), graceMs = 1000) =>
    Math.max(moment(now).add(1, 'day').startOf('day').valueOf() - now + graceMs, graceMs)
