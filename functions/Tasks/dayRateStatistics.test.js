jest.mock('../Utils/HelperFunctionsCloud', () => ({
    ESTIMATION_16_HOURS: 960,
    ESTIMATION_POINTS_VALUES: { 0: 0, 15: 1, 30: 2, 60: 3, 120: 5, 240: 8, 480: 13, 960: 21 },
}))

const { createFakeFirestore } = require('../Tests/fakeFirestore')
const {
    getStatisticsDay,
    reconcileDayRateStatistics,
    reconcileDayRateStatisticsOnWrite,
} = require('./dayRateStatistics')

const projectId = 'project-1'
const userId = 'user-1'
const NOW = Date.parse('2026-12-02T10:00:00Z') // 11:00 in Berlin
const paths = dateKey => {
    const dayKey = `${dateKey.slice(4)}${dateKey.slice(2, 4)}${dateKey.slice(0, 2)}`
    return {
        stats: `statistics/${projectId}/${userId}/${dateKey}`,
        anchor: `items/${projectId}/tasks/dayRateTimeLog_${userId}_${dayKey}`,
    }
}
const PAST = {
    dateKey: '17092026',
    start: Date.parse('2026-09-16T22:00:00Z'),
    noon: Date.parse('2026-09-17T12:00:00Z'),
}
const TODAY = {
    dateKey: '02122026',
    start: Date.parse('2026-12-01T23:00:00Z'),
    noon: Date.parse('2026-12-02T09:00:00Z'),
}

const task = (minutes, calendar = false, overrides = {}) => ({
    userId,
    readerIds: [userId],
    done: true,
    inDone: true,
    parentId: null,
    estimations: { '-1': minutes },
    calendarData: calendar ? { start: { dateTime: '2026-09-17T14:00:00+02:00' } } : null,
    ...overrides,
})

function fixture({
    day = PAST,
    doneTime = 510,
    tasks,
    anchor = true,
    anchorOverrides = {},
    user = { preferredTimezone: 'Europe/Berlin' },
    project = {},
} = {}) {
    const { stats, anchor: anchorPath } = paths(day.dateKey)
    const dayKey = anchorPath.slice(-8)
    const initial = {
        [`projects/${projectId}`]: {
            userIds: [userId],
            created: Date.parse('2026-01-01T00:00:00Z'),
            dayRateTimeLog: { enabled: true, targetMinutes: 480, triggerTasks: 5 },
            ...project,
        },
        [`users/${userId}`]: user,
        [stats]: { doneTime, donePoints: 19, doneTasks: 18, xp: 6800, gold: 16, timestamp: day.noon },
    }
    if (anchor) {
        initial[anchorPath] = task(330, false, {
            completed: day.start,
            genericData: { type: 'dayRateTimeLog', day: dayKey, manual: false, cappedMinutes: 0 },
            ...anchorOverrides,
        })
    }
    const realTasks = tasks || [task(30, true), task(30, true), task(60, true), task(30, true), task(0)]
    realTasks.forEach((t, index) => {
        initial[`items/${t.projectId || projectId}/tasks/task${index}`] = { completed: day.noon, ...t }
    })
    const db = createFakeFirestore(initial)
    jest.spyOn(db, 'runTransaction')
    return {
        db,
        stats: () => db.docs.get(stats),
        anchor: () => db.docs.get(anchorPath),
        args: { db, projectId, userId, dateKey: day.dateKey, now: NOW },
    }
}

const todayTask = (minutes, calendar = false, overrides = {}) =>
    task(minutes, calendar, { completed: TODAY.noon, ...overrides })

test('repairs September 17: 150 meeting minutes + 330 top-up = 480, despite 510 saved minutes', async () => {
    const f = fixture()
    const before = { ...f.stats() }
    await expect(reconcileDayRateStatistics(f.args)).resolves.toMatchObject({
        updated: true,
        created: false,
        previousDoneTime: 510,
        doneTime: 480,
    })
    expect(f.stats()).toEqual({ ...before, doneTime: 480, donePoints: 17 })
    expect(f.anchor().estimations['-1']).toBe(330)
    // Only the statistics change: the anchor already carries the right top-up.
    expect(f.db.writes.map(write => write.type)).toEqual(['update'])
})

