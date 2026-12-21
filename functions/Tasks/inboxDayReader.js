'use strict'

const moment = require('moment-timezone')

const { INBOX_DAYS_COLLECTION } = require('./inboxDayDataset')

/**
 * AT-3170 — the read side of the daily inbox dataset (`users/{uid}/inboxDays`, AT-3167/AT-3185) for
 * the `get_inbox_days` tool (assistants and MCP, the same code). Only ever reads the requesting
 * user's own days.
 *
 * Detail levels keep the answer small enough for a model: `summary` (default) is one line per day,
 * `tasks` adds every task with its features and outcome, `all` adds the moves off Today. A day has
 * 100+ tasks, so the detailed levels cover at most MAX_DETAIL_DAYS days.
 */

const DETAIL_SUMMARY = 'summary'
const DETAIL_TASKS = 'tasks'
const DETAIL_ALL = 'all'
const DETAIL_LEVELS = [DETAIL_SUMMARY, DETAIL_TASKS, DETAIL_ALL]

const DEFAULT_DAYS = 7
const MAX_SUMMARY_DAYS = 62
const MAX_DETAIL_DAYS = 7
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

// Lazy: autoPostponeTasksCloud loads a lot; only the time zone helpers are needed here.
const autoPostpone = () => require('./autoPostponeTasksCloud')

const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value)

function fail(message) {
    const error = new Error(message)
    error.code = 'invalid-argument'
    throw error
}

const parseDateKey = (value, name) => {
    if (value === undefined || value === null || value === '') return null
    const text = String(value).trim()
    if (!DATE_KEY.test(text) || !moment.utc(text, 'YYYY-MM-DD', true).isValid()) {
        fail(`${name} must be a date as YYYY-MM-DD.`)
    }
    return text
}

/**
 * Pure: the day keys to read, newest first. Defaults: the last DEFAULT_DAYS days through today in
 * the user's time zone (today's day is still open: no outcomes yet).
 */
function resolveDayKeys({ startDate, endDate, detail, todayKey }) {
    const level = DETAIL_LEVELS.includes(detail) ? detail : DETAIL_SUMMARY
    const maxDays = level === DETAIL_SUMMARY ? MAX_SUMMARY_DAYS : MAX_DETAIL_DAYS
    const end = parseDateKey(endDate, 'endDate') || todayKey
    const startKey = parseDateKey(startDate, 'startDate')
    const endMoment = moment.utc(end, 'YYYY-MM-DD')
    const startMoment = startKey
        ? moment.utc(startKey, 'YYYY-MM-DD')
        : endMoment.clone().subtract(Math.min(DEFAULT_DAYS, maxDays) - 1, 'days')
    if (startMoment.isAfter(endMoment)) fail('startDate must not be after endDate.')
    const span = endMoment.diff(startMoment, 'days') + 1
    if (span > maxDays) {
        fail(
            level === DETAIL_SUMMARY
                ? `At most ${MAX_SUMMARY_DAYS} days per call.`
                : `At most ${MAX_DETAIL_DAYS} days per call with detail "${level}"; use detail "summary" for longer ranges.`
        )
    }
    const keys = []
    for (let day = endMoment.clone(); !day.isBefore(startMoment); day.subtract(1, 'day')) {
        keys.push(day.format('YYYY-MM-DD'))
    }
    return { level, keys }
}

/** Pure: one day for the answer. Fields the dataset does not have yet stay out rather than null. */
function mapDay(key, data, { level, events = null }) {
    const closed = isFiniteNumber(data.closedAt)
    const day = {
        date: key,
        schemaVersion: data.schemaVersion || 1,
        snapshotLocalTime: data.snapshotLocalTime || null,
        snapshotAt: isFiniteNumber(data.snapshotAt) ? data.snapshotAt : null,
        closed,
        taskCount: isFiniteNumber(data.taskCount) ? data.taskCount : (data.tasks || []).length,
        truncated: data.truncated === true,
        projectCount: isFiniteNumber(data.projectCount) ? data.projectCount : null,
        counts: closed ? data.counts || null : null,
        addedCounts: closed ? data.addedCounts || null : null,
        postponeEventCount: closed && isFiniteNumber(data.postponeEventCount) ? data.postponeEventCount : null,
        predictionDays: isFiniteNumber(data.predictionDays) ? data.predictionDays : null,
        predictionScore: closed ? data.predictionScore || null : null,
        // From schema 4 on (AT-3177): left out on earlier days.
        ...(data.predictionReliability && { predictionReliability: data.predictionReliability }),
        ...(closed && data.suggestionCounts && { suggestionCounts: data.suggestionCounts }),
    }
    if (level !== DETAIL_SUMMARY) {
        day.tasks = Array.isArray(data.tasks) ? data.tasks : []
        day.addedTasks = closed && Array.isArray(data.addedTasks) ? data.addedTasks : []
    }
    if (level === DETAIL_ALL) day.events = events || []
    return day
}

