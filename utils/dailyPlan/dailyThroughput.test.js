import moment from 'moment'

import { getDayLoad, getThroughput, toDayNumber } from './dailyThroughput'

// Monday 21 Dec 2026, 9:00.
const NOW = new Date(2026, 11, 21, 9, 0).getTime()
const daysBack = counts =>
    Object.fromEntries(
        Object.entries(counts).map(([back, done]) => [toDayNumber(moment(NOW).subtract(back, 'days')), done])
    )

// 1 = Sunday, 2 = Saturday, 3 = Friday … 7 = Monday.
const WEEK = { 3: 38, 4: 30, 5: 35, 6: 33, 7: 12 }

test('the middle half of the last workdays; the weekend does not pull it down', () => {
    expect(getThroughput(daysBack({ ...WEEK, 1: 4, 2: 5 }), NOW)).toEqual({
        doneToday: 0,
        usual: { min: 30, max: 35 },
        weekend: false,
    })
})

test('on a weekend only weekends count', () => {
    const saturday = moment(NOW).subtract(2, 'days').valueOf()
    const weekends = Object.fromEntries(
        [6, 7, 13, 14].map(back => [toDayNumber(moment(saturday).subtract(back, 'days')), 6])
    )
    expect(getThroughput(weekends, saturday)).toMatchObject({ weekend: true, usual: { min: 6, max: 6 } })
})

test('days without a finished task and days older than 4 weeks do not count', () => {
    expect(getThroughput(daysBack({ ...WEEK, 10: 0, 11: 0, 31: 200, 32: 200 }), NOW).usual).toEqual({
        min: 30,
        max: 35,
    })
})

test('today is reported on its own', () => {
    expect(getThroughput(daysBack({ ...WEEK, 0: 12 }), NOW)).toMatchObject({
        doneToday: 12,
        usual: { min: 30, max: 35 },
    })
})

test('says nothing about "usually" with fewer than 4 days, and nothing at all when unreadable', () => {
    expect(getThroughput(daysBack({ 3: 38, 4: 30, 5: 35 }), NOW)).toEqual({ doneToday: 0, usual: null, weekend: false })
    expect(getThroughput(null, NOW)).toBeNull()
})

test('the whole day: green to the most that is usual, yellow 20 % beyond it, then red', () => {
    const throughput = { usual: { min: 44, max: 55 }, doneToday: 15 }
    const zones = { green: 55, yellow: 66 }
    expect(getDayLoad(throughput, 66)).toEqual({ ...zones, total: 81, over: 26, level: 'over' })
    expect(getDayLoad(throughput, 52).level).toBe('over')
    expect(getDayLoad(throughput, 51)).toEqual({ ...zones, total: 66, over: 11, level: 'tight' })
    expect(getDayLoad(throughput, 41).level).toBe('tight')
    expect(getDayLoad(throughput, 40)).toEqual({ ...zones, total: 55, over: 0, level: 'fits' })
    // Finished more than usual already: only open tasks can be too many.
    expect(getDayLoad({ ...throughput, doneToday: 70 }, 3)).toMatchObject({ total: 73, over: 3, level: 'over' })
    expect(getDayLoad({ ...throughput, doneToday: 70 }, 0)).toMatchObject({ over: 0, level: 'fits' })
    // Few tasks a day: still one in yellow.
    expect(getDayLoad({ usual: { min: 1, max: 2 }, doneToday: 0 }, 3)).toMatchObject({ yellow: 3, level: 'tight' })
    expect(getDayLoad({ usual: null, doneToday: 5 }, 3)).toBeNull()
    expect(getDayLoad(null, 3)).toBeNull()
})
