'use strict'

const moment = require('moment-timezone')

const { BACKLOG_DATE_NUMERIC } = require('../Utils/HelperFunctionsCloud')

/**
 * Phase 1 of "Besseres Auto-Postpone" (AT-3168 prediction, AT-3169 hit rate): a silent test run.
 * Nothing here changes a task or is shown to the user.
 *
 * At each night's snapshot every Today entry gets a `prediction`: keep, postpone short-term or
 * demote to Someday, with a confidence and the basis it came from. Stage 1 is plain statistics over
 * the user's own closed days (no model call): what became of similar tasks, from the most specific
 * group with data to the broadest, each level shrunk towards the next broader one, newer days
 * weighted more. When the day is closed the next night, `scorePredictions` compares the
 * predictions with what the user did and stores the hit rates on the day.
 *
 * Two targets, scored separately (concept review 2026-11-27):
 *   - morning triage (Phase 3, automation): was the task moved off Today by the user in the
 *     morning (before MORNING_CUTOFF_HOUR local time)? Evening moves mean "no time left".
 *   - completion (Phase 2, filling the day): was it done that day?
 * Predictions only ever use earlier days, so every score is out of sample.
 */

const HISTORY_DAYS = 28
const HALF_LIFE_DAYS = 14 // a day four weeks back counts a quarter
const PRIOR_STRENGTH = 20 // a group with fewer than ~20 cases leans on the broader one
const TASK_PRIOR_STRENGTH = 3 // a task's own history counts after a few days
const MORNING_CUTOFF_HOUR = 11
const NEW_TASK_HOURS = 48
const DAY_MS = 24 * 60 * 60 * 1000

const REC_KEEP = 'keep'
const REC_POSTPONE = 'postpone'
const REC_SOMEDAY = 'someday'

const HARD_MUST = 'must'
const HARD_FOCUS = 'focus'
const HARD_CALENDAR = 'calendar'
const HARD_MILESTONE = 'milestoneAtRisk'
const HARD_OTHERS_WAITING = 'othersWaiting'
const HARD_NEW = 'new'

const LABELS = ['done', 'postponed', 'morningPostpone', 'someday']

const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value)
const round = (value, digits = 3) => (isFiniteNumber(value) ? Number(value.toFixed(digits)) : null)

/** Pure: 0, 1–2, 3–5 or 6+ earlier postpones. */
function postponedBucket(timesPostponed) {
    const count = Number(timesPostponed) || 0
    if (count <= 0) return '0'
    if (count <= 2) return '1-2'
    if (count <= 5) return '3-5'
    return '6+'
}

/**
 * Pure: what the user did with a listed entry of a closed day, or null when it cannot be learned
 * from (no outcome yet, or the task left the user's Today another way).
 */
function labelEntry(entry, { timezoneOffset = 0 } = {}) {
    const outcome = entry?.outcome
    if (!outcome || !outcome.result || outcome.result === 'gone') return null
    const postponed = outcome.result === 'postponed'
    const movedAt = postponed && isFiniteNumber(outcome.lastPostponedAt) ? outcome.lastPostponedAt : null
    const morningPostpone =
        movedAt !== null &&
        moment
            .utc(movedAt)
            .utcOffset(Number(timezoneOffset) || 0)
            .hour() < MORNING_CUTOFF_HOUR
    return {
        done: outcome.result === 'done',
        postponed,
        morningPostpone,
        someday: postponed && isFiniteNumber(outcome.dueDate) && outcome.dueDate >= BACKLOG_DATE_NUMERIC,
    }
}

const groupKey = entry => `${entry.origin || 'self'}|${postponedBucket(entry.timesPostponed)}`
const segmentKey = entry => `${entry.projectId}|${groupKey(entry)}`

const emptyCounts = () => ({ n: 0, done: 0, postponed: 0, morningPostpone: 0, someday: 0 })

function addTo(map, key, labels, weight) {
    const counts = map.get(key) || emptyCounts()
    counts.n += weight
    LABELS.forEach(label => {
        if (labels[label]) counts[label] += weight
    })
    map.set(key, counts)
}

/**
 * Pure: the weighted counts the predictions are drawn from. `days` are closed inbox-day documents
 * (each with `tasks`, `timezoneOffset`, `snapshotAt`), any order; `now` sets the recency weights.
 */
