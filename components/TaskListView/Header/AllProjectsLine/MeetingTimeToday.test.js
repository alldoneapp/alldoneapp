import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text } from 'react-native'

import MeetingTimeToday, {
    TIME_BUTTON_COMPACT_MIN_LINE_WIDTH,
    TIME_BUTTON_DENSITY_COMPACT,
    TIME_BUTTON_DENSITY_FULL,
    TIME_BUTTON_DENSITY_MINIMAL,
    TIME_BUTTON_FULL_MIN_LINE_WIDTH,
    TIME_KIND_AFTER_WORK,
    TIME_KIND_LOADING,
    TIME_KIND_NO_CALENDAR,
    TIME_KIND_READY,
    TIME_KIND_UNAVAILABLE,
    buildTimeTooltip,
    getTimeButtonDensity,
    getTimeStatus,
    getTimeText,
} from './MeetingTimeToday'

jest.mock('../../../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
}))

const SAVED_HOURS = { start: '09:00', end: '18:00', isDefault: false }
const DEFAULT_HOURS = { start: '09:00', end: '17:00', isDefault: true }

// Icon glyphs (private use area of the icon font) are left out: only the words the part shows.
const isIconGlyph = text => /^[\uE000-\uF8FF]*$/.test(text)
const textOf = tree =>
    tree.root
        .findAllByType(Text)
        .map(node => [].concat(node.props.children).join(''))
        .filter(text => !isIconGlyph(text))
        .join('|')
const has = (tree, testID) => tree.root.findAll(node => node.props.testID === testID).length > 0

const render = (view, density) => {
    let tree
    act(() => {
        tree = renderer.create(<MeetingTimeToday status={getTimeStatus(view)} density={density} tint="blue" />)
    })
    return tree
}

// 14:05 local time today (the hook passes the remaining window's start).
const at = (hours, minutes) => {
    const date = new Date()
    date.setHours(hours, minutes, 0, 0)
    return date.getTime()
}

const READY = {
    status: 'ready',
    workingHours: SAVED_HOURS,
    meetingMinutes: 450,
    freeMinutes: 90,
    windowMinutes: 540,
    remainingFromMs: at(14, 5),
    workdayPhase: 'during',
    syncStatus: 'synced',
}

const SUMMARY = 'meetingTime summary {"meetings":"7h 30m","free":"1h 30m","from":"14:05","until":"18:00"}'

