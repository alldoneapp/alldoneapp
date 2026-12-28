import moment from 'moment'

export const isAllDayCalendarEvent = calendarData =>
    Boolean(calendarData?.start?.date && !calendarData?.start?.dateTime)

/**
 * The local day (`YYYY-MM-DD`) the chip's time belongs to, read the same way the chip reads the
 * time: an all-day event's own `date`, a timed event's start in the reader's zone. Null when the
 * event has no usable start.
 */
export const getCalendarTagDayKey = calendarData => {
    if (isAllDayCalendarEvent(calendarData)) return calendarData.start.date.slice(0, 10)
    const startDateTime = calendarData?.start?.dateTime
    if (!startDateTime) return null
    const start = moment(startDateTime)
    return start.isValid() ? start.format('YYYY-MM-DD') : null
}

/**
 * AT-3331 - true when the meeting does not take place today.
 *
 * A calendar task is created for the day its meeting happens, but it can be carried to another
 * day like any task (postponed, or left open after its day). The sync creates one task per event,
 * and a daily series is one event per day, so after a postpone yesterday's and today's meeting
 * sit in today's list with the same title and the same "12:00 - 12:10" chip. They look like a
 * duplicate, but they are two different meetings (the case behind AT-3331: JO-4020 and JO-4023).
 * The chip therefore names the day whenever it is not today. Today's meetings keep the plain time.
 */
export const isCalendarEventOnAnotherDay = (calendarData, now = moment()) => {
    const dayKey = getCalendarTagDayKey(calendarData)
    return dayKey !== null && dayKey !== moment(now).format('YYYY-MM-DD')
}

/**
 * The chip text: the time range ("12:00 - 12:10"), or the start time only when `compact`, and
 * "All day" for an all-day event. With `dateFormat` (the user's date format without the year,
 * e.g. `DD.MM`) a meeting on another day than today is prefixed with its date: "20.12 12:00 - 12:10".
 */
export const getCalendarTagText = (calendarData, timeFormat, compact = false, { dateFormat = null, now } = {}) => {
    const datePrefix =
        dateFormat && isCalendarEventOnAnotherDay(calendarData, now)
            ? `${moment(getCalendarTagDayKey(calendarData), 'YYYY-MM-DD').format(dateFormat)} `
            : ''

    if (isAllDayCalendarEvent(calendarData)) return `${datePrefix}All day`

    const startDate = moment(calendarData.start.dateTime)
    const endDate = moment(calendarData.end.dateTime)

    return compact
        ? `${datePrefix}${startDate.format(timeFormat)}`
        : `${datePrefix}${startDate.format(timeFormat)} - ${endDate.format(timeFormat)}`
}
