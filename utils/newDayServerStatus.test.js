import moment from 'moment'
import {
    createNewDayServerStatus,
    getMsUntilNextNewDayCheck,
    getNewDayStatusDayKey,
    getNewDayStatusRetryDelay,
    isNewDayConfirmedByServer,
    NEW_DAY_STATUS_RETRY_DELAYS_MS,
} from './newDayServerStatus'

// Jest runs in UTC (ci/jestTimezone.js), so these local times are UTC times.
const at = text => moment(text).valueOf()
const NOW = at('2026-12-20T09:00:00')
const YESTERDAY = at('2026-12-19T08:00:00')
const TODAY = at('2026-12-20T07:30:00')

describe('isNewDayConfirmedByServer (AT-3326)', () => {
    const confirmed = (status, options = {}) =>
        isNewDayConfirmedByServer(status, { userId: 'u1', acknowledgedDate: YESTERDAY, now: NOW, ...options })

    it('is false without a server answer (cached or initial value only)', () => {
        expect(confirmed(null)).toBe(false)
        expect(confirmed(undefined)).toBe(false)
    })

    it('is true when the server answer for this account and day says the day was not started', () => {
        expect(confirmed(createNewDayServerStatus({ userId: 'u1', serverDate: YESTERDAY, now: NOW }))).toBe(true)
    })

    it('is false when the server says the day was started (on another device)', () => {
        expect(confirmed(createNewDayServerStatus({ userId: 'u1', serverDate: TODAY, now: NOW }))).toBe(false)
    })

    it('is false when this device already started the day locally, whatever the server still says', () => {
        const status = createNewDayServerStatus({ userId: 'u1', serverDate: YESTERDAY, now: NOW })
        expect(confirmed(status, { acknowledgedDate: TODAY })).toBe(false)
    })

    it('is false for an answer that belongs to another account', () => {
        const status = createNewDayServerStatus({ userId: 'u2', serverDate: YESTERDAY, now: NOW })
        expect(confirmed(status)).toBe(false)
        expect(confirmed(status, { userId: undefined })).toBe(false)
    })

    it('is false for an answer from the previous local day', () => {
        const status = createNewDayServerStatus({ userId: 'u1', serverDate: YESTERDAY, now: at('2026-12-19T23:59:00') })
        expect(confirmed(status)).toBe(false)
    })

    it('treats a missing server date as never started', () => {
        expect(confirmed(createNewDayServerStatus({ userId: 'u1', serverDate: undefined, now: NOW }))).toBe(true)
    })
})

describe('day key, retry pauses and midnight timer', () => {
    it('keys answers by the local calendar day', () => {
        expect(getNewDayStatusDayKey(NOW)).toBe('2026-12-20')
        expect(getNewDayStatusDayKey(at('2026-12-20T23:59:59'))).toBe('2026-12-20')
        expect(getNewDayStatusDayKey(at('2026-12-21T00:00:00'))).toBe('2026-12-21')
    })

    it('backs off and then stays at the longest pause', () => {
        expect(getNewDayStatusRetryDelay(1)).toBe(NEW_DAY_STATUS_RETRY_DELAYS_MS[0])
        expect(getNewDayStatusRetryDelay(2)).toBe(NEW_DAY_STATUS_RETRY_DELAYS_MS[1])
        expect(getNewDayStatusRetryDelay(99)).toBe(NEW_DAY_STATUS_RETRY_DELAYS_MS.at(-1))
        expect(getNewDayStatusRetryDelay(0)).toBe(NEW_DAY_STATUS_RETRY_DELAYS_MS[0])
    })

    it('fires shortly after the next local midnight', () => {
        expect(getMsUntilNextNewDayCheck(at('2026-12-20T23:59:59'))).toBe(2000)
        expect(getMsUntilNextNewDayCheck(at('2026-12-20T00:00:00'))).toBe(24 * 3600 * 1000 + 1000)
    })
})
