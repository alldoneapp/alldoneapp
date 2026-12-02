const moment = require('moment-timezone')
const {
    normalizeDayRateTimeLogConfig,
    calculateDayRateTimeLogAdjustment,
    getDayRateTaskEstimation,
    getDayRateTimeLogTaskId,
    buildDayRateTimeLogTask,
    isDayRateTimeLogTask,
} = require('../shared/dayRateTimeLogCalculation')
const { isProjectMemberData } = require('../shared/privacyAccess')
const { getEstimationPointsValue } = require('../Utils/statisticsHelper')

// The user's day boundaries. A named zone wins (it follows DST); otherwise the legacy numeric
// offset the app stores, where small values mean hours and larger ones minutes. `users/{uid}.timezone`
// holds either form, so a zone name found there counts as a name. No zone at all: null, and the
// day-rate code leaves that user's days alone rather than guessing.
function resolveUserZone(user = {}) {
    const names = [user?.timezoneName, user?.preferredTimezone, user?.timeZone, user?.timezone]
    const name = names.find(candidate => typeof candidate === 'string' && moment.tz.zone(candidate.trim()))
    if (name) return { name: name.trim() }

    const offset = [user?.timezone, user?.timezoneOffset, user?.timezoneMinutes]
        .filter(candidate => candidate !== null && candidate !== undefined && candidate !== '')
        .map(Number)
        .find(Number.isFinite)
    if (offset === undefined) return null
    return { offsetMinutes: Math.abs(offset) <= 16 ? offset * 60 : offset }
}

function getUserMoment(timestamp, zone) {
    return zone.name ? moment.tz(timestamp, zone.name) : moment.utc(timestamp).utcOffset(zone.offsetMinutes)
}

function getZoneDay(dateKey, zone) {
    if (!zone) return null
    if (zone.name) return moment.tz(dateKey, 'DDMMYYYY', true, zone.name).startOf('day')
    return moment.utc(dateKey, 'DDMMYYYY', true).utcOffset(zone.offsetMinutes, true)
}

function getStatisticsDay(dateKey, user = {}) {
    return getZoneDay(dateKey, resolveUserZone(user))
}

const toDayKey = dateKey => `${dateKey.slice(4)}${dateKey.slice(2, 4)}${dateKey.slice(0, 2)}`

/**
 * Brings one user's day in a day-rate project to what the day-rate rules say, as the only writer of
 * day-rate days: the statistics trigger, the hourly catch-up and the app's callable all end here.
 *
 * - The cap applies at once, on any day: calendar time above the day's ceiling is trimmed.
 * - The top-up fills a qualifying day up to the target only once the day has ended in the user's
 *   timezone, or when the user marked the day worked (`markWorked`).
 * - The generated "Time log for day rate" task is created the first time a day is pinned and
 *   remembers the top-up (its estimation) and the trimmed minutes (`genericData.cappedMinutes`),
 *   which makes the cap reversible when the day later drops under its ceiling.
 *
 * Reads current documents rather than an event snapshot. The transaction serializes overlapping
 * runs with app writes, and every value it writes is absolute, so duplicate or out-of-order
 * deliveries converge to a no-op.
 */
