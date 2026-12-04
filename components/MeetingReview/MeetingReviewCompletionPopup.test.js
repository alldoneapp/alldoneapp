import React from 'react'
import renderer, { act } from 'react-test-renderer'

jest.mock('../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('./MeetingReviewSheet', () => 'MeetingReviewSheet')
jest.mock('../UIComponents/FloatModals/DateFormatPickerModal', () => ({ getTimeFormat: () => 'HH:mm' }))
jest.mock('../../utils/meetingReview/openMeetingTimeStatistics', () => ({ openMeetingTimeStatistics: jest.fn() }))
jest.mock('../../utils/meetingReview/meetingReviewCompletionPopup', () => ({
    ...jest.requireActual('../../utils/meetingReview/meetingReviewCompletionPopup'),
    applyMeetingReviewActionNow: jest.fn(),
}))

import MeetingReviewCompletionPopup from './MeetingReviewCompletionPopup'
import { applyMeetingReviewActionNow } from '../../utils/meetingReview/meetingReviewCompletionPopup'
import { openMeetingTimeStatistics } from '../../utils/meetingReview/openMeetingTimeStatistics'
import { resetMeetingReviewStoreForTests } from '../../utils/meetingReview/meetingReviewStore'

const START = Date.UTC(2026, 11, 3, 9, 30)
const task = {
    id: 'evt-1',
    name: 'JTL MCP - Daily Standups',
    userId: 'me',
    done: false,
    calendarData: { startMs: START, endMs: START + 30 * 60000 },
}

const render = () => {
    const onDecide = jest.fn()
    let tree
    act(() => {
        tree = renderer.create(
            <MeetingReviewCompletionPopup task={task} projectId={'p1'} uid={'me'} onDecide={onDecide} />
        )
    })
    return { tree, onDecide, sheet: () => tree.root.findByType('MeetingReviewSheet') }
}

describe('AT-3204 MeetingReviewCompletionPopup', () => {
    beforeEach(() => {
        resetMeetingReviewStoreForTests()
        applyMeetingReviewActionNow.mockReset()
        openMeetingTimeStatistics.mockClear()
    })

    it('renders the AT-3137 sheet in the standard popover presentation, as a first prompt', () => {
        const { sheet } = render()
        expect(sheet().props).toEqual(
            expect.objectContaining({
                presentation: 'popover',
                isEdit: false,
                queueRemaining: 0,
                task: { ...task, projectId: 'p1' },
            })
        )
    })

    it('a rating, a category or a duration change is handed back as the completion decision', () => {
        const { sheet, onDecide } = render()
        const duration = { actualStartMs: START, actualEndMs: START + 20 * 60000 }
        act(() => sheet().props.onAction({ type: 'rate', usefulness: 'not_helpful' }, { scope: null, duration }))
        expect(onDecide).toHaveBeenCalledWith({
            type: 'action',
            action: { type: 'rate', usefulness: 'not_helpful' },
            scope: null,
            duration,
        })
        expect(applyMeetingReviewActionNow).not.toHaveBeenCalled()
    })

    it('"Later" completes with a skip; the statistics link completes and opens the statistics', () => {
        const { sheet, onDecide } = render()
        act(() => sheet().props.onLater())
        expect(onDecide).toHaveBeenLastCalledWith({ type: 'skip' })
        act(() => sheet().props.onOpenStatistics())
        expect(onDecide).toHaveBeenLastCalledWith({ type: 'none' })
        expect(openMeetingTimeStatistics).toHaveBeenCalled()
    })

    it('"attended after all" is saved at once and keeps the popup open; a failure shows inline', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {})
        applyMeetingReviewActionNow.mockRejectedValueOnce(new Error('offline'))
        const { tree, sheet, onDecide } = render()
        await act(async () => {
            await sheet().props.onAction({ type: 'attended' }, {})
        })
        expect(onDecide).not.toHaveBeenCalled()
        expect(applyMeetingReviewActionNow).toHaveBeenCalledWith(
            expect.objectContaining({ uid: 'me', action: { type: 'attended' } })
        )
        expect(tree.root.findByProps({ testID: 'meeting-review-error' })).toBeTruthy()
        console.error.mockRestore()
    })
})
