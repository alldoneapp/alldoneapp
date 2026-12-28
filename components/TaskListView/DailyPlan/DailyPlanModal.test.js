/**
 * @jest-environment jsdom
 */

import React from 'react'
import { StyleSheet } from 'react-native'
import moment from 'moment'
import renderer, { act } from 'react-test-renderer'

import { DailyPlanDialog, SUGGESTIONS_WAIT_MS } from './DailyPlanModal'
import { toDayNumber } from '../../../utils/dailyPlan/dailyThroughput'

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
jest.mock('../../UIComponents/ModalShell/AppPopover', () => ({
    __esModule: true,
    default: ({ children, content }) => [children, content],
}))
// Its progress colors are all the dialog uses; the real module loads the whole app.
jest.mock('../../GoalsView/GoalsHelper', () => ({
    DYNAMIC_PERCENT: 'DYNAMIC_PERCENT',
    progressMap: { DYNAMIC_PERCENT: {} },
}))
// react-test-renderer cannot render a portal into document.body.
jest.mock('react-dom', () => ({ ...jest.requireActual('react-dom'), createPortal: node => node }))
let mockDuePopup = null
jest.mock('../../UIComponents/FloatModals/DueDateModal/DueDateModal', () => ({
    __esModule: true,
    default: props => {
        mockDuePopup = props
        return null
    },
}))
jest.mock('../../../utils/backends/Tasks/dailyPlan', () => ({
    applyDailyPlan: jest.fn(),
    applyPostponeSuggestions: jest.fn(),
    loadTodayInboxDay: () => null,
    loadDoneTasksByDay: () => null,
    loadYesterdaysGoalWork: () => null,
    getLocalPlanDateKey: () => '2026-11-23',
    watchDailyPlan: () => () => {},
    watchDailyPlanUndoStatus: () => () => {},
}))
// Its tag renderer loads the whole app; DailyPlanTaskName.test.js covers it.
jest.mock('./DailyPlanTaskName', () => {
    const React = require('react')
    const { Text } = require('react-native')
    return props => React.createElement(Text, null, props.candidate.name)
})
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

