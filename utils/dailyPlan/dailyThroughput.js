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
 * The whole day against what the user usually finishes (zones chosen by the owner, 2026-12-21): `total` = finished
 * today plus `leftCount`. "Usually 44–55": `green` up to 55, `yellow` up to 66 (20 % more, at least one task), red
 * beyond. `over` = how many of the open tasks are beyond green. Null when "usually" is not known.
 */
export const getDayLoad = (throughput, leftCount) => {
    if (!throughput?.usual) return null
    const green = throughput.usual.max
    const yellow = Math.ceil((green * 12) / 10)
    const total = throughput.doneToday + leftCount
    const over = Math.min(leftCount, Math.max(0, total - green))
    const level = over === 0 ? LOAD_FITS : total <= yellow ? LOAD_TIGHT : LOAD_OVER
    return { total, green, yellow, over, level }
}
