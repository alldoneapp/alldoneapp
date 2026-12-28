/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text } from 'react-native'

import DailyPlanEntry, {
    NEUTRAL_SURFACE,
    PLAN_STATUS_ACTIVE,
    PLAN_STATUS_LOADING,
    PLAN_STATUS_NONE,
    getPlanStatus,
} from './DailyPlanEntry'
import {
    TIME_BUTTON_DENSITY_COMPACT,
    TIME_BUTTON_DENSITY_FULL,
    TIME_BUTTON_DENSITY_MINIMAL,
} from '../Header/AllProjectsLine/MeetingTimeToday'
import { applyDailyPlan } from '../../../utils/backends/Tasks/dailyPlan'
import { colors } from '../../styles/global'

let mockState
jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
}))
jest.mock('../../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
}))
// The popover renders its content inline while open, so the note can be read.
jest.mock('../../UIComponents/ModalShell/AppPopover', () => ({
    __esModule: true,
    default: ({ children, content, isOpen }) => {
        const React = require('react')
        return React.createElement(React.Fragment, null, children, isOpen ? content : null)
    },
}))
jest.mock('./DailyPlanModal', () => ({ __esModule: true, default: 'DailyPlanModal' }))
let mockPlanCallback
let mockUndoCallback
jest.mock('../../../utils/backends/Tasks/dailyPlan', () => ({
    applyDailyPlan: jest.fn(),
    getLocalPlanDateKey: () => '2026-12-17',
    watchDailyPlan: (userId, dateKey, callback) => {
        mockPlanCallback = callback
        return () => {}
    },
    watchDailyPlanUndoStatus: (userId, actionId, callback) => {
        mockUndoCallback = callback
        return () => {}
    },
}))

const HOURS = { start: '09:00', end: '18:00', isDefault: false }
const at = (hours, minutes) => {
    const date = new Date()
    date.setHours(hours, minutes, 0, 0)
    return date.getTime()
}
const READY = {
    status: 'ready',
    workingHours: HOURS,
    windowMinutes: 540,
    meetingMinutes: 120,
    meetingCount: 3,
    freeMinutes: 90,
    remainingFromMs: at(14, 5),
    workdayPhase: 'during',
    syncStatus: 'synced',
}
const AFTER = { ...READY, freeMinutes: 0, workdayPhase: 'after' }

const PLAN = {
    actionId: 'action-1',
    planned: ['a', 'b', 'c', 'd', 'e'].map(id => ({ key: `product:${id}`, projectId: 'product', priority: 'must_do' })),
}

const buildState = () => ({ loggedUser: { uid: 'u1', projectIds: ['product'] } })

const render = (view = READY, density = TIME_BUTTON_DENSITY_FULL) => {
    let tree
    act(() => {
        tree = renderer.create(<DailyPlanEntry meetingView={view} density={density} />)
    })
    return tree
}
const answerPlan = (plan, undoStatus) => {
    act(() => mockPlanCallback(plan))
    if (plan?.actionId && undoStatus !== undefined) act(() => mockUndoCallback(undoStatus))
}

const isIconGlyph = text => /^[\uE000-\uF8FF]*$/.test(text)
const pressables = (tree, testID) =>
    tree.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')
const button = tree =>
    tree.root.find(
        node =>
            typeof node.props.onPress === 'function' &&
            ['daily-plan-open', 'daily-plan-pill', 'daily-plan-status-loading'].includes(node.props.testID)
    )
const press = (tree, testID) => {
    const [node] = pressables(tree, testID)
    if (!node) throw new Error(`No pressable ${testID}`)
    act(() => node.props.onPress())
}
// The words on the button, in order (icon glyphs left out).
const buttonText = tree =>
    button(tree)
        .findAllByType(Text)
        .map(node => [].concat(node.props.children).join(''))
        .filter(text => text && !isIconGlyph(text))
        .join(' ')
const has = (tree, testID) => tree.root.findAll(node => node.props.testID === testID).length > 0
const modalVisible = tree => tree.root.findByType('DailyPlanModal').props.visible
const flatStyle = node => Object.assign({}, ...[].concat(node.props.style).flat(Infinity).filter(Boolean))

beforeEach(() => {
    mockState = buildState()
    mockPlanCallback = null
    mockUndoCallback = null
    applyDailyPlan.mockClear()
})

