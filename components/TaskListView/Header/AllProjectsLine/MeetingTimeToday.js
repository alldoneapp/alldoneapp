import React from 'react'
import { StyleSheet, Text, View } from 'react-native'

import styles, { colors } from '../../../styles/global'
import Icon from '../../../Icon'
import { translate } from '../../../../i18n/TranslationService'
import {
    MEETING_TIME_CALENDAR_LOADING,
    MEETING_TIME_CALENDAR_UNAVAILABLE,
    MEETING_TIME_NO_CALENDAR,
    MEETING_TIME_READY,
    WORKDAY_AFTER,
    formatClockTime,
    formatDurationCompact,
    formatWorkingHoursRange,
    isAfterWorkView,
} from '../../../../utils/meetingTimeToday'
import { CALENDAR_SYNC_FAILED, CALENDAR_SYNC_SYNCING } from '../../../../utils/calendarSyncStatus'

/**
 * AT-3136 / AT-3315 — today's remaining "time to work", shown as the FRONT part of the one
 * "Plan my day" button in the All projects line (Variant A of AT-3313):
 *
 *     ☀ 1h 30m free · Plan my day          ☾ Done for today · Plan my day
 *     ☀ 1h 30m free to get it all done     (the day is planned)
 *
 * Presentational only. The button around it (DailyPlanEntry) owns the click, the tooltip and the
 * accessibility label; this file decides what the time part says for a `view` from
 * `useMeetingTimeToday` (see utils/meetingTimeToday.js for the rules) and builds the time details
 * the tooltip carries. The meeting total is no longer shown in the header (AT-3315): it stays in
 * the tooltip, in the calculation line of the planning dialog and in the time statistics.
 *
 * The figure is the calendar-free time still AHEAD inside today's working hours (from now, or from
 * the start before the working day, until the end), not measured work and not the plan's budget
 * (that is the whole working day, see DailyPlanReview). Unknown values never render as numbers:
 * "…" while something loads, a warning instead of a figure when the calendar cannot be read, and
 * no time part at all without a connected calendar.
 *
 * AT-3157: once today's working hours are over (`isAfterWorkView`, the clock, not a 0 figure) the
 * part reads "Feierabend" with a moon and a lighter icon; 0h because meetings fill the
 * rest of the day stays "0h free".
 */

export const TIME_BUTTON_DENSITY_FULL = 'full'
export const TIME_BUTTON_DENSITY_COMPACT = 'compact'
export const TIME_BUTTON_DENSITY_MINIMAL = 'minimal'

// Widths of the whole All projects line (its onLayout width, padding included) from which the
// button gets the compact and the full form in the one-row (mobile / narrow) line. Measured in
// Chromium with the real line (browser-tests/at3315): avatar, "Alle Projekte" with its grouping
// toggle below, the menu, and the German labels with an active plan. At 350 "1h 30m · Planen" fits
// beside an untruncated "Alle Projekte" (a 390px phone has a ~358px line), at 500 the longest text,
// "1h 30m frei, um alles zu schaffen", does. The longer Spanish title ("Todos los proyectos") is truncated a little
// earlier, as before. Below the compact width the button keeps the time and a visible arrow (›) as its action signal.
export const TIME_BUTTON_COMPACT_MIN_LINE_WIDTH = 350
export const TIME_BUTTON_FULL_MIN_LINE_WIDTH = 500
// AT-3157: "Feierabend" / "Jornada terminada" is wider than a figure.
export const TIME_BUTTON_AFTER_WORK_EXTRA_WIDTH = 30

/** Which form of the button fits. Desktop rows are always full; an unmeasured row starts small. */
export const getTimeButtonDensity = (mobile, lineWidth, afterWork = false) => {
    if (!mobile) return TIME_BUTTON_DENSITY_FULL
    if (!lineWidth) return TIME_BUTTON_DENSITY_MINIMAL
    const room = lineWidth - (afterWork ? TIME_BUTTON_AFTER_WORK_EXTRA_WIDTH : 0)
    if (room >= TIME_BUTTON_FULL_MIN_LINE_WIDTH) return TIME_BUTTON_DENSITY_FULL
    if (room >= TIME_BUTTON_COMPACT_MIN_LINE_WIDTH) return TIME_BUTTON_DENSITY_COMPACT
    return TIME_BUTTON_DENSITY_MINIMAL
}

