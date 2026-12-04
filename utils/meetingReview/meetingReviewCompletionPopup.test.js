jest.mock('../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
}))
jest.mock('./meetingReviewActions', () => ({ applyMeetingReviewAction: jest.fn() }))
jest.mock('../BackendBridge', () => ({ getTaskData: jest.fn() }))
jest.mock('../backends/Tasks/tasksFirestore', () => ({ moveTasksFromDone: jest.fn().mockResolvedValue(undefined) }))
jest.mock('../../components/TaskListView/Utils/TasksHelper', () => ({ OPEN_STEP: 'open' }))
jest.mock('../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => ({ loggedUser: { uid: 'me' } }) },
}))

import { applyMeetingReviewAction } from './meetingReviewActions'
import { getTaskData } from '../BackendBridge'
import { moveTasksFromDone } from '../backends/Tasks/tasksFirestore'
import { getMeetingReviewState, resetMeetingReviewStoreForTests, setMeetingReviewState } from './meetingReviewStore'
import {
    interceptCalendarTaskCompletion,
    saveMeetingAnswerThenComplete,
    shouldOpenMeetingReviewPopup,
    taskHasMeetingAnswer,
} from './meetingReviewCompletionPopup'

const START = Date.UTC(2026, 11, 3, 9, 30)
const meeting = (extra = {}) => ({
    id: 'evt-1',
    name: 'Daily - Juno Blocker',
    userId: 'me',
    done: false,
    calendarData: { startMs: START, endMs: START + 10 * 60000, attendeeCount: 4 },
    ...extra,
})

describe('AT-3216 shouldOpenMeetingReviewPopup (also drives the checkbox dot)', () => {
    it('is true for an own, timed, open appointment without an answer', () => {
        expect(shouldOpenMeetingReviewPopup(meeting(), 'me', false)).toBe(true)
    })

    it.each([
        ['another user’s appointment', meeting({ userId: 'colleague' }), false],
        ['an all-day event', meeting({ calendarData: { startMs: START, endMs: START + 1, isAllDay: true } }), false],
        [
            'a declined event',
            meeting({ calendarData: { ...meeting().calendarData, selfResponseStatus: 'declined' } }),
            false,
        ],
        ['a cancelled event', meeting({ calendarData: { ...meeting().calendarData, status: 'cancelled' } }), false],
        ['an already answered appointment', meeting(), true],
        ['a done task', meeting({ done: true }), false],
        ['a subtask', meeting({ isSubtask: true }), false],
        ['a task without calendar data', meeting({ calendarData: null }), false],
        ['an ordinary task', { id: 't', name: 'Write report', userId: 'me', done: false }, false],
    ])('is false for %s', (_label, task, hasAnswer) => {
        expect(shouldOpenMeetingReviewPopup(task, 'me', hasAnswer)).toBe(false)
    })
})

describe('AT-3216 taskHasMeetingAnswer', () => {
    beforeEach(() => resetMeetingReviewStoreForTests())
    it.each([
        [null, false],
        [{ reviewStatus: 'skipped' }, false],
        [{ reviewStatus: 'rated', usefulness: null }, false],
        [{ category: 'work', categorySource: 'user' }, false],
        [{ reviewStatus: 'rated', usefulness: 'worthwhile' }, true],
        [{ reviewStatus: 'rated', usefulness: 'partly' }, true],
        [{ reviewStatus: 'rated', usefulness: 'not_helpful' }, true],
        [{ reviewStatus: 'did_not_happen' }, true],
        [{ attendance: 'not_attended' }, true],
    ])('%j → %s', (review, expected) => {
        setMeetingReviewState({ reviews: review ? { 'evt-1': review } : {} })
        expect(taskHasMeetingAnswer(meeting())).toBe(expected)
    })
})

