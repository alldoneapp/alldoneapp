import React from 'react'
import renderer, { act } from 'react-test-renderer'

jest.mock('../../Icon', () => 'Icon')
jest.mock('../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('../../Premium/PremiumHelper', () => ({ checkIsLimitedByXp: () => false }))
jest.mock('../../ContactsView/Utils/ContactsHelper', () => ({ getUserPresentationData: () => ({ photoURL: '' }) }))
jest.mock('../../TaskListView/Utils/TasksHelper', () => ({ DONE_STEP: -2, OPEN_STEP: -1 }))
jest.mock('../../../utils/backends/Tasks/tasksFirestore', () => ({
    moveTasksFromDone: jest.fn().mockResolvedValue(undefined),
    moveTasksFromMiddleOfWorkflow: jest.fn().mockResolvedValue(undefined),
    moveTasksFromOpen: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('../../../utils/meetingReview/meetingReviewCompletionPopup', () => ({
    interceptCalendarTaskCompletion: jest.fn(() => false),
}))

import StatusPickerStepItem from './StatusPickerStepItem'
import { moveTasksFromDone, moveTasksFromOpen } from '../../../utils/backends/Tasks/tasksFirestore'
import { interceptCalendarTaskCompletion } from '../../../utils/meetingReview/meetingReviewCompletionPopup'

/**
 * AT-3216 — "Done" in the status picker of the task detail view is a completion entry point: an own
 * calendar task without an answer opens the meeting dialog instead of being completed directly.
 */
const ordinaryTask = { id: 't1', userIds: ['me'], estimations: { '-1': 15 }, done: false }
const calendarTask = { ...ordinaryTask, id: 'evt-1', calendarData: { startMs: 1, endMs: 2 } }

const pressDone = task => {
    const hidePopover = jest.fn()
    const onPress = jest.fn()
    let tree
    act(() => {
        tree = renderer.create(
            <StatusPickerStepItem
                projectId="p1"
                task={task}
                done
                step={[-2, {}]}
                selected={false}
                hidePopover={hidePopover}
                onPress={onPress}
            />
        )
    })
    act(() => tree.root.findByType(require('react-native').TouchableOpacity).props.onPress())
    return { hidePopover, onPress }
}

describe('AT-3216 StatusPickerStepItem', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        interceptCalendarTaskCompletion.mockImplementation(() => false)
    })

    it('completes an ordinary task directly, as before', () => {
        const { hidePopover, onPress } = pressDone(ordinaryTask)
        expect(interceptCalendarTaskCompletion).toHaveBeenCalledWith(expect.objectContaining({ task: ordinaryTask }))
        expect(moveTasksFromOpen).toHaveBeenCalledWith('p1', ordinaryTask, -2, null, null, ordinaryTask.estimations, '')
        expect(onPress).toHaveBeenCalled()
        expect(hidePopover).toHaveBeenCalled()
    })

    it('opens the meeting dialog for an unanswered calendar task; it completes only from there', async () => {
        let complete
        interceptCalendarTaskCompletion.mockImplementation(params => {
            complete = params.complete
            return true
        })
        const { hidePopover, onPress } = pressDone(calendarTask)
        expect(moveTasksFromOpen).not.toHaveBeenCalled()
        expect(onPress).not.toHaveBeenCalled()
        expect(hidePopover).toHaveBeenCalledTimes(1)

        await complete()
        expect(moveTasksFromOpen).toHaveBeenCalledWith('p1', calendarTask, -2, null, null, calendarTask.estimations, '')
    })

    it('reopening a done task is never intercepted', () => {
        const tree = renderer.create(
            <StatusPickerStepItem
                projectId="p1"
                task={{ ...calendarTask, done: true }}
                open
                step={[-1, {}]}
                selected={false}
                hidePopover={jest.fn()}
                onPress={jest.fn()}
            />
        )
        act(() => tree.root.findByType(require('react-native').TouchableOpacity).props.onPress())
        expect(interceptCalendarTaskCompletion).not.toHaveBeenCalled()
        expect(moveTasksFromDone).toHaveBeenCalledWith('p1', { ...calendarTask, done: true }, -1)
    })
})