test('a repeated repair and its own statistics event perform no further writes', async () => {
    const f = fixture()
    await reconcileDayRateStatistics(f.args)
    const writes = f.db.writes.length
    await expect(
        reconcileDayRateStatisticsOnWrite({ ...f.args, before: { doneTime: 510 }, after: { doneTime: 480 } })
    ).resolves.toEqual({ updated: false, doneTime: 480 })
    expect(f.db.writes).toHaveLength(writes)
})

test('an old event repairs the latest stored value, not its obsolete event total', async () => {
    const f = fixture({ doneTime: 540 })
    await reconcileDayRateStatisticsOnWrite({ ...f.args, before: { doneTime: 480 }, after: { doneTime: 510 } })
    expect(f.stats().doneTime).toBe(480)
})

test('late calendar duration changes reduce the top-up instead of inflating the day', async () => {
    const f = fixture({ tasks: [task(180, true), task(0), task(0), task(0), task(0)] })
    await reconcileDayRateStatistics(f.args)
    expect(f.stats().doneTime).toBe(480)
    expect(f.anchor().estimations['-1']).toBe(300)
})

test('includes a newly moved meeting before its reader projection finishes and excludes other projects', async () => {
    const f = fixture({
        doneTime: 540,
        tasks: [
            task(210, true, { readerIds: undefined }),
            task(600, false, { projectId: 'other-project' }),
            task(0),
            task(0),
            task(0),
            task(0),
        ],
    })
    await reconcileDayRateStatistics(f.args)
    expect(f.stats().doneTime).toBe(480)
    expect(f.anchor().estimations['-1']).toBe(270)
})

test('reopening a meeting increases the top-up on a qualifying worked day', async () => {
    const f = fixture({ doneTime: 450, tasks: [task(120, true), task(0), task(0), task(0), task(0)] })
    await reconcileDayRateStatistics(f.args)
    expect(f.stats().doneTime).toBe(480)
    expect(f.anchor().estimations['-1']).toBe(360)
})

test('preserves ten hand-logged hours and removes only calendar time and the previous top-up', async () => {
    const f = fixture({ doneTime: 1080, tasks: [task(600), task(150, true)] })
    await reconcileDayRateStatistics(f.args)
    expect(f.stats().doneTime).toBe(600)
    expect(f.anchor().estimations['-1']).toBe(0)
    expect(f.anchor().genericData.cappedMinutes).toBe(150)
})

test('restores real task time when hand-logged time prevents automatic top-up', async () => {
    const f = fixture({ doneTime: 600, tasks: [task(120), task(150, true), task(0), task(0), task(0)] })
    await reconcileDayRateStatistics(f.args)
    expect(f.stats().doneTime).toBe(270)
    expect(f.anchor().estimations['-1']).toBe(0)
})

test('manual worked-day marking still permits a top-up below the five-task trigger', async () => {
    const f = fixture({
        tasks: [task(150, true)],
        anchorOverrides: { genericData: { type: 'dayRateTimeLog', day: '20260917', manual: true, cappedMinutes: 0 } },
    })
    await reconcileDayRateStatistics(f.args)
    expect(f.stats().doneTime).toBe(480)
    expect(f.anchor().genericData.manual).toBe(true)
})

test('ignores all-day events, subtasks, unfinished tasks and meetings outside the local day', async () => {
    const f = fixture({
        tasks: [
            task(150, true),
            task(480, true, { calendarData: { start: { date: '2026-09-17' } } }),
            task(600, false, { parentId: 'parent' }),
            task(300, true, { done: false }),
            task(180, true, { completed: Date.parse('2026-09-17T22:00:00Z') }),
            task(180, true, { completed: Date.parse('2026-09-16T21:59:59Z') }),
            task(0),
            task(0),
            task(0),
        ],
    })
    await reconcileDayRateStatistics(f.args)
    expect(f.stats().doneTime).toBe(480)
    expect(f.anchor().estimations['-1']).toBe(330)
})