async function reconcileDayRateStatistics({ db, projectId, userId, dateKey, markWorked = false, now = Date.now() }) {
    if (!/^\d{8}$/.test(dateKey || '')) return { updated: false }
    const dayKey = toDayKey(dateKey)
    const statsRef = db.doc(`statistics/${projectId}/${userId}/${dateKey}`)
    const anchorRef = db.doc(`items/${projectId}/tasks/${getDayRateTimeLogTaskId(userId, dayKey)}`)

    return db.runTransaction(async transaction => {
        const projectSnapshot = await transaction.get(db.doc(`projects/${projectId}`))
        const project = projectSnapshot.data() || {}
        const config = normalizeDayRateTimeLogConfig(project.dayRateTimeLog)
        if (!config.enabled || !isProjectMemberData(project, userId)) return { updated: false }

        const anchorSnapshot = await transaction.get(anchorRef)
        const anchor = anchorSnapshot.exists ? anchorSnapshot.data() : null
        // An anchor that is not a well-formed generated task of this user and day (or one the user
        // reopened) is left alone; the day is not maintained around it.
        if (
            anchor &&
            (!isDayRateTimeLogTask(anchor) ||
                anchor.userId !== userId ||
                anchor.genericData.day !== dayKey ||
                !anchor.done ||
                !anchor.inDone)
        ) {
            return { updated: false }
        }
        const statisticsSnapshot = await transaction.get(statsRef)
        // A day without its statistics document has nothing to correct. Creating one could count
        // the same minutes twice when they were saved under a neighbouring day.
        if (!statisticsSnapshot.exists) return { updated: false }
        const statistics = statisticsSnapshot.data() || {}
        const userSnapshot = await transaction.get(db.doc(`users/${userId}`))
        const day = getStatisticsDay(dateKey, userSnapshot.data())
        if (!day?.isValid()) return { updated: false }
        const start = day.valueOf()
        const end = day.clone().endOf('day').valueOf()
        if (markWorked && start > now) return { updated: false }
        // Do not repair a document using a timezone that no longer matches its generated anchor.
        if (anchor && (!Number.isFinite(anchor.completed) || anchor.completed < start || anchor.completed > end)) {
            return { updated: false }
        }

        // The existing owner/day collection-group index does not depend on readerIds. A moved
        // task's access projection can finish after its statistics write; waiting for that field
        // would omit the task and incorrectly repair the day. Limit results back to this project.
        const query = db
            .collectionGroup('tasks')
            .where('inDone', '==', true)
            .where('userId', '==', userId)
            .where('completed', '>=', start)
            .where('completed', '<=', end)
            .orderBy('completed', 'asc')
        const tasksSnapshot = await transaction.get(query)
        const tasks = tasksSnapshot.docs
            .filter(doc => doc.ref.parent.path === `items/${projectId}/tasks`)
            .map(doc => doc.data())
            .filter(task => task.done === true)

        const manual = markWorked || anchor?.genericData?.manual === true
        const adjustment = calculateDayRateTimeLogAdjustment(tasks, config, manual, -1, { allowTopUp: end < now })
        const { adjustmentMinutes, excessMinutes, shouldPinDay, dayCeilingMinutes, realLoggedMinutes } = adjustment
        const doneTime = shouldPinDay ? dayCeilingMinutes : realLoggedMinutes
        const cappedMinutes = shouldPinDay ? excessMinutes : 0
        const statisticsDoneTime = Number(statistics.doneTime || 0)

        if (!anchor) {
            // Nothing to pin, nothing to remember: the day keeps the minutes its tasks add up to.
            if (!shouldPinDay) return { updated: false, doneTime: statisticsDoneTime }
            // Days before the project started are outside day-rate billing, as in the catch-up.
            const projectStart = Number(project.projectStartDate || project.created)
            if (Number.isFinite(projectStart) && end < projectStart) return { updated: false }
        }

        const oldEstimation = anchor ? getDayRateTaskEstimation(anchor) : 0
        const oldCappedMinutes = anchor ? Number(anchor.genericData.cappedMinutes || 0) : 0
        const timeChanged = statisticsDoneTime !== doneTime
        const anchorChanged =
            !anchor ||
            oldEstimation !== adjustmentMinutes ||
            oldCappedMinutes !== cappedMinutes ||
            (markWorked && anchor.genericData.manual !== true)
        if (!timeChanged && !anchorChanged) return { updated: false, doneTime }

        if (timeChanged || oldEstimation !== adjustmentMinutes) {
            // Keep the app's points accounting: replace the generated estimation, then apply the
            // remaining repair delta. Task counts, XP, gold and chart dates stay untouched.
            const repairDelta = doneTime - (statisticsDoneTime - oldEstimation + adjustmentMinutes)
            const donePoints =
                Number(statistics.donePoints || 0) -
                getEstimationPointsValue(oldEstimation) +
                getEstimationPointsValue(adjustmentMinutes) +
                Math.sign(repairDelta) * getEstimationPointsValue(Math.abs(repairDelta))
            transaction.update(statsRef, { doneTime, donePoints })
        }
        if (!anchor) {
            transaction.set(
                anchorRef,
                buildDayRateTimeLogTask({
                    projectId,
                    userId,
                    dayKey,
                    completed: start,
                    adjustmentMinutes,
                    cappedMinutes,
                    manual,
                    now,
                })
            )
        } else if (anchorChanged) {
            transaction.update(anchorRef, {
                'estimations.-1': adjustmentMinutes,
                'genericData.cappedMinutes': cappedMinutes,
                ...(markWorked ? { 'genericData.manual': true } : {}),
                lastEditionDate: now,
            })
        }
        return { updated: true, created: !anchor, doneTime, previousDoneTime: statisticsDoneTime }
    })
}

async function reconcileDayRateStatisticsOnWrite({ db, projectId, userId, dateKey, before, after, now = Date.now() }) {
    if (!after || Number(before?.doneTime || 0) === Number(after.doneTime || 0)) return { updated: false }
    return reconcileDayRateStatistics({ db, projectId, userId, dateKey, now })
}

module.exports = {
    resolveUserZone,
    getUserMoment,
    getZoneDay,
    getStatisticsDay,
    reconcileDayRateStatistics,
    reconcileDayRateStatisticsOnWrite,
}
