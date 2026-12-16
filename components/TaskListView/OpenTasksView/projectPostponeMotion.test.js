import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { AccessibilityInfo, View } from 'react-native'

// The board's real section tuple indices, without loading the Firestore-backed openTasks module.
jest.mock('../../../utils/backends/openTasks', () => ({
    TODAY_DATE: '0',
    DATE_TASK_INDEX: 0,
    AMOUNT_TASKS_INDEX: 1,
    MAIN_TASK_INDEX: 3,
    MENTION_TASK_INDEX: 4,
    SUGGESTED_TASK_INDEX: 5,
    WORKFLOW_TASK_INDEX: 6,
    OBSERVED_TASKS_INDEX: 7,
    STREAM_AND_USER_TASKS_INDEX: 8,
    ACTIVE_GOALS_INDEX: 9,
    CALENDAR_TASK_INDEX: 10,
    EMPTY_SECTION_INDEX: 11,
}))

let mockState
jest.mock('../../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => mockState },
}))
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))

// The overlay a running postpone shows; the real one lives in optimisticProjectPostpone.js.
let mockEntry = null
const mockEntryListeners = new Set()
const mockSetEntry = entry => {
    mockEntry = entry
    mockEntryListeners.forEach(listener => listener())
}
jest.mock('../../../hooks/useProjectPostponePreview', () => {
    const { useSyncExternalStore } = require('react')
    return {
        __esModule: true,
        default: () =>
            useSyncExternalStore(
                listener => {
                    mockEntryListeners.add(listener)
                    return () => mockEntryListeners.delete(listener)
                },
                () => mockEntry
            ),
    }
})

import useProjectPostponeMotion, {
    countTodayItemsLeftAfterProjectPostpone,
    postponeProjectWithMotion,
    resetProjectPostponeMotionRegistry,
} from './projectPostponeMotion'
import useGoalPostponeMotion, { postponeGoalWithMotion, resetGoalPostponeMotionRegistry } from './goalPostponeMotion'
import { buildProjectPostponePreview } from '../../../utils/backends/Tasks/optimisticProjectPostpone'
import { POSTPONE_EXIT_TOTAL_MS, POSTPONE_TRANSLATE_X } from '../TaskItem/TaskPresentation/taskPostponeMotion'

const PROJECT = 'project-1'
const USER = 'user-1'
const INSTANCE = PROJECT + USER
const NOW = new Date(2026, 10, 28, 12).valueOf()
const TOMORROW = new Date(2026, 10, 29, 9).valueOf()

const task = (id, extra = {}) => ({
    id,
    currentReviewerId: USER,
    inDone: false,
    done: false,
    dueDate: NOW - 1000,
    sortIndex: 1,
    timesPostponed: 0,
    ...extra,
})

// One Today section, shaped like `filteredOpenTasksStore[instanceKey][0]`.
const today = ({
    main = [],
    calendar = [],
    workflow = [],
    suggested = [],
    emptyGoals = [],
    activeGoals = emptyGoals,
} = {}) => {
    const day = []
    day[0] = '0'
    day[3] = main
    day[4] = []
    day[5] = suggested
    day[6] = workflow
    day[7] = []
    day[8] = []
    day[9] = activeGoals
    day[10] = calendar
    day[11] = emptyGoals
    return day
}

const previewFor = (tasks, date = TOMORROW, mode = 'date', goals = []) =>
    buildProjectPostponePreview({ userId: USER, date, mode, tasks, goals, now: NOW })

// AT-3188 follow-up: a goal on Today through the user's own reminder, and one outside the scope.
const todayGoal = { id: 'today-goal', assigneesIds: [USER], assigneesReminderDate: { [USER]: NOW - 1000 } }
const notAssignedGoal = { id: 'not-assigned', assigneesIds: ['someone-else'], assigneesReminderDate: { [USER]: NOW } }

// The board's Today section plus the loaded tasks a project postpone previews.
const setBoard = (day, tasks) => {
    mockState = {
        loggedUser: { uid: USER },
        openTasksMap: { [PROJECT]: Object.fromEntries(tasks.map(item => [item.id, item])) },
        openSubtasksMap: {},
        filteredOpenTasksStore: { [INSTANCE]: day ? [day] : [] },
        openTasksStore: { [INSTANCE]: day ? [day] : [] },
        subtaskByTaskStore: { [INSTANCE]: {} },
    }
}

