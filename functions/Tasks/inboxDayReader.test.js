const moment = require('moment-timezone')

jest.mock('./inboxDayDataset', () => ({ INBOX_DAYS_COLLECTION: 'inboxDays' }))
jest.mock('./autoPostponeTasksCloud', () => ({
    resolveTimezoneContext: userData => ({ zoneName: userData.timezone || 'UTC', offsetMinutes: null }),
    getMomentInTimezone: (timestamp, context) => require('moment-timezone').tz(timestamp, context.zoneName),
}))

const { getInboxDays, mapDay, resolveDayKeys } = require('./inboxDayReader')

// Tue 1 Dec 2026, 09:00 in Berlin.
const NOW = moment.tz('2026-12-01 09:00', 'Europe/Berlin').valueOf()
const userData = { timezone: 'Europe/Berlin' }

function buildDb(docs) {
    const snapshotOf = (path, data) => ({ id: path.split('/').pop(), exists: data !== undefined, data: () => data })
    return {
        reads: [],
        doc(path) {
            this.reads.push(path)
            return { get: async () => snapshotOf(path, docs[path]) }
        },
        collection(path) {
            return {
                get: async () => ({
                    docs: Object.entries(docs)
                        .filter(
                            ([docPath]) =>
                                docPath.startsWith(`${path}/`) && !docPath.slice(path.length + 1).includes('/')
                        )
                        .map(([docPath, data]) => snapshotOf(docPath, data)),
                }),
            }
        },
    }
}

const closedDay = {
    schemaVersion: 2,
    snapshotLocalTime: '00:01',
    snapshotAt: 100,
    taskCount: 2,
    projectCount: 4,
    truncated: false,
    tasks: [
        { key: 'p1:a', name: 'A', outcome: { result: 'done' } },
        { key: 'p1:b', name: 'B', outcome: { result: 'postponed' } },
    ],
    addedTasks: [{ key: 'p1:c', name: 'C', outcome: { result: 'left' } }],
    closedAt: 200,
    counts: { listed: 2, done: 1, postponed: 1, left: 0, gone: 0 },
    addedCounts: { listed: 1, done: 0, postponed: 0, left: 1, gone: 0 },
    postponeEventCount: 1,
}
const openDay = { schemaVersion: 2, snapshotLocalTime: '00:01', taskCount: 1, tasks: [{ key: 'p1:d', name: 'D' }] }

describe('resolveDayKeys', () => {
    test('defaults to the last 7 days through today, newest first', () => {
        expect(resolveDayKeys({ todayKey: '2026-12-01' })).toEqual({
            level: 'summary',
            keys: ['2026-12-01', '2026-11-30', '2026-11-29', '2026-11-28', '2026-11-27', '2026-11-26', '2026-11-25'],
        })
        expect(
            resolveDayKeys({ startDate: '2026-11-29', endDate: '2026-11-30', detail: 'all', todayKey: '2026-12-01' })
        ).toEqual({ level: 'all', keys: ['2026-11-30', '2026-11-29'] })
    })

    test('caps the range: 62 days for summary, 7 with tasks', () => {
        expect(resolveDayKeys({ startDate: '2026-10-01', todayKey: '2026-12-01' }).keys).toHaveLength(62)
        expect(() => resolveDayKeys({ startDate: '2026-09-30', todayKey: '2026-12-01' })).toThrow('62 days')
        expect(() => resolveDayKeys({ startDate: '2026-11-24', detail: 'tasks', todayKey: '2026-12-01' })).toThrow(
            'use detail "summary"'
        )
    })

    test('rejects bad dates and reversed ranges', () => {
        expect(() => resolveDayKeys({ startDate: '1.12.2026', todayKey: '2026-12-01' })).toThrow('YYYY-MM-DD')
        expect(() => resolveDayKeys({ endDate: '2026-02-30', todayKey: '2026-12-01' })).toThrow('YYYY-MM-DD')
        expect(() => resolveDayKeys({ startDate: '2026-12-02', todayKey: '2026-12-01' })).toThrow('not be after')
    })
})

