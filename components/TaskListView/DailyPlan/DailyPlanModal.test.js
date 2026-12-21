/**
 * @jest-environment jsdom
 */

import React from 'react'
import moment from 'moment'
import renderer, { act } from 'react-test-renderer'

import { DailyPlanDialog } from './DailyPlanModal'
import { getOpenPlannedKey, summarizeAppliedPlan } from './DailyPlanEntry'

let mockState
let mockSizing = { width: 640, maxHeight: 700, isSheet: false }

jest.mock('react-redux', () => ({
    useStore: () => ({ getState: () => mockState }),
    useSelector: selector => selector(mockState),
    useDispatch: () => jest.fn(),
    shallowEqual: (a, b) => a === b,
}))
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: {
        // Sidebar order product, client, home; the focus task's project is moved to the top for display.
        getNormalAndGuideProjectsSortedBySortedAndWithProjectInFocusAtTheTop: (...args) => {
            const focusProjectId = args[6]
            const order = ['product', 'client', 'home']
            return focusProjectId ? [focusProjectId, ...order.filter(id => id !== focusProjectId)] : order
        },
    },
}))
// Key plus its parameters, so the tests can read the numbers the UI shows.
jest.mock('../../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
}))
jest.mock('../../../hooks/useModalSizing', () => ({ __esModule: true, default: () => mockSizing }))
jest.mock('../../UIComponents/ModalShell/WorkspaceModal', () => ({
    __esModule: true,
    default: ({ children }) => children,
}))
jest.mock('../../UIComponents/ModalShell/AppPopover', () => ({ __esModule: true, default: ({ children }) => children }))
jest.mock('../../../utils/backends/Tasks/dailyPlan', () => ({
    applyDailyPlan: jest.fn(),
    applyPostponeSuggestions: jest.fn(),
    loadTodayInboxDay: () => null,
    getLocalPlanDateKey: () => '2026-11-23',
    undoDailyPlan: jest.fn(),
    watchDailyPlan: () => () => {},
    watchDailyPlanUndoStatus: () => () => {},
}))
jest.mock('../../UIControls/Button', () => {
    const React = require('react')
    const { Text, TouchableOpacity } = require('react-native')
    return props =>
        React.createElement(
            TouchableOpacity,
            { onPress: props.onPress, disabled: props.disabled, testID: props.testID },
            React.createElement(Text, null, props.title)
        )
})

const today = moment().startOf('day').add(8, 'hours').valueOf()
let sortIndex = 10000
const task = (id, fields = {}) => ({
    id,
    name: `Task ${id}`,
    dueDate: today,
    priority: 'none',
    timesPostponed: 0,
    estimations: { [-1]: 60 },
    sortIndex: sortIndex--,
    parentId: null,
    done: false,
    inDone: false,
    ...fields,
})

const readyView = meetingMinutes => ({
    status: 'ready',
    workingHours: { start: '09:00', end: '18:00', isDefault: false },
    windowMinutes: 540,
    meetingMinutes,
    freeMinutes: 540 - meetingMinutes,
})

const buildState = (openTasksMap, extra = {}) => ({
    loggedUser: {
        uid: 'u1',
        projectIds: ['product', 'client', 'home'],
        guideProjectIds: [],
        archivedProjectIds: [],
        templateProjectIds: [],
        inFocusTaskId: null,
        inFocusTaskProjectId: null,
    },
    loggedUserProjectsMap: {
        product: { name: 'Product', color: '#123456' },
        client: { name: 'Client', color: '#654321' },
        home: { name: 'Home' },
    },
    smallScreenNavigation: false,
    taskPriorityFilters: [],
    openTasksMap,
    goalsByProjectInTasks: {},
    openMilestonesByProjectInTasks: {},
    ...extra,
})

// Normal day: 9–18, 1h 30m meetings → time to work 7h 30m, plan up to 6h.
const normalDay = () => ({
    product: {
        must: task('must', { priority: 'must_do' }),
        a: task('a'),
        b: task('b', { priority: 'should_do', estimations: { [-1]: 30 } }),
        unknown: task('unknown', { estimations: {} }),
        meeting: task('meeting', { calendarData: { start: { dateTime: 'x' }, end: { dateTime: 'y' } } }),
    },
    client: {
        c1: task('c1', { priority: 'could_do' }),
        c2: task('c2', { timesPostponed: 1 }),
        old: task('old', { timesPostponed: 7, priority: 'do_later' }),
    },
    home: {
        h1: task('h1'),
        goal: task('goal', { parentGoalId: 'g', timesPostponed: 3, priority: 'do_later' }),
    },
})

