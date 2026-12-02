// The day-rate rules themselves. Which days they are applied to, and when, is covered in
// functions/Tasks/dayRateStatistics.test.js and dayRateCatchUp.test.js.

const {
    DAY_RATE_TIME_LOG_TYPE,
    buildDayRateTimeLogTask,
    calculateDayRateTimeLogAdjustment,
    getDayRateTaskEstimation,
    getDayRateTimeLogTaskId,
    isDayRateTimeLogTask,
    normalizeDayRateTimeLogConfig,
} = require('./dayRateTimeLogCalculation')

const task = estimation => ({ parentId: null, estimations: { '-1': estimation } })
const calendarTask = estimation => ({ ...task(estimation), calendarData: { id: 'calendar-event' } })
const config = { enabled: true, targetMinutes: 480, triggerTasks: 5 }

describe('calculateDayRateTimeLogAdjustment', () => {
    test('tops up a qualifying day to the target', () => {
        expect(
            calculateDayRateTimeLogAdjustment([task(0), task(0), task(0), task(0), calendarTask(90)], config)
        ).toMatchObject({ realDoneTasksAmount: 5, realLoggedMinutes: 90, adjustmentMinutes: 390, shouldPinDay: true })
    })

    test('does not count the generated day-rate task or subtasks', () => {
        const result = calculateDayRateTimeLogAdjustment(
            [
                ...Array.from({ length: 5 }, () => calendarTask(60)),
                { ...task(180), genericData: { type: DAY_RATE_TIME_LOG_TYPE } },
                { ...task(600), parentId: 'parent' },
            ],
            config
        )
        expect(result).toMatchObject({ realDoneTasksAmount: 5, realLoggedMinutes: 300, adjustmentMinutes: 180 })
    })

    test('waits below the task trigger, unless the day was marked worked', () => {
        const day = [calendarTask(60), calendarTask(30)]
        expect(calculateDayRateTimeLogAdjustment(day, config)).toMatchObject({
            qualifiesForTopUp: false,
            shouldLogDay: false,
            adjustmentMinutes: 0,
        })
        expect(calculateDayRateTimeLogAdjustment(day, config, true)).toMatchObject({
            shouldLogDay: true,
            adjustmentMinutes: 390,
        })
    })

    test('holds the top-up of a running day back, but not the cap and not a day marked worked', () => {
        const running = [calendarTask(60), task(0), task(0), task(0), task(0)]
        expect(calculateDayRateTimeLogAdjustment(running, config, false, -1, { allowTopUp: false })).toMatchObject({
            qualifiesForTopUp: true,
            shouldLogDay: false,
            adjustmentMinutes: 0,
            shouldPinDay: false,
        })
        expect(calculateDayRateTimeLogAdjustment(running, config, true, -1, { allowTopUp: false })).toMatchObject({
            shouldLogDay: true,
            adjustmentMinutes: 420,
        })
        expect(
            calculateDayRateTimeLogAdjustment([calendarTask(600)], config, false, -1, { allowTopUp: false })
        ).toMatchObject({ shouldCapDay: true, excessMinutes: 120, shouldPinDay: true })
    })

    test('stops the automatic top-up when time was typed onto a non-calendar task', () => {
        expect(
            calculateDayRateTimeLogAdjustment([task(240), task(0), task(0), task(0), calendarTask(30)], config)
        ).toMatchObject({ hasManualNonCalendarLoggedTime: true, shouldLogDay: false, adjustmentMinutes: 0 })
        expect(calculateDayRateTimeLogAdjustment([task(240), task(0)], config, true)).toMatchObject({
            shouldLogDay: true,
            adjustmentMinutes: 240,
        })
    })

    test('needs no top-up when the day already reaches the target', () => {
        const day = [calendarTask(120), calendarTask(120), calendarTask(120), calendarTask(60), calendarTask(60)]
        expect(calculateDayRateTimeLogAdjustment(day, config)).toMatchObject({
            shouldLogDay: true,
            adjustmentMinutes: 0,
            excessMinutes: 0,
        })
    })

    test('caps calendar time above the target even when the day does not qualify for a top-up', () => {
        expect(
            calculateDayRateTimeLogAdjustment([calendarTask(240), calendarTask(240), calendarTask(120)], config)
        ).toMatchObject({
            shouldLogDay: false,
            shouldCapDay: true,
            shouldPinDay: true,
            dayCeilingMinutes: 480,
            excessMinutes: 120,
            adjustmentMinutes: 0,
        })
    })

    test('keeps hand-logged time and raises the ceiling to it', () => {
        expect(calculateDayRateTimeLogAdjustment([task(360), task(240)], config)).toMatchObject({
            manualNonCalendarMinutes: 600,
            dayCeilingMinutes: 600,
            excessMinutes: 0,
            shouldPinDay: false,
        })
        expect(calculateDayRateTimeLogAdjustment([task(600), calendarTask(180)], config)).toMatchObject({
            realLoggedMinutes: 780,
            dayCeilingMinutes: 600,
            excessMinutes: 180,
        })
        expect(calculateDayRateTimeLogAdjustment([task(120), calendarTask(540)], config)).toMatchObject({
            realLoggedMinutes: 660,
            dayCeilingMinutes: 480,
            excessMinutes: 180,
        })
    })
})

test('reads estimations from the open-step aliases and counts all-day events as zero', () => {
    expect(getDayRateTaskEstimation({ estimations: { Open: 30 } })).toBe(30)
    expect(getDayRateTaskEstimation({ estimations: { open: 45 } })).toBe(45)
    expect(getDayRateTaskEstimation({ estimations: { '-1': '90' } })).toBe(90)
    expect(
        getDayRateTaskEstimation({ calendarData: { start: { date: '2026-07-13' } }, estimations: { '-1': 480 } })
    ).toBe(0)
})

test('normalizes the stored configuration', () => {
    expect(normalizeDayRateTimeLogConfig({ enabled: true, targetMinutes: '420', triggerTasks: 3.7 })).toEqual({
        enabled: true,
        targetMinutes: 420,
        triggerTasks: 3,
    })
    expect(normalizeDayRateTimeLogConfig(undefined)).toEqual({ enabled: false, targetMinutes: 480, triggerTasks: 5 })
})

test('builds the generated task as a private, done task of its owner for one local day', () => {
    expect(getDayRateTimeLogTaskId('user-1', '20261201')).toBe('dayRateTimeLog_user-1_20261201')
    const generated = buildDayRateTimeLogTask({
        projectId: 'project-1',
        userId: 'user-1',
        dayKey: '20261201',
        completed: 1796166000000,
        adjustmentMinutes: 80,
        cappedMinutes: 0,
        now: 1796200000000,
    })
    expect(isDayRateTimeLogTask(generated)).toBe(true)
    expect(generated).toMatchObject({
        userId: 'user-1',
        userIds: ['user-1'],
        isPrivate: true,
        isPublicFor: ['user-1'],
        done: true,
        inDone: true,
        completed: 1796166000000,
        currentReviewerId: -2,
        estimations: { '-1': 80 },
        genericData: { type: DAY_RATE_TIME_LOG_TYPE, projectId: 'project-1', day: '20261201', manual: false },
    })
})