describe('getPlanStatus (AT-3315: no "Plan my day" flash while the status loads)', () => {
    it('is loading until the plan record and, for a plan with an undo record, its status answered', () => {
        expect(getPlanStatus(undefined, undefined)).toBe(PLAN_STATUS_LOADING)
        expect(getPlanStatus(PLAN, undefined)).toBe(PLAN_STATUS_LOADING)
        expect(getPlanStatus(null, undefined)).toBe(PLAN_STATUS_NONE)
        expect(getPlanStatus(PLAN, 'applied')).toBe(PLAN_STATUS_ACTIVE)
        expect(getPlanStatus(PLAN, 'undone')).toBe(PLAN_STATUS_NONE)
        expect(getPlanStatus(PLAN, null)).toBe(PLAN_STATUS_NONE) // undo record expired or missing
        expect(getPlanStatus({ planned: PLAN.planned }, undefined)).toBe(PLAN_STATUS_ACTIVE) // no undo record
    })
})

describe('DailyPlanEntry — one button for time and "Plan my day" (AT-3315)', () => {
    it('shows "…" for the action while the plan status loads, never "Plan my day", and ignores presses', () => {
        const tree = render()
        expect(button(tree).props.testID).toBe('daily-plan-status-loading')
        expect(buttonText(tree)).toBe('planButton free {"duration":"1h 30m"} · …')
        expect(buttonText(tree)).not.toContain('dailyPlan plan my day')
        expect(button(tree).props['aria-busy']).toBe(true)
        act(() => button(tree).props.onPress())
        expect(modalVisible(tree)).toBe(false)

        // A plan with an undo record stays "…" until the undo status answered, then shows the plan.
        act(() => mockPlanCallback(PLAN))
        expect(button(tree).props.testID).toBe('daily-plan-status-loading')
        act(() => mockUndoCallback('applied'))
        expect(button(tree).props.testID).toBe('daily-plan-pill')
    })

    it('without a plan: "☀ 1h 30m free · Plan my day"; a click anywhere opens the dialog and changes nothing', () => {
        const tree = render()
        answerPlan(null)
        expect(button(tree).props.testID).toBe('daily-plan-open')
        expect(buttonText(tree)).toBe('planButton free {"duration":"1h 30m"} · dailyPlan plan my day')
        expect(modalVisible(tree)).toBe(false)
        press(tree, 'daily-plan-open')
        expect(modalVisible(tree)).toBe(true)
        expect(applyDailyPlan).not.toHaveBeenCalled()
        // The whole button is the one pressable (time and action are inside it).
        expect(button(tree).findAll(node => node.props.testID === 'meeting-time-today').length).toBeGreaterThan(0)
        expect(button(tree).findAll(node => node.props.testID === 'daily-plan-action').length).toBeGreaterThan(0)
    })

    it('once the day is planned: "1h 30m free to get it all done", and a click opens the same dialog again', () => {
        const tree = render()
        answerPlan(PLAN, 'applied')
        expect(button(tree).props.testID).toBe('daily-plan-pill')
        expect(buttonText(tree)).toBe('planButton free planned {"duration":"1h 30m"}')
        expect(has(tree, 'daily-plan-arrow-right')).toBe(false)
        expect(flatStyle(button(tree)).backgroundColor).not.toBe(NEUTRAL_SURFACE)
        press(tree, 'daily-plan-pill')
        expect(modalVisible(tree)).toBe(true)
    })

    it('a plan without a Must or Should is a planned day too', () => {
        const tree = render()
        answerPlan({ actionId: 'action-1', planned: [] }, 'applied')
        expect(button(tree).props.testID).toBe('daily-plan-pill')
    })

    it('says after applying when tasks had changed meanwhile, on narrow lines in a popover', () => {
        const applied = { skipped: [{ taskId: 'a' }] }
        const tree = render()
        act(() => tree.root.findByType('DailyPlanModal').props.onApplied(applied))
        expect(has(tree, 'daily-plan-message')).toBe(true)
        const narrow = render(READY, TIME_BUTTON_DENSITY_COMPACT)
        answerPlan(PLAN, 'applied')
        act(() => narrow.root.findByType('DailyPlanModal').props.onApplied(applied))
        expect(has(narrow, 'daily-plan-message-popover')).toBe(true)
        press(narrow, 'daily-plan-pill')
        expect(has(narrow, 'daily-plan-message-popover')).toBe(false)
    })

    describe('tells the dialog that today’s choice is confirmed (AT-3359)', () => {
        const today = { actionId: 'action-1', planned: [], localDateKey: '2026-12-17' }
        const modal = tree => tree.root.findByType('DailyPlanModal').props
        const confirm = tree => act(() => modal(tree).onApplied({ skipped: [] }))

        it('with a plan of today, also an empty one without an undo record; not after Undo or for another day', () => {
            const tree = render()
            expect(modal(tree).confirmedToday).toBe(false)
            answerPlan(null)
            expect(modal(tree).confirmedToday).toBe(false)
            answerPlan({ ...today, actionId: null })
            expect(modal(tree).confirmedToday).toBe(true)
            answerPlan(today, 'applied')
            expect(modal(tree).confirmedToday).toBe(true)
            answerPlan(today, 'undone')
            expect(modal(tree).confirmedToday).toBe(false)
            answerPlan({ ...today, actionId: null, localDateKey: '2026-12-16' })
            expect(modal(tree).confirmedToday).toBe(false)
        })

        it('at once after confirming, before the plan record arrives; Undo still ends it', () => {
            const tree = render()
            answerPlan(null)
            press(tree, 'daily-plan-open')
            confirm(tree)
            expect(modal(tree).confirmedToday).toBe(true)
            answerPlan(today, 'applied')
            expect(modal(tree).confirmedToday).toBe(true)
            act(() => mockUndoCallback('undone'))
            expect(modal(tree).confirmedToday).toBe(false)
        })

        it('Undo ends it also when the plan record came before the answer of the server', () => {
            const tree = render()
            answerPlan(null)
            press(tree, 'daily-plan-open')
            answerPlan(today, 'applied')
            confirm(tree)
            act(() => mockUndoCallback('undone'))
            expect(modal(tree).confirmedToday).toBe(false)
        })
    })

    it('treats an undone plan as no plan', () => {
        const tree = render()
        answerPlan(PLAN, 'undone')
        expect(button(tree).props.testID).toBe('daily-plan-open')
    })

    it('after the working hours: neutral "☾ Feierabend · Plan my day", still clickable', () => {
        const tree = render(AFTER)
        answerPlan(null)
        expect(buttonText(tree)).toBe('meetingTime after work · dailyPlan plan my day')
        // AT-3332: the same quiet surface as during the day; the moon and the words carry the state.
        expect(flatStyle(button(tree))).toEqual(flatStyle(button(render(READY))))
        press(tree, 'daily-plan-open')
        expect(modalVisible(tree)).toBe(true)
    })

    it('after the working hours the planned day has no time to name: "Feierabend · Plan my day"', () => {
        const tree = render(AFTER)
        answerPlan(PLAN, 'applied')
        expect(buttonText(tree)).toBe('meetingTime after work · dailyPlan plan my day')
    })

    it('0h free stays a figure, not "Feierabend"', () => {
        const tree = render({ ...READY, freeMinutes: 0 })
        answerPlan(null)
        expect(buttonText(tree)).toBe('planButton free {"duration":"0h"} · dailyPlan plan my day')
    })

    it('calendar states: loading "…", sync warning, unavailable warning, no calendar', () => {
        const loading = render({ status: 'calendarLoading', workingHours: HOURS, workdayPhase: 'during' })
        answerPlan(null)
        expect(buttonText(loading)).toBe('… · dailyPlan plan my day')

        const failed = render({ ...READY, syncStatus: 'failed' })
        answerPlan(null)
        expect(has(failed, 'meeting-time-failed')).toBe(true)
        expect(button(failed).props.accessibilityLabel).toContain('meetingTime sync failed hint')

        const unavailable = render({ status: 'calendarUnavailable', workingHours: HOURS })
        answerPlan(null)
        expect(buttonText(unavailable)).toBe('planButton calendar unavailable · dailyPlan plan my day')
        expect(has(unavailable, 'meeting-time-unavailable-icon')).toBe(true)

        const noCalendar = render({ status: 'noCalendar', workingHours: HOURS })
        answerPlan(null)
        expect(buttonText(noCalendar)).toBe('dailyPlan plan my day')
        press(noCalendar, 'daily-plan-open')
        expect(modalVisible(noCalendar)).toBe(true)
    })

    it('renders nothing without a meeting view (assistant board, anonymous)', () => {
        expect(renderer.create(<DailyPlanEntry meetingView={null} />).toJSON()).toBeNull()
    })
})