describe('mapDay', () => {
    test('summary keeps the counts only; an open day has none', () => {
        expect(mapDay('2026-11-30', closedDay, { level: 'summary' })).toEqual({
            date: '2026-11-30',
            schemaVersion: 2,
            snapshotLocalTime: '00:01',
            snapshotAt: 100,
            closed: true,
            taskCount: 2,
            truncated: false,
            projectCount: 4,
            counts: closedDay.counts,
            addedCounts: closedDay.addedCounts,
            postponeEventCount: 1,
            predictionDays: null,
            predictionScore: null,
        })
        expect(mapDay('2026-12-01', openDay, { level: 'summary' })).toMatchObject({
            closed: false,
            counts: null,
            projectCount: null,
        })
    })

    test('tasks adds the entries with their outcomes', () => {
        const day = mapDay('2026-11-30', closedDay, { level: 'tasks' })
        expect(day.tasks).toEqual(closedDay.tasks)
        expect(day.addedTasks).toEqual(closedDay.addedTasks)
        expect(day.events).toBeUndefined()
    })
})

describe('getInboxDays', () => {
    const base = 'users/u1/inboxDays'

    test('reads only the requesting user days, reports missing ones', async () => {
        const db = buildDb({
            [`${base}/2026-11-30`]: closedDay,
            [`${base}/2026-12-01`]: openDay,
            [`${base}/2026-11-29`]: { closedAt: 5 }, // events only, no snapshot: not a day
            'users/u2/inboxDays/2026-11-30': closedDay,
        })
        const result = await getInboxDays({
            db,
            userId: 'u1',
            userData,
            startDate: '2026-11-29',
            now: NOW,
        })
        expect(db.reads.every(path => path.startsWith(`${base}/`))).toBe(true)
        expect(result).toMatchObject({
            detail: 'summary',
            startDate: '2026-11-29',
            endDate: '2026-12-01',
            today: '2026-12-01',
            daysRequested: 3,
            daysFound: 2,
            missingDates: ['2026-11-29'],
        })
        expect(result.days.map(day => day.date)).toEqual(['2026-12-01', '2026-11-30'])
    })

    test('detail all adds the moves off Today in time order', async () => {
        const db = buildDb({
            [`${base}/2026-11-30`]: closedDay,
            [`${base}/2026-11-30/events/e2`]: { at: 20, key: 'p1:b', from: 1, to: 2, task: { name: 'B' } },
            [`${base}/2026-11-30/events/e1`]: {
                at: 10,
                key: 'p1:x',
                from: 1,
                to: Number.MAX_SAFE_INTEGER,
                toSomeday: true,
                editorId: 'u1',
                editionDate: 9,
                task: { name: 'X' },
            },
        })
        const result = await getInboxDays({
            db,
            userId: 'u1',
            userData,
            startDate: '2026-11-30',
            endDate: '2026-11-30',
            detail: 'all',
            now: NOW,
        })
        expect(result.days[0].events).toEqual([
            {
                at: 10,
                key: 'p1:x',
                name: 'X',
                from: 1,
                to: Number.MAX_SAFE_INTEGER,
                toSomeday: true,
                isObservedTask: false,
                editorId: 'u1',
                editionDate: 9,
            },
            {
                at: 20,
                key: 'p1:b',
                name: 'B',
                from: 1,
                to: 2,
                toSomeday: false,
                isObservedTask: false,
                editorId: null,
                editionDate: null,
            },
        ])
    })

    test('"today" is the user local day', async () => {
        const db = buildDb({})
        // 23:30 UTC on 30 Nov is already 1 Dec in Berlin.
        const lateUtc = Date.UTC(2026, 10, 30, 23, 30)
        expect(await getInboxDays({ db, userId: 'u1', userData, now: lateUtc })).toMatchObject({
            today: '2026-12-01',
        })
        expect(await getInboxDays({ db, userId: 'u1', userData: {}, now: lateUtc })).toMatchObject({
            today: '2026-11-30',
        })
    })

    test('needs a user', async () => {
        await expect(getInboxDays({ db: buildDb({}), userId: null, now: NOW })).rejects.toThrow('signed-in user')
    })
})

describe('mapDay with predictions', () => {
    test('shows how many days the predictions learned from and, once closed, their score', () => {
        const score = { scored: 90, triagePrecision: 0.8 }
        expect(
            mapDay('2026-12-02', { ...closedDay, predictionDays: 5, predictionScore: score }, { level: 'summary' })
        ).toMatchObject({ predictionDays: 5, predictionScore: score })
        expect(mapDay('2026-12-03', { ...openDay, predictionDays: 6 }, { level: 'summary' })).toMatchObject({
            predictionDays: 6,
            predictionScore: null,
        })
    })
})
