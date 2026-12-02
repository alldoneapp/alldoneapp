jest.mock('../Utils/HelperFunctionsCloud', () => ({
    ESTIMATION_16_HOURS: 960,
    ESTIMATION_POINTS_VALUES: { 0: 0, 15: 1, 30: 2, 60: 3, 120: 5, 240: 8, 480: 13, 960: 21 },
}))

const { createFakeFirestore } = require('../Tests/fakeFirestore')
const { catchUpDayRateDays, runDayRateCatchUp, runDayRateRequest } = require('./dayRateCatchUp')

const projectId = 'project-1'
const userId = 'user-1'
const NOW = Date.parse('2026-12-02T10:00:00Z') // 11:00 in Berlin
const endOfBerlinDay = iso => Date.parse(`${iso}T22:59:59.999Z`) // winter time: midnight is 23:00 UTC
const anchorPath = (dayKey, uid = userId, pid = projectId) => `items/${pid}/tasks/dayRateTimeLog_${uid}_${dayKey}`

const task = (completed, minutes, calendar = true, overrides = {}) => ({
    userId,
    done: true,
    inDone: true,
    completed,
    parentId: null,
    estimations: { '-1': minutes },
    calendarData: calendar ? { start: { dateTime: new Date(completed).toISOString() } } : null,
    ...overrides,
})

// One user's days: the tasks they finished and the statistics the app saved for them.
function addDay(documents, { dateKey, noon, minutes, uid = userId, pid = projectId }) {
    minutes.forEach((value, index) => {
        documents[`items/${pid}/tasks/${dateKey}-${uid}-${index}`] = task(noon, value, value > 0, { userId: uid })
    })
    documents[`statistics/${pid}/${uid}/${dateKey}`] = {
        doneTime: minutes.reduce((total, value) => total + value, 0),
        donePoints: 10,
        doneTasks: minutes.length,
    }
}

const NOV_05 = { dateKey: '05112026', noon: Date.parse('2026-11-05T11:00:00Z') }
const NOV_29 = { dateKey: '29112026', noon: Date.parse('2026-11-29T11:00:00Z') }
const DEC_01 = { dateKey: '01122026', noon: Date.parse('2026-12-01T11:00:00Z') }
const DEC_02 = { dateKey: '02122026', noon: Date.parse('2026-12-02T09:00:00Z') }
const fiveTasks = [30, 30, 60, 30, 0]
const december1 = [60, 30, 30, 30, 30, 60, 10, 150, ...Array(17).fill(0)]

function seed({ cursor = endOfBerlinDay('2026-11-28'), version = 2, project = {}, users = {} } = {}) {
    const documents = {
        [`projects/${projectId}`]: {
            userIds: [userId],
            created: Date.parse('2026-11-01T08:00:00Z'),
            dayRateTimeLog: {
                enabled: true,
                targetMinutes: 480,
                triggerTasks: 5,
                ...(cursor ? { backfilledUntilByUser: { [userId]: cursor } } : {}),
                ...(version ? { backfillVersionByUser: { [userId]: version } } : {}),
            },
            ...project,
        },
        [`users/${userId}`]: { preferredTimezone: 'Europe/Berlin' },
        ...users,
    }
    addDay(documents, { ...NOV_05, minutes: fiveTasks })
    addDay(documents, { ...NOV_29, minutes: fiveTasks })
    addDay(documents, { ...DEC_01, minutes: december1 })
    addDay(documents, { ...DEC_02, minutes: fiveTasks })
    // The same user's work in a project without day rate does not decide which days to visit.
    addDay(documents, { dateKey: '30112026', noon: Date.parse('2026-11-30T11:00:00Z'), minutes: [600], pid: 'other' })
    return createFakeFirestore(documents)
}

const cursorOf = (db, uid = userId) => db.docs.get(`projects/${projectId}`).dayRateTimeLog.backfilledUntilByUser?.[uid]