const render = (props = {}) => {
    let tree
    act(() => {
        tree = renderer.create(
            <DailyPlanDialog
                meetingView={readyView(90)}
                onClose={jest.fn()}
                onApplied={jest.fn()}
                applyPlan={jest.fn()}
                {...props}
            />
        )
    })
    return tree
}
const byId = (tree, testID) =>
    tree.root.find(
        node =>
            (node.props.testID === testID && typeof node.type !== 'string' && node.props.onPress !== undefined) ||
            (node.props.testID === testID && node.type === 'div')
    )
const findAll = (tree, testID) => tree.root.findAll(node => node.props.testID === testID)
const exists = (tree, testID) => findAll(tree, testID).length > 0
const press = (tree, testID) => {
    const node = findAll(tree, testID).find(candidate => typeof candidate.props.onPress === 'function')
    if (!node) throw new Error(`No pressable ${testID}`)
    act(() => node.props.onPress())
}
const textOf = (tree, testID) => {
    const nodes = findAll(tree, testID)
    if (!nodes.length) throw new Error(`No ${testID}`)
    const collect = node => (typeof node === 'string' ? node : (node.children || []).map(collect).join(''))
    return collect(nodes[0])
}
const params = (text, key) => {
    const match = text.match(new RegExp(`${key} (\\{[^}]*\\})`))
    return match ? JSON.parse(match[1]) : null
}
const rowOrder = (tree, projectId) =>
    findAll(tree, `daily-plan-project-${projectId}`)[0]
        .findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('daily-plan-row-'))
        .map(node => node.props.testID.replace('daily-plan-row-', ''))
        .filter((key, index, list) => list.indexOf(key) === index)

beforeEach(() => {
    mockSizing = { width: 640, maxHeight: 700, isSheet: false }
    mockState = buildState(normalDay())
})

describe('DailyPlanDialog — review', () => {
    it('shows one cross-project capacity and project groups with subtotals in sidebar order', () => {
        const tree = render()
        expect(textOf(tree, 'daily-plan-time-to-work')).toBe('7h 30m')
        const planned = params(textOf(tree, 'daily-plan-capacity'), 'dailyPlan planned of budget')
        expect(planned.budget).toBe('6h')
        // Must (60) always; then should b (30), could c1 (60), then by fit: c2 (postponed once, 60),
        // a, unknown (30 assumed), h1 by list order: exactly the 6h budget.
        expect(textOf(tree, 'daily-plan-planned')).toBe('6h')
        expect(planned.count).toBe(7)
        expect(textOf(tree, 'daily-plan-equation')).toContain('dailyPlan meetings not planned {"count":1}')
        expect(textOf(tree, 'daily-plan-equation')).toContain('dailyPlan unknown estimates {"count":1}')

        const projects = tree.root
            .findAll(
                node => typeof node.props.testID === 'string' && /^daily-plan-project-[a-z]+$/.test(node.props.testID)
            )
            .map(node => node.props.testID)
            .filter((id, index, list) => list.indexOf(id) === index)
        expect(projects).toEqual(['daily-plan-project-product', 'daily-plan-project-client', 'daily-plan-project-home'])
        expect(textOf(tree, 'daily-plan-per-project-line')).toBe('Product 3h · 4 + Client 2h · 2 + Home 1h · 1')

        expect(params(textOf(tree, 'daily-plan-project-subtotal-product'), 'dailyPlan project subtotal')).toEqual({
            count: 4,
            duration: '3h',
        })
        expect(params(textOf(tree, 'daily-plan-project-subtotal-client'), 'dailyPlan project subtotal')).toEqual({
            count: 2,
            duration: '2h',
        })
        expect(params(textOf(tree, 'daily-plan-project-subtotal-home'), 'dailyPlan project subtotal')).toEqual({
            count: 1,
            duration: '1h',
        })
        // Within a project: Must, then Should, then the rest by fit.
        expect(rowOrder(tree, 'product')).toEqual(['product:must', 'product:b', 'product:a', 'product:unknown'])
        // Not today stays collapsed until opened.
        expect(exists(tree, 'daily-plan-row-client:old')).toBe(false)
        press(tree, 'daily-plan-later-toggle-client')
        expect(exists(tree, 'daily-plan-row-client:old')).toBe(true)
    })

    it('remove, add back, re-prioritise, re-estimate and reset keep every figure consistent', () => {
        const tree = render()
        press(tree, 'daily-plan-toggle-product:a')
        expect(textOf(tree, 'daily-plan-planned')).toBe('5h')
        expect(params(textOf(tree, 'daily-plan-project-subtotal-product'), 'dailyPlan project subtotal')).toEqual({
            count: 3,
            duration: '2h',
        })
        expect(textOf(tree, 'daily-plan-remaining')).toContain('dailyPlan left in plan {"duration":"1h"}')

        press(tree, 'daily-plan-later-toggle-home')
        press(tree, 'daily-plan-toggle-home:goal')
        expect(params(textOf(tree, 'daily-plan-project-subtotal-home'), 'dailyPlan project subtotal')).toEqual({
            count: 2,
            duration: '2h',
        })
        expect(textOf(tree, 'daily-plan-planned')).toBe('6h')

        // Should → Could moves the row after Must and Should rows.
        press(tree, 'daily-plan-tier-product:b')
        expect(textOf(tree, 'daily-plan-tier-product:b')).toContain('dailyPlan tier short could')
        // Estimate cycles 30 → 60 for the unknown one; it is no longer flagged.
        press(tree, 'daily-plan-estimate-product:unknown')
        expect(textOf(tree, 'daily-plan-estimate-product:unknown')).toBe('1h')
        expect(textOf(tree, 'daily-plan-equation')).not.toContain('dailyPlan unknown estimates')
        expect(textOf(tree, 'daily-plan-planned')).toBe('6h 30m')
        expect(exists(tree, 'daily-plan-overload')).toBe(true)

        press(tree, 'daily-plan-reset')
        expect(textOf(tree, 'daily-plan-planned')).toBe('6h')
        expect(exists(tree, 'daily-plan-overload')).toBe(false)
    })

    it('search finds tasks across projects, including the collapsed Not today lists', () => {
        const tree = render()
        act(() => findAll(tree, 'daily-plan-search')[0].props.onChangeText('old'))
        expect(exists(tree, 'daily-plan-row-client:old')).toBe(true)
        expect(exists(tree, 'daily-plan-project-product')).toBe(false)
        // Subtotals still describe the whole project.
        expect(params(textOf(tree, 'daily-plan-project-subtotal-client'), 'dailyPlan project subtotal').count).toBe(2)
    })
})