function buildPredictionModel(days, { now }) {
    const model = { all: emptyCounts(), groups: new Map(), segments: new Map(), tasks: new Map(), days: 0 }
    ;(days || []).forEach(day => {
        if (!day || !Array.isArray(day.tasks) || !isFiniteNumber(day.closedAt)) return
        const ageDays = isFiniteNumber(day.snapshotAt) ? Math.max(0, (now - day.snapshotAt) / DAY_MS) : 0
        const weight = Math.pow(0.5, ageDays / HALF_LIFE_DAYS)
        let used = false
        day.tasks.forEach(entry => {
            const labels = labelEntry(entry, { timezoneOffset: day.timezoneOffset })
            if (!labels) return
            used = true
            model.all.n += weight
            LABELS.forEach(label => {
                if (labels[label]) model.all[label] += weight
            })
            addTo(model.groups, groupKey(entry), labels, weight)
            addTo(model.segments, segmentKey(entry), labels, weight)
            addTo(model.tasks, entry.key, labels, weight)
        })
        if (used) model.days++
    })
    return model
}

/** Pure: the hard limits that keep a task on Today whatever the statistics say. */
function getHardLimits(entry, { now }) {
    const limits = []
    if (entry.priority === 'must_do') limits.push(HARD_MUST)
    if (entry.isFocus) limits.push(HARD_FOCUS)
    if (entry.origin === 'calendar') limits.push(HARD_CALENDAR)
    if (entry.milestoneAtRisk) limits.push(HARD_MILESTONE)
    if (entry.othersWaiting) limits.push(HARD_OTHERS_WAITING)
    if (
        !(Number(entry.timesPostponed) > 0) &&
        isFiniteNumber(entry.created) &&
        now - entry.created < NEW_TASK_HOURS * 60 * 60 * 1000
    ) {
        limits.push(HARD_NEW)
    }
    return limits
}

const shrink = (counts, label, prior, strength) =>
    counts ? (counts[label] + strength * prior) / (counts.n + strength) : prior

/**
 * Pure: the prediction for one Today entry. Without any closed day there is nothing to learn from:
 * `basis: 'none'`, no probabilities, and the entry counts as "keep" without a confidence.
 */
function predictEntry(model, entry, { now }) {
    const hardLimits = getHardLimits(entry, { now })
    if (!model || model.all.n <= 0) {
        return {
            rec: REC_KEEP,
            conf: null,
            pDone: null,
            pTriage: null,
            pSomeday: null,
            basis: 'none',
            n: 0,
            hardLimits,
        }
    }

    const group = model.groups.get(groupKey(entry))
    const segment = model.segments.get(segmentKey(entry))
    const task = model.tasks.get(entry.key)
    const probability = label => {
        const global = (model.all[label] + 0.5) / (model.all.n + 1)
        const inGroup = shrink(group, label, global, PRIOR_STRENGTH)
        const inSegment = shrink(segment, label, inGroup, PRIOR_STRENGTH)
        return shrink(task, label, inSegment, TASK_PRIOR_STRENGTH)
    }
    const pDone = probability('done')
    const pTriage = probability('morningPostpone')
    const pPostponed = probability('postponed')
    const pSomeday = probability('someday')
    const [basis, support] = task
        ? ['task', task.n]
        : segment
          ? ['segment', segment.n]
          : group
            ? ['group', group.n]
            : ['all', model.all.n]

    let rec = REC_KEEP
    let conf = 1 - pTriage
    if (hardLimits.length === 0 && pTriage >= 0.5) {
        rec = pPostponed > 0 && pSomeday / pPostponed >= 0.5 ? REC_SOMEDAY : REC_POSTPONE
        conf = pTriage
    }
    return {
        rec,
        conf: round(conf),
        pDone: round(pDone),
        pTriage: round(pTriage),
        pSomeday: round(pSomeday),
        basis,
        n: round(support, 1),
        hardLimits,
    }
}

const ratio = (part, whole) => (whole > 0 ? round(part / whole) : null)

const emptyTally = () => ({ scored: 0, predictedPostpone: 0, triageHits: 0, morningPostpones: 0, doneMisses: 0 })