describe('catchUpDayRateDays', () => {
    test('tops up every ended day after the cursor, leaves today running and moves the cursor to yesterday', async () => {
        const db = seed()
        await expect(catchUpDayRateDays({ db, projectId, userId, now: NOW })).resolves.toEqual({
            status: 'complete',
            days: 2,
            until: endOfBerlinDay('2026-12-01'),
        })
        expect(db.docs.get(anchorPath('20261129')).estimations['-1']).toBe(330)
        expect(db.docs.get(anchorPath('20261201')).estimations['-1']).toBe(80)
        expect(db.docs.get(`statistics/${projectId}/${userId}/01122026`).doneTime).toBe(480)
        expect(db.docs.get(anchorPath('20261202'))).toBeUndefined()
        expect(db.docs.get(anchorPath('20261105'))).toBeUndefined()
        expect(db.docs.get(`statistics/${projectId}/${userId}/02122026`).doneTime).toBe(150)
        expect(cursorOf(db)).toBe(endOfBerlinDay('2026-12-01'))

        // The next hourly run on the same day has nothing left to do.
        const writes = db.writes.length
        await expect(catchUpDayRateDays({ db, projectId, userId, now: NOW + 3600000 })).resolves.toEqual({
            status: 'current',
            days: 0,
        })
        expect(db.writes).toHaveLength(writes)
    })

    test('the first run after midnight in the user timezone picks up the day that just ended', async () => {
        const db = seed({ cursor: endOfBerlinDay('2026-12-01') })
        await expect(
            catchUpDayRateDays({ db, projectId, userId, now: Date.parse('2026-12-02T22:30:00Z') })
        ).resolves.toEqual({ status: 'current', days: 0 })
        await catchUpDayRateDays({ db, projectId, userId, now: Date.parse('2026-12-02T23:07:00Z') })
        expect(db.docs.get(anchorPath('20261202')).estimations['-1']).toBe(330)
        expect(cursorOf(db)).toBe(endOfBerlinDay('2026-12-02'))
    })

    test.each([
        ['a cursor from an older version', { version: 1 }, {}],
        ['no cursor yet', { cursor: null, version: null }, {}],
        ['a reset', {}, { fromProjectStart: true }],
    ])('%s starts at the project start', async (label, seedOptions, options) => {
        const db = seed(seedOptions)
        const result = await catchUpDayRateDays({ db, projectId, userId, now: NOW, ...options })
        expect(result).toMatchObject({ status: 'complete', days: 3 })
        expect(db.docs.get(anchorPath('20261105')).estimations['-1']).toBe(330)
        expect(db.docs.get(`projects/${projectId}`).dayRateTimeLog.backfillVersionByUser[userId]).toBe(2)
    })

    test('stops between days at the deadline and the next run continues there', async () => {
        const db = seed()
        let ticks = 0
        const clock = () => ticks++ // the second day starts after the deadline
        await expect(catchUpDayRateDays({ db, projectId, userId, now: NOW, deadline: 0.5, clock })).resolves.toEqual({
            status: 'partial',
            days: 1,
            until: endOfBerlinDay('2026-11-29'),
        })
        expect(db.docs.get(anchorPath('20261201'))).toBeUndefined()
        expect(cursorOf(db)).toBe(endOfBerlinDay('2026-11-29'))

        await catchUpDayRateDays({ db, projectId, userId, now: NOW })
        expect(db.docs.get(anchorPath('20261201')).estimations['-1']).toBe(80)
        expect(cursorOf(db)).toBe(endOfBerlinDay('2026-12-01'))
    })

    test('never moves the cursor back', async () => {
        const db = seed({ cursor: endOfBerlinDay('2026-12-01') })
        await catchUpDayRateDays({
            db,
            projectId,
            userId,
            now: Date.parse('2026-11-30T10:00:00Z'),
            fromProjectStart: true,
        })
        expect(cursorOf(db)).toBe(endOfBerlinDay('2026-12-01'))
    })

    test.each([
        ['disabled', { project: { dayRateTimeLog: { enabled: false } } }],
        ['not-member', { project: { userIds: ['someone-else'] } }],
        ['timezone', { users: { [`users/${userId}`]: {} } }],
    ])('skips a user when %s', async (reason, options) => {
        const db = seed(options)
        await expect(catchUpDayRateDays({ db, projectId, userId, now: NOW })).resolves.toEqual({
            status: 'skipped',
            reason,
            days: 0,
        })
        expect(db.writes).toHaveLength(0)
    })
})

describe('runDayRateCatchUp', () => {
    test('visits every member of every day-rate project and keeps going after a failure', async () => {
        const db = seed({
            project: { userIds: [userId, 'user-2', 'user-3'] },
            users: { 'users/user-2': { preferredTimezone: 'America/New_York' }, 'users/user-3': { timezone: 1 } },
        })
        db.docs.set('projects/no-day-rate', { userIds: [userId], dayRateTimeLog: { enabled: false } })
        const extra = {}
        addDay(extra, { ...DEC_01, minutes: fiveTasks, uid: 'user-2' })
        for (const [path, data] of Object.entries(extra)) db.docs.set(path, data)
        const collectionGroup = db.collectionGroup
        jest.spyOn(db, 'collectionGroup').mockImplementation(id => {
            if (db.collectionGroup.mock.calls.length === 1) throw new Error('index missing')
            return collectionGroup(id)
        })

        const summary = await runDayRateCatchUp({ db, now: NOW })
        expect(summary).toEqual({ projects: 1, users: 2, days: 1, failed: 1, stoppedEarly: false })
        expect(db.docs.get(anchorPath('20261201', 'user-2')).estimations['-1']).toBe(330)
        expect(cursorOf(db, 'user-2')).toBe(Date.parse('2026-12-02T04:59:59.999Z'))
        expect(cursorOf(db, 'user-3')).toBe(Date.parse('2026-12-01T22:59:59.999Z'))
    })

    test('reports a run that ran out of time', async () => {
        const db = seed()
        await expect(runDayRateCatchUp({ db, now: NOW, deadline: -1 })).resolves.toMatchObject({
            users: 0,
            stoppedEarly: true,
        })
        expect(db.writes).toHaveLength(0)
    })
})

describe('runDayRateRequest', () => {
    test('markWorked tops up the chosen day at once, even today', async () => {
        const db = seed()
        await expect(
            runDayRateRequest({ db, projectId, userId, action: 'markWorked', dateKey: '02122026', now: NOW })
        ).resolves.toEqual({ status: 'updated', doneTime: 480 })
        expect(db.docs.get(anchorPath('20261202')).genericData.manual).toBe(true)
    })

    test('reset reconciles from the project start, catchUp from the cursor', async () => {
        const reset = seed()
        await expect(
            runDayRateRequest({ db: reset, projectId, userId, action: 'reset', now: NOW })
        ).resolves.toMatchObject({
            days: 3,
        })
        const catchUp = seed()
        await expect(
            runDayRateRequest({ db: catchUp, projectId, userId, action: 'catchUp', now: NOW })
        ).resolves.toMatchObject({
            days: 2,
        })
    })
})