// "17:00" → "17:00", "08:30" → "8:30" (same 24 h form as formatClockTime).
const shortClock = clock => {
    const [hours, minutes] = clock.split(':')
    return `${Number(hours)}:${minutes}`
}

const buildSummary = view => {
    const meetings = formatDurationCompact(view.meetingMinutes)
    if (view.workdayPhase === WORKDAY_AFTER) return translate('meetingTime summary after hours', { meetings })
    return translate('meetingTime summary', {
        meetings,
        free: formatDurationCompact(view.freeMinutes),
        from: Number.isFinite(view.remainingFromMs)
            ? formatClockTime(view.remainingFromMs)
            : shortClock(view.workingHours.start),
        until: shortClock(view.workingHours.end),
    })
}

/**
 * The time details (working hours, meetings, what is still free from when to when, sync state),
 * unchanged since AT-3136. They are the button's tooltip and the end of its accessibility label.
 */
export const buildTimeTooltip = view => {
    if (!view || !view.workingHours) return ''
    const range = formatWorkingHoursRange(view.workingHours)
    const hours = view.workingHours.isDefault
        ? translate('meetingTime default working hours', { range })
        : translate('meetingTime working hours', { range })
    const parts = [hours]
    if (view.status === MEETING_TIME_READY) {
        parts.push(buildSummary(view))
        if (view.workBlockCount > 0)
            parts.push(translate('meetingTime work blocks hint', { count: view.workBlockCount }))
        if (view.syncStatus === CALENDAR_SYNC_SYNCING) parts.push(translate('meetingTime syncing'))
        if (view.syncStatus === CALENDAR_SYNC_FAILED) parts.push(translate('meetingTime sync failed hint'))
    } else if (view.status === MEETING_TIME_CALENDAR_LOADING) {
        parts.push(translate('meetingTime loading hint'))
    } else if (view.status === MEETING_TIME_NO_CALENDAR) {
        parts.push(translate('meetingTime no calendar hint'))
    } else if (view.status === MEETING_TIME_CALENDAR_UNAVAILABLE) {
        parts.push(translate('meetingTime unavailable hint'))
    }
    return parts.join(' ')
}

export const TIME_KIND_LOADING = 'loading'
export const TIME_KIND_READY = 'ready'
export const TIME_KIND_AFTER_WORK = 'afterWork'
export const TIME_KIND_UNAVAILABLE = 'unavailable'
export const TIME_KIND_NO_CALENDAR = 'noCalendar'

/**
 * What the time part of the button shows, independent of the width:
 * - `kind`: one of the TIME_KIND_* values (null without a view: nothing is rendered at all)
 * - `icon`: 'sun', or 'moon' after work
 * - `minutes`: the remaining free minutes (ready only)
 * - `pending`: dimmed (working hours or meetings loading, calendar still syncing)
 * - `warning`: the orange warning icon (failed sync, unreadable calendar)
 * - `neutral`: after work: lighter icon (Text03), grey tint when the day is planned
 */
export const getTimeStatus = view => {
    if (!view) return null
    if (!view.workingHours) return { kind: TIME_KIND_LOADING, icon: 'sun', pending: true }
    const ready = view.status === MEETING_TIME_READY
    const syncFailed = ready && view.syncStatus === CALENDAR_SYNC_FAILED
    if (isAfterWorkView(view)) return { kind: TIME_KIND_AFTER_WORK, icon: 'moon', neutral: true, warning: syncFailed }
    if (ready) {
        return {
            kind: TIME_KIND_READY,
            icon: 'sun',
            minutes: view.freeMinutes,
            pending: view.syncStatus === CALENDAR_SYNC_SYNCING,
            warning: syncFailed,
        }
    }
    if (view.status === MEETING_TIME_CALENDAR_LOADING) return { kind: TIME_KIND_LOADING, icon: 'sun', pending: true }
    if (view.status === MEETING_TIME_CALENDAR_UNAVAILABLE)
        return { kind: TIME_KIND_UNAVAILABLE, icon: 'sun', warning: true }
    return { kind: TIME_KIND_NO_CALENDAR, icon: 'sun' }
}