describe('DailyPlanEntry — narrow layouts (AT-3315)', () => {
    it('compact: "1h 30m · Plan", and "1h 30m free ›" with a plan', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_COMPACT)
        answerPlan(null)
        expect(buttonText(tree)).toBe('1h 30m · planButton plan short')

        const active = render(READY, TIME_BUTTON_DENSITY_COMPACT)
        answerPlan(PLAN, 'applied')
        expect(buttonText(active)).toBe('planButton free {"duration":"1h 30m"}')
        expect(has(active, 'daily-plan-arrow-right')).toBe(true)
    })

    it('minimal: the time keeps priority, with a VISIBLE arrow as the action signal', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(null)
        expect(buttonText(tree)).toBe('1h 30m')
        expect(has(tree, 'daily-plan-arrow-right')).toBe(true)
        press(tree, 'daily-plan-open')
        expect(modalVisible(tree)).toBe(true)
    })

    it('minimal with a plan: "☀ 1h 30m ›" on a tinted button', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(PLAN, 'applied')
        expect(buttonText(tree)).toBe('1h 30m')
        expect(has(tree, 'daily-plan-arrow-right')).toBe(true)
        expect(flatStyle(button(tree)).backgroundColor).not.toBe(NEUTRAL_SURFACE)
        press(tree, 'daily-plan-pill')
        expect(modalVisible(tree)).toBe(true)
    })

    it('minimal after work keeps "Feierabend" with the arrow', () => {
        const tree = render(AFTER, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(null)
        expect(buttonText(tree)).toBe('meetingTime after work')
        expect(has(tree, 'daily-plan-arrow-right')).toBe(true)
    })

    it('minimal without a figure (no calendar, unavailable) shows the action word itself', () => {
        const noCalendar = render({ status: 'noCalendar', workingHours: HOURS }, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(null)
        expect(buttonText(noCalendar)).toBe('planButton plan short')

        const unavailable = render({ status: 'calendarUnavailable', workingHours: HOURS }, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(null)
        expect(buttonText(unavailable)).toBe('· planButton plan short')
    })

    it('is taller in the one-row line for touch', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(null)
        expect(flatStyle(button(tree)).minHeight).toBeGreaterThanOrEqual(32)
    })
})