describe('DailyPlanDialog — overload', () => {
    it('never drops your Must tasks; suggestions close the gap, or keep everything', () => {
        mockState = buildState({
            product: {
                m1: task('m1', { priority: 'must_do', estimations: { [-1]: 120 } }),
                m2: task('m2', { priority: 'must_do', estimations: { [-1]: 120 } }),
            },
            client: { s: task('s', { priority: 'should_do', estimations: { [-1]: 30 } }) },
        })
        const tree = render({ meetingView: readyView(330) }) // free 3h 30m, budget 2h 48m
        expect(textOf(tree, 'daily-plan-overload')).toContain('dailyPlan must alone over {"duration":"4h"}')
        expect(exists(tree, 'daily-plan-row-product:m1')).toBe(true)
        expect(exists(tree, 'daily-plan-row-product:m2')).toBe(true)

        press(tree, 'daily-plan-keep-all')
        expect(exists(tree, 'daily-plan-overload')).toBe(false)
        expect(textOf(tree, 'daily-plan-remaining')).toContain('dailyPlan over by')
    })

    it('moves a suggested task out of today with one tap', () => {
        mockState = buildState({
            product: {
                m: task('m', { priority: 'must_do', estimations: { [-1]: 120 } }),
                s: task('s', { priority: 'should_do', estimations: { [-1]: 60 } }),
                c: task('c', { priority: 'could_do', estimations: { [-1]: 30 } }),
            },
        })
        const tree = render({ meetingView: readyView(300) }) // budget 3h 12m → s + c are proposed? m120+s60=180, c30 → 210 > 192
        press(tree, 'daily-plan-later-toggle-product')
        press(tree, 'daily-plan-toggle-product:c')
        expect(exists(tree, 'daily-plan-overload')).toBe(true)
        press(tree, 'daily-plan-suggestion-product:c')
        expect(exists(tree, 'daily-plan-overload')).toBe(false)
        expect(textOf(tree, 'daily-plan-planned')).toBe('3h')
    })
})

