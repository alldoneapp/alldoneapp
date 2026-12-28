jest.mock('../Utils/HelperFunctionsCloud', () => ({ BACKLOG_DATE_NUMERIC: Number.MAX_SAFE_INTEGER }))

const {
    buildPredictionModel,
    buildReliability,
    getHardLimits,
    isPreselected,
    labelEntry,
    loadHistoryDays,
    postponedBucket,
    predictEntry,
    scorePredictions,
    TRIAGE_THRESHOLD,
} = require('./inboxDayPrediction')

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const BACKLOG = Number.MAX_SAFE_INTEGER
const BERLIN_OFFSET = 60 // minutes, winter
// Tue 1 Dec 2026 00:00 in Berlin.
const DEC_1 = Date.UTC(2026, 10, 30, 23)
const NOW = DEC_1 + 5 * 60 * 1000

const morning = dayStart => dayStart + 8 * HOUR // 08:00 Berlin
const evening = dayStart => dayStart + 19 * HOUR // 19:00 Berlin

const entry = fields => ({
    key: 'p1:t',
    projectId: 'p1',
    origin: 'self',
    timesPostponed: 6,
    priority: 'none',
    created: DEC_1 - 30 * DAY,
    ...fields,
})

const done = () => ({ result: 'done' })
const swiped = (at, dueDate = at + DAY) => ({ result: 'postponed', lastPostponedAt: at, dueDate })
const left = () => ({ result: 'left' })

// A closed day `daysBack` before Dec 1 holding `tasks` (entries with outcomes).
const closedDay = (daysBack, tasks) => {
    const start = DEC_1 - daysBack * DAY
    return { snapshotAt: start + 5 * 60 * 1000, closedAt: start + DAY, timezoneOffset: BERLIN_OFFSET, tasks, start }
}

describe('labelEntry', () => {
    const day = DEC_1 - DAY
    test('a morning move is triage, an evening move is not', () => {
        expect(labelEntry(entry({ outcome: swiped(morning(day)) }), { timezoneOffset: BERLIN_OFFSET })).toEqual({
            done: false,
            postponed: true,
            morningPostpone: true,
            someday: false,
        })
        expect(labelEntry(entry({ outcome: swiped(evening(day)) }), { timezoneOffset: BERLIN_OFFSET })).toMatchObject({
            postponed: true,
            morningPostpone: false,
        })
        // 10:30 UTC is 11:30 in Berlin: past the cutoff.
        expect(
            labelEntry(entry({ outcome: swiped(day + 11.5 * HOUR) }), { timezoneOffset: BERLIN_OFFSET })
        ).toMatchObject({ morningPostpone: false })
    })

    test('someday, done, and nothing to learn from', () => {
        expect(labelEntry(entry({ outcome: swiped(morning(day), BACKLOG) }), {})).toMatchObject({ someday: true })
        expect(labelEntry(entry({ outcome: done() }), {})).toMatchObject({ done: true, postponed: false })
        expect(labelEntry(entry({ outcome: { result: 'gone' } }), {})).toBeNull()
        expect(labelEntry(entry({}), {})).toBeNull()
    })
})

describe('postponedBucket', () => {
    test('groups the postpone count', () => {
        expect([0, 1, 2, 3, 5, 6, 50].map(postponedBucket)).toEqual(['0', '1-2', '1-2', '3-5', '3-5', '6+', '6+'])
    })
})

describe('getHardLimits', () => {
    test('must, focus, meetings, milestones at risk, someone waiting and brand-new tasks', () => {
        expect(getHardLimits(entry({}), { now: NOW })).toEqual([])
        expect(
            getHardLimits(
                entry({
                    priority: 'must_do',
                    isFocus: true,
                    origin: 'calendar',
                    milestoneAtRisk: true,
                    othersWaiting: true,
                    timesPostponed: 0,
                    created: NOW - 10 * HOUR,
                }),
                { now: NOW }
            )
        ).toEqual(['must', 'focus', 'calendar', 'milestoneAtRisk', 'othersWaiting', 'new'])
        expect(getHardLimits(entry({ timesPostponed: 1, created: NOW - HOUR }), { now: NOW })).toEqual([])
    })
})