function tallyInto(tally, predicted, labels) {
    tally.scored++
    if (labels.morningPostpone) tally.morningPostpones++
    if (predicted) {
        tally.predictedPostpone++
        if (labels.morningPostpone) tally.triageHits++
        if (labels.done) tally.doneMisses++
    }
}

const withRates = tally => ({
    ...tally,
    triagePrecision: ratio(tally.triageHits, tally.predictedPostpone),
    triageRecall: ratio(tally.triageHits, tally.morningPostpones),
    doneMissRate: ratio(tally.doneMisses, tally.predictedPostpone),
})

/**
 * Pure: the day's hit rates. Only entries with a prediction from data (`basis` not 'none') and a
 * learnable outcome count. Triage: postpone/someday predicted vs. a morning move by the user.
 * Done misses: predicted postpone, but the task was done that day (the risk of automating it).
 * Calibration: postpone predictions by confidence decile with their hits.
 */
function scorePredictions(entries, { timezoneOffset = 0 } = {}) {
    const overall = emptyTally()
    let done = 0
    let doneMissed = 0
    let brierSum = 0
    let predictedSomeday = 0
    let somedayHits = 0
    const byOrigin = {}
    const byPostponedBucket = {}
    const calibration = {}

    ;(entries || []).forEach(entry => {
        const prediction = entry.prediction
        if (!prediction || prediction.basis === 'none' || !isFiniteNumber(prediction.pDone)) return
        const labels = labelEntry(entry, { timezoneOffset })
        if (!labels) return
        const predicted = prediction.rec === REC_POSTPONE || prediction.rec === REC_SOMEDAY

        tallyInto(overall, predicted, labels)
        const origin = entry.origin || 'self'
        const bucket = postponedBucket(entry.timesPostponed)
        byOrigin[origin] = byOrigin[origin] || emptyTally()
        byPostponedBucket[bucket] = byPostponedBucket[bucket] || emptyTally()
        tallyInto(byOrigin[origin], predicted, labels)
        tallyInto(byPostponedBucket[bucket], predicted, labels)

        if (labels.done) {
            done++
            if (predicted) doneMissed++
        }
        brierSum += Math.pow(prediction.pDone - (labels.done ? 1 : 0), 2)
        if (prediction.rec === REC_SOMEDAY) {
            predictedSomeday++
            if (labels.someday) somedayHits++
        }
        if (predicted && isFiniteNumber(prediction.conf)) {
            const decile = Math.min(9, Math.floor(prediction.conf * 10)) / 10
            const bin = (calibration[decile.toFixed(1)] = calibration[decile.toFixed(1)] || { n: 0, hits: 0 })
            bin.n++
            if (labels.morningPostpone) bin.hits++
        }
    })

    const mapValues = (object, fn) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, fn(value)]))
    return {
        ...withRates(overall),
        done,
        doneMissShareOfDone: ratio(doneMissed, done),
        brierDone: overall.scored > 0 ? round(brierSum / overall.scored, 4) : null,
        predictedSomeday,
        somedayHits,
        byOrigin: mapValues(byOrigin, withRates),
        byPostponedBucket: mapValues(byPostponedBucket, withRates),
        calibration,
    }
}

/**
 * The user's closed days before `localDateKey` (at most HISTORY_DAYS), read after the previous day
 * was closed so that yesterday counts too.
 */
async function loadHistoryDays({ db, userId, localDateKey, collection = 'inboxDays', days = HISTORY_DAYS }) {
    const keys = []
    const day = moment.utc(localDateKey, 'YYYY-MM-DD')
    for (let i = 1; i <= days; i++) keys.push(day.clone().subtract(i, 'days').format('YYYY-MM-DD'))
    const snapshots = await Promise.all(keys.map(key => db.doc(`users/${userId}/${collection}/${key}`).get()))
    return snapshots.filter(snapshot => snapshot.exists).map(snapshot => snapshot.data() || {})
}

module.exports = {
    HISTORY_DAYS,
    MORNING_CUTOFF_HOUR,
    REC_KEEP,
    REC_POSTPONE,
    REC_SOMEDAY,
    postponedBucket,
    labelEntry,
    buildPredictionModel,
    getHardLimits,
    predictEntry,
    scorePredictions,
    loadHistoryDays,
}