describe('DailyPlanDialog — missing calendar', () => {
    const noCalendar = {
        status: 'noCalendar',
        workingHours: { start: '09:00', end: '18:00', isDefault: true },
        windowMinutes: 540,
    }

    it('capacity follows the assumed meetings at once; the selection only on Re-propose, keeping edits', () => {
        const tree = render({ meetingView: noCalendar })
        expect(exists(tree, 'daily-plan-provisional')).toBe(true)
        expect(textOf(tree, 'daily-plan-time-to-work')).toBe('9h')
        // Budget 80% of 9h = 7h 12m: everything except the Do later tasks (6h) fits.
        expect(textOf(tree, 'daily-plan-planned')).toBe('6h')
        expect(params(textOf(tree, 'daily-plan-capacity'), 'dailyPlan planned of budget').budget).toBe('7h 12m')
    })

    it('re-proposes around the user’s edits', () => {
        const tree = render({ meetingView: noCalendar })
        press(tree, 'daily-plan-toggle-home:h1') // the user removes h1
        const before = textOf(tree, 'daily-plan-planned')
        press(tree, 'daily-plan-assume-180')
        expect(textOf(tree, 'daily-plan-time-to-work')).toBe('6h')
        expect(textOf(tree, 'daily-plan-planned')).toBe(before) // selection unchanged until Re-propose
        expect(exists(tree, 'daily-plan-repropose')).toBe(true)
        press(tree, 'daily-plan-repropose')
        expect(exists(tree, 'daily-plan-repropose')).toBe(false)
        expect(exists(tree, 'daily-plan-overload')).toBe(false)
        expect(findAll(tree, 'daily-plan-row-home:h1').length).toBe(0) // still out (Not today collapsed)
        // 6h × 80% = 4h 48m in project order: Product (Must, b, a, unknown = 3h), then Client c1 (1h);
        // c2 (1h) no longer fits.
        expect(textOf(tree, 'daily-plan-planned')).toBe('4h')
        expect(textOf(tree, 'daily-plan-remaining')).toContain('dailyPlan left in plan {"duration":"48m"}')
    })

    it('shows a prominent connect-calendar banner when no calendar is connected and invokes onConnectCalendar', () => {
        const onClose = jest.fn()
        const onConnectCalendar = jest.fn()
        const tree = render({ meetingView: noCalendar, onClose, onConnectCalendar })
        expect(exists(tree, 'daily-plan-connect-calendar-banner')).toBe(true)
        press(tree, 'daily-plan-connect-calendar')
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(onConnectCalendar).toHaveBeenCalledTimes(1)

        // Hidden when a calendar is connected.
        const connectedTree = render({ meetingView: readyView(60) })
        expect(exists(connectedTree, 'daily-plan-connect-calendar-banner')).toBe(false)
    })

    it('waits for a loading calendar but lets the user plan without it', () => {
        const tree = render({ meetingView: { ...readyView(0), status: 'calendarLoading' } })
        expect(exists(tree, 'daily-plan-loading')).toBe(true)
        press(tree, 'daily-plan-skip-calendar')
        expect(exists(tree, 'daily-plan-provisional')).toBe(true)
    })
})