describe('AT-3216 saveMeetingAnswerThenComplete', () => {
    const task = meeting({ projectId: 'p1' })
    let consoleErrorSpy
    let undo

    beforeEach(() => {
        resetMeetingReviewStoreForTests()
        applyMeetingReviewAction.mockReset()
        getTaskData.mockReset()
        moveTasksFromDone.mockClear()
        undo = jest.fn().mockResolvedValue(undefined)
        applyMeetingReviewAction.mockImplementation(async ({ action }) => ({
            review:
                action.type === 'rate'
                    ? { reviewStatus: 'rated', usefulness: action.usefulness, category: 'work' }
                    : { reviewStatus: 'did_not_happen' },
            undo,
        }))
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => consoleErrorSpy.mockRestore())

    it.each([
        [{ type: 'rate', usefulness: 'worthwhile' }, 'Meeting rated toast'],
        [{ type: 'rate', usefulness: 'partly' }, 'Meeting rated toast'],
        [{ type: 'rate', usefulness: 'not_helpful' }, 'Meeting rated toast'],
        [{ type: 'did_not_happen' }, 'Meeting did not happen toast'],
    ])('%j: saves the answer, then completes, then shows a toast with Undo', async (action, toastKey) => {
        const order = []
        applyMeetingReviewAction.mockImplementationOnce(async () => {
            order.push('save')
            return { review: { reviewStatus: 'rated', usefulness: 'partly' }, undo }
        })
        const complete = jest.fn(async () => {
            order.push('complete')
            return true
        })
        const duration = { actualStartMs: START, actualEndMs: START + 5 * 60000 }
        const result = await saveMeetingAnswerThenComplete({
            uid: 'me',
            task,
            action,
            scope: 'instance',
            duration,
            complete,
        })
        expect(order).toEqual(['save', 'complete'])
        expect(applyMeetingReviewAction).toHaveBeenCalledWith({ uid: 'me', task, action, scope: 'instance', duration })
        expect(result).not.toBe(null)
        expect(getMeetingReviewState().toast.text).toContain(toastKey)
        expect(undo).not.toHaveBeenCalled()
    })

    it('refuses anything but the four answers (a skip can never complete)', async () => {
        const complete = jest.fn()
        await expect(
            saveMeetingAnswerThenComplete({ uid: 'me', task, action: { type: 'skip' }, complete })
        ).rejects.toThrow('Not a meeting answer')
        await expect(
            saveMeetingAnswerThenComplete({ uid: 'me', task, action: { type: 'not_attended' }, complete })
        ).rejects.toThrow('Not a meeting answer')
        expect(complete).not.toHaveBeenCalled()
        expect(applyMeetingReviewAction).not.toHaveBeenCalled()
    })

    it('a failed save never completes the task', async () => {
        applyMeetingReviewAction.mockRejectedValueOnce(new Error('permission-denied'))
        const complete = jest.fn()
        const error = await saveMeetingAnswerThenComplete({
            uid: 'me',
            task,
            action: { type: 'did_not_happen' },
            complete,
        }).catch(e => e)
        expect(error.meetingAnswerStage).toBe('save')
        expect(complete).not.toHaveBeenCalled()
        expect(getMeetingReviewState().toast).toBe(null)
    })

    it('a failed completion takes the answer back (no answered-but-open state) and can report it', async () => {
        const complete = jest.fn().mockRejectedValue(new Error('offline'))
        const error = await saveMeetingAnswerThenComplete({
            uid: 'me',
            task,
            action: { type: 'rate', usefulness: 'partly' },
            complete,
            notifyCompletionFailure: true,
        }).catch(e => e)
        expect(error.meetingAnswerStage).toBe('complete')
        expect(undo).toHaveBeenCalledTimes(1)
        expect(getMeetingReviewState().toast.text).toBe('Meeting answer saved complete failed')
    })

    it('a cancelled completion (date-basis question closed) also takes the answer back, silently', async () => {
        const result = await saveMeetingAnswerThenComplete({
            uid: 'me',
            task,
            action: { type: 'did_not_happen' },
            complete: async () => false,
        })
        expect(result).toBe(null)
        expect(undo).toHaveBeenCalledTimes(1)
        expect(getMeetingReviewState().toast).toBe(null)
    })

    it('Undo in the toast reopens the task first, then removes the answer', async () => {
        const order = []
        getTaskData.mockResolvedValue({ id: 'evt-1', done: true, completed: 123 })
        moveTasksFromDone.mockImplementationOnce(async () => order.push('reopen'))
        undo.mockImplementationOnce(async () => order.push('answer removed'))
        await saveMeetingAnswerThenComplete({
            uid: 'me',
            task,
            action: { type: 'rate', usefulness: 'worthwhile' },
            complete: async () => true,
        })
        await getMeetingReviewState().toast.undo()
        expect(getTaskData).toHaveBeenCalledWith('p1', 'evt-1')
        expect(moveTasksFromDone).toHaveBeenCalledWith('p1', { id: 'evt-1', done: true, completed: 123 }, 'open')
        expect(order).toEqual(['reopen', 'answer removed'])
    })

    it('if reopening fails on Undo, the answer stays (task Done with its answer)', async () => {
        getTaskData.mockResolvedValue({ id: 'evt-1', done: true })
        moveTasksFromDone.mockRejectedValueOnce(new Error('offline'))
        await saveMeetingAnswerThenComplete({
            uid: 'me',
            task,
            action: { type: 'did_not_happen' },
            complete: async () => true,
        })
        await expect(getMeetingReviewState().toast.undo()).rejects.toThrow('offline')
        expect(undo).not.toHaveBeenCalled()
    })
})

describe('AT-3216 interceptCalendarTaskCompletion (other completion entry points)', () => {
    beforeEach(() => resetMeetingReviewStoreForTests())

    it('takes over for an own calendar task without an answer and queues the dialog with the completion', () => {
        const complete = jest.fn()
        expect(interceptCalendarTaskCompletion({ task: meeting(), projectId: 'p1', complete })).toBe(true)
        const [request] = getMeetingReviewState().queue
        expect(request.task).toEqual(expect.objectContaining({ id: 'evt-1', projectId: 'p1' }))
        expect(request.completion.complete).toBe(complete)
        expect(complete).not.toHaveBeenCalled()
    })

    it.each([
        ['an ordinary task', { id: 't1', name: 'Write report', userId: 'me', done: false }],
        ['another user’s calendar task', meeting({ userId: 'colleague' })],
        ['an all-day calendar task', meeting({ calendarData: { startMs: START, endMs: START + 1, isAllDay: true } })],
    ])('leaves %s alone (the caller completes as before)', (_label, task) => {
        expect(interceptCalendarTaskCompletion({ task, projectId: 'p1', complete: jest.fn() })).toBe(false)
        expect(getMeetingReviewState().queue).toEqual([])
    })

    it('leaves an already answered calendar task alone', () => {
        setMeetingReviewState({ reviews: { 'evt-1': { reviewStatus: 'did_not_happen' } } })
        expect(interceptCalendarTaskCompletion({ task: meeting(), projectId: 'p1', complete: jest.fn() })).toBe(false)
    })
})
