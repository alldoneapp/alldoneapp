jest.mock('../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
}))
jest.mock('./meetingReviewActions', () => ({ applyMeetingReviewAction: jest.fn() }))

import { applyMeetingReviewAction } from './meetingReviewActions'
import { getMeetingReviewState, resetMeetingReviewStoreForTests, setMeetingReviewState } from './meetingReviewStore'
import { applyMeetingReviewDecision, shouldOpenMeetingReviewPopup } from './meetingReviewCompletionPopup'

const START = Date.UTC(2026, 11, 3, 9, 30)
const meeting = (extra = {}) => ({
    id: 'evt-1',
    name: 'Daily - Juno Blocker',
    userId: 'me',
    done: false,
    calendarData: { startMs: START, endMs: START + 10 * 60000, attendeeCount: 4 },
    ...extra,
})

describe('AT-3204 shouldOpenMeetingReviewPopup (also drives the checkbox dot)', () => {
    it('is true exactly where AT-3137 offered the rating', () => {
        expect(shouldOpenMeetingReviewPopup(meeting(), 'me', null)).toBe(true)
    })

    it.each([
        ['another user’s appointment', meeting({ userId: 'colleague' }), null],
        ['an all-day event', meeting({ calendarData: { startMs: START, endMs: START + 1, isAllDay: true } }), null],
        [
            'a declined event',
            meeting({ calendarData: { ...meeting().calendarData, selfResponseStatus: 'declined' } }),
            null,
        ],
        ['a cancelled event', meeting({ calendarData: { ...meeting().calendarData, status: 'cancelled' } }), null],
        ['an already rated appointment', meeting(), 'rated'],
        ['an already skipped appointment', meeting(), 'skipped'],
        ['a done task', meeting({ done: true }), null],
        ['a subtask', meeting({ isSubtask: true }), null],
        ['a task without calendar data', meeting({ calendarData: null }), null],
    ])('is false for %s', (_label, task, status) => {
        expect(shouldOpenMeetingReviewPopup(task, 'me', status)).toBe(false)
    })
})

describe('AT-3204 applyMeetingReviewDecision (runs after the completion is written)', () => {
    const task = meeting({ done: true, projectId: 'p1' })
    let consoleErrorSpy

    beforeEach(() => {
        resetMeetingReviewStoreForTests()
        applyMeetingReviewAction.mockReset()
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => consoleErrorSpy.mockRestore())

    it('saves a rating with its scope and duration and shows the "Rated" toast with Undo', async () => {
        const undo = jest.fn()
        applyMeetingReviewAction.mockResolvedValue({
            review: { reviewStatus: 'rated', usefulness: 'worthwhile', category: 'work' },
            undo,
        })
        const decision = {
            type: 'action',
            action: { type: 'rate', usefulness: 'worthwhile', category: 'work' },
            scope: 'instance',
            duration: { actualStartMs: START, actualEndMs: START + 5 * 60000 },
        }
        await applyMeetingReviewDecision({ uid: 'me', task, decision })

        expect(applyMeetingReviewAction).toHaveBeenCalledWith({
            uid: 'me',
            task,
            action: decision.action,
            scope: 'instance',
            duration: decision.duration,
        })
        const { toast } = getMeetingReviewState()
        expect(toast.text).toContain('Meeting rated toast')
        expect(toast.undo).toBe(undo)
    })

    it('"Later", ×, Esc and a click outside store a skip, so the rating is not asked again', async () => {
        applyMeetingReviewAction.mockResolvedValue({ review: {}, undo: jest.fn() })
        await applyMeetingReviewDecision({ uid: 'me', task, decision: { type: 'skip' } })
        expect(applyMeetingReviewAction).toHaveBeenCalledWith({ uid: 'me', task, action: { type: 'skip' } })
        expect(getMeetingReviewState().toast).toBe(null)
    })

    it('the statistics link stores nothing (as before)', async () => {
        await applyMeetingReviewDecision({ uid: 'me', task, decision: { type: 'none' } })
        expect(applyMeetingReviewAction).not.toHaveBeenCalled()
    })

    it('a category or duration change without rating is saved without a toast', async () => {
        applyMeetingReviewAction.mockResolvedValue({ review: {}, undo: jest.fn() })
        await applyMeetingReviewDecision({
            uid: 'me',
            task,
            decision: { type: 'action', action: { type: 'category', category: 'status' }, scope: 'series' },
        })
        expect(applyMeetingReviewAction).toHaveBeenCalledWith(
            expect.objectContaining({ action: { type: 'category', category: 'status' }, scope: 'series' })
        )
        expect(getMeetingReviewState().toast).toBe(null)
    })

    it('a failed save is reported in the toast, because the row and its popup are gone by then', async () => {
        applyMeetingReviewAction.mockRejectedValue(new Error('offline'))
        await applyMeetingReviewDecision({
            uid: 'me',
            task,
            decision: { type: 'action', action: { type: 'rate', usefulness: 'partly' } },
        })
        expect(getMeetingReviewState().toast.text).toBe('Meeting review save failed')
        expect(getMeetingReviewState().toast.undo).toBeUndefined()
    })

    it('a failed skip is only logged', async () => {
        setMeetingReviewState({ toast: null })
        applyMeetingReviewAction.mockRejectedValue(new Error('offline'))
        await applyMeetingReviewDecision({ uid: 'me', task, decision: { type: 'skip' } })
        expect(getMeetingReviewState().toast).toBe(null)
        expect(consoleErrorSpy).toHaveBeenCalled()
    })
})