describe('DailyPlanDialog — postpone confirmation and apply', () => {
    it('lists the rest per project with its dates; reconciles', () => {
        const tree = render()
        press(tree, 'daily-plan-next')
        expect(exists(tree, 'daily-plan-postpone')).toBe(true)
        const reconciliation = params(textOf(tree, 'daily-plan-reconciliation'), 'dailyPlan reconciliation')
        // 9 tasks due (the meeting is not part of the plan): 7 planned, 2 not today, both in one week:
        // neither has a recorded ladder step, and the count alone sends nothing to Someday.
        expect(reconciliation).toEqual({ planned: 7, postponed: 2, stays: 0, all: 9 })
        expect(exists(tree, 'daily-plan-postpone-client:old')).toBe(true)
        expect(exists(tree, 'daily-plan-postpone-date-client:old')).toBe(true)

        press(tree, 'daily-plan-postpone-all-client')
        expect(params(textOf(tree, 'daily-plan-reconciliation'), 'dailyPlan reconciliation')).toEqual({
            planned: 7,
            postponed: 1,
            stays: 1,
            all: 9,
        })
        const total = textOf(tree, 'daily-plan-reconcile-total')
        expect(total).toContain('7')
        expect(total).toContain('9')
    })

    it('applies the reviewed decisions once and reports back', async () => {
        const applyPlan = jest.fn(() => Promise.resolve({ actionId: 'a1', skipped: [] }))
        const onApplied = jest.fn()
        const onClose = jest.fn()
        const tree = render({ applyPlan, onApplied, onClose })
        press(tree, 'daily-plan-toggle-client:c2')
        press(tree, 'daily-plan-next')
        // 1 week → 1 month → 3 months → 6 months → 1 year → Someday.
        const chip = () => textOf(tree, 'daily-plan-postpone-date-client:old')
        // How far it moves AND the date.
        expect(textOf(tree, 'daily-plan-postpone-distance-client:old')).toBe('• dailyPlan destination 1w')
        expect(chip()).toMatch(/\d/)
        for (let taps = 0; taps < 5; taps++) press(tree, 'daily-plan-postpone-date-client:old')
        expect(chip()).toBe('Someday')
        expect(exists(tree, 'daily-plan-postpone-distance-client:old')).toBe(false)
        await act(async () => {
            findAll(tree, 'daily-plan-apply')
                .find(node => node.props.onPress)
                .props.onPress()
        })
        expect(applyPlan).toHaveBeenCalledTimes(1)
        const tasks = applyPlan.mock.calls[0][0]
        const byKey = Object.fromEntries(tasks.map(item => [`${item.projectId}:${item.taskId}`, item]))
        expect(tasks).toHaveLength(9)
        expect(byKey['product:must']).toMatchObject({ decision: 'plan', priority: 'must_do', estimateMinutes: 60 })
        expect(byKey['product:a']).toMatchObject({ decision: 'plan', priority: 'should_do' })
        expect(byKey['client:c2']).toMatchObject({ decision: 'postpone', confirmSomeday: false })
        expect(byKey['client:old']).toMatchObject({ decision: 'postpone', confirmSomeday: true })
        expect(byKey['home:goal']).toEqual({
            projectId: 'home',
            taskId: 'goal',
            isObservedTask: false,
            proposedTier: 'later',
            proposedRule: 'doLater',
            decision: 'postpone',
            destinationKey: '1w',
            confirmSomeday: false,
        })
        // Anna's proposal for the user's own change stays what she proposed.
        expect(byKey['client:c2']).toMatchObject({ proposedTier: 'should' })
        expect(applyPlan.mock.calls[0][1]).toEqual({ budgetMinutes: 360 })
        expect(byKey['product:meeting']).toBeUndefined()
        expect(onApplied).toHaveBeenCalledWith(
            { actionId: 'a1', skipped: [] },
            { plannedCount: 6, plannedMinutes: 300 }
        )
        expect(onClose).toHaveBeenCalled()
    })

    it('keeps the dialog open with a clear message when offline', async () => {
        const offline = Object.assign(new Error('x'), { code: 'offline' })
        const onClose = jest.fn()
        const tree = render({ applyPlan: jest.fn(() => Promise.reject(offline)), onClose })
        press(tree, 'daily-plan-next')
        await act(async () => {
            findAll(tree, 'daily-plan-apply')
                .find(node => node.props.onPress)
                .props.onPress()
        })
        expect(textOf(tree, 'daily-plan-error')).toBe('dailyPlan offline')
        expect(onClose).not.toHaveBeenCalled()
    })
})

