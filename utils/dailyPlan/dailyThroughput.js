import moment from 'moment'

/**
 * "On workdays you usually finish 30–35 tasks": the middle half (25th to 75th percentile) of the days of the last
 * four weeks on which anything was finished. Workdays and weekends are different days, so only the same kind
 * as today counts. Pure (`dailyThroughput.test.js`); the counts are the app's own statistics.
 */

export const THROUGHPUT_DAYS = 28
export const MIN_THROUGHPUT_DAYS = 4 // fewer days are not "usually"

export const toDayNumber = date => Number(moment(date).format('YYYYMMDD'))
export const isWeekend = date => moment(date).isoWeekday() > 5

const quantile = (sorted, share) => {
    const position = (sorted.length - 1) * share
    const low = Math.floor(position)
    const high = Math.ceil(position)
    return Math.round(sorted[low] + (sorted[high] - sorted[low]) * (position - low))
}

/**
 * `doneByDay`: `{ [YYYYMMDD]: finished tasks over all projects }`, null when it could not be read.
 * Returns `{ doneToday, usual: { min, max } | null, weekend }`, or null.
 */
export const getThroughput = (doneByDay, nowMs = Date.now()) => {
    if (!doneByDay) return null
    const weekend = isWeekend(nowMs)
    const counts = []
    for (let back = 1; back <= THROUGHPUT_DAYS; back++) {
        const day = moment(nowMs).subtract(back, 'days')
        const done = Number(doneByDay[toDayNumber(day)]) || 0
        if (done > 0 && isWeekend(day) === weekend) counts.push(done)
    }
    counts.sort((a, b) => a - b)
    return {
        doneToday: Number(doneByDay[toDayNumber(nowMs)]) || 0,
        usual:
            counts.length >= MIN_THROUGHPUT_DAYS ? { min: quantile(counts, 0.25), max: quantile(counts, 0.75) } : null,
        weekend,
    }
}

export const LOAD_FITS = 'fits'
export const LOAD_TIGHT = 'tight'
export const LOAD_OVER = 'over'

/**
 * What of `leftCount` open tasks still fits into today (zones chosen by the owner, 2026-12-21). "Usually 44–55", 15
 * done: `green` up to 40 (the most the user usually finishes), `yellow` up to 51 (20 % more than that on the whole
 * day, at least one task), red beyond. `over` = tasks beyond green. Null when "usually" is not known.
 */
export const getDayRoom = (throughput, leftCount) => {
    if (!throughput?.usual) return null
    const { usual, doneToday } = throughput
    const green = Math.max(0, usual.max - doneToday)
    const yellow = Math.max(0, Math.ceil((usual.max * 12) / 10) - doneToday)
    const level = leftCount <= green ? LOAD_FITS : leftCount <= yellow ? LOAD_TIGHT : LOAD_OVER
    return { green, yellow, over: Math.max(0, leftCount - green), level }
}
