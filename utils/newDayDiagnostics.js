import firebase from 'firebase/compat/app'
import { reportNewDayStatisticsError } from './backends/Users/reportNewDayStatisticsError'
import { markAppReload } from './bootDiagnostics'

const KEY = 'alldone.newDayDiagnostics.v1'
const RECENT_KEY = 'alldone.newDayDiagnostics.recentStatistics.v1'
const MAX_ENTRIES = 50
// The reporter's own interval for repeated taps (`STATISTICS_ERROR_REPORT_COOLDOWN_MS`).
export const STATISTICS_ERROR_RECORD_INTERVAL_MS = 5 * 60 * 1000
const inflight = new Set()
const shortText = (value, limit) => (value === undefined || value === null ? '' : String(value).slice(0, limit))
const newEventId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`
const read = () => {
    try {
        const entries = JSON.parse(localStorage.getItem(KEY) || '[]')
        return Array.isArray(entries)
            ? entries.filter(entry => entry && typeof entry.userId === 'string' && typeof entry.eventId === 'string')
            : []
    } catch (_) {
        return []
    }
}
const save = entries => {
    try {
        localStorage.setItem(KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)))
    } catch (_) {}
}

// A short journal survives the navigation itself and a missing connection: an entry stays until
// the server accepted it. Only identifiers, dates, lifecycle stages and error codes/messages are
// recorded; ratings, comments and credentials are excluded.
export const flushNewDayDiagnostics = async userId => {
    const entries = read()
    await Promise.all(
        entries
            .filter(entry => entry.userId === userId && !inflight.has(entry.eventId))
            .map(async entry => {
                inflight.add(entry.eventId)
                try {
                    const sent = await reportNewDayStatisticsError(
                        {
                            code: entry.errorCode || 'lifecycle',
                            message: entry.errorMessage || entry.detail || entry.stage,
                            stack: entry.errorStackTrace || undefined,
                            cacheError:
                                entry.cacheErrorCode || entry.cacheErrorMessage
                                    ? { code: entry.cacheErrorCode, message: entry.cacheErrorMessage }
                                    : undefined,
                        },
                        entry
                    )
                    if (sent) save(read().filter(candidate => candidate.eventId !== entry.eventId))
                } catch (_) {
                    // Keep the journal for the next authenticated boot.
                } finally {
                    inflight.delete(entry.eventId)
                }
            })
    )
}

export const recordNewDayEvent = (stage, context = {}) => {
    // Tell the replacement page that this reload is the app's own doing (bootDiagnostics.js).
    // Before the user check: a reload is worth classifying even without a signed-in user.
    if (stage === 'reload') markAppReload(context.reason)
    let userId = context.userId
    try {
        userId = userId || firebase.auth().currentUser?.uid
    } catch (_) {}
    if (!userId) return
    const entry = {
        source: 'new-day-lifecycle',
        eventTime: Date.now(),
        userId,
        stage,
        eventId: newEventId(),
        reason: context.reason || '',
        acknowledgedDate: context.acknowledgedDate,
        previousDate: context.previousDate,
        errorCode: context.errorCode,
        elapsedMs: context.elapsedMs,
        detail: context.detail,
        errorMessage: context.errorMessage && shortText(context.errorMessage, 1000),
        errorStackTrace: context.errorStackTrace && shortText(context.errorStackTrace, 1500),
        connectionState: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online',
    }
    save([...read(), entry])
    void flushNewDayDiagnostics(userId).catch(() => {})
}

const readRecentStatistics = () => {
    try {
        const recent = JSON.parse(localStorage.getItem(RECENT_KEY) || '{}')
        return recent && typeof recent === 'object' && !Array.isArray(recent) ? recent : {}
    } catch (_) {
        return {}
    }
}
const saveRecentStatistics = recent => {
    try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(recent))
    } catch (_) {}
}

/**
 * Records why the new-day popup could not read a project's summary, and sends it when it can.
 *
 * Reporting straight away failed precisely when the read failed for lack of a connection, so the
 * incident of 2026-12-14 (13 projects) left no trace in `runtimeErrors`. The journal keeps the
 * entry until the server accepted it; `flushNewDayDiagnostics` runs again on a connection change,
 * on the page's return and after the next successful read. `datetime` is the time of the failure.
 *
 * The popup retries failed projects on its own, so the same failure repeats. One report per
 * account, project, day, error code and stage every five minutes, across reloads as well.
 */
export const recordNewDayStatisticsError = (error, context = {}) => {
    const userId = context.userId
    if (!userId) return
    const now = Date.now()
    // A failed `fetch` has no code, only its name (`TypeError`, `AbortError`).
    const errorCode = shortText(error?.code || (error?.name && error.name !== 'Error' ? error.name : 'unknown'), 100)
    const stage = shortText(context.stage || 'statistics-read', 100)
    const dedupeKey = JSON.stringify([userId, context.projectId, context.statisticsDate, errorCode, stage])
    const recent = readRecentStatistics()
    Object.keys(recent).forEach(key => {
        if (!(now - recent[key] < STATISTICS_ERROR_RECORD_INTERVAL_MS)) delete recent[key]
    })
    if (recent[dedupeKey] !== undefined) return saveRecentStatistics(recent)
    recent[dedupeKey] = now
    saveRecentStatistics(recent)

    const entry = {
        source: 'new-day-statistics',
        eventTime: now,
        eventId: newEventId(),
        userId,
        projectId: shortText(context.projectId, 1000),
        statisticsDate: shortText(context.statisticsDate, 20),
        stage,
        attempt: Number.isFinite(context.attempt) ? context.attempt : 0,
        elapsedMs: Number.isFinite(context.elapsedMs) ? context.elapsedMs : 0,
        connectionHealth: shortText(context.connectionHealth, 100),
        connectionState: shortText(context.connectionState, 100),
        errorCode,
        errorMessage: shortText(error?.message || 'Statistics could not be loaded', 1000),
        errorStackTrace: shortText(error?.stack, 1500),
        cacheErrorCode: shortText(error?.cacheError?.code, 100),
        cacheErrorMessage: shortText(error?.cacheError?.message, 1000),
    }
    save([...read(), entry])
    void flushNewDayDiagnostics(userId).catch(() => {})
}