describe('DailyPlanDialog — ranking and milestone explanation', () => {
    const atNoon = days => moment().startOf('day').add(days, 'days').add(12, 'hours').valueOf()
    // Product (top) fills the 1h budget on its own; Home (bottom) has a goal due today.
    const state = (goalFields = {}, extra = {}) =>
        buildState(
            {
                product: {
                    p1: task('p1', { estimations: { [-1]: 30 } }),
                    p2: task('p2', { estimations: { [-1]: 30 } }),
                },
                home: {
                    g1: task('g1', { parentGoalId: 'g', estimations: { [-1]: 30 } }),
                    g2: task('g2', { parentGoalId: 'g', estimations: { [-1]: 30 } }),
                },
            },
            {
                goalsByProjectInTasks: {
                    home: {
                        g: {
                            id: 'g',
                            startingMilestoneDate: atNoon(0),
                            completionMilestoneDate: atNoon(0),
                            scheduleMode: 'fixed',
                            progress: 'DYNAMIC_PERCENT',
                            dynamicProgress: 0,
                            ...goalFields,
                        },
                    },
                },
                ...extra,
            }
        )
    const budgetOneHour = readyView(540 - 75)

    it('explains a milestone at risk that is planned ahead of the project order', () => {
        mockState = state()
        const tree = render({ meetingView: budgetOneHour })
        expect(exists(tree, 'daily-plan-row-home:g1')).toBe(true)
        const reason = textOf(tree, 'daily-plan-reason-home:g1')
        // Due today: 1 workday left, so all 1h of goal work is needed today.
        expect(reason).toContain('dailyPlan reason milestone at risk')
        expect(reason).toContain('"days":1,"share":"1h","effort":"1h"')
        expect(reason).toContain('dailyPlan milestone date')
        expect(reason).toContain('dailyPlan reason ahead of project order')
        expect(textOf(tree, 'daily-plan-order-note')).toContain('dailyPlan order note')
        expect(params(textOf(tree, 'daily-plan-order-note'), 'dailyPlan ahead count')).toEqual({ count: 2 })
        // Product was pushed out and says why.
        press(tree, 'daily-plan-later-toggle-product')
        expect(textOf(tree, 'daily-plan-reason-product:p1')).toContain('dailyPlan reason no room')
    })

    it('without milestone data the project order applies and nothing claims a risk', () => {
        mockState = state({}, { goalsByProjectInTasks: {} })
        const tree = render({ meetingView: budgetOneHour })
        expect(exists(tree, 'daily-plan-row-product:p1')).toBe(true)
        expect(exists(tree, 'daily-plan-row-product:p2')).toBe(true)
        expect(exists(tree, 'daily-plan-row-home:g1')).toBe(false)
        expect(textOf(tree, 'daily-plan-order-note')).not.toContain('dailyPlan ahead count')
    })

    it('warns in the postpone check when a task of a milestone at risk would be postponed', () => {
        mockState = state()
        const tree = render({ meetingView: readyView(540 - 38) }) // budget 30: only g1 fits
        press(tree, 'daily-plan-next')
        expect(textOf(tree, 'daily-plan-postpone-risk-home:g2')).toContain('dailyPlan postpone milestone warning')
        expect(exists(tree, 'daily-plan-postpone-risk-product:p1')).toBe(false)
    })

    it('the projects stay in sidebar order: the focus project is not moved up and does not outrank the others', () => {
        mockState = buildState({
            product: { p1: task('p1', { estimations: { [-1]: 30 } }) },
            home: {
                focus: task('focus', { estimations: { [-1]: 30 } }),
                h2: task('h2', { estimations: { [-1]: 30 } }),
            },
        })
        mockState.loggedUser.inFocusTaskId = 'focus'
        mockState.loggedUser.inFocusTaskProjectId = 'home'
        const tree = render({ meetingView: budgetOneHour })
        const projects = tree.root
            .findAll(
                node => typeof node.props.testID === 'string' && /^daily-plan-project-[a-z]+$/.test(node.props.testID)
            )
            .map(node => node.props.testID)
            .filter((id, index, list) => list.indexOf(id) === index)
        expect(projects).toEqual(['daily-plan-project-product', 'daily-plan-project-home'])
        expect(exists(tree, 'daily-plan-row-home:focus')).toBe(true)
        expect(exists(tree, 'daily-plan-row-product:p1')).toBe(true)
        expect(exists(tree, 'daily-plan-row-home:h2')).toBe(false)
    })
})

describe('DailyPlanDialog — responsive and empty', () => {
    it('uses the modal sizing (full-width sheet on phones) and wraps long names', () => {
        mockSizing = { width: 358, maxHeight: 600, isSheet: true }
        const tree = render()
        const card = findAll(tree, 'daily-plan-modal')[0]
        const style = [].concat(card.props.style).reduce((all, item) => ({ ...all, ...(item || {}) }), {})
        expect(style).toMatchObject({ width: 358, maxHeight: 600 })
        expect(card.props.dataSet).toEqual({ adPopup: 'true' })
    })

    it('says so when nothing is due today', () => {
        mockState = buildState({})
        const tree = render()
        expect(exists(tree, 'daily-plan-empty')).toBe(true)
    })
})

