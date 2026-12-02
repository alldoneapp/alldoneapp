const { normalizeDayRateTimeLogConfig, DAY_RATE_BACKFILL_VERSION } = require('../shared/dayRateTimeLogCalculation')
const { isProjectMemberData } = require('../shared/privacyAccess')
const { resolveUserZone, getUserMoment, getZoneDay, reconcileDayRateStatistics } = require('./dayRateStatistics')

const CURSOR_FIELD = 'backfilledUntilByUser'
const VERSION_FIELD = 'backfillVersionByUser'

/**
 * Reconciles every ended day of one user in one day-rate project that the per-user cursor has not
 * reached yet (or, with `fromProjectStart`, every day since the project started), then moves the
 * cursor to the end of the last day it finished. A day ends at midnight in the user's timezone, so
 * the hourly run picks up each user's yesterday within the hour after their midnight.
 *
 * Only days with done tasks in this project are visited. Each day is its own transaction in
 * `reconcileDayRateStatistics`, so stopping at `deadline` loses nothing: the cursor stays before
 * the first unfinished day and the next run continues there.
 */
async function catchUpDayRateDays({
    db,
    projectId,
    userId,
    now = Date.now(),
    fromProjectStart = false,
    deadline = Infinity,
    clock = Date.now,
}) {
    const [projectSnapshot, userSnapshot] = await Promise.all([
        db.doc(`projects/${projectId}`).get(),
        db.doc(`users/${userId}`).get(),
    ])
    const project = projectSnapshot.exists ? projectSnapshot.data() || {} : null
    if (!project || !normalizeDayRateTimeLogConfig(project.dayRateTimeLog).enabled) {
        return { status: 'skipped', reason: 'disabled', days: 0 }
    }
    if (!isProjectMemberData(project, userId)) return { status: 'skipped', reason: 'not-member', days: 0 }
    const zone = resolveUserZone(userSnapshot.exists ? userSnapshot.data() : {})
    if (!zone) return { status: 'skipped', reason: 'timezone', days: 0 }

    const todayStart = getUserMoment(now, zone).startOf('day').valueOf()
    const end = todayStart - 1
    const stored = project.dayRateTimeLog || {}
    const cursor = Number(stored[CURSOR_FIELD]?.[userId])
    const cursorUsable =
        !fromProjectStart &&
        stored[VERSION_FIELD]?.[userId] === DAY_RATE_BACKFILL_VERSION &&
        Number.isFinite(cursor) &&
        cursor > 0
    const projectStart = Number(project.projectStartDate || project.created)
    const start = cursorUsable
        ? getUserMoment(cursor + 1, zone)
              .startOf('day')
              .valueOf()
        : Number.isFinite(projectStart)
          ? getUserMoment(projectStart, zone).startOf('day').valueOf()
          : getUserMoment(end, zone).startOf('day').valueOf()
    if (start > end) return { status: 'current', days: 0 }

    // `select` keeps a long history cheap: only the completion time decides which days to visit.
    const snapshot = await db
        .collectionGroup('tasks')
        .where('inDone', '==', true)
        .where('userId', '==', userId)
        .where('completed', '>=', start)
        .where('completed', '<=', end)
        .orderBy('completed', 'asc')
        .select('completed')
        .get()
    const dateKeys = [
        ...new Set(
            snapshot.docs
                .filter(doc => doc.ref.parent.path === `items/${projectId}/tasks`)
                .map(doc => getUserMoment(doc.data().completed, zone).format('DDMMYYYY'))
        ),
    ]

    let reachedUntil = start - 1
    let days = 0
    for (const dateKey of dateKeys) {
        if (clock() > deadline) break
        await reconcileDayRateStatistics({ db, projectId, userId, dateKey, now })
        reachedUntil = getZoneDay(dateKey, zone).endOf('day').valueOf()
        days++
    }
    const complete = days === dateKeys.length
    if (complete) reachedUntil = end
    if (reachedUntil >= start) await advanceCursor({ db, projectId, userId, until: reachedUntil })

    return { status: complete ? 'complete' : 'partial', days, until: reachedUntil }
}

// Moves the cursor forward only: the hourly run and an app request can finish in either order, and
// neither may set a user back to an earlier day.
async function advanceCursor({ db, projectId, userId, until }) {
    const projectRef = db.doc(`projects/${projectId}`)
    await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(projectRef)
        if (!snapshot.exists) return
        const stored = snapshot.data()?.dayRateTimeLog || {}
        const current = Number(stored[CURSOR_FIELD]?.[userId])
        const currentUsable = stored[VERSION_FIELD]?.[userId] === DAY_RATE_BACKFILL_VERSION && Number.isFinite(current)
        if (currentUsable && current >= until) return
        transaction.update(projectRef, {
            [`dayRateTimeLog.${CURSOR_FIELD}.${userId}`]: until,
            [`dayRateTimeLog.${VERSION_FIELD}.${userId}`]: DAY_RATE_BACKFILL_VERSION,
        })
    })
}

// The hourly run: every member of every project with day-rate logging on.
async function runDayRateCatchUp({ db, now = Date.now(), deadline = Infinity, clock = Date.now }) {
    const projects = await db.collection('projects').where('dayRateTimeLog.enabled', '==', true).get()
    const summary = { projects: projects.docs.length, users: 0, days: 0, failed: 0, stoppedEarly: false }
    for (const projectDoc of projects.docs) {
        const userIds = Array.isArray(projectDoc.data()?.userIds) ? projectDoc.data().userIds : []
        for (const userId of userIds) {
            if (clock() > deadline) {
                summary.stoppedEarly = true
                return summary
            }
            try {
                const result = await catchUpDayRateDays({
                    db,
                    projectId: projectDoc.id,
                    userId,
                    now,
                    deadline,
                    clock,
                })
                summary.users++
                summary.days += result.days || 0
                if (result.status === 'partial') summary.stoppedEarly = true
            } catch (error) {
                summary.failed++
                console.error('[dayRate] catch-up failed', { projectId: projectDoc.id, userId, error: error.message })
            }
        }
    }
    return summary
}

// The app's callable, after `resolveDayRateRequest` bound it to the signed-in member.
async function runDayRateRequest({ db, projectId, userId, action, dateKey, now = Date.now(), deadline = Infinity }) {
    if (action === 'markWorked') {
        const result = await reconcileDayRateStatistics({ db, projectId, userId, dateKey, markWorked: true, now })
        return { status: result.updated ? 'updated' : 'unchanged', doneTime: result.doneTime ?? null }
    }
    const result = await catchUpDayRateDays({
        db,
        projectId,
        userId,
        now,
        fromProjectStart: action === 'reset',
        deadline,
    })
    return { status: result.status, days: result.days }
}

module.exports = { catchUpDayRateDays, runDayRateCatchUp, runDayRateRequest }
