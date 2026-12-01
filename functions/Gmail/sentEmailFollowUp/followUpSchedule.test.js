'use strict'

const moment = require('moment-timezone')
const {
    EMAIL_FOLLOW_UP_DELAY_DEFAULT,
    computeFollowUpDue,
    getUserFollowUpDelayBusinessDays,
    parseFollowUpDelayInput,
    resolveUserTimezone,
} = require('./followUpSchedule')

const berlin = { timezone: 'Europe/Berlin' }
const at = (local, zone = 'Europe/Berlin') => moment.tz(local, zone).valueOf()
const dueKey = (sentLocal, delayBusinessDays, userData = berlin, zone = 'Europe/Berlin') =>
    computeFollowUpDue({ sentAt: at(sentLocal, zone), delayBusinessDays, userData }).dueDateKey

describe('AT-3193 follow-up schedule: business days in the user timezone', () => {
    test('the default delay is 3 business days; weekends do not count', () => {
        expect(EMAIL_FOLLOW_UP_DELAY_DEFAULT).toBe(3)
        // 2026-11-30 is a Monday.
        expect(dueKey('2026-11-30 10:00', 3)).toBe('2026-12-03') // Mon -> Thu
        expect(dueKey('2026-12-03 10:00', 3)).toBe('2026-12-08') // Thu -> Tue (skips Sat/Sun)
        expect(dueKey('2026-12-04 17:00', 3)).toBe('2026-12-09') // Fri -> Wed
        expect(dueKey('2026-12-05 11:00', 3)).toBe('2026-12-09') // Sat -> Wed
        expect(dueKey('2026-12-06 23:00', 3)).toBe('2026-12-09') // Sun -> Wed
    })

    test('a custom delay counts the same way', () => {
        expect(dueKey('2026-12-04 09:00', 1)).toBe('2026-12-07') // Fri + 1 -> Mon
        expect(dueKey('2026-11-30 09:00', 5)).toBe('2026-12-07') // Mon + 5 -> next Mon
        expect(dueKey('2026-11-30 09:00', 10)).toBe('2026-12-14')
    })

    test('an invalid delay falls back to the default', () => {
        expect(dueKey('2026-11-30 10:00', 0)).toBe('2026-12-03')
        expect(dueKey('2026-11-30 10:00', 2.5)).toBe('2026-12-03')
        expect(dueKey('2026-11-30 10:00', 99)).toBe('2026-12-03')
    })

    test('the send day is the user-local day, not the UTC day', () => {
        // Monday 00:30 in Berlin is still Sunday in UTC.
        const sentAt = at('2026-11-30 00:30')
        expect(computeFollowUpDue({ sentAt, delayBusinessDays: 3, userData: berlin }).dueDateKey).toBe('2026-12-03')
        expect(computeFollowUpDue({ sentAt, delayBusinessDays: 3, userData: { timezone: 'UTC' } }).dueDateKey).toBe(
            '2026-12-02'
        )
        // Thursday 21:00 in New York is Friday in UTC: Tue vs. Wed.
        const ny = at('2026-12-03 21:00', 'America/New_York')
        expect(
            computeFollowUpDue({ sentAt: ny, delayBusinessDays: 3, userData: { timezone: 'America/New_York' } })
                .dueDateKey
        ).toBe('2026-12-08')
        expect(computeFollowUpDue({ sentAt: ny, delayBusinessDays: 3, userData: {} }).dueDateKey).toBe('2026-12-09')
    })

    test('the follow-up is due at the start of the local day, also across a DST switch', () => {
        const { dueAt, dueDateKey } = computeFollowUpDue({
            sentAt: at('2026-03-27 16:00'), // Friday; clocks go forward on Sunday 2026-03-29
            delayBusinessDays: 3,
            userData: berlin,
        })
        expect(dueDateKey).toBe('2026-04-01')
        expect(moment.tz(dueAt, 'Europe/Berlin').format('YYYY-MM-DD HH:mm Z')).toBe('2026-04-01 00:00 +02:00')
    })

    test('users with only an offset are supported', () => {
        expect(resolveUserTimezone({ timezoneOffset: 60 })).toEqual({ zoneName: null, offsetMinutes: 60 })
        expect(resolveUserTimezone({ timezone: '+05:30' })).toEqual({ zoneName: null, offsetMinutes: 330 })
        expect(resolveUserTimezone({})).toEqual({ zoneName: null, offsetMinutes: 0 })
        // Sunday 23:30 UTC is Monday 01:00 at +01:30.
        const sentAt = Date.UTC(2026, 10, 29, 23, 30)
        expect(computeFollowUpDue({ sentAt, delayBusinessDays: 3, userData: { timezone: '+01:30' } }).dueDateKey).toBe(
            '2026-12-03'
        )
    })
})

describe('AT-3193 follow-up delay setting validation', () => {
    test('accepts whole numbers from 1 to 20 only', () => {
        expect(parseFollowUpDelayInput(1)).toBe(1)
        expect(parseFollowUpDelayInput(20)).toBe(20)
        expect(parseFollowUpDelayInput(' 7 ')).toBe(7)
        ;[0, 21, -3, 2.5, '2.5', 'abc', '', null, undefined, {}, [], '3d', NaN, Infinity].forEach(value =>
            expect(parseFollowUpDelayInput(value)).toBeNull()
        )
    })

    test('reads the stored value leniently, defaulting to 3', () => {
        expect(getUserFollowUpDelayBusinessDays({})).toBe(3)
        expect(getUserFollowUpDelayBusinessDays({ emailFollowUpSettings: { delayBusinessDays: 5 } })).toBe(5)
        expect(getUserFollowUpDelayBusinessDays({ emailFollowUpSettings: { delayBusinessDays: '5' } })).toBe(3)
        expect(getUserFollowUpDelayBusinessDays({ emailFollowUpSettings: { delayBusinessDays: 50 } })).toBe(3)
    })
})
