import moment from 'moment'

import { getThroughput, toDayNumber } from './dailyThroughput'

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