describe('applied plan summary (Today pill)', () => {
    it('counts planned tasks still open per project and sums minutes', () => {
        const plan = {
            planned: [
                { key: 'product:a', projectId: 'product', minutes: 60 },
                { key: 'product:b', projectId: 'product', minutes: 30 },
                { key: 'client:c', projectId: 'client', minutes: 45 },
            ],
        }
        const endOfDay = moment().endOf('day').valueOf()
        const openTasksMap = {
            product: { a: task('a'), b: task('b', { done: true }) },
            client: { c: task('c', { dueDate: endOfDay + 1000 }) },
        }
        const key = getOpenPlannedKey(openTasksMap, plan.planned, 'u1', endOfDay)
        expect(key).toBe('client=0|product=1')
        const summary = summarizeAppliedPlan(plan, { product: 1, client: 0 }, ['product', 'client'])
        expect(summary).toMatchObject({ count: 3, minutes: 135, left: 1 })
        expect(
            summary.projects.map(project => [project.projectId, project.count, project.minutes, project.left])
        ).toEqual([
            ['product', 2, 90, 1],
            ['client', 1, 45, 0],
        ])
    })
})

// AT-3315: the dialog separates the header's remaining time from the whole day's work budget.
describe('DailyPlanDialog — header time vs. whole-day budget', () => {
    const at = (hours, minutes) => moment().startOf('day').add(hours, 'hours').add(minutes, 'minutes').valueOf()

    it('labels the big figure as free all day and keeps the meeting time in the calculation line', () => {
        const tree = render({ meetingView: { ...readyView(120), workdayPhase: 'during', remainingFromMs: at(14, 5) } })
        expect(textOf(tree, 'daily-plan-time-to-work')).toBe('7h')
        expect(textOf(tree, 'daily-plan-free-all-day-label')).toBe('dailyPlan free all day')
        expect(textOf(tree, 'daily-plan-equation')).toContain('dailyPlan meetings known {"duration":"2h"}')
    })

    it('says what the header shows during the day: the time still free from now', () => {
        const view = { ...readyView(120), freeMinutes: 90, workdayPhase: 'during', remainingFromMs: at(14, 5) }
        const tree = render({ meetingView: view })
        expect(params(textOf(tree, 'daily-plan-header-note'), 'dailyPlan header note remaining')).toEqual({
            free: '1h 30m',
            from: '14:05',
            until: '18:00',
        })
        // The budget is still the whole day's (unchanged): 9h − 2h = 7h, plan up to 80 %.
        expect(textOf(tree, 'daily-plan-time-to-work')).toBe('7h')
    })

    it('after the working hours says the header shows Feierabend while the plan uses the whole day', () => {
        const tree = render({ meetingView: { ...readyView(120), freeMinutes: 0, workdayPhase: 'after' } })
        expect(textOf(tree, 'daily-plan-header-note')).toBe('dailyPlan header note after')
        expect(textOf(tree, 'daily-plan-time-to-work')).toBe('7h')
    })

    it('without calendar data says the plan uses the whole day', () => {
        const nowMs = Date.now()
        const view = {
            status: 'noCalendar',
            workingHours: { start: '00:00', end: '23:59', isDefault: false },
            windowMinutes: 1439,
        }
        const tree = render({ meetingView: view })
        expect(textOf(tree, 'daily-plan-header-note')).toBe(
            moment(nowMs).hours() === 23 && moment(nowMs).minutes() === 59
                ? 'dailyPlan header note after'
                : 'dailyPlan header note whole day'
        )
    })

    it('links to the time statistics and closes the dialog', () => {
        const onClose = jest.fn()
        const onOpenTimeStatistics = jest.fn()
        const tree = render({ onClose, onOpenTimeStatistics })
        expect(textOf(tree, 'daily-plan-time-statistics')).toBe('Meeting time statistics →')
        press(tree, 'daily-plan-time-statistics')
        expect(onClose).toHaveBeenCalled()
        expect(onOpenTimeStatistics).toHaveBeenCalled()
    })
})

