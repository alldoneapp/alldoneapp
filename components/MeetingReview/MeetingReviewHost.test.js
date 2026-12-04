import React from 'react'
import renderer, { act } from 'react-test-renderer'

jest.mock('react-redux', () => ({
    useSelector: selector => selector({ loggedUser: { uid: 'me', isAnonymous: false } }),
}))
jest.mock('../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
}))
jest.mock('./MeetingReviewSheet', () => 'MeetingReviewSheet')
jest.mock(
    '../UIComponents/WorkspaceOverlayLayer',
    () =>
        ({ children }) =>
            children
)
jest.mock('../../hooks/useModalSizing', () => () => ({ isSheet: false, safeAreaInsets: { bottom: 0 } }))
jest.mock('../UIComponents/FloatModals/DateFormatPickerModal', () => ({ getTimeFormat: () => 'HH:mm' }))
jest.mock('../../utils/meetingReview/openMeetingTimeStatistics', () => ({ openMeetingTimeStatistics: jest.fn() }))
jest.mock('../../utils/meetingReview/meetingReviewBackend', () => ({
    getMeetingReviewDocId: id => id,
    watchMeetingReviewsInRange: () => () => {},
    watchMeetingSeriesCategories: () => () => {},
    watchMeetingCategoryRules: () => () => {},
    saveMeetingReview: jest.fn(),
    restoreMeetingReview: jest.fn().mockResolvedValue(undefined),
    saveMeetingSeriesCategory: jest.fn(),
    restoreMeetingSeriesCategory: jest.fn(),
    saveMeetingCategoryRule: jest.fn(),
    deleteMeetingCategoryRule: jest.fn(),
}))

import MeetingReviewHost from './MeetingReviewHost'
import { saveMeetingReview, restoreMeetingReview } from '../../utils/meetingReview/meetingReviewBackend'
import { getMeetingReviewState, resetMeetingReviewStoreForTests } from '../../utils/meetingReview/meetingReviewStore'
import { interceptCalendarTaskCompletion } from '../../utils/meetingReview/meetingReviewCompletionPopup'

const START = Date.UTC(2026, 11, 3, 9, 30)
const meeting = {
    id: 'evt-1',
    name: 'Juno - Daily Standups',
    userId: 'me',
    userIds: ['me'],
    done: false,
    calendarData: { startMs: START, endMs: START + 30 * 60000, attendeeCount: 4 },
}

const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('AT-3216 MeetingReviewHost: the dialog other completion entry points open', () => {
    let consoleErrorSpy
    let tree
    let complete

    const sheets = () => tree.root.findAllByType('MeetingReviewSheet')
    const sheet = () => sheets()[0]
    const errorText = () => tree.root.findAllByProps({ testID: 'meeting-review-error' })[0]?.props.children

    beforeEach(() => {
        resetMeetingReviewStoreForTests()
        saveMeetingReview.mockReset()
        saveMeetingReview.mockResolvedValue(undefined)
        restoreMeetingReview.mockClear()
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
        complete = jest.fn().mockResolvedValue(undefined)
        act(() => {
            tree = renderer.create(<MeetingReviewHost />)
        })
        act(() => {
            expect(interceptCalendarTaskCompletion({ task: meeting, projectId: 'p1', complete, uid: 'me' })).toBe(true)
        })
    })

    afterEach(() => {
        consoleErrorSpy.mockRestore()
        act(() => tree.unmount())
        act(() => resetMeetingReviewStoreForTests())
    })

    it('opens the sheet as a required answer, without completing anything yet', () => {
        expect(sheets()).toHaveLength(1)
        expect(sheet().props).toEqual(expect.objectContaining({ requireAnswer: true, isEdit: false }))
        expect(complete).not.toHaveBeenCalled()
    })

    it.each([
        [{ type: 'rate', usefulness: 'worthwhile' }],
        [{ type: 'rate', usefulness: 'partly' }],
        [{ type: 'rate', usefulness: 'not_helpful' }],
        [{ type: 'did_not_happen' }],
    ])('%j: saves the answer, then completes, then closes', async action => {
        await act(async () => {
            await sheet().props.onAction(action, {})
            await flush()
        })
        expect(saveMeetingReview).toHaveBeenCalledTimes(1)
        expect(saveMeetingReview.mock.calls[0][2]).toMatchObject(
            action.type === 'rate'
                ? { reviewStatus: 'rated', usefulness: action.usefulness }
                : { reviewStatus: 'did_not_happen', usefulness: null }
        )
        expect(complete).toHaveBeenCalledTimes(1)
        expect(saveMeetingReview.mock.invocationCallOrder[0]).toBeLessThan(complete.mock.invocationCallOrder[0])
        expect(sheets()).toHaveLength(0)
        expect(typeof getMeetingReviewState().toast.undo).toBe('function')
    })

    it('"Later" / × / Esc closes: nothing saved, nothing completed', () => {
        act(() => sheet().props.onLater())
        expect(sheets()).toHaveLength(0)
        expect(saveMeetingReview).not.toHaveBeenCalled()
        expect(complete).not.toHaveBeenCalled()
    })

    it('a failed save keeps the sheet open with the error and does not complete; a retry works', async () => {
        saveMeetingReview.mockRejectedValueOnce(new Error('permission-denied'))
        await act(async () => {
            await sheet().props.onAction({ type: 'did_not_happen' }, {})
            await flush()
        })
        expect(complete).not.toHaveBeenCalled()
        expect(sheets()).toHaveLength(1)
        expect(errorText()).toBe('Meeting review save failed')

        await act(async () => {
            await sheet().props.onAction({ type: 'did_not_happen' }, {})
            await flush()
        })
        expect(complete).toHaveBeenCalledTimes(1)
        expect(sheets()).toHaveLength(0)
    })

    it('a failed completion takes the answer back and keeps the sheet open for a retry', async () => {
        complete.mockRejectedValueOnce(new Error('offline'))
        await act(async () => {
            await sheet().props.onAction({ type: 'rate', usefulness: 'partly' }, {})
            await flush()
        })
        expect(restoreMeetingReview).toHaveBeenCalledWith('me', 'evt-1', null)
        expect(getMeetingReviewState().reviews['evt-1']).toBeUndefined()
        expect(sheets()).toHaveLength(1)
        expect(errorText()).toBe('Meeting answer saved complete failed')
    })
})