describe('the server creates the day-rate task', () => {
    test('for a finished qualifying day: December 1 gets 80 minutes on top of 400 meeting minutes', async () => {
        const meetings = [60, 30, 30, 30, 30, 60, 10, 150].map(minutes => task(minutes, true))
        const zeroTasks = Array.from({ length: 17 }, () => task(0))
        const day = {
            dateKey: '01122026',
            start: Date.parse('2026-11-30T23:00:00Z'),
            noon: Date.parse('2026-12-01T11:00:00Z'),
        }
        const f = fixture({ day, doneTime: 400, anchor: false, tasks: [...meetings, ...zeroTasks] })

        await expect(reconcileDayRateStatistics(f.args)).resolves.toMatchObject({
            updated: true,
            created: true,
            doneTime: 480,
        })
        expect(f.stats().doneTime).toBe(480)
        expect(f.anchor()).toMatchObject({
            name: 'Time log for day rate',
            userId,
            userIds: [userId],
            done: true,
            inDone: true,
            isPrivate: true,
            isPublicFor: [userId],
            completed: day.start,
            estimations: { '-1': 80 },
            genericData: { type: 'dayRateTimeLog', projectId, day: '20261201', manual: false, cappedMinutes: 0 },
        })
        // Its own statistics event, and the next hourly run, change nothing.
        const writes = f.db.writes.length
        await reconcileDayRateStatisticsOnWrite({ ...f.args, before: { doneTime: 400 }, after: { doneTime: 480 } })
        await reconcileDayRateStatistics(f.args)
        expect(f.db.writes).toHaveLength(writes)
    })

    test('today the top-up waits for the end of the day', async () => {
        const f = fixture({
            day: TODAY,
            doneTime: 150,
            anchor: false,
            tasks: [todayTask(30, true), todayTask(60, true), todayTask(60, true), todayTask(0), todayTask(0)],
        })
        await expect(reconcileDayRateStatistics(f.args)).resolves.toEqual({ updated: false, doneTime: 150 })
        expect(f.anchor()).toBeUndefined()
        expect(f.db.writes).toHaveLength(0)
    })

    test('today the cap applies at once and is undone when the meetings shrink again', async () => {
        const f = fixture({ day: TODAY, doneTime: 600, anchor: false, tasks: [todayTask(600, true), todayTask(0)] })
        await reconcileDayRateStatistics(f.args)
        expect(f.stats().doneTime).toBe(480)
        expect(f.anchor()).toMatchObject({ estimations: { '-1': 0 }, genericData: { cappedMinutes: 120 } })

        f.db.docs.get(`items/${projectId}/tasks/task0`).estimations['-1'] = 300
        f.stats().doneTime = 300
        await reconcileDayRateStatistics(f.args)
        expect(f.stats().doneTime).toBe(300)
        expect(f.anchor().genericData.cappedMinutes).toBe(0)
    })

    test('a day marked worked today is topped up at once and stays manual', async () => {
        const f = fixture({ day: TODAY, doneTime: 90, anchor: false, tasks: [todayTask(90, true)] })
        await expect(reconcileDayRateStatistics({ ...f.args, markWorked: true })).resolves.toMatchObject({
            updated: true,
            doneTime: 480,
        })
        expect(f.anchor()).toMatchObject({ estimations: { '-1': 390 }, genericData: { manual: true } })

        // Later events keep the manual top-up without the flag.
        f.stats().doneTime = 540
        await reconcileDayRateStatistics(f.args)
        expect(f.stats().doneTime).toBe(480)
    })

    test('a future day cannot be marked worked', async () => {
        const day = {
            dateKey: '03122026',
            start: Date.parse('2026-12-02T23:00:00Z'),
            noon: Date.parse('2026-12-03T11:00:00Z'),
        }
        const f = fixture({ day, doneTime: 60, anchor: false, tasks: [task(60, true, { completed: day.noon })] })
        await expect(reconcileDayRateStatistics({ ...f.args, markWorked: true })).resolves.toEqual({ updated: false })
        expect(f.db.writes).toHaveLength(0)
    })

    test('not for days before the project started', async () => {
        const f = fixture({ anchor: false, project: { projectStartDate: Date.parse('2026-10-01T00:00:00Z') } })
        await expect(reconcileDayRateStatistics(f.args)).resolves.toEqual({ updated: false })
        expect(f.db.writes).toHaveLength(0)
    })
})

test.each(['disabled', 'nonmember', 'missing statistics', 'unknown timezone', 'reopened anchor', 'foreign anchor'])(
    '%s is untouched',
    async reason => {
        const overrides = {
            'reopened anchor': { anchorOverrides: { done: false } },
            'foreign anchor': { anchorOverrides: { userId: 'someone-else' } },
            'unknown timezone': { user: {} },
        }
        const f = fixture(overrides[reason])
        if (reason === 'disabled') f.db.docs.get(`projects/${projectId}`).dayRateTimeLog.enabled = false
        if (reason === 'nonmember') f.db.docs.get(`projects/${projectId}`).userIds = []
        if (reason === 'missing statistics') f.db.docs.delete(paths(PAST.dateKey).stats)
        await expect(reconcileDayRateStatistics(f.args)).resolves.toEqual({ updated: false })
        expect(f.db.writes).toHaveLength(0)
    }
)