/**
 * The words of the time part for a density, '' when it shows none (icon only or no calendar). `planned`: the day is
 * planned, so the time is all the button says ("21m free to get it all done").
 */
export const getTimeText = (status, density = TIME_BUTTON_DENSITY_FULL, planned = false) => {
    if (!status) return ''
    const full = density === TIME_BUTTON_DENSITY_FULL
    switch (status.kind) {
        case TIME_KIND_LOADING:
            return '…'
        case TIME_KIND_READY: {
            const duration = formatDurationCompact(status.minutes)
            if (planned && full) return translate('planButton free planned', { duration })
            return full || (planned && density === TIME_BUTTON_DENSITY_COMPACT)
                ? translate('planButton free', { duration })
                : duration
        }
        case TIME_KIND_AFTER_WORK:
            return translate('meetingTime after work')
        case TIME_KIND_UNAVAILABLE:
            return full ? translate('planButton calendar unavailable') : ''
        default:
            return ''
    }
}

/**
 * The leading icon and the time part. `tint` is the icon colour (Text02, Text03 after work; AT-3332:
 * no longer blue); the figure itself is in the normal text colour so it reads first.
 */
export default function MeetingTimeToday({ status, density = TIME_BUTTON_DENSITY_FULL, tint, planned = false }) {
    if (!status) return null
    const text = getTimeText(status, density, planned)
    const minimal = density === TIME_BUTTON_DENSITY_MINIMAL
    const afterWork = status.kind === TIME_KIND_AFTER_WORK
    return (
        <View style={localStyles.container} testID="meeting-time-today">
            <Icon name={status.icon} size={14} color={tint} />
            {status.kind === TIME_KIND_UNAVAILABLE && (
                <View style={localStyles.iconGap} testID="meeting-time-unavailable-icon">
                    <Icon name="alert-circle" size={14} color={colors.UtilityOrange200} />
                </View>
            )}
            {!!text && (
                <Text
                    style={[
                        localStyles.value,
                        afterWork && localStyles.afterWork,
                        afterWork && minimal && localStyles.afterWorkNarrow,
                        status.kind === TIME_KIND_UNAVAILABLE && localStyles.unavailable,
                        status.pending && localStyles.pending,
                    ]}
                    numberOfLines={afterWork && minimal ? 2 : 1}
                    testID="meeting-time-primary-value"
                >
                    {text}
                </Text>
            )}
            {status.warning && status.kind !== TIME_KIND_UNAVAILABLE && (
                <View style={localStyles.iconGap} testID="meeting-time-failed">
                    <Icon name="alert-circle" size={12} color={colors.UtilityOrange200} />
                </View>
            )}
        </View>
    )
}

// AT-3157: the after-work label in the smallest form may wrap onto two short lines
// ("Jornada / terminada"); measured with Roboto Medium 12px it is at most this wide.
export const AFTER_WORK_NARROW_MAX_WIDTH = 64

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
    },
    iconGap: {
        marginLeft: 4,
    },
    value: {
        ...styles.subtitle2,
        fontSize: 13,
        lineHeight: 16,
        color: colors.Text01,
        marginLeft: 6,
        flexShrink: 0,
    },
    afterWork: {
        color: colors.Text02,
    },
    afterWorkNarrow: {
        fontSize: 12,
        lineHeight: 13,
        maxWidth: AFTER_WORK_NARROW_MAX_WIDTH,
    },
    unavailable: {
        ...styles.caption1,
        color: colors.Text02,
        marginLeft: 4,
    },
    pending: {
        opacity: 0.6,
    },
})
