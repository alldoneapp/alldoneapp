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

const render = ({ onAnswer = jest.fn().mockResolvedValue({}) } = {}) => {
    const onClose = jest.fn()
    const onSavingChange = jest.fn()
    let tree
    act(() => {
        tree = renderer.create(
            <MeetingReviewCompletionPopup
                task={task}
                projectId={'p1'}
                uid={'me'}
                onAnswer={onAnswer}
                onClose={onClose}
                onSavingChange={onSavingChange}
            />
        )
    })
    return { tree, onAnswer, onClose, onSavingChange, sheet: () => tree.root.findByType('MeetingReviewSheet') }
}

describe('AT-3216 MeetingReviewCompletionPopup', () => {
    let consoleErrorSpy
    beforeEach(() => {
        resetMeetingReviewStoreForTests()
        applyMeetingReviewActionNow.mockReset()
        openMeetingTimeStatistics.mockClear()
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => consoleErrorSpy.mockRestore())

    it('renders the sheet in the standard popover presentation, asking for a required answer', () => {
        const { sheet } = render()
        expect(sheet().props).toEqual(
            expect.objectContaining({
                presentation: 'popover',
                isEdit: false,
                queueRemaining: 0,
                requireAnswer: true,
                task: { ...task, projectId: 'p1' },
            })
        )
    })

    it.each([
        [{ type: 'rate', usefulness: 'worthwhile' }],
        [{ type: 'rate', usefulness: 'partly' }],
        [{ type: 'rate', usefulness: 'not_helpful' }],
        [{ type: 'did_not_happen' }],
    ])('hands the answer %j to onAnswer (which saves, then completes)', async action => {
        const { sheet, onAnswer, onClose, onSavingChange } = render()
        const duration = { actualStartMs: START, actualEndMs: START + 20 * 60000 }
        await act(async () => {
            await sheet().props.onAction(action, { scope: null, duration })
        })
        expect(onAnswer).toHaveBeenCalledWith(action, { scope: null, duration })
        expect(onClose).not.toHaveBeenCalled()
        expect(applyMeetingReviewActionNow).not.toHaveBeenCalled()
        expect(onSavingChange.mock.calls).toEqual([[true], [false]])
    })

    it('a failed save shows the error inline, keeps the popup and allows a retry', async () => {
        const saveError = Object.assign(new Error('offline'), { meetingAnswerStage: 'save' })
        const onAnswer = jest.fn().mockRejectedValueOnce(saveError).mockResolvedValueOnce({})
        const { tree, sheet, onClose } = render({ onAnswer })
        await act(async () => {
            await sheet().props.onAction({ type: 'rate', usefulness: 'partly' }, {})
        })
        expect(tree.root.findByProps({ testID: 'meeting-review-error' }).props.children).toBe(
            'Meeting review save failed'
        )
        expect(sheet().props.saving).toBe(false)
        expect(onClose).not.toHaveBeenCalled()

        await act(async () => {
            await sheet().props.onAction({ type: 'rate', usefulness: 'partly' }, {})
        })
        expect(onAnswer).toHaveBeenCalledTimes(2)
        expect(tree.root.findAllByProps({ testID: 'meeting-review-error' })).toHaveLength(0)
    })

    it('"Later" (also × and Esc) and the statistics link only close: no answer, no completion', () => {
        const { sheet, onAnswer, onClose } = render()
        act(() => sheet().props.onLater())
        expect(onClose).toHaveBeenCalledTimes(1)
        act(() => sheet().props.onOpenStatistics())
        expect(onClose).toHaveBeenCalledTimes(2)
        expect(openMeetingTimeStatistics).toHaveBeenCalled()
        expect(onAnswer).not.toHaveBeenCalled()
        expect(applyMeetingReviewActionNow).not.toHaveBeenCalled()
    })

    it('"Later" with a picked category keeps it (saved, closed) but does not complete', async () => {
        applyMeetingReviewActionNow.mockResolvedValue({})
        const { sheet, onAnswer, onClose } = render()
        await act(async () => {
            await sheet().props.onAction({ type: 'category', category: 'status' }, { scope: 'series', close: true })
        })
        expect(applyMeetingReviewActionNow).toHaveBeenCalledWith(
            expect.objectContaining({ action: { type: 'category', category: 'status' }, scope: 'series' })
        )
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(onAnswer).not.toHaveBeenCalled()
    })

    it('"attended after all" is saved at once and keeps the popup open; a failure shows inline', async () => {
        applyMeetingReviewActionNow.mockRejectedValueOnce(new Error('offline'))
        const { tree, sheet, onAnswer, onClose } = render()
        await act(async () => {
            await sheet().props.onAction({ type: 'attended' }, {})
        })
        expect(onAnswer).not.toHaveBeenCalled()
        expect(onClose).not.toHaveBeenCalled()
        expect(applyMeetingReviewActionNow).toHaveBeenCalledWith(
            expect.objectContaining({ uid: 'me', action: { type: 'attended' } })
        )
        expect(tree.root.findByProps({ testID: 'meeting-review-error' })).toBeTruthy()
    })
})
