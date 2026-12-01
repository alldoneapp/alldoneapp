'use strict'

// AT-3193: when a reply to a sent email is due. Pure functions, no Firestore.
//
// The delay is counted in business days (Monday to Friday) in the user's own timezone
// (users/{uid}.timezone, the same resolution as the nightly auto-postpone). The follow-up is due at
// the START of that local day: the email task's reminder date is that day, so it shows in Today
// from the user's morning on, and the reply check runs at that moment (the next poll tick).
//
// Counting rule: the send day itself never counts. Each following Monday-Friday counts one, so
//   Mon + 3 = Thu, Thu + 3 = Tue, Fri + 3 = Wed, Sat/Sun + 3 = Wed.
// Public holidays are not known here and count as business days.

const moment = require('moment-timezone')

const EMAIL_FOLLOW_UP_DELAY_DEFAULT = 3
const EMAIL_FOLLOW_UP_DELAY_MIN = 1
const EMAIL_FOLLOW_UP_DELAY_MAX = 20
// users/{uid}.emailFollowUpSettings — written only by the updateEmailFollowUpSettings callable
// (firestore.rules keeps it a server field), read by the labeling sync and the follow-up runner.
const EMAIL_FOLLOW_UP_SETTINGS_FIELD = 'emailFollowUpSettings'

function isValidFollowUpDelay(value) {
    return Number.isInteger(value) && value >= EMAIL_FOLLOW_UP_DELAY_MIN && value <= EMAIL_FOLLOW_UP_DELAY_MAX
}

// Strict: the callable accepts an integer (or an integer string) in range and nothing else.
function parseFollowUpDelayInput(value) {
    const parsed =
        typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN
    return isValidFollowUpDelay(parsed) ? parsed : null
}

// Lenient: whatever is stored, the runner gets a usable delay (an invalid value means the default).
function getUserFollowUpDelayBusinessDays(userData = {}) {
    const stored = userData?.[EMAIL_FOLLOW_UP_SETTINGS_FIELD]?.delayBusinessDays
    return isValidFollowUpDelay(stored) ? stored : EMAIL_FOLLOW_UP_DELAY_DEFAULT
}

function normalizeOffsetMinutes(value) {
    const { TaskRetrievalService } = require('../../shared/TaskRetrievalService')
    const normalized = TaskRetrievalService.normalizeTimezoneOffset(value)
    return typeof normalized === 'number' && !Number.isNaN(normalized) ? normalized : null
}

// Same candidate fields, precedence and offset parsing as Tasks/autoPostponeTasksCloud.js
// `resolveTimezoneContext` (which is not imported: that module loads the Firestore client).
function resolveUserTimezone(userData = {}) {
    const candidates = [
        userData.timezone,
        userData.timezoneOffset,
        userData.timezoneMinutes,
        userData.preferredTimezone,
    ]
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim() && moment.tz.zone(candidate.trim())) {
            return { zoneName: candidate.trim(), offsetMinutes: null }
        }
        const offset = normalizeOffsetMinutes(candidate)
        if (typeof offset === 'number') return { zoneName: null, offsetMinutes: offset }
    }
    return { zoneName: null, offsetMinutes: 0 }
}

function inUserTimezone(timestamp, timezone) {
    if (timezone?.zoneName) return moment.tz(timestamp, timezone.zoneName)
    return moment(timestamp).utcOffset(timezone?.offsetMinutes || 0)
}

function isBusinessDay(localMoment) {
    const isoWeekday = localMoment.isoWeekday()
    return isoWeekday >= 1 && isoWeekday <= 5
}

/**
 * The start (00:00 local) of the day `delayBusinessDays` business days after `sentAt`, as epoch ms,
 * plus that day as YYYY-MM-DD. Uses calendar days in the zone, so a DST switch cannot shift the date.
 */
function computeFollowUpDue({ sentAt, delayBusinessDays, userData = {}, timezone = null }) {
    const tz = timezone || resolveUserTimezone(userData)
    const delay = isValidFollowUpDelay(delayBusinessDays) ? delayBusinessDays : EMAIL_FOLLOW_UP_DELAY_DEFAULT
    const day = inUserTimezone(Number(sentAt) || 0, tz).startOf('day')
    let counted = 0
    while (counted < delay) {
        day.add(1, 'day')
        if (isBusinessDay(day)) counted += 1
    }
    const due = day.startOf('day')
    return { dueAt: due.valueOf(), dueDateKey: due.format('YYYY-MM-DD') }
}

function getLocalDayStart(timestamp, userData = {}, timezone = null) {
    return inUserTimezone(Number(timestamp) || 0, timezone || resolveUserTimezone(userData))
        .startOf('day')
        .valueOf()
}

function formatLocalDate(timestamp, userData = {}, timezone = null) {
    return inUserTimezone(Number(timestamp) || 0, timezone || resolveUserTimezone(userData)).format('YYYY-MM-DD')
}

module.exports = {
    EMAIL_FOLLOW_UP_DELAY_DEFAULT,
    EMAIL_FOLLOW_UP_DELAY_MAX,
    EMAIL_FOLLOW_UP_DELAY_MIN,
    EMAIL_FOLLOW_UP_SETTINGS_FIELD,
    computeFollowUpDue,
    formatLocalDate,
    getLocalDayStart,
    getUserFollowUpDelayBusinessDays,
    isValidFollowUpDelay,
    parseFollowUpDelayInput,
    resolveUserTimezone,
}