describe('predictEntry', () => {
    // Ten days: the 6+ times postponed "zombie" is swiped every morning; the fresh "work" task is done.
    const history = () =>
        Array.from({ length: 10 }, (_, index) => {
            const daysBack = index + 1
            const start = DEC_1 - daysBack * DAY
            return closedDay(daysBack, [
                entry({ key: 'p1:zombie', timesPostponed: 6 + index, outcome: swiped(morning(start)) }),
                entry({ key: 'p1:idea', timesPostponed: 8, outcome: swiped(morning(start), BACKLOG) }),
                entry({ key: 'p2:work', projectId: 'p2', timesPostponed: 0, outcome: done() }),
                entry({ key: 'p2:late', projectId: 'p2', timesPostponed: 1, outcome: swiped(evening(start)) }),
            ])
        })

    test('without a closed day nothing is predicted', () => {
        expect(predictEntry(buildPredictionModel([], { now: NOW }), entry({}), { now: NOW })).toEqual({
            rec: 'keep',
            conf: null,
            pDone: null,
            pTriage: null,
            pSomeday: null,
            basis: 'none',
            n: 0,
            hardLimits: [],
        })
    })

    test('a task swiped every morning is predicted postponed, from its own history', () => {
        const model = buildPredictionModel(history(), { now: NOW })
        expect(model.days).toBe(10)
        const prediction = predictEntry(model, entry({ key: 'p1:zombie', timesPostponed: 16 }), { now: NOW })
        expect(prediction).toMatchObject({ rec: 'postpone', basis: 'task', hardLimits: [] })
        expect(prediction.conf).toBeGreaterThan(0.8)
        expect(prediction.pDone).toBeLessThan(0.1)
    })

    test('a task moved to Someday every time is predicted someday', () => {
        const model = buildPredictionModel(history(), { now: NOW })
        expect(predictEntry(model, entry({ key: 'p1:idea', timesPostponed: 9 }), { now: NOW }).rec).toBe('someday')
    })

    test('evening moves are not morning triage; done tasks are kept', () => {
        const model = buildPredictionModel(history(), { now: NOW })
        expect(
            predictEntry(model, entry({ key: 'p2:late', projectId: 'p2', timesPostponed: 1 }), { now: NOW })
        ).toMatchObject({ rec: 'keep' })
        const work = predictEntry(model, entry({ key: 'p2:work', projectId: 'p2', timesPostponed: 0 }), { now: NOW })
        expect(work.rec).toBe('keep')
        expect(work.pDone).toBeGreaterThan(0.8)
    })

    test('an unseen task leans on its group, a small group on everything', () => {
        const model = buildPredictionModel(history(), { now: NOW })
        const unseen = predictEntry(model, entry({ key: 'p1:new-zombie', timesPostponed: 7 }), { now: NOW })
        expect(unseen).toMatchObject({ basis: 'segment', rec: 'postpone' })
        const otherProject = predictEntry(model, entry({ key: 'p9:x', projectId: 'p9', origin: 'email' }), { now: NOW })
        expect(otherProject.basis).toBe('all')
    })

    test('below the 0.8 bar a task is kept, even when it is mostly swiped', () => {
        // Swiped on three of the last five mornings, done on the other two.
        const days = [5, 4, 3, 2, 1].map(back =>
            closedDay(back, [
                entry({
                    key: 'p1:t',
                    outcome: back % 2 === 1 ? swiped(morning(DEC_1 - back * DAY)) : done(),
                }),
            ])
        )
        const prediction = predictEntry(buildPredictionModel(days, { now: NOW }), entry({ key: 'p1:t' }), { now: NOW })
        expect(prediction.pTriage).toBeGreaterThan(0.5)
        expect(prediction.pTriage).toBeLessThan(TRIAGE_THRESHOLD)
        expect(prediction).toMatchObject({ rec: 'keep' })
        expect(prediction.conf).toBeCloseTo(1 - prediction.pTriage, 3)
    })

    test('a hard limit keeps the task, whatever the statistics say', () => {
        const model = buildPredictionModel(history(), { now: NOW })
        const prediction = predictEntry(model, entry({ key: 'p1:zombie', priority: 'must_do' }), { now: NOW })
        expect(prediction).toMatchObject({ rec: 'keep', hardLimits: ['must'] })
        expect(prediction.pTriage).toBeGreaterThan(0.8)
    })

    test('newer days count more', () => {
        // The task was done 20 days ago and swiped each of the last 3 mornings.
        const days = [
            closedDay(20, [entry({ key: 'p1:t', outcome: done() })]),
            closedDay(19, [entry({ key: 'p1:t', outcome: done() })]),
            closedDay(18, [entry({ key: 'p1:t', outcome: done() })]),
            ...[3, 2, 1].map(back =>
                closedDay(back, [entry({ key: 'p1:t', outcome: swiped(morning(DEC_1 - back * DAY)) })])
            ),
        ]
        const prediction = predictEntry(buildPredictionModel(days, { now: NOW }), entry({ key: 'p1:t' }), { now: NOW })
        expect(prediction.pTriage).toBeGreaterThan(prediction.pDone)
    })

    test('open days and gone tasks are not learned from', () => {
        const open = { ...closedDay(1, [entry({ outcome: done() })]), closedAt: null }
        const gone = closedDay(2, [entry({ outcome: { result: 'gone' } })])
        expect(buildPredictionModel([open, gone], { now: NOW })).toMatchObject({ days: 0, all: { n: 0 } })
    })
})