// AT-3315 (Variant A of AT-3313): the remaining time is the front part of the one plan button.
describe('time part of the plan button (AT-3315)', () => {
    it('shows "1h 30m free" in the full form and the bare figure in the compact and minimal ones', () => {
        expect(textOf(render(READY, TIME_BUTTON_DENSITY_FULL))).toBe('planButton free {"duration":"1h 30m"}')
        expect(textOf(render(READY, TIME_BUTTON_DENSITY_COMPACT))).toBe('1h 30m')
        expect(textOf(render(READY, TIME_BUTTON_DENSITY_MINIMAL))).toBe('1h 30m')
    })

    it('never shows the meeting total in the header, only in the tooltip', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_FULL)
        expect(textOf(tree)).not.toContain('7h 30m')
        expect(buildTimeTooltip(READY)).toContain(SUMMARY)
    })

    it('keeps 0h when meetings fill the rest of the working day (not after work)', () => {
        const zero = { ...READY, freeMinutes: 0 }
        expect(getTimeStatus(zero)).toMatchObject({ kind: TIME_KIND_READY, icon: 'sun', minutes: 0 })
        expect(textOf(render(zero, TIME_BUTTON_DENSITY_FULL))).toBe('planButton free {"duration":"0h"}')
        expect(textOf(render(zero, TIME_BUTTON_DENSITY_MINIMAL))).toBe('0h')
    })

    it('shows "Feierabend" with a moon, neutral, in every form once the working hours are over (AT-3157)', () => {
        const after = { ...READY, freeMinutes: 0, workdayPhase: 'after' }
        expect(getTimeStatus(after)).toMatchObject({ kind: TIME_KIND_AFTER_WORK, icon: 'moon', neutral: true })
        ;[TIME_BUTTON_DENSITY_FULL, TIME_BUTTON_DENSITY_COMPACT, TIME_BUTTON_DENSITY_MINIMAL].forEach(density =>
            expect(textOf(render(after, density))).toBe('meetingTime after work')
        )
        expect(buildTimeTooltip(after)).toContain('meetingTime summary after hours {"meetings":"7h 30m"}')
    })

    it('shows the after-work label at once while the meetings load, undimmed', () => {
        const loadingAfter = { status: 'calendarLoading', workingHours: SAVED_HOURS, workdayPhase: 'after' }
        expect(getTimeStatus(loadingAfter)).toMatchObject({ kind: TIME_KIND_AFTER_WORK })
        expect(getTimeStatus(loadingAfter).pending).toBeFalsy()
    })

    it('shows a dimmed "…", never a number, while the working hours or the meetings load', () => {
        const calendarLoading = { status: 'calendarLoading', workingHours: SAVED_HOURS, workdayPhase: 'during' }
        expect(getTimeStatus(calendarLoading)).toMatchObject({ kind: TIME_KIND_LOADING, pending: true })
        expect(textOf(render(calendarLoading, TIME_BUTTON_DENSITY_FULL))).toBe('…')
        expect(buildTimeTooltip(calendarLoading)).toContain('meetingTime loading hint')
        // Working hours not answered yet: same placeholder, no tooltip yet.
        expect(getTimeStatus({ status: 'loading' })).toMatchObject({ kind: TIME_KIND_LOADING, pending: true })
        expect(buildTimeTooltip({ status: 'loading' })).toBe('')
    })

    it('dims the figure while the calendar is still syncing', () => {
        const syncing = { ...READY, syncStatus: 'syncing' }
        expect(getTimeStatus(syncing).pending).toBe(true)
        expect(buildTimeTooltip(syncing)).toContain('meetingTime syncing')
        const value = render(syncing).root.findByProps({ testID: 'meeting-time-primary-value' })
        expect(Object.assign({}, ...[].concat(value.props.style).flat(Infinity).filter(Boolean)).opacity).toBe(0.6)
    })

    it('flags figures from a failed calendar sync with a warning icon in every form', () => {
        const failed = { ...READY, syncStatus: 'failed' }
        expect(getTimeStatus(failed)).toMatchObject({ kind: TIME_KIND_READY, warning: true })
        ;[TIME_BUTTON_DENSITY_FULL, TIME_BUTTON_DENSITY_MINIMAL].forEach(density =>
            expect(has(render(failed, density), 'meeting-time-failed')).toBe(true)
        )
        expect(buildTimeTooltip(failed)).toContain('meetingTime sync failed hint')
    })

    it('shows a warning instead of a figure when calendar data is unavailable (text only in the full form)', () => {
        const unavailable = { status: 'calendarUnavailable', workingHours: SAVED_HOURS }
        expect(getTimeStatus(unavailable)).toMatchObject({ kind: TIME_KIND_UNAVAILABLE, warning: true })
        const full = render(unavailable, TIME_BUTTON_DENSITY_FULL)
        expect(textOf(full)).toBe('planButton calendar unavailable')
        expect(has(full, 'meeting-time-unavailable-icon')).toBe(true)
        const minimal = render(unavailable, TIME_BUTTON_DENSITY_MINIMAL)
        expect(textOf(minimal)).toBe('')
        expect(has(minimal, 'meeting-time-unavailable-icon')).toBe(true)
        expect(buildTimeTooltip(unavailable)).toContain('meetingTime unavailable hint')
    })

    it('has no time words without a connected calendar (the button then just says "Plan my day")', () => {
        const noCalendar = { status: 'noCalendar', workingHours: DEFAULT_HOURS }
        expect(getTimeStatus(noCalendar)).toMatchObject({ kind: TIME_KIND_NO_CALENDAR, icon: 'sun' })
        expect(getTimeText(getTimeStatus(noCalendar))).toBe('')
        expect(buildTimeTooltip(noCalendar)).toBe(
            'meetingTime default working hours {"range":"9–17"} meetingTime no calendar hint'
        )
    })

    it('says in the tooltip when solo work blocks counted as time to work', () => {
        expect(buildTimeTooltip({ ...READY, workBlockCount: 2 })).toContain('meetingTime work blocks hint {"count":2}')
    })

    it('renders nothing without a view', () => {
        expect(getTimeStatus(null)).toBeNull()
        expect(renderer.create(<MeetingTimeToday status={null} />).toJSON()).toBeNull()
    })
})

describe('getTimeButtonDensity (AT-3315)', () => {
    it('is always the full form on desktop', () => {
        expect(getTimeButtonDensity(false, 0)).toBe(TIME_BUTTON_DENSITY_FULL)
        expect(getTimeButtonDensity(false, 200)).toBe(TIME_BUTTON_DENSITY_FULL)
    })

    it('fits the form to the measured width of the one-row line', () => {
        expect(getTimeButtonDensity(true, 0)).toBe(TIME_BUTTON_DENSITY_MINIMAL) // not measured yet
        expect(getTimeButtonDensity(true, 288)).toBe(TIME_BUTTON_DENSITY_MINIMAL) // 320px screen
        expect(getTimeButtonDensity(true, 328)).toBe(TIME_BUTTON_DENSITY_MINIMAL) // 360px
        expect(getTimeButtonDensity(true, 358)).toBe(TIME_BUTTON_DENSITY_COMPACT) // 390px
        expect(getTimeButtonDensity(true, 398)).toBe(TIME_BUTTON_DENSITY_COMPACT) // 430px
        expect(getTimeButtonDensity(true, 540)).toBe(TIME_BUTTON_DENSITY_FULL) // narrow desktop line
        expect(getTimeButtonDensity(true, TIME_BUTTON_COMPACT_MIN_LINE_WIDTH - 1)).toBe(TIME_BUTTON_DENSITY_MINIMAL)
        expect(getTimeButtonDensity(true, TIME_BUTTON_FULL_MIN_LINE_WIDTH - 1)).toBe(TIME_BUTTON_DENSITY_COMPACT)
    })

    it('needs a little more room after work, where "Feierabend" replaces the figure (AT-3157)', () => {
        expect(getTimeButtonDensity(false, 0, true)).toBe(TIME_BUTTON_DENSITY_FULL)
        expect(getTimeButtonDensity(true, 358, true)).toBe(TIME_BUTTON_DENSITY_MINIMAL) // 390px
        expect(getTimeButtonDensity(true, 398, true)).toBe(TIME_BUTTON_DENSITY_COMPACT) // 430px
        expect(getTimeButtonDensity(true, 510, true)).toBe(TIME_BUTTON_DENSITY_COMPACT)
        expect(getTimeButtonDensity(true, 540, true)).toBe(TIME_BUTTON_DENSITY_FULL)
    })
})