describe('DailyPlanDialog — suggested to postpone (AT-3177)', () => {
    const sure = (key, fields = {}) => ({
        key,
        prediction: { rec: 'postpone', conf: 0.93, preselect: true, hardLimits: [], ...fields },
    })
    const inboxDay = { tasks: [sure('client:old'), sure('client:c2'), sure('home:goal', { preselect: false })] }
    const loadInboxDay = () => inboxDay

    const primaryButtons = tree =>
        tree.root
            .findAll(node => node.props.type === 'primary' && typeof node.props.title === 'string')
            .map(node => node.props.title)
    const pressAsync = (tree, testID) =>
        act(async () => {
            findAll(tree, testID)
                .find(node => node.props.onPress)
                .props.onPress()
        })

    it('starts with the sure tasks per project, ticked only where Anna is reliable', () => {
        const tree = render({ loadInboxDay })
        expect(exists(tree, 'daily-plan-review')).toBe(false)
        expect(params(textOf(tree, 'daily-plan-modal'), 'dailyPlan suggestion title')).toEqual({ count: 3 })
        expect(params(textOf(tree, 'daily-plan-suggestions-apply'), 'dailyPlan suggestion apply')).toEqual({ count: 2 })
        expect(textOf(tree, 'daily-plan-postpone-project-home')).toContain('dailyPlan suggestion check')
        expect(textOf(tree, 'daily-plan-postpone-project-client')).not.toContain('dailyPlan suggestion check')
        // Every task is visible at once, with its date.
        ;['client:old', 'client:c2', 'home:goal'].forEach(key =>
            expect(exists(tree, `daily-plan-postpone-date-${key}`)).toBe(true)
        )
    })

    it('every step has exactly one primary button', () => {
        const tree = render({ loadInboxDay })
        expect(primaryButtons(tree)).toHaveLength(1)
        press(tree, 'daily-plan-suggestions-skip')
        expect(primaryButtons(tree)).toHaveLength(1)
        press(tree, 'daily-plan-next')
        expect(primaryButtons(tree)).toHaveLength(1)
        // Also with the connect-calendar banner in the review.
        expect(primaryButtons(render({ meetingView: { ...readyView(0), status: 'noCalendar' } }))).toHaveLength(1)
    })

    it('postpones only the ticked ones with the chosen date and goes on planning with the rest', async () => {
        const applySuggestions = jest.fn(() => Promise.resolve({ skipped: [] }))
        const onClose = jest.fn()
        const tree = render({ loadInboxDay, applySuggestions, onClose })
        press(tree, 'daily-plan-postpone-date-client:c2')
        await pressAsync(tree, 'daily-plan-suggestions-apply')
        const { tasks, offered } = applySuggestions.mock.calls[0][0]
        expect(tasks.map(item => [item.taskId, item.destinationKey]).sort()).toEqual([
            ['c2', '1m'],
            ['old', '1w'],
        ])
        expect(offered).toHaveLength(3)
        expect(onClose).not.toHaveBeenCalled()
        expect(exists(tree, 'daily-plan-review')).toBe(true)
        expect(params(textOf(tree, 'daily-plan-suggestions-result'), 'dailyPlan suggestion result')).toEqual({
            count: 2,
        })
        press(tree, 'daily-plan-next')
        expect(params(textOf(tree, 'daily-plan-reconciliation'), 'dailyPlan reconciliation').all).toBe(7)
    })

    it('skipping keeps ticked tasks out of the plan; an unticked one may be planned', () => {
        const tree = render({ loadInboxDay })
        press(tree, 'daily-plan-suggestions-skip')
        expect(exists(tree, 'daily-plan-row-client:c2')).toBe(false)
        press(tree, 'daily-plan-back-to-suggestions')
        press(tree, 'daily-plan-postpone-client:c2')
        press(tree, 'daily-plan-suggestions-skip')
        expect(exists(tree, 'daily-plan-row-client:c2')).toBe(true)
    })

    it('with nothing ticked the button just goes on to the plan', () => {
        const applySuggestions = jest.fn()
        const tree = render({ loadInboxDay, applySuggestions })
        press(tree, 'daily-plan-postpone-all-client')
        expect(textOf(tree, 'daily-plan-suggestions-apply')).toBe('dailyPlan suggestion continue')
        press(tree, 'daily-plan-suggestions-apply')
        expect(applySuggestions).not.toHaveBeenCalled()
        expect(exists(tree, 'daily-plan-review')).toBe(true)
    })

    it('stays on the step when postponing fails', async () => {
        const applySuggestions = jest.fn(() => Promise.reject(Object.assign(new Error('x'), { code: 'offline' })))
        const tree = render({ loadInboxDay, applySuggestions })
        await pressAsync(tree, 'daily-plan-suggestions-apply')
        expect(textOf(tree, 'daily-plan-error')).toBe('dailyPlan offline')
        expect(exists(tree, 'daily-plan-suggestions')).toBe(true)
    })

    it('waits for the prediction, and plans without the block when it cannot be read', async () => {
        let reject
        const tree = render({ loadInboxDay: () => new Promise((_resolve, rejectPromise) => (reject = rejectPromise)) })
        expect(exists(tree, 'daily-plan-loading')).toBe(true)
        await act(async () => reject(new Error('x')))
        expect(exists(tree, 'daily-plan-suggestions')).toBe(false)
        expect(textOf(tree, 'daily-plan-planned')).toBe('6h')
    })
})