describe('scorePredictions', () => {
    const day = DEC_1 - DAY
    const predicted = (rec, conf, fields) =>
        entry({ prediction: { rec, conf, pDone: rec === 'keep' ? 0.6 : 0.05, basis: 'segment' }, ...fields })

    test('triage precision, recall, done misses, calibration and segments', () => {
        const score = scorePredictions(
            [
                predicted('postpone', 0.92, { outcome: swiped(morning(day)) }), // hit
                predicted('someday', 0.81, { outcome: swiped(morning(day), BACKLOG) }), // hit, someday hit
                predicted('postpone', 0.75, { outcome: done(), origin: 'email' }), // done miss
                predicted('postpone', 0.85, { outcome: swiped(evening(day)) }), // evening: a hit, not a morning hit
                predicted('keep', 0.7, { outcome: swiped(morning(day)) }), // missed triage
                predicted('keep', 0.8, { outcome: done() }),
                predicted('keep', 0.8, { outcome: left() }),
                predicted('keep', 0.8, { outcome: { result: 'gone' } }), // not scored
                entry({ prediction: { rec: 'keep', basis: 'none', pDone: null }, outcome: done() }), // not scored
            ],
            { timezoneOffset: BERLIN_OFFSET }
        )
        expect(score).toMatchObject({
            scored: 7,
            predictedPostpone: 4,
            hitRule: 'sameDay',
            threshold: 0.8,
            triageHits: 3,
            userPostpones: 4,
            morningHits: 2,
            morningPostpones: 3,
            doneMisses: 1,
            triagePrecision: 0.75,
            triageRecall: 0.75,
            morningPrecision: 0.5,
            doneMissRate: 0.25,
            done: 2,
            doneMissShareOfDone: 0.5,
            predictedSomeday: 1,
            somedayHits: 1,
            calibration: {
                0.9: { n: 1, hits: 1 },
                0.8: { n: 2, hits: 2 },
                0.7: { n: 1, hits: 0 },
            },
        })
        expect(score.byOrigin.email).toMatchObject({ scored: 1, predictedPostpone: 1, doneMisses: 1, doneMissRate: 1 })
        expect(score.byPostponedBucket['6+'].scored).toBe(7)
        expect(score.brierDone).toBeGreaterThan(0)
    })

    test('nothing to score gives empty rates, not zeros', () => {
        expect(scorePredictions([], {})).toMatchObject({
            scored: 0,
            triagePrecision: null,
            doneMissRate: null,
            brierDone: null,
        })
    })
})

describe('loadHistoryDays', () => {
    test('reads the previous days of the user, newest first, skipping missing ones', async () => {
        const reads = []
        const docs = { 'users/u1/inboxDays/2026-11-30': { tasks: [] }, 'users/u1/inboxDays/2026-11-28': { tasks: [] } }
        const db = {
            doc: path => {
                reads.push(path)
                return { get: async () => ({ exists: path in docs, data: () => docs[path] }) }
            },
        }
        const days = await loadHistoryDays({ db, userId: 'u1', localDateKey: '2026-12-01', days: 3 })
        expect(reads).toEqual([
            'users/u1/inboxDays/2026-11-30',
            'users/u1/inboxDays/2026-11-29',
            'users/u1/inboxDays/2026-11-28',
        ])
        expect(days).toHaveLength(2)
    })
})

describe('preselection for "Plan my day" (AT-3177)', () => {
    const predicted = (projectId, outcome, pTriage = 0.9) =>
        entry({ projectId, key: `${projectId}:t`, outcome, prediction: { rec: 'postpone', pTriage } })
    const history = [
        closedDay(1, [
            ...Array.from({ length: 40 }, () => predicted('team', swiped(morning(DEC_1 - DAY)))),
            ...Array.from({ length: 34 }, () => predicted('work', swiped(morning(DEC_1 - DAY)))),
            ...Array.from({ length: 6 }, () => predicted('work', done())),
            predicted('team', done(), 0.6), // predicted under the old, lower bar: not counted
            entry({ projectId: 'team', outcome: done(), prediction: { rec: 'keep', pTriage: 0.1 } }),
        ]),
    ]
    const postpone = { rec: 'postpone' }

    test('counts how often a sure postpone was done after all, per project', () => {
        expect(buildReliability(history)).toEqual({
            n: 80,
            doneMisses: 6,
            projects: { team: { n: 40, doneMisses: 0 }, work: { n: 40, doneMisses: 6 } },
        })
        expect(buildReliability([{ ...history[0], closedAt: undefined }]).n).toBe(0)
    })

    test('preselects only in projects where that was rare', () => {
        const reliability = buildReliability(history)
        expect(isPreselected(reliability, entry({ projectId: 'team' }), postpone)).toBe(true)
        expect(isPreselected(reliability, entry({ projectId: 'work' }), postpone)).toBe(false)
        // A project without history leans on the overall share (7.5 % here).
        expect(isPreselected(reliability, entry({ projectId: 'new' }), postpone)).toBe(false)
        expect(isPreselected(reliability, entry({ projectId: 'team' }), { rec: 'keep' })).toBe(false)
        expect(isPreselected({ n: 19, doneMisses: 0, projects: {} }, entry({}), postpone)).toBe(false)
    })
})