describe('DailyPlanEntry — accessible name and tooltip (AT-3315)', () => {
    it('is a button whose name starts with the visible words, says what a click does, then the time details', () => {
        const tree = render()
        answerPlan(null)
        const { accessibilityRole, accessibilityLabel } = button(tree).props
        expect(accessibilityRole).toBe('button')
        expect(button(tree).props['aria-haspopup']).toBe('dialog')
        expect(accessibilityLabel.startsWith('planButton free {"duration":"1h 30m"} · dailyPlan plan my day')).toBe(
            true
        )
        expect(accessibilityLabel).toContain('planButton a11y open')
        // The meeting time stays in the tooltip / time details.
        expect(accessibilityLabel).toContain('meetingTime summary {"meetings":"2h","free":"1h 30m"')
        expect(accessibilityLabel).toContain('meetingTime working hours {"range":"9–18"}')
    })

    it('names the dialog also when the day is planned, in the smallest form too', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(PLAN, 'applied')
        const label = button(tree).props.accessibilityLabel
        expect(label.startsWith('1h 30m')).toBe(true)
        expect(label).toContain('planButton a11y open')
    })

    it('says the status is loading while it is', () => {
        const tree = render()
        expect(button(tree).props.accessibilityLabel).toContain('planButton a11y loading')
    })
})

describe('DailyPlanEntry — quiet style (AT-3332)', () => {
    const actionColor = tree => flatStyle(tree.root.find(node => node.props.testID === 'daily-plan-action')).color
    const timeColor = tree =>
        flatStyle(tree.root.find(node => node.props.testID === 'meeting-time-primary-value' && node.type === Text))
            .color

    it('has no blue outline: a neutral surface with a transparent border, like the ⋮ button', () => {
        const tree = render()
        answerPlan(null)
        const style = flatStyle(button(tree))
        expect(style.borderColor).toBe('transparent')
        expect(style.borderWidth).toBe(1) // keeps the measured widths of AT-3315
        expect(style.backgroundColor).toBe(NEUTRAL_SURFACE)
        expect(JSON.stringify(style)).not.toContain('#007FFF')
    })

    it('keeps the time primary and "Plan my day" secondary (grey, regular), never blue', () => {
        const tree = render()
        answerPlan(null)
        const action = flatStyle(tree.root.find(node => node.props.testID === 'daily-plan-action'))
        expect(action.color).toBe(colors.Text02)
        expect(action.fontFamily).toBe('Roboto-Regular')
        expect(timeColor(tree)).toBe(colors.Text01)
        expect(actionColor(tree)).not.toBe(timeColor(tree))
    })

    it('a planned day keeps its light blue tint as the only colour', () => {
        const tree = render()
        answerPlan(PLAN, 'applied')
        const style = flatStyle(button(tree))
        expect(style.backgroundColor).not.toBe(NEUTRAL_SURFACE)
        expect(style.borderColor).toBe('transparent')
    })
})
