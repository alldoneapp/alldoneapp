/**
 * @jest-environment jsdom
 */

import React from 'react'
import moment from 'moment'
import renderer, { act } from 'react-test-renderer'
import { Text } from 'react-native'

import DailyPlanEntry, {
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
import SettingsHelper from '../../SettingsView/SettingsHelper'
import { DV_TAB_SETTINGS_MEETING_TIME } from '../../../utils/TabNavigationConstants'

let mockState
const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
    useDispatch: () => mockDispatch,
    shallowEqual: (a, b) => a === b,
}))
jest.mock('../../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
}))
// The popover renders its content inline while open, so the menu can be read and pressed.
jest.mock('../../UIComponents/ModalShell/AppPopover', () => ({
    __esModule: true,
    default: ({ children, content, isOpen }) => {
        const React = require('react')
        return React.createElement(React.Fragment, null, children, isOpen ? content : null)
    },
}))
jest.mock('./DailyPlanModal', () => ({ __esModule: true, default: 'DailyPlanModal' }))
let mockEscape = null
jest.mock('../../../hooks/useEscapeKey', () => ({
    __esModule: true,
    default: handler => {
        mockEscape = handler
    },
}))
jest.mock('../../../utils/NavigationService', () => ({ __esModule: true, default: { navigate: jest.fn() } }))
jest.mock('../../SettingsView/SettingsHelper', () => ({
    __esModule: true,
    default: { processURLSettingsTab: jest.fn() },
}))
let mockPlanCallback
let mockUndoCallback
jest.mock('../../../utils/backends/Tasks/dailyPlan', () => ({
    applyDailyPlan: jest.fn(),
    getLocalPlanDateKey: () => '2026-12-17',
    undoDailyPlan: jest.fn(() => Promise.resolve({})),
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

const today = moment().startOf('day').add(8, 'hours').valueOf()
const openTask = id => ({ id, dueDate: today, done: false, inDone: false, parentId: null })
// Five planned tasks, two of them still open on Today: "Plan 2/5 left".
const PLAN = {
    actionId: 'action-1',
    planned: ['a', 'b', 'c', 'd', 'e'].map(id => ({ key: `product:${id}`, projectId: 'product', priority: 'must_do' })),
}

const buildState = () => ({
    loggedUser: { uid: 'u1', projectIds: ['product'] },
    loggedUserProjectsMap: { product: { name: 'Product', color: '#123456' } },
    taskPriorityFilters: [],
    openTasksMap: { product: { a: openTask('a'), b: openTask('b') } },
})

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
    mockDispatch.mockClear()
    mockEscape = null
    mockPlanCallback = null
    mockUndoCallback = null
    applyDailyPlan.mockClear()
    SettingsHelper.processURLSettingsTab.mockClear()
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
        expect(mockDispatch).not.toHaveBeenCalled()
        // The whole button is the one pressable (time and action are inside it).
        expect(button(tree).findAll(node => node.props.testID === 'meeting-time-today').length).toBeGreaterThan(0)
        expect(button(tree).findAll(node => node.props.testID === 'daily-plan-action').length).toBeGreaterThan(0)
    })

    it('with an active plan: "Plan 2/5 left ▾" next to the time opens the plan menu with all its actions', () => {
        const tree = render()
        answerPlan(PLAN, 'applied')
        expect(button(tree).props.testID).toBe('daily-plan-pill')
        expect(buttonText(tree)).toBe(
            'planButton free {"duration":"1h 30m"} · planButton plan active {"left":2,"count":5}'
        )
        expect(has(tree, 'daily-plan-arrow-down')).toBe(true)
        expect(has(tree, 'daily-plan-summary')).toBe(false)

        press(tree, 'daily-plan-pill')
        expect(modalVisible(tree)).toBe(false)
        expect(has(tree, 'daily-plan-summary')).toBe(true)
        expect(button(tree).props['aria-expanded']).toBe(true)
        ;[
            'daily-plan-toggle-filter',
            'daily-plan-undo',
            'daily-plan-replan',
            'daily-plan-summary-time-statistics',
        ].forEach(testID => expect(pressables(tree, testID).length).toBeGreaterThan(0))

        // Escape closes the menu (keyboard use).
        act(() => mockEscape())
        expect(has(tree, 'daily-plan-summary')).toBe(false)

        // "Plan again" still opens the dialog.
        press(tree, 'daily-plan-pill')
        press(tree, 'daily-plan-replan')
        expect(modalVisible(tree)).toBe(true)
    })

    it('opens the time statistics from the plan menu', () => {
        const tree = render()
        answerPlan(PLAN, 'applied')
        press(tree, 'daily-plan-pill')
        press(tree, 'daily-plan-summary-time-statistics')
        expect(SettingsHelper.processURLSettingsTab).toHaveBeenCalledWith(
            expect.anything(),
            DV_TAB_SETTINGS_MEETING_TIME
        )
        expect(has(tree, 'daily-plan-summary')).toBe(false)
    })

    it('leaves Today unfiltered after applying; "only the plan" shows the Must tasks', () => {
        const tree = render()
        answerPlan(null)
        mockDispatch.mockClear()
        act(() => tree.root.findByType('DailyPlanModal').props.onApplied({ skipped: [] }))
        expect(mockDispatch).not.toHaveBeenCalled()
        answerPlan(PLAN, 'applied')
        press(tree, 'daily-plan-pill')
        press(tree, 'daily-plan-toggle-filter')
        expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ priorities: ['must_do'] }))
    })

    it('a plan without a Must task has nothing to show', () => {
        const tree = render()
        answerPlan({ actionId: 'action-1', planned: [] }, 'applied')
        expect(button(tree).props.testID).toBe('daily-plan-open')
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
        const style = flatStyle(button(tree))
        expect(style.borderColor).not.toBe(flatStyle(button(render(READY))).borderColor)
        press(tree, 'daily-plan-open')
        expect(modalVisible(tree)).toBe(true)
    })

    it('after the working hours with a plan: "Feierabend · Plan 2/5 left ▾"', () => {
        const tree = render(AFTER)
        answerPlan(PLAN, 'applied')
        expect(buttonText(tree)).toBe('meetingTime after work · planButton plan active {"left":2,"count":5}')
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
    it('compact: "1h 30m · Plan", and "1h 30m · 2/5 ▾" with a plan', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_COMPACT)
        answerPlan(null)
        expect(buttonText(tree)).toBe('1h 30m · planButton plan short')

        const active = render(READY, TIME_BUTTON_DENSITY_COMPACT)
        answerPlan(PLAN, 'applied')
        expect(buttonText(active)).toBe('1h 30m · 2/5')
        expect(has(active, 'daily-plan-arrow-down')).toBe(true)
    })

    it('minimal: the time keeps priority, with a VISIBLE arrow as the action signal', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(null)
        expect(buttonText(tree)).toBe('1h 30m')
        expect(has(tree, 'daily-plan-arrow-right')).toBe(true)
        press(tree, 'daily-plan-open')
        expect(modalVisible(tree)).toBe(true)
    })

    it('minimal with a plan: "☀ 1h 30m ▾" on a tinted button; the counts are in the accessible name', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(PLAN, 'applied')
        expect(buttonText(tree)).toBe('1h 30m')
        expect(has(tree, 'daily-plan-arrow-down')).toBe(true)
        expect(flatStyle(button(tree)).backgroundColor).toBeTruthy()
        expect(button(tree).props.accessibilityLabel).toContain('dailyPlan pill {"left":2,"count":5}')
        press(tree, 'daily-plan-pill')
        expect(has(tree, 'daily-plan-summary')).toBe(true)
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

    it('names the plan menu when a plan is active, also in the smallest form', () => {
        const tree = render(READY, TIME_BUTTON_DENSITY_MINIMAL)
        answerPlan(PLAN, 'applied')
        const label = button(tree).props.accessibilityLabel
        expect(label.startsWith('1h 30m')).toBe(true)
        expect(label).toContain('planButton a11y menu')
    })

    it('says the status is loading while it is', () => {
        const tree = render()
        expect(button(tree).props.accessibilityLabel).toContain('planButton a11y loading')
    })
})