describe('countTodayItemsLeftAfterProjectPostpone (AT-3188)', () => {
    const own = task('own')
    const later = task('later', { dueDate: TOMORROW + 1000 })
    const theirs = task('theirs', { currentReviewerId: 'someone-else' })

    // AT-3301: email tasks are rows of the main list, so they are counted (and hidden) with it.
    it('counts nothing left when the preview hides every row of Today, across goal, calendar and email rows', () => {
        const meeting = task('meeting')
        const email = task('email', { gmailData: { messageId: 'msg-1' } })
        const day = today({
            main: [
                ['goal-a', [own]],
                ['0', [email]],
            ],
            calendar: [['0', [meeting]]],
        })
        expect(countTodayItemsLeftAfterProjectPostpone(day, previewFor([own, meeting, email]))).toBe(0)
    })

    it('keeps rows the postpone does not cover', () => {
        const day = today({ main: [['0', [own, later, theirs]]] })
        expect(countTodayItemsLeftAfterProjectPostpone(day, previewFor([own, later, theirs]))).toBe(2)
    })

    it('keeps a parent whose subtask stays, goals with their own reminder, suggestions and tasks to review', () => {
        const entry = previewFor([own, theirs])
        expect(countTodayItemsLeftAfterProjectPostpone(today({ main: [['0', [own]]] }), entry, { own: [theirs] })).toBe(
            1
        )
        expect(
            countTodayItemsLeftAfterProjectPostpone(today({ main: [['0', [own]]], emptyGoals: [{ id: 'g' }] }), entry)
        ).toBe(1)
        expect(
            countTodayItemsLeftAfterProjectPostpone(
                today({ main: [['0', [own]]], suggested: [['suggester', [['0', [own]]]]] }),
                entry
            )
        ).toBe(1)
        expect(
            countTodayItemsLeftAfterProjectPostpone(
                today({ main: [['0', [own]]], workflow: [['owner', [['0', [own]]]]] }),
                entry
            )
        ).toBe(1)
    })

    it('AT-3188 follow-up: no longer counts Today goals whose own reminder the postpone moves', () => {
        const day = today({ main: [['today-goal', [own]]], activeGoals: [todayGoal], emptyGoals: [] })
        expect(countTodayItemsLeftAfterProjectPostpone(day, previewFor([own], TOMORROW, 'date', [todayGoal]))).toBe(0)
        const empty = today({ main: [['0', [own]]], emptyGoals: [todayGoal] })
        expect(countTodayItemsLeftAfterProjectPostpone(empty, previewFor([own], TOMORROW, 'auto', [todayGoal]))).toBe(0)
        // Out of scope, or a same-day date: the goal stays on Today and keeps the card.
        const outOfScope = today({ main: [['0', [own]]], emptyGoals: [notAssignedGoal] })
        expect(
            countTodayItemsLeftAfterProjectPostpone(outOfScope, previewFor([own], TOMORROW, 'date', [notAssignedGoal]))
        ).toBe(1)
        expect(
            countTodayItemsLeftAfterProjectPostpone(empty, previewFor([own], NOW + 60 * 1000, 'date', [todayGoal]))
        ).toBeGreaterThan(0)
    })

    it('never empties a section that is not Today, and has nothing left without a section', () => {
        const day = today({ main: [['0', [own]]] })
        day[0] = 'tomorrow'
        expect(countTodayItemsLeftAfterProjectPostpone(day, previewFor([own]))).toBe(Infinity)
        expect(countTodayItemsLeftAfterProjectPostpone(undefined, previewFor([own]))).toBe(0)
    })
})