test('XP-only writes and deletions do not start reconciliation', async () => {
    const f = fixture()
    for (const after of [undefined, { doneTime: 510, xp: 9000 }]) {
        await reconcileDayRateStatisticsOnWrite({ ...f.args, before: { doneTime: 510 }, after })
    }
    expect(f.db.runTransaction).not.toHaveBeenCalled()
})

test('uses the named timezone for DST and accepts legacy hour/minute offsets', () => {
    expect(getStatisticsDay('17092026', { preferredTimezone: 'Europe/Berlin' }).toISOString()).toBe(
        '2026-09-16T22:00:00.000Z'
    )
    expect(getStatisticsDay('17122026', { preferredTimezone: 'Europe/Berlin' }).toISOString()).toBe(
        '2026-12-16T23:00:00.000Z'
    )
    expect(getStatisticsDay('17092026', { timezone: 2 }).toISOString()).toBe('2026-09-16T22:00:00.000Z')
    expect(getStatisticsDay('17092026', { timezoneMinutes: 120 }).toISOString()).toBe('2026-09-16T22:00:00.000Z')
    expect(getStatisticsDay('17092026', { timezone: 'Europe/Berlin', timezoneOffset: 5 }).toISOString()).toBe(
        '2026-09-16T22:00:00.000Z'
    )
    expect(getStatisticsDay('17092026', { timezone: 'n/a', timezoneMinutes: 120 }).toISOString()).toBe(
        '2026-09-16T22:00:00.000Z'
    )
    expect(getStatisticsDay('32132026', { timezone: 2 }).isValid()).toBe(false)
})

describe('the cap on a day that already has its generated task', () => {
    const capped = minutes => ({
        genericData: { type: 'dayRateTimeLog', day: '20260917', manual: false, cappedMinutes: minutes },
        estimations: { '-1': 0 },
    })

    test('trims calendar time over the target on a day that never qualified for a top-up', async () => {
        const f = fixture({ doneTime: 600, anchor: false, tasks: [task(240, true), task(240, true), task(120, true)] })
        await reconcileDayRateStatistics(f.args)
        expect(f.stats().doneTime).toBe(480)
        expect(f.anchor()).toMatchObject({ estimations: { '-1': 0 }, genericData: { cappedMinutes: 120 } })
    })

    test('caps a mixed day at the hand-logged time rather than at the target', async () => {
        const f = fixture({ doneTime: 780, anchor: false, tasks: [task(600), task(180, true)] })
        await reconcileDayRateStatistics(f.args)
        expect(f.stats().doneTime).toBe(600)
        expect(f.anchor().genericData.cappedMinutes).toBe(180)
    })

    test('re-trims to the new excess when a capped day shrinks but stays over the target', async () => {
        const f = fixture({ doneTime: 540, anchorOverrides: capped(120), tasks: [task(300, true), task(240, true)] })
        await reconcileDayRateStatistics(f.args)
        expect(f.stats().doneTime).toBe(480)
        expect(f.anchor().genericData.cappedMinutes).toBe(60)
    })

    test('trims all calendar time once hand-logged time raises the ceiling past the target', async () => {
        // 600 calendar minutes capped at 480 (120 remembered); then 10 h logged by hand: the
        // ceiling is 600, the tasks add up to 1200, so the day ends at the hand-logged 600.
        const f = fixture({
            doneTime: 1080,
            anchorOverrides: capped(120),
            tasks: [task(360, true), task(240, true), task(600)],
        })
        await reconcileDayRateStatistics(f.args)
        expect(f.stats().doneTime).toBe(600)
        expect(f.anchor().genericData.cappedMinutes).toBe(600)
    })

    test('gives the trimmed minutes back once the day drops under the target', async () => {
        const f = fixture({ doneTime: 240, anchorOverrides: capped(120), tasks: [task(240, true)] })
        await reconcileDayRateStatistics(f.args)
        expect(f.stats().doneTime).toBe(240)
        expect(f.anchor().genericData.cappedMinutes).toBe(0)
    })
})