const mapEvent = event => ({
    at: isFiniteNumber(event.at) ? event.at : null,
    key: event.key || null,
    name: event.task?.name || null,
    from: isFiniteNumber(event.from) ? event.from : null,
    to: isFiniteNumber(event.to) ? event.to : null,
    toSomeday: event.toSomeday === true,
    isObservedTask: event.isObservedTask === true,
    editorId: event.editorId || null,
    editionDate: isFiniteNumber(event.editionDate) ? event.editionDate : null,
})

/**
 * The requesting user's inbox days, newest first. `userData` is the user's document (for the time
 * zone); `now` decides "today".
 */
async function getInboxDays({ db, userId, userData = {}, startDate, endDate, detail, now = Date.now() }) {
    if (!userId) fail('A signed-in user is required.')
    const { resolveTimezoneContext, getMomentInTimezone } = autoPostpone()
    const timezoneContext = resolveTimezoneContext(userData)
    const todayKey = getMomentInTimezone(now, timezoneContext).format('YYYY-MM-DD')
    const { level, keys } = resolveDayKeys({ startDate, endDate, detail, todayKey })

    const base = `users/${userId}/${INBOX_DAYS_COLLECTION}`
    const snapshots = await Promise.all(keys.map(key => db.doc(`${base}/${key}`).get()))
    const found = keys
        .map((key, index) => ({ key, snapshot: snapshots[index] }))
        .filter(({ snapshot }) => snapshot.exists && Array.isArray(snapshot.data()?.tasks))

    const eventsByKey = new Map()
    if (level === DETAIL_ALL) {
        const eventSnapshots = await Promise.all(found.map(({ key }) => db.collection(`${base}/${key}/events`).get()))
        found.forEach(({ key }, index) => {
            const events = eventSnapshots[index].docs.map(doc => mapEvent(doc.data() || {}))
            eventsByKey.set(
                key,
                events.sort((a, b) => (a.at || 0) - (b.at || 0))
            )
        })
    }

    const days = found.map(({ key, snapshot }) =>
        mapDay(key, snapshot.data() || {}, { level, events: eventsByKey.get(key) })
    )
    return {
        detail: level,
        startDate: keys[keys.length - 1],
        endDate: keys[0],
        today: todayKey,
        daysRequested: keys.length,
        daysFound: days.length,
        missingDates: keys.filter(key => !found.some(day => day.key === key)),
        days,
        notes: [
            'A day lists the tasks that were on Today at its start (tasks) with what happened to each by the end of the day (outcome.result: done, postponed, left or gone). Today has no outcomes until the next day closes it.',
            'Schema 1 days (before 2026-12-02) have no people, project-order or milestone features, and their waitingForOther is always false.',
            'Tasks created and finished on the same day never appear; count real completions for capacity.',
            'From schema 3 (2026-12-02 on) every task has a silent prediction (rec keep/postpone/someday, conf, pDone, pTriage, basis, hardLimits) and a closed day has predictionScore (triage precision and recall, done misses, calibration, by origin and by postpone count). Since 2026-12-07 (scores with hitRule "sameDay") a hit is a move off Today by the user at any time that day and only pTriage >= 0.8 is predicted postpone; earlier scores counted only moves before 11:00 and used 0.5.',
            'From schema 4 on, prediction.preselect marks the postpone predictions that start ticked in the postpone block of "Plan my day" (predictionReliability holds the done misses per project behind it). A closed day has suggestionCounts and, per task the user reviewed there, suggestion (accepted, suggestedDestination, destination): moves confirmed there are not unprompted moves, so keep them apart when judging the prediction.',
        ],
    }
}

module.exports = {
    DETAIL_LEVELS,
    DEFAULT_DAYS,
    MAX_SUMMARY_DAYS,
    MAX_DETAIL_DAYS,
    resolveDayKeys,
    mapDay,
    getInboxDays,
}