describe('project-row postpone looks like a goal-row postpone (AT-3188)', () => {
    const originalIsReduceMotionEnabled = AccessibilityInfo.isReduceMotionEnabled
    const originalAddEventListener = AccessibilityInfo.addEventListener
    const originalNodeEnv = process.env.NODE_ENV
    let motion
    let goalMotion

    const Harness = ({ enabled = true }) => {
        motion = useProjectPostponeMotion({ enabled, projectId: PROJECT, instanceKey: INSTANCE })
        goalMotion = useGoalPostponeMotion({ enabled: true, projectId: PROJECT, goalId: 'goal-a' })
        return (
            <View>
                <View testID="card" style={motion.sectionStyle} />
                <View testID="goal" style={goalMotion.sectionStyle} />
            </View>
        )
    }

    const mount = async enabled => {
        let tree
        await act(async () => {
            tree = renderer.create(<Harness enabled={enabled} />)
            await Promise.resolve()
        })
        return tree
    }

    // What `postponeProjectTasks` does synchronously: show the preview, then call the cloud.
    const cloudWrite = (tasks, outcome) =>
        jest.fn(() => {
            mockSetEntry({ requestId: 'r1', saving: true, ...previewFor(tasks) })
            return outcome
        })

    const postpone = (write, date = TOMORROW, mode = 'date') => {
        let promise
        act(() => {
            promise = postponeProjectWithMotion({ projectId: PROJECT, date, mode }, write)
        })
        return promise
    }

    const finishExit = async () => {
        await act(async () => {
            jest.advanceTimersByTime(POSTPONE_EXIT_TOTAL_MS)
            await Promise.resolve()
            await Promise.resolve()
        })
    }

    beforeEach(() => {
        jest.useFakeTimers()
        jest.setSystemTime(NOW)
        resetProjectPostponeMotionRegistry()
        resetGoalPostponeMotionRegistry()
        mockSetEntry(null)
        AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(false))
        AccessibilityInfo.addEventListener = jest.fn(() => ({ remove: jest.fn() }))
        process.env.NODE_ENV = 'development'
    })

    afterEach(() => {
        jest.useRealTimers()
        resetProjectPostponeMotionRegistry()
        resetGoalPostponeMotionRegistry()
        AccessibilityInfo.isReduceMotionEnabled = originalIsReduceMotionEnabled
        AccessibilityInfo.addEventListener = originalAddEventListener
        process.env.NODE_ENV = originalNodeEnv
    })

    it('slides the card out at once and keeps it out of layout while the cloud write is still pending', async () => {
        const own = task('own')
        setBoard(today({ main: [['goal-a', [own]]] }), [own])
        const tree = await mount(true)
        const write = cloudWrite([own], new Promise(() => {}))

        postpone(write)

        // The same exit a goal row plays: slide + fade, nothing written yet.
        expect(motion.sectionStyle).toEqual(
            expect.objectContaining({ opacity: expect.anything(), transform: expect.any(Array) })
        )
        expect(write).not.toHaveBeenCalled()

        await finishExit()

        expect(write).toHaveBeenCalledTimes(1)
        expect(motion.sectionStyle).toEqual({ display: 'none' })
        expect(POSTPONE_TRANSLATE_X).toBeLessThan(0)
        tree.unmount()
    })

    it('stays hidden after the callable succeeds until the board drops the card', async () => {
        const own = task('own')
        setBoard(today({ main: [['0', [own]]] }), [own])
        const tree = await mount(true)
        const write = cloudWrite([own], Promise.resolve({ updatedTaskCount: 1 }))

        const promise = postpone(write)
        await finishExit()
        await expect(promise).resolves.toEqual({ updatedTaskCount: 1 })
        expect(motion.sectionStyle).toEqual({ display: 'none' })

        // The listener echo removes the task from Today; the card still does not flash back.
        setBoard(today({ main: [] }), [])
        act(() => tree.update(<Harness enabled />))
        act(() => mockSetEntry({ ...mockEntry, saving: false }))
        expect(motion.sectionStyle).toEqual({ display: 'none' })
        tree.unmount()
    })

    it('restores the card when the cloud write fails and rethrows for the error alert', async () => {
        const own = task('own')
        setBoard(today({ main: [['0', [own]]] }), [own])
        const tree = await mount(true)
        const failure = Object.assign(new Error('boom'), { code: 'functions/internal' })
        const write = jest.fn(() => {
            mockSetEntry({ requestId: 'r1', saving: true, ...previewFor([own]) })
            return Promise.reject(failure)
        })

        const promise = postpone(write)
        const settled = promise.catch(error => error)
        await finishExit()
        // postponeProjectTasks clears its preview on failure.
        act(() => mockSetEntry(null))

        await expect(settled).resolves.toBe(failure)
        expect(motion.sectionStyle).toBeUndefined()
        tree.unmount()
    })

    it('brings the card back when a task the postpone does not cover arrives meanwhile', async () => {
        const own = task('own')
        setBoard(today({ main: [['0', [own]]] }), [own])
        const tree = await mount(true)
        postpone(cloudWrite([own], new Promise(() => {})))
        await finishExit()
        expect(motion.sectionStyle).toEqual({ display: 'none' })

        const added = task('added', { dueDate: NOW + 1000, sortIndex: 2, currentReviewerId: 'someone-else' })
        // A new board snapshot (redux re-renders the card; the selector double is not reactive).
        setBoard(today({ main: [['0', [own, added]]] }), [own, added])
        act(() => tree.update(<Harness enabled />))

        expect(motion.sectionStyle).toBeUndefined()
        tree.unmount()
    })

    it('keeps the card (row-level preview only) when something on Today stays, or the date stays today', async () => {
        const own = task('own')
        const theirs = task('theirs', { currentReviewerId: 'someone-else' })
        setBoard(today({ main: [['0', [own, theirs]]] }), [own, theirs])
        const tree = await mount(true)

        const partial = cloudWrite([own, theirs], Promise.resolve({ updatedTaskCount: 1 }))
        await act(async () => {
            await postponeProjectWithMotion({ projectId: PROJECT, date: TOMORROW, mode: 'date' }, partial)
        })
        expect(partial).toHaveBeenCalledTimes(1)
        expect(motion.sectionStyle).toBeUndefined()

        mockSetEntry(null)
        setBoard(today({ main: [['0', [own]]] }), [own])
        const sameDay = jest.fn(() => Promise.resolve(null))
        await act(async () => {
            await postponeProjectWithMotion({ projectId: PROJECT, date: NOW + 60 * 1000, mode: 'date' }, sameDay)
        })
        expect(sameDay).toHaveBeenCalledTimes(1)
        expect(motion.sectionStyle).toBeUndefined()
        tree.unmount()
    })

    it('AT-3188 follow-up: plays the card exit when the only other thing on Today is the user’s own Today goal', async () => {
        const own = task('own')
        setBoard(today({ main: [['0', [own]]], emptyGoals: [todayGoal] }), [own])
        const tree = await mount(true)
        const write = jest.fn(() => {
            mockSetEntry({ requestId: 'r1', saving: true, ...previewFor([own], TOMORROW, 'date', [todayGoal]) })
            return new Promise(() => {})
        })
        postpone(write)
        expect(motion.sectionStyle).toEqual(expect.objectContaining({ opacity: expect.anything() }))
        await finishExit()
        expect(write).toHaveBeenCalledTimes(1)
        expect(motion.sectionStyle).toEqual({ display: 'none' })
        tree.unmount()
    })

    it('AT-3188 follow-up: keeps the card for a Today goal outside the postpone', async () => {
        const own = task('own')
        setBoard(today({ main: [['0', [own]]], emptyGoals: [notAssignedGoal] }), [own])
        const tree = await mount(true)
        const write = jest.fn(() => {
            mockSetEntry({ requestId: 'r1', saving: true, ...previewFor([own], TOMORROW, 'date', [notAssignedGoal]) })
            return Promise.resolve({ updatedTaskCount: 1, updatedGoalCount: 0 })
        })
        await act(async () => {
            await postponeProjectWithMotion({ projectId: PROJECT, date: TOMORROW, mode: 'date' }, write)
        })
        expect(write).toHaveBeenCalledTimes(1)
        expect(motion.sectionStyle).toBeUndefined()
        tree.unmount()
    })

    it('treats Auto and Someday as leaving today', async () => {
        const own = task('own')
        setBoard(today({ main: [['0', [own]]] }), [own])
        const tree = await mount(true)
        act(() => {
            postponeProjectWithMotion(
                { projectId: PROJECT, date: undefined, mode: 'auto' },
                () => new Promise(() => {})
            )
        })
        expect(motion.sectionStyle).toEqual(expect.objectContaining({ opacity: expect.anything() }))
        tree.unmount()
    })

    it('does nothing when the card is not eligible (selected project, filters, assistant boards)', async () => {
        const own = task('own')
        setBoard(today({ main: [['0', [own]]] }), [own])
        const tree = await mount(false)
        const write = cloudWrite([own], Promise.resolve({ updatedTaskCount: 1 }))
        await act(async () => {
            await postponeProjectWithMotion({ projectId: PROJECT, date: TOMORROW, mode: 'date' }, write)
        })
        expect(write).toHaveBeenCalledTimes(1)
        expect(motion.sectionStyle).toBeUndefined()
        tree.unmount()
    })

    it('leaves the goal-row postpone exactly as it was', async () => {
        setBoard(today({ main: [] }), [])
        const tree = await mount(true)
        const write = jest.fn(() => Promise.resolve('saved'))
        let promise
        act(() => {
            promise = postponeGoalWithMotion(
                { projectId: PROJECT, goal: { id: 'goal-a' }, targetDate: TOMORROW },
                write
            )
        })
        expect(goalMotion.sectionStyle).toEqual(
            expect.objectContaining({ opacity: expect.anything(), transform: expect.any(Array) })
        )
        // The project card is not involved in a goal postpone.
        expect(motion.sectionStyle).toBeUndefined()
        expect(write).not.toHaveBeenCalled()
        await finishExit()
        await expect(promise).resolves.toBe('saved')
        expect(goalMotion.sectionStyle).toEqual({ display: 'none' })
        tree.unmount()
    })
})
