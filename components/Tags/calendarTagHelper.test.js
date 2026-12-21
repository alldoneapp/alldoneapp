import moment from 'moment'
import {
    getCalendarTagDayKey,
    getCalendarTagText,
    isAllDayCalendarEvent,
    isCalendarEventOnAnotherDay,
} from './calendarTagHelper'

describe('calendarTagHelper', () => {
    const allDayEvent = {
        start: { date: '2026-07-13' },
        end: { date: '2026-07-14' },
    }

    // The helper renders in the runtime's local zone, so the offset here has to
    // match the zone the suite runs in or the assertions below shift by it. The
    // npm test script pins TZ=UTC for exactly that reason; keep this in UTC too.
    const timedEvent = {
        start: { dateTime: '2026-07-13T08:00:00Z' },
        end: { dateTime: '2026-07-13T16:00:00Z' },
    }

    it('recognizes date-only calendar events as all-day events', () => {
        expect(isAllDayCalendarEvent(allDayEvent)).toBe(true)
        expect(isAllDayCalendarEvent(timedEvent)).toBe(false)
    })

    it('shows all-day events without a synthetic time range', () => {
        expect(getCalendarTagText(allDayEvent, 'HH:mm')).toBe('All day')
        expect(getCalendarTagText(allDayEvent, 'HH:mm', true)).toBe('All day')
    })

    it('keeps the time range for timed events', () => {
        expect(getCalendarTagText(timedEvent, 'HH:mm')).toBe('08:00 - 16:00')
        expect(getCalendarTagText(timedEvent, 'HH:mm', true)).toBe('08:00')
    })
})

// AT-3331 - JO-4020 and JO-4023 were two occurrences of the daily "Daily - Juno Blocker" (one
// Reclaim event per day, distinct event ids). JO-4020, Sunday's, had been postponed into Monday's
// list, so Monday showed two rows with the same title and the same "12:00 - 12:10" chip.
describe('calendarTagHelper - a meeting from another day names its date (AT-3331)', () => {
    // Monday 21.12.2026, 11:49 in Berlin, written in UTC because the suite runs with TZ=UTC.
    const now = moment.utc('2026-12-21T10:49:00Z')
    const sundayOccurrence = {
        start: { dateTime: '2026-12-20T11:00:00Z', timeZone: 'Europe/Berlin' },
        end: { dateTime: '2026-12-20T11:10:00Z', timeZone: 'Europe/Berlin' },
    }
    const mondayOccurrence = {
        start: { dateTime: '2026-12-21T11:00:00Z', timeZone: 'Europe/Berlin' },
        end: { dateTime: '2026-12-21T11:10:00Z', timeZone: 'Europe/Berlin' },
    }

    it("leaves today's meeting exactly as before", () => {
        expect(isCalendarEventOnAnotherDay(mondayOccurrence, now)).toBe(false)
        expect(getCalendarTagText(mondayOccurrence, 'HH:mm', false, { dateFormat: 'DD.MM', now })).toBe('11:00 - 11:10')
        expect(getCalendarTagText(mondayOccurrence, 'HH:mm', true, { dateFormat: 'DD.MM', now })).toBe('11:00')
    })

    it("tells the postponed occurrence apart from today's one by its date", () => {
        expect(isCalendarEventOnAnotherDay(sundayOccurrence, now)).toBe(true)
        const sunday = getCalendarTagText(sundayOccurrence, 'HH:mm', false, { dateFormat: 'DD.MM', now })
        const monday = getCalendarTagText(mondayOccurrence, 'HH:mm', false, { dateFormat: 'DD.MM', now })

        expect(sunday).toBe('20.12 11:00 - 11:10')
        expect(sunday).not.toBe(monday)
        expect(getCalendarTagText(sundayOccurrence, 'HH:mm', true, { dateFormat: 'DD.MM', now })).toBe('20.12 11:00')
    })

    it("follows the user's date format", () => {
        expect(getCalendarTagText(sundayOccurrence, 'hh:mm a', false, { dateFormat: 'MM.DD', now })).toBe(
            '12.20 11:00 am - 11:10 am'
        )
    })

    it('dates an all-day event of another day, and not one of today', () => {
        expect(
            getCalendarTagText({ start: { date: '2026-12-18' } }, 'HH:mm', false, { dateFormat: 'DD.MM', now })
        ).toBe('18.12 All day')
        expect(
            getCalendarTagText({ start: { date: '2026-12-21' } }, 'HH:mm', false, { dateFormat: 'DD.MM', now })
        ).toBe('All day')
    })

    it('dates a meeting postponed into a later day too', () => {
        const tomorrow = moment.utc('2026-12-19T10:00:00Z')
        expect(getCalendarTagText(mondayOccurrence, 'HH:mm', false, { dateFormat: 'DD.MM', now: tomorrow })).toBe(
            '21.12 11:00 - 11:10'
        )
    })

    it('adds no date without a date format (callers that never asked for one)', () => {
        expect(getCalendarTagText(sundayOccurrence, 'HH:mm', false, { now })).toBe('11:00 - 11:10')
    })

    it('reads no day from an event without a usable start', () => {
        expect(getCalendarTagDayKey({ start: {} })).toBeNull()
        expect(isCalendarEventOnAnotherDay({ start: {} }, now)).toBe(false)
    })
})