// The prediction and the statistics are read when the dialog opens.
const render = async (props = {}) => {
    let tree
    await act(async () => {
        tree = renderer.create(
            <DailyPlanDialog onClose={jest.fn()} onApplied={jest.fn()} applyPlan={jest.fn()} {...props} />
        )
    })
    return tree
}
const findAll = (tree, testID) => tree.root.findAll(node => node.props.testID === testID)
const exists = (tree, testID) => findAll(tree, testID).length > 0
const press = (tree, testID) => {
    const node = findAll(tree, testID).find(candidate => typeof candidate.props.onPress === 'function')
    if (!node) throw new Error(`No pressable ${testID}`)
    act(() => node.props.onPress())
}
const inDays = days => moment().add(days, 'days').valueOf()
const pickDate = (tree, key, pick) => {
    press(tree, `daily-plan-postpone-date-${key}`)
    act(() => pick(mockDuePopup))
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
const pressAsync = (tree, testID) =>
    act(async () => {
        findAll(tree, testID)
            .find(node => node.props.onPress)
            .props.onPress()
    })
// Past the first step, where the dialog always opens (AT-3359).
const renderMust = async props => {
    const tree = await render(props)
    if (exists(tree, 'daily-plan-postpone-empty')) press(tree, 'daily-plan-suggestions-apply')
    return tree
}
const testIDs = (tree, pattern) => [
    ...new Set(
        tree.root
            .findAll(node => typeof node.props.testID === 'string' && pattern.test(node.props.testID))
            .map(node => node.props.testID)
    ),
]
const isMust = (tree, key) =>
    findAll(tree, `daily-plan-must-${key}`).find(node => node.props.onPress).props.accessibilityState.checked
const mustKeys = tree =>
    testIDs(tree, /^daily-plan-must-[a-z]+:/)
        .map(testID => testID.replace('daily-plan-must-', ''))
        .filter(key => isMust(tree, key))

beforeEach(() => {
    mockSizing = { width: 640, maxHeight: 700, isSheet: false }
    mockState = buildState(normalDay())
})

describe('DailyPlanDialog — today’s Must tasks', () => {
    it('lists all open tasks under their project line in sidebar order, Anna’s Must tasks first', async () => {
        const tree = await renderMust()
        expect(textOf(tree, 'daily-plan-modal')).toContain('dailyPlan must title')
        expect(testIDs(tree, /^daily-plan-must-project-/)).toEqual([
            'daily-plan-must-project-product',
            'daily-plan-must-project-client',
            'daily-plan-must-project-home',
        ])
        expect(params(textOf(tree, 'daily-plan-must-project-product'), 'dailyPlan must of open')).toEqual({
            must: 3,
            open: 4, // the meeting is not a task to plan
        })
        // Your own Must, then the top project's Should, then its list order: 3 in all.
        expect(mustKeys(tree)).toEqual(['product:must', 'product:b', 'product:a'])
        expect(testIDs(tree, /^daily-plan-must-[a-z]+:/)).toHaveLength(9)
        expect(params(textOf(tree, 'daily-plan-must-intro'), 'dailyPlan must proposed')).toEqual({ count: 3 })
        expect(textOf(tree, 'daily-plan-must-reason-product:must')).toBe('• dailyPlan reason your must')
        expect(textOf(tree, 'daily-plan-must-reason-product:a')).toBe('• dailyPlan reason ranked')
        // No time budget, no second list of what is left.
        expect(testIDs(tree, /capacity|estimate|tier|later|next/)).toEqual([])
    })

    it('one tap changes one task; the row stays where it is', async () => {
        const tree = await renderMust()
        const order = testIDs(tree, /^daily-plan-must-[a-z]+:/)
        press(tree, 'daily-plan-must-product:a')
        press(tree, 'daily-plan-must-home:goal')
        expect(mustKeys(tree)).toEqual(['product:must', 'product:b', 'home:goal'])
        expect(testIDs(tree, /^daily-plan-must-[a-z]+:/)).toEqual(order)
        // The reason is Anna's: gone with the Must, and none for the user's own choice.
        expect(exists(tree, 'daily-plan-must-reason-product:a')).toBe(false)
        expect(exists(tree, 'daily-plan-must-reason-home:goal')).toBe(false)
        press(tree, 'daily-plan-must-product:a')
        expect(mustKeys(tree)).toHaveLength(4)
        expect(textOf(tree, 'daily-plan-apply')).toBe('dailyPlan must apply {"count":4}')
    })

    it('one tap switches every Must and Should off, also the stored ones; nothing is written before Apply', async () => {
        const applyPlan = jest.fn(() => Promise.resolve({ skipped: [] }))
        const tree = await renderMust({ applyPlan })
        press(tree, 'daily-plan-should-client:c1')
        press(tree, 'daily-plan-clear-priorities')
        expect(mustKeys(tree)).toEqual([])
        expect(textOf(tree, 'daily-plan-apply')).toBe('dailyPlan must apply none')
        expect(findAll(tree, 'daily-plan-clear-priorities').some(node => node.props.disabled)).toBe(true) // nothing left to switch off
        expect(applyPlan).not.toHaveBeenCalled()
        await pressAsync(tree, 'daily-plan-apply') // the user's own Must and Should are taken away
        const sent = applyPlan.mock.calls[0][0]
        expect(sent.every(item => item.decision === 'keep')).toBe(true)
        expect(sent.find(item => item.taskId === 'b').priority).toBe('none')
    })

    it('Should is a second button per task: sets and removes the priority, never together with Must', async () => {
        const applyPlan = jest.fn(() => Promise.resolve({ skipped: [] }))
        const tree = await renderMust({ applyPlan })
        const isShould = key =>
            findAll(tree, `daily-plan-should-${key}`).find(node => node.props.onPress).props.accessibilityState.checked
        press(tree, 'daily-plan-must-product:b') // a stored Should Anna suggested as Must
        expect([isMust(tree, 'product:b'), isShould('product:b')]).toEqual([false, true])
        press(tree, 'daily-plan-should-product:a') // Must → Should in one tap
        expect([isMust(tree, 'product:a'), isShould('product:a')]).toEqual([false, true])
        expect(params(textOf(tree, 'daily-plan-must-project-product'), 'dailyPlan must should of open')).toEqual({
            must: 1,
            should: 2,
            open: 4,
        })
        press(tree, 'daily-plan-should-client:c1')
        press(tree, 'daily-plan-should-product:b')
        expect(isShould('product:b')).toBe(false)
        expect(textOf(tree, 'daily-plan-apply')).toBe('dailyPlan must should apply {"must":1,"should":2}')
        await pressAsync(tree, 'daily-plan-apply')
        const sent = Object.fromEntries(
            applyPlan.mock.calls[0][0].map(item => [item.taskId, [item.decision, item.priority]])
        )
        expect(sent).toMatchObject({
            must: ['plan', 'must_do'],
            a: ['plan', 'should_do'],
            c1: ['plan', 'should_do'],
            b: ['keep', 'none'],
            h1: ['keep', undefined],
        })
    })

    it('shows the goals of a project as the task list does, in both steps', async () => {
        const date = moment().add(30, 'days').valueOf()
        const goalOf = id => ({
            id,
            extendedName: `Goal ${id}`,
            startingMilestoneDate: date,
            completionMilestoneDate: date,
            progress: 40,
            assigneesIds: ['u1'],
            parentDoneMilestoneIds: [],
            sortIndexByMilestone: {},
        })
        const withGoals = {
            goalsByProjectInTasks: { home: { g: goalOf('g') } },
            openMilestonesByProjectInTasks: { home: [{ id: 'm', date }] },
            doneMilestonesByProjectInTasks: { home: [] },
        }
        mockState = buildState(normalDay(), withGoals)
        const tree = await renderMust()
        expect(testIDs(tree, /^daily-plan-goal-/)).toEqual([
            'daily-plan-goal-product-general',
            'daily-plan-goal-client-general',
            'daily-plan-goal-home-g',
            'daily-plan-goal-home-general',
        ])
        expect(textOf(tree, 'daily-plan-goal-home-g')).toContain('40%Goal g')
        expect(textOf(tree, 'daily-plan-goal-home-general')).toContain('General tasks')
        expect(textOf(tree, 'daily-plan-goal-product-general')).not.toContain('General tasks')
    })

    it('sends the choice once and reports back; nothing is postponed', async () => {
        const applyPlan = jest.fn(() => Promise.resolve({ actionId: 'a1', skipped: [] }))
        const onApplied = jest.fn()
        const onClose = jest.fn()
        const tree = await renderMust({ applyPlan, onApplied, onClose })
        press(tree, 'daily-plan-must-product:must')
        await pressAsync(tree, 'daily-plan-apply')
        expect(applyPlan).toHaveBeenCalledTimes(1)
        const tasks = applyPlan.mock.calls[0][0]
        const decisions = Object.fromEntries(tasks.map(item => [item.taskId, item.decision]))
        expect(tasks).toHaveLength(9)
        expect(decisions).toMatchObject({ must: 'keep', a: 'plan', b: 'plan', c1: 'keep', old: 'keep' })
        expect(tasks.some(item => item.decision === 'postpone')).toBe(false)
        expect(decisions.meeting).toBeUndefined()
        expect(onApplied).toHaveBeenCalledWith({ actionId: 'a1', skipped: [] })
        expect(onClose).toHaveBeenCalled()
    })

    describe('without any Must or Should (AT-3359)', () => {
        const applied = () => jest.fn(() => Promise.resolve({ actionId: null, skipped: [] }))

        it('can be confirmed when only Anna’s proposals were taken away: sent, reported, closed', async () => {
            mockState = buildState({ product: { a: task('a'), b: task('b') } })
            const [applyPlan, onApplied, onClose] = [applied(), jest.fn(), jest.fn()]
            const tree = await renderMust({ applyPlan, onApplied, onClose })
            press(tree, 'daily-plan-must-product:a')
            press(tree, 'daily-plan-must-product:b')
            expect(textOf(tree, 'daily-plan-apply')).toBe('dailyPlan must apply none')
            expect(findAll(tree, 'daily-plan-apply').find(node => node.props.onPress).props.disabled).toBe(false)
            await pressAsync(tree, 'daily-plan-apply')
            const sent = applyPlan.mock.calls[0][0]
            expect(sent.map(item => [item.taskId, item.decision, item.priority])).toEqual([
                ['a', 'keep', undefined],
                ['b', 'keep', undefined],
            ])
            expect(onApplied).toHaveBeenCalledTimes(1)
            expect(onClose).toHaveBeenCalledTimes(1)
        })

        it('the reset takes away Must and Should only: Could do, Do later and observed tasks are left alone', async () => {
            const observed = { isObservedTask: true, priority: 'must_do', dueDateByObserversIds: { u1: today } }
            const day = normalDay()
            day.home.watched = task('watched', observed)
            mockState = buildState(day)
            const applyPlan = applied()
            const tree = await renderMust({ applyPlan })
            press(tree, 'daily-plan-clear-priorities')
            await pressAsync(tree, 'daily-plan-apply')
            const sent = Object.fromEntries(applyPlan.mock.calls[0][0].map(item => [item.taskId, item]))
            expect(Object.values(sent).every(item => item.decision === 'keep')).toBe(true)
            // The server takes a Should away only with `none`, and a Must with any `keep`; nothing else changes.
            expect(Object.keys(sent).filter(id => sent[id].priority !== undefined)).toEqual(['b'])
            expect(sent.watched).toBeUndefined()
        })

        it('only observed tasks: the button closes the dialog without a request', async () => {
            mockState = buildState({
                product: { o: task('o', { isObservedTask: true, dueDateByObserversIds: { u1: today } }) },
            })
            const [applyPlan, onClose] = [applied(), jest.fn()]
            const tree = await renderMust({ applyPlan, onClose })
            await pressAsync(tree, 'daily-plan-apply')
            expect(applyPlan).not.toHaveBeenCalled()
            expect(onClose).toHaveBeenCalledTimes(1)
        })

        it('opened again after confirming: exactly the confirmed choice, no proposal and no focus task', async () => {
            const day = normalDay()
            mockState = buildState(day)
            mockState.loggedUser.inFocusTaskId = 'a'
            mockState.loggedUser.inFocusTaskProjectId = 'product'
            const some = await renderMust({ confirmedToday: true })
            expect(mustKeys(some)).toEqual(['product:must'])
            expect(textOf(some, 'daily-plan-must-intro')).toBe('dailyPlan must hint')

            day.product.must.priority = 'none'
            day.product.b.priority = 'none'
            const none = await renderMust({ confirmedToday: true })
            expect(mustKeys(none)).toEqual([])
            expect(textOf(none, 'daily-plan-apply')).toBe('dailyPlan must apply none')
            press(none, 'daily-plan-must-product:a') // still changeable
            expect(mustKeys(none)).toEqual(['product:a'])
        })
    })

    it('an observed task is listed but its priority is the owner’s', async () => {
        const observed = { isObservedTask: true, dueDateByObserversIds: { u1: today } }
        mockState = buildState({ product: { a: task('a'), o: task('o', observed) } })
        const tree = await renderMust()
        expect(textOf(tree, 'daily-plan-must-observed-product:o')).toBe('Task o• dailyPlan observed')
        expect(exists(tree, 'daily-plan-must-product:o')).toBe(false)
    })

    it('keeps the dialog open with a clear message when offline', async () => {
        const offline = Object.assign(new Error('x'), { code: 'offline' })
        const onClose = jest.fn()
        const tree = await renderMust({ applyPlan: jest.fn(() => Promise.reject(offline)), onClose })
        await pressAsync(tree, 'daily-plan-apply')
        expect(textOf(tree, 'daily-plan-error')).toBe('dailyPlan offline')
        expect(onClose).not.toHaveBeenCalled()
    })

    it('names the milestone at risk; the focus project is not moved up', async () => {
        const noon = moment().startOf('day').add(12, 'hours').valueOf()
        mockState = buildState(
            { product: { p1: task('p1') }, home: { focus: task('focus'), g1: task('g1', { parentGoalId: 'g' }) } },
            {
                goalsByProjectInTasks: {
                    home: { g: { id: 'g', completionMilestoneDate: noon, scheduleMode: 'fixed', progress: 0 } },
                },
            }
        )
        mockState.loggedUser.inFocusTaskId = 'focus'
        mockState.loggedUser.inFocusTaskProjectId = 'home'
        const tree = await renderMust()
        expect(testIDs(tree, /^daily-plan-must-project-/)).toEqual([
            'daily-plan-must-project-product',
            'daily-plan-must-project-home',
        ])
        expect(textOf(tree, 'daily-plan-must-reason-home:focus')).toBe('• dailyPlan reason focus')
        expect(textOf(tree, 'daily-plan-must-reason-home:g1')).toContain('dailyPlan milestone date')
    })

    it('links to the time statistics and closes the dialog', async () => {
        const onClose = jest.fn()
        const onOpenTimeStatistics = jest.fn()
        const tree = await renderMust({ onClose, onOpenTimeStatistics })
        expect(textOf(tree, 'daily-plan-time-statistics')).toBe('Meeting time statistics →')
        press(tree, 'daily-plan-time-statistics')
        expect(onClose).toHaveBeenCalled()
        expect(onOpenTimeStatistics).toHaveBeenCalled()
        expect(exists(tree, 'daily-plan-connect-calendar')).toBe(false)
    })

    it('without a calendar a link connects one', async () => {
        const onClose = jest.fn()
        const onConnectCalendar = jest.fn()
        const tree = await renderMust({ calendarMissing: true, onClose, onConnectCalendar })
        press(tree, 'daily-plan-connect-calendar')
        expect(onClose).toHaveBeenCalled()
        expect(onConnectCalendar).toHaveBeenCalled()
    })
})

describe('DailyPlanDialog — what the user usually finishes', () => {
    // The same amount on each of the last 14 days, so the test does not depend on the weekday it runs on.
    const everyDay = (done, doneToday = 0) => {
        const days = Array.from({ length: 14 }, (_, index) => index + 1)
        return Object.fromEntries([
            [toDayNumber(moment()), doneToday],
            ...days.map(back => [toDayNumber(moment().subtract(back, 'days')), back % 7 < 3 ? done : done + 5]),
        ])
    }
    const line = async doneByDay =>
        textOf(await renderMust({ loadDoneTasks: () => Promise.resolve(doneByDay) }), 'daily-plan-throughput')

    it('says what is usual', async () => {
        const text = await line(everyDay(30))
        expect(text).toMatch(/dailyPlan usual (workday|weekend) \{"range":"3\d(–35)?"\}/)
    })

    it('counts what is already done today', async () => {
        expect(await line(everyDay(30, 12))).toContain('dailyPlan done today {"done":12}')
    })

    it('only says what is open when the statistics are missing or cannot be read', async () => {
        for (const doneByDay of [{}, null]) {
            const tree = await renderMust({ loadDoneTasks: () => Promise.resolve(doneByDay) })
            expect(exists(tree, 'daily-plan-throughput')).toBe(false)
        }
        const failed = await renderMust({ loadDoneTasks: () => Promise.reject(new Error('x')) })
        expect(exists(failed, 'daily-plan-throughput')).toBe(false)
        expect(textOf(failed, 'daily-plan-title')).toBe('dailyPlan must title {"count":9}')
    })

    it('asks for all projects of the sidebar, not only those with open tasks', async () => {
        mockState = buildState({ client: { c: task('c') } })
        const loadDoneTasks = jest.fn(() => null)
        await renderMust({ loadDoneTasks })
        expect(loadDoneTasks).toHaveBeenCalledWith('u1', ['product', 'client', 'home'], expect.any(Number))
    })
})

describe('DailyPlanDialog — responsive and empty', () => {
    it('uses the modal sizing (full-width sheet on phones) and wraps long names', async () => {
        mockSizing = { width: 358, maxHeight: 600, isSheet: true }
        const tree = await renderMust()
        const card = findAll(tree, 'daily-plan-modal')[0]
        const style = [].concat(card.props.style).reduce((all, item) => ({ ...all, ...(item || {}) }), {})
        expect(style).toMatchObject({ width: 358, maxHeight: 600 })
        expect(card.props.dataSet).toEqual({ adPopup: 'true' })
    })

    it('says so when nothing is due today', async () => {
        mockState = buildState({})
        const tree = await renderMust()
        expect(exists(tree, 'daily-plan-empty')).toBe(true)
    })
})

describe('DailyPlanDialog — suggested to postpone (AT-3177)', () => {
    beforeEach(() => window.localStorage.clear()) // the certainty chosen last
    const sure = (key, fields = {}) => ({
        key,
        prediction: { rec: 'postpone', pTriage: 0.93, preselect: true, hardLimits: [], ...fields },
    })
    const inboxDay = {
        predictionDays: 9,
        tasks: [sure('client:old'), sure('client:c2'), sure('home:goal', { preselect: false })],
    }
    const loadInboxDay = () => inboxDay

    const primaryButtons = tree =>
        tree.root
            .findAll(node => node.props.type === 'primary' && typeof node.props.title === 'string')
            .map(node => node.props.title)
    it('starts with the sure tasks per project, ticked only where Anna is reliable', async () => {
        const tree = await render({ loadInboxDay })
        expect(exists(tree, 'daily-plan-must')).toBe(false)
        expect(params(textOf(tree, 'daily-plan-modal'), 'dailyPlan suggestion title')).toEqual({ count: 3 })
        expect(params(textOf(tree, 'daily-plan-modal'), 'dailyPlan suggestion hint')).toEqual({ days: 9 })
        expect(params(textOf(tree, 'daily-plan-suggestions-apply'), 'dailyPlan suggestion apply')).toEqual({ count: 2 })
        expect(textOf(tree, 'daily-plan-postpone-project-home')).toContain('dailyPlan suggestion check')
        expect(textOf(tree, 'daily-plan-postpone-project-client')).not.toContain('dailyPlan suggestion check')
        // Every task is visible at once, with its date.
        ;['client:old', 'client:c2', 'home:goal'].forEach(key =>
            expect(exists(tree, `daily-plan-postpone-date-${key}`)).toBe(true)
        )
    })

    describe('how sure Anna has to be', () => {
        const day = {
            ...inboxDay,
            tasks: [...inboxDay.tasks, sure('product:a', { rec: 'keep', pTriage: 0.6, preselect: false })],
        }
        const slide = (tree, value, slider = 'certainty') =>
            act(() =>
                tree.root
                    .find(node => node.props['data-testid'] === `daily-plan-${slider}-slider`)
                    .props.onChange({ target: { value: String(value) } })
            )
        const percent = (tree, slider) =>
            params(textOf(tree, `daily-plan-${slider}-value`), 'dailyPlan certainty value').percent
        const left = tree => Number(textOf(tree, 'daily-plan-load-left'))

        const ticked = (tree, key) =>
            tree.root
                .find(node => node.props.testID === `daily-plan-postpone-${key}`)
                .findByProps({
                    accessibilityRole: 'checkbox',
                }).props.accessibilityState.checked

        it('ticked from 80 %, shown unticked from 60 %; the numbers follow both sliders and every tick', async () => {
            const tree = await render({ loadInboxDay: () => day })
            expect([percent(tree, 'certainty'), percent(tree, 'show-from')]).toEqual([80, 60])
            // 60 %: a candidate the user can add.
            expect(exists(tree, 'daily-plan-postpone-product:a')).toBe(true)
            expect(ticked(tree, 'product:a')).toBe(false)
            expect(left(tree)).toBe(7)
            slide(tree, 60)
            expect(ticked(tree, 'product:a')).toBe(true)
            expect(left(tree)).toBe(6)
            press(tree, 'daily-plan-postpone-product:a')
            expect(left(tree)).toBe(7)
            slide(tree, 65, 'show-from')
            expect(exists(tree, 'daily-plan-postpone-product:a')).toBe(false)
        })

        it('one slider pushes the other instead of crossing it', async () => {
            const tree = await render({ loadInboxDay: () => day })
            slide(tree, 85, 'show-from')
            expect([percent(tree, 'certainty'), percent(tree, 'show-from')]).toEqual([85, 85])
            slide(tree, 55)
            expect([percent(tree, 'certainty'), percent(tree, 'show-from')]).toEqual([55, 55])
        })

        it('shows how many tasks are too many against the zones, or that it fits', async () => {
            const usually = (perDay, doneToday) => () => {
                const days = { [toDayNumber(moment())]: doneToday }
                for (let back = 1; back <= 28; back++) days[toDayNumber(moment().subtract(back, 'days'))] = perDay
                return Promise.resolve(days)
            }
            const loadOf = loadDoneTasks => render({ loadInboxDay: () => day, loadDoneTasks })
            const widthOf = (tree, testID) => StyleSheet.flatten(findAll(tree, testID)[0].props.style).width
            const badge = tree => textOf(tree, 'daily-plan-load-over')

            const tree = await loadOf(usually(5, 0)) // 7 of 9 open tasks would be left
            expect(['open', 'moved', 'left'].map(name => textOf(tree, `daily-plan-load-${name}`))).toEqual([
                '9',
                '2',
                '7',
            ])
            expect(badge(tree)).toBe('dailyPlan load over {"count":2}')
            const zone = widthOf(tree, 'daily-plan-load-zone-fits')
            expect(parseFloat(zone)).toBeCloseTo((5 / 9) * 100)
            expect(parseFloat(widthOf(tree, 'daily-plan-load-zone-tight'))).toBeCloseTo((1 / 9) * 100)
            slide(tree, 60)
            expect(badge(tree)).toBe('dailyPlan load tight {"count":1}')
            expect(widthOf(tree, 'daily-plan-load-zone-fits')).toBe(zone) // the zones stand still

            // Finished tasks count as part of the day: green stays at the usual 8. The device keeps the 60 %, so 6 are left.
            const started = await loadOf(usually(8, 1))
            expect(badge(started)).toContain('dailyPlan load fits')
            expect(textOf(started, 'daily-plan-load-total')).toContain('dailyPlan load total {"count":7}')
            expect(textOf(started, 'daily-plan-load-total')).toContain('dailyPlan load sum {"done":1,"left":6}')
            expect(parseFloat(widthOf(started, 'daily-plan-load-zone-fits'))).toBeCloseTo((8 / 10) * 100)
            expect(badge(await loadOf(usually(8, 8)))).toBe('dailyPlan load over {"count":6}')
            const unknown = await loadOf(() => null)
            expect(exists(unknown, 'daily-plan-load-bar')).toBe(false)
            expect(exists(unknown, 'daily-plan-load-explanation')).toBe(false)
        })

        it('keeps the step when nothing is left at this level, and remembers the level', async () => {
            const tree = await render({ loadInboxDay: () => day })
            slide(tree, 95, 'show-from')
            expect(exists(tree, 'daily-plan-suggestions-none')).toBe(true)
            expect(textOf(tree, 'daily-plan-suggestions-apply')).toBe('dailyPlan suggestion continue')
            const again = await render({ loadInboxDay: () => day })
            expect([percent(again, 'certainty'), percent(again, 'show-from')]).toEqual([95, 95])
        })
    })

    it('every step has exactly one primary button', async () => {
        const tree = await render({ loadInboxDay })
        expect(primaryButtons(tree)).toHaveLength(1)
        press(tree, 'daily-plan-suggestions-skip')
        expect(primaryButtons(tree)).toHaveLength(1)
    })

    it('the date opens the normal postpone popup, which only reports the choice', async () => {
        const applySuggestions = jest.fn()
        const tree = await render({ loadInboxDay, applySuggestions })
        const chip = () => textOf(tree, 'daily-plan-postpone-date-client:c2')
        const distance = () => textOf(tree, 'daily-plan-postpone-distance-client:c2')
        const ticks = () => textOf(tree, 'daily-plan-suggestions-apply')
        const before = chip()
        press(tree, 'daily-plan-postpone-date-client:c2')
        // Opening changes nothing. No id: "Auto postpone" must not write the stored task.
        expect(chip()).toBe(before)
        expect(mockDuePopup).toMatchObject({ projectId: 'client', inEditTask: true })
        expect(mockDuePopup.task.id).toBeUndefined()
        expect(mockDuePopup.isObservedTask).toBeFalsy()

        act(() => mockDuePopup.saveDueDateBeforeSaveTask(mockDuePopup.task, inDays(12), false))
        expect(chip()).not.toBe(before)
        expect(distance()).toContain('dailyPlan destination days {"count":12}')
        act(() => mockDuePopup.saveDueDateBeforeSaveTask(mockDuePopup.task, inDays(1), false))
        expect(distance()).toContain('Tomorrow')
        act(() => mockDuePopup.setToBacklogBeforeSaveTask(mockDuePopup.task, false))
        expect(chip()).toBe('Someday')

        // Today is no postpone: the task stays, and another date ticks it again.
        const count = ticks()
        act(() => mockDuePopup.saveDueDateBeforeSaveTask(mockDuePopup.task, Date.now(), false))
        expect(ticks()).not.toBe(count)
        act(() => mockDuePopup.saveDueDateBeforeSaveTask(mockDuePopup.task, inDays(3), false))
        expect(ticks()).toBe(count)
        expect(applySuggestions).not.toHaveBeenCalled()
    })

    it('postpones only the ticked ones with the chosen date and goes on planning with the rest', async () => {
        const applySuggestions = jest.fn(() => Promise.resolve({ skipped: [] }))
        const onClose = jest.fn()
        const tree = await render({ loadInboxDay, applySuggestions, onClose })
        pickDate(tree, 'client:c2', popup => popup.saveDueDateBeforeSaveTask(popup.task, inDays(12), false))
        await pressAsync(tree, 'daily-plan-suggestions-apply')
        const { tasks, offered } = applySuggestions.mock.calls[0][0]
        expect(tasks.map(item => [item.taskId, item.destinationKey]).sort()).toEqual([
            ['c2', moment(inDays(12)).format('YYYY-MM-DD')],
            ['old', '1w'],
        ])
        expect(offered).toHaveLength(3)
        expect(onClose).not.toHaveBeenCalled()
        expect(exists(tree, 'daily-plan-must')).toBe(true)
        expect(params(textOf(tree, 'daily-plan-suggestions-result'), 'dailyPlan suggestion result')).toEqual({
            count: 2,
        })
        expect(params(textOf(tree, 'daily-plan-title'), 'dailyPlan must title')).toEqual({ count: 7 })
    })

    it('skipping never proposes a ticked task as a Must; an unticked one may be', async () => {
        mockState = buildState({ client: { old: task('old'), c2: task('c2') } })
        const tree = await render({ loadInboxDay })
        press(tree, 'daily-plan-suggestions-skip')
        expect(mustKeys(tree)).toEqual([])
        press(tree, 'daily-plan-back-to-suggestions')
        press(tree, 'daily-plan-postpone-client:c2')
        press(tree, 'daily-plan-suggestions-skip')
        expect(mustKeys(tree)).toEqual(['client:c2'])
    })

    it('with nothing ticked the button just goes on to the plan', async () => {
        const applySuggestions = jest.fn()
        const tree = await render({ loadInboxDay, applySuggestions })
        press(tree, 'daily-plan-postpone-all-client')
        expect(textOf(tree, 'daily-plan-suggestions-apply')).toBe('dailyPlan suggestion continue')
        press(tree, 'daily-plan-suggestions-apply')
        expect(applySuggestions).not.toHaveBeenCalled()
        expect(exists(tree, 'daily-plan-must')).toBe(true)
    })

    it('stays on the step when postponing fails', async () => {
        const applySuggestions = jest.fn(() => Promise.reject(Object.assign(new Error('x'), { code: 'offline' })))
        const tree = await render({ loadInboxDay, applySuggestions })
        await pressAsync(tree, 'daily-plan-suggestions-apply')
        expect(textOf(tree, 'daily-plan-error')).toBe('dailyPlan offline')
        expect(exists(tree, 'daily-plan-suggestions')).toBe(true)
    })

    it('explains the wait and suggests nothing until 7 days are measured', async () => {
        const tree = await render({ loadInboxDay: () => ({ ...inboxDay, predictionDays: 3 }) })
        expect(exists(tree, 'daily-plan-suggestions')).toBe(false)
        expect(exists(tree, 'daily-plan-must')).toBe(false)
        const card = textOf(tree, 'daily-plan-measuring')
        expect(params(card, 'dailyPlan measuring title')).toEqual({ days: 3, needed: 7 })
        expect(card).toContain('dailyPlan measuring text')
        press(tree, 'daily-plan-suggestions-apply')
        expect(exists(tree, 'daily-plan-measuring')).toBe(false) // said once
        expect(mustKeys(tree)).toHaveLength(3) // Anna suggests Must tasks as usual
    })

    it('a new user sees 0 of 7; nothing is claimed when the days are unknown or enough', async () => {
        const card = async day => exists(await render({ loadInboxDay: () => day }), 'daily-plan-measuring')
        expect(await card({ tasks: [], predictionDays: 0 })).toBe(true)
        expect(await card({ tasks: [], predictionDays: 24 })).toBe(false)
        expect(await card(null)).toBe(false)
    })

    // 2026-12-21: the read took longer than the dialog waited, and the step was gone without a word.
    describe('a slow or failed read never hides the step', () => {
        beforeEach(() => {
            jest.useFakeTimers()
            jest.spyOn(console, 'warn').mockImplementation(() => {})
        })
        afterEach(() => {
            jest.useRealTimers()
            console.warn.mockRestore()
        })

        const deferred = () => {
            let settle
            const promise = new Promise(resolve => (settle = resolve))
            return { load: () => promise, settle: value => act(async () => settle(value)) }
        }
        const wait = ms => act(async () => jest.advanceTimersByTime(ms))
        const onPostponeStep = tree => {
            expect(exists(tree, 'daily-plan-must')).toBe(false)
            expect(exists(tree, 'daily-plan-apply')).toBe(false)
        }

        it('slow: stays on the first step however long it takes, and fills it in place', async () => {
            const day = deferred()
            const tree = await render({ loadInboxDay: day.load })
            onPostponeStep(tree)
            expect(textOf(tree, 'daily-plan-title')).toBe('dailyPlan postpone title')
            expect(textOf(tree, 'daily-plan-suggestions-status')).toBe('dailyPlan suggestion loading')
            await wait(SUGGESTIONS_WAIT_MS * 5)
            onPostponeStep(tree)
            await day.settle(inboxDay)
            onPostponeStep(tree)
            expect(exists(tree, 'daily-plan-postpone-date-client:old')).toBe(true)
        })

        it('slow and nothing to suggest: says so and waits for the click', async () => {
            const day = deferred()
            const tree = await render({ loadInboxDay: day.load })
            await day.settle({ tasks: [], predictionDays: 24 })
            onPostponeStep(tree)
            expect(textOf(tree, 'daily-plan-suggestions-status')).toBe('dailyPlan suggestion nothing')
            await wait(SUGGESTIONS_WAIT_MS * 5)
            onPostponeStep(tree)
            press(tree, 'daily-plan-suggestions-apply')
            expect(exists(tree, 'daily-plan-must')).toBe(true)
        })

        it('skipped while loading: what arrives later changes neither the step nor the proposed Must tasks', async () => {
            const [day, goals] = [deferred(), deferred()]
            const tree = await render({ loadInboxDay: day.load, loadGoalWork: goals.load })
            press(tree, 'daily-plan-suggestions-skip')
            expect(textOf(tree, 'daily-plan-suggestions-status')).toBe('dailyPlan suggestion loading')
            const proposed = mustKeys(tree)
            await goals.settle({ 'home:g': 2 })
            await day.settle(inboxDay)
            await wait(SUGGESTIONS_WAIT_MS)
            expect(exists(tree, 'daily-plan-must')).toBe(true)
            expect(mustKeys(tree)).toEqual(proposed)
            press(tree, 'daily-plan-back-to-suggestions')
            expect(exists(tree, 'daily-plan-postpone-date-client:old')).toBe(true)
        })

        it('either read may answer first: the first step shows only when both are there', async () => {
            for (const first of ['day', 'goals']) {
                const reads = { day: deferred(), goals: deferred() }
                const values = { day: inboxDay, goals: {} }
                const second = first === 'day' ? 'goals' : 'day'
                const tree = await render({ loadInboxDay: reads.day.load, loadGoalWork: reads.goals.load })
                await reads[first].settle(values[first])
                onPostponeStep(tree)
                expect(exists(tree, 'daily-plan-suggestions')).toBe(false)
                await reads[second].settle(values[second])
                onPostponeStep(tree)
                expect(exists(tree, 'daily-plan-suggestions')).toBe(true)
            }
        })

        it('opened again: starts on the first step, also when the last one was left on the priorities', async () => {
            const tree = await render({ loadInboxDay })
            press(tree, 'daily-plan-suggestions-skip')
            expect(exists(tree, 'daily-plan-must')).toBe(true)
            act(() => tree.unmount())
            for (const confirmedToday of [false, true]) {
                const day = deferred()
                const again = await render({ loadInboxDay: day.load, confirmedToday })
                onPostponeStep(again)
                await day.settle(inboxDay)
                onPostponeStep(again)
            }
        })

        it('failed: says so on the first step, and another try fills it', async () => {
            const loadDay = jest.fn(() => Promise.reject(new Error('x')))
            const tree = await render({ loadInboxDay: loadDay })
            onPostponeStep(tree)
            loadDay.mockImplementation(() => Promise.resolve(inboxDay))
            await pressAsync(tree, 'daily-plan-suggestions-retry')
            expect(exists(tree, 'daily-plan-suggestions')).toBe(true)
            await wait(SUGGESTIONS_WAIT_MS)
            expect(exists(tree, 'daily-plan-suggestions')).toBe(true)
        })

        it('failed: the priorities can be set without it, and offer another try too', async () => {
            const loadDay = jest.fn(() => Promise.reject(new Error('x')))
            const tree = await render({ loadInboxDay: loadDay })
            press(tree, 'daily-plan-suggestions-apply')
            expect(mustKeys(tree)).toHaveLength(3)
            loadDay.mockImplementation(() => Promise.resolve(inboxDay))
            await pressAsync(tree, 'daily-plan-suggestions-retry')
            expect(exists(tree, 'daily-plan-suggestions')).toBe(true)
        })
    })

    it.each([
        ['the reset', tree => press(tree, 'daily-plan-clear-priorities')],
        ['single taps', tree => mustKeys(tree).forEach(key => press(tree, `daily-plan-must-${key}`))],
    ])('emptied by %s it stays empty after going back and changing the ticks', async (name, empty) => {
        mockState = buildState({ client: { old: task('old'), c2: task('c2') }, home: { h1: task('h1') } })
        const tree = await render({ loadInboxDay })
        press(tree, 'daily-plan-suggestions-skip')
        expect(mustKeys(tree)).toEqual(['home:h1'])
        empty(tree)
        press(tree, 'daily-plan-back-to-suggestions')
        press(tree, 'daily-plan-postpone-client:c2') // free for a proposal now
        press(tree, 'daily-plan-suggestions-skip')
        expect(mustKeys(tree)).toEqual([])
        expect(textOf(tree, 'daily-plan-apply')).toBe('dailyPlan must apply none')
    })

    it('the plan always shows the way back to the step, or that there is nothing to suggest', async () => {
        const tree = await render({ loadInboxDay })
        press(tree, 'daily-plan-suggestions-skip')
        expect(textOf(tree, 'daily-plan-back-to-suggestions')).toBe('dailyPlan back to postpone')
        expect(exists(tree, 'daily-plan-suggestions-status')).toBe(false)
        press(tree, 'daily-plan-back-to-suggestions')
        expect(exists(tree, 'daily-plan-suggestions')).toBe(true)
        const none = await renderMust({ loadInboxDay: () => ({ tasks: [], predictionDays: 24 }) })
        expect(textOf(none, 'daily-plan-suggestions-status')).toBe('dailyPlan suggestion nothing')
        expect(textOf(none, 'daily-plan-cancel')).toBe('Cancel')
    })
})

describe('DailyPlanDialog — goals worked on yesterday (AT-3152)', () => {
    beforeEach(() => {
        window.localStorage.clear()
        mockState = buildState({
            product: { a: task('a'), b: task('b'), c: task('c') },
            home: {
                go: task('go', { parentGoalId: 'g' }),
                often: task('often', { parentGoalId: 'g', timesPostponed: 8 }),
                rest: task('rest', { timesPostponed: 8 }),
            },
        })
    })
    const sure = key => ({ key, prediction: { rec: 'postpone', pTriage: 0.93, preselect: true, hardLimits: [] } })
    const loadInboxDay = () => ({ predictionDays: 9, tasks: [sure('home:often'), sure('home:rest')] })
    const loadGoalWork = jest.fn(() => ({ 'home:g': 2 }))

    it('reads only the projects with goal tasks and proposes their tasks with the reason', async () => {
        const tree = await renderMust({ loadGoalWork })
        expect(loadGoalWork).toHaveBeenCalledWith('u1', ['home'], expect.any(Number))
        expect(mustKeys(tree).sort()).toEqual(['home:go', 'home:often', 'product:a'])
        expect(textOf(tree, 'daily-plan-must-reason-home:go')).toMatch(/dailyPlan reason (yesterday|friday)$/)
    })

    it('the postpone step shows such a task with the reason, but not ticked', async () => {
        const tree = await render({ loadInboxDay, loadGoalWork })
        expect(params(textOf(tree, 'daily-plan-suggestions-apply'), 'dailyPlan suggestion apply')).toEqual({ count: 1 })
        expect(textOf(tree, 'daily-plan-postpone-yesterday-home:often')).toMatch(/dailyPlan reason/)
        expect(exists(tree, 'daily-plan-postpone-yesterday-home:rest')).toBe(false)
        press(tree, 'daily-plan-postpone-home:often')
        expect(params(textOf(tree, 'daily-plan-suggestions-apply'), 'dailyPlan suggestion apply')).toEqual({ count: 2 })
    })

    it('a failed read changes nothing else', async () => {
        const tree = await render({ loadInboxDay, loadGoalWork: () => Promise.reject(new Error('x')) })
        expect(params(textOf(tree, 'daily-plan-suggestions-apply'), 'dailyPlan suggestion apply')).toEqual({ count: 2 })
    })

    it('waits as long as for the prediction, then drops what arrives late', async () => {
        jest.useFakeTimers()
        try {
            let resolve
            const tree = await render({
                loadInboxDay,
                loadGoalWork: () => new Promise(resolvePromise => (resolve = resolvePromise)),
            })
            expect(exists(tree, 'daily-plan-suggestions')).toBe(false)
            await act(async () => jest.advanceTimersByTime(SUGGESTIONS_WAIT_MS))
            const count = () => params(textOf(tree, 'daily-plan-suggestions-apply'), 'dailyPlan suggestion apply').count
            expect(count()).toBe(2)
            await act(async () => resolve({ 'home:g': 2 }))
            expect(count()).toBe(2)
        } finally {
            jest.useRealTimers()
        }
    })
})
