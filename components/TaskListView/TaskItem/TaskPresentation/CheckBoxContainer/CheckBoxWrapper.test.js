import React from 'react'
import renderer, { act } from 'react-test-renderer'

let mockReduxState = { smallScreenNavigation: false }
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: selector => selector(mockReduxState),
}))
jest.mock('react-tiny-popover', () => {
    const React = require('react')
    return ({ children, content, isOpen }) =>
        React.createElement(React.Fragment, null, children, isOpen ? content : null)
})
jest.mock('uuid/v4', () => () => 'checkbox-1')
jest.mock('../../../../../redux/store', () => ({
    getState: () => ({ loggedUser: { uid: 'logged-user' }, openModals: {}, isQuillTagEditorOpen: false }),
}))
jest.mock('../../../../../utils/BackendBridge', () => ({ getTaskData: jest.fn() }))
jest.mock('../../../../../redux/actions', () => ({ setAssignee: jest.fn() }))
jest.mock('../../../Utils/TasksHelper', () => ({
    __esModule: true,
    default: { getTaskOwner: jest.fn() },
    DONE_STEP: 'done',
    OPEN_STEP: 'open',
    TASK_ASSIGNEE_ASSISTANT_TYPE: 'assistant',
}))
jest.mock('../../../../../utils/HelperFunctions', () => ({
    getWorkflowStepsIdsSorted: require('../../../../../utils/workflowOrder').getWorkflowStepsIdsSorted,
    popoverToSafePosition: jest.fn(),
}))
jest.mock('../../../../Feeds/CommentsTextInput/textInputHelper', () => ({
    RECORD_SCREEN_MODAL_ID: 'record-screen',
    RECORD_VIDEO_MODAL_ID: 'record-video',
}))
jest.mock('../../../../ModalsManager/modalsManager', () => ({ MENTION_MODAL_ID: 'mention' }))
jest.mock('../../../../Workstreams/WorkstreamHelper', () => ({ WORKSTREAM_ID_PREFIX: 'ws_' }))
jest.mock('../../../../ContactsView/Utils/ContactsHelper', () => ({ getUserWorkflow: jest.fn() }))
jest.mock('../../../../Premium/PremiumHelper', () => ({ checkIsLimitedByXp: () => false }))
jest.mock('./TaskFlowModal', () => 'TaskFlowModal')
jest.mock('./CheckBoxContainer', () => 'CheckBoxContainer')
jest.mock('../../../../../utils/backends/Tasks/tasksFirestore', () => ({
    moveTasksFromDone: jest.fn(),
    moveTasksFromOpen: jest.fn().mockResolvedValue(undefined),
    setTaskStatus: jest.fn(),
}))
jest.mock('../../../../../utils/backends/EmailLine/emailLineBackend', () => ({
    performEmailLineAction: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('../../../../UIComponents/FloatModals/RecurringTaskDateBasisModal/RecurringTaskDateBasisModal', () => ({
    __esModule: true,
    default: () => null,
    shouldShowRecurringTaskDateBasisModal: () => false,
}))
jest.mock('./EmailTaskCompletionModal', () => 'EmailTaskCompletionModal')
jest.mock('../../../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('../../../../../utils/meetingReview/offerMeetingReview', () => ({
    offerMeetingReviewAfterCompletion: jest.fn(),
}))
jest.mock('../../../../MeetingReview/MeetingReviewCompletionPopup', () => ({
    __esModule: true,
    default: 'MeetingReviewCompletionPopup',
}))
jest.mock('../../../../../utils/meetingReview/meetingReviewActions', () => ({
    applyMeetingReviewAction: jest.fn(),
}))

import { moveTasksFromOpen, setTaskStatus } from '../../../../../utils/backends/Tasks/tasksFirestore'
import { COMPLETION_HOLD_MS, RETAINED_HOLD_MS } from '../taskCompletionMotion'
import { performEmailLineAction } from '../../../../../utils/backends/EmailLine/emailLineBackend'
import { getUserWorkflow } from '../../../../ContactsView/Utils/ContactsHelper'
import CheckBoxWrapper from './CheckBoxWrapper'
import { offerMeetingReviewAfterCompletion } from '../../../../../utils/meetingReview/offerMeetingReview'
import { applyMeetingReviewAction } from '../../../../../utils/meetingReview/meetingReviewActions'
import {
    getMeetingReviewState,
    resetMeetingReviewStoreForTests,
    setMeetingReviewState,
} from '../../../../../utils/meetingReview/meetingReviewStore'

const baseTask = {
    id: 'task-1',
    userId: 'user-1',
    userIds: ['user-1'],
    isSubtask: false,
    done: false,
    estimations: { open: 15 },
    genericData: true,
    isPrivate: false,
    calendarData: null,
    gmailData: null,
}

const renderWrapper = (task, extraProps) =>
    renderer.create(
        <CheckBoxWrapper
            task={task}
            projectId={'project-1'}
            accessGranted={true}
            loggedUserCanUpdateObject={true}
            {...extraProps}
        />
    )

describe('CheckBoxWrapper task completion', () => {
    let consoleErrorSpy

    beforeEach(() => {
        jest.useFakeTimers()
        moveTasksFromOpen.mockClear()
        setTaskStatus.mockClear()
        setTaskStatus.mockResolvedValue(undefined)
        performEmailLineAction.mockClear()
        performEmailLineAction.mockResolvedValue(undefined)
        getUserWorkflow.mockReset()
        global.alert = jest.fn()
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        consoleErrorSpy.mockRestore()
        jest.useRealTimers()
    })

    test('AT-3137: completing a calendar task offers the meeting rating only after the completion is written', async () => {
        offerMeetingReviewAfterCompletion.mockClear()
        const calendarTask = { ...baseTask, genericData: false, calendarData: { startMs: 1, endMs: 2 } }
        const tree = renderWrapper(calendarTask)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
        expect(offerMeetingReviewAfterCompletion).not.toHaveBeenCalled()

        await act(async () => {
            jest.runAllTimers()
            await Promise.resolve()
        })
        expect(moveTasksFromOpen).toHaveBeenCalledWith(
            'project-1',
            calendarTask,
            'done',
            null,
            null,
            { open: 15 },
            'checkbox-1',
            undefined
        )
        expect(offerMeetingReviewAfterCompletion).toHaveBeenCalledWith(calendarTask, 'project-1')
    })

    test('AT-3137: a failed completion never offers the rating', async () => {
        offerMeetingReviewAfterCompletion.mockClear()
        moveTasksFromOpen.mockRejectedValueOnce(new Error('offline'))
        const calendarTask = { ...baseTask, genericData: false, calendarData: { startMs: 1, endMs: 2 } }
        const tree = renderWrapper(calendarTask)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
        await act(async () => {
            jest.runAllTimers()
            await Promise.resolve()
            await Promise.resolve()
        })
        expect(offerMeetingReviewAfterCompletion).not.toHaveBeenCalled()
    })

    test('regular tasks keep their direct completion behavior', async () => {
        const tree = renderWrapper(baseTask)

        act(() => {
            tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false)
            tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false)
        })
        expect(tree.root.findAllByType('EmailTaskCompletionModal')).toHaveLength(0)

        await act(async () => {
            jest.runAllTimers()
            await Promise.resolve()
        })
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
    })

    test.each([
        ['assistant without persisted assistant metadata', 'assistant-1'],
        ['human', 'user-2'],
    ])('opens the acceptance flow for an unresolved %s suggestion', (_description, suggestedBy) => {
        const task = { ...baseTask, suggestedBy }
        let tree
        act(() => {
            tree = renderWrapper(task)
        })

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

        expect(tree.root.findByType('TaskFlowModal').props).toEqual(
            expect.objectContaining({ task, isSuggested: true })
        )
        expect(tree.root.findByType('CheckBoxContainer').props.checked).toBe(true)
        expect(moveTasksFromOpen).not.toHaveBeenCalled()
    })

    test.each([
        ['subtask', { isSubtask: true }],
        ['private task', { genericData: false, isPrivate: true }],
        ['calendar task', { genericData: false, calendarData: { eventId: 'event-1' } }],
        ['direct task', { genericData: false, executionMode: 'direct' }],
        ['workflow task', { genericData: false, workflowTask: true, userIds: ['user-1', 'reviewer-1'] }],
    ])('protects an unresolved human suggestion for a specialized %s', (_description, taskData) => {
        const task = { ...baseTask, ...taskData, suggestedBy: 'user-2' }
        const tree = renderWrapper(task)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

        expect(tree.root.findByType('TaskFlowModal').props.isSuggested).toBe(true)
        expect(moveTasksFromOpen).not.toHaveBeenCalled()
    })

    test('accepting a suggestion leaves it open and the next checkbox press completes it', async () => {
        const suggestedTask = { ...baseTask, suggestedBy: 'user-2' }
        const tree = renderWrapper(suggestedTask)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
        act(() => tree.root.findByType('TaskFlowModal').props.setVisiblePopover(false))
        expect(moveTasksFromOpen).not.toHaveBeenCalled()

        const acceptedTask = { ...suggestedTask, suggestedBy: null }
        act(() => {
            tree.update(
                <CheckBoxWrapper
                    task={acceptedTask}
                    projectId={'project-1'}
                    accessGranted={true}
                    loggedUserCanUpdateObject={true}
                />
            )
        })
        expect(tree.root.findByType('CheckBoxContainer').props.checked).toBe(false)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
        await act(async () => {
            jest.runAllTimers()
            await Promise.resolve()
        })

        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
    })

    test.each([
        ['absent', undefined],
        ['null', null],
    ])('completes directly when workflow data is %s', async (_description, workflow) => {
        getUserWorkflow.mockReturnValue(workflow)
        const task = { ...baseTask, genericData: false }
        const tree = renderWrapper(task)

        expect(() => {
            act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
        }).not.toThrow()

        await act(async () => {
            jest.runAllTimers()
            await Promise.resolve()
        })
        expect(moveTasksFromOpen).toHaveBeenCalledWith(
            'project-1',
            task,
            'done',
            null,
            null,
            task.estimations,
            'checkbox-1',
            undefined
        )
    })

    test('uses the first explicitly ordered step when workflow order is incomplete', async () => {
        getUserWorkflow.mockReturnValue({
            'legacy-step': null,
            'ordered-step': { sortIndex: 0 },
            'unordered-step': {},
        })
        const task = { ...baseTask, genericData: false }
        const tree = renderWrapper(task)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

        await act(async () => {
            jest.runAllTimers()
            await Promise.resolve()
        })
        expect(moveTasksFromOpen.mock.calls[0][2]).toBe('ordered-step')
    })

    test('bypasses an available workflow when the task is direct', async () => {
        getUserWorkflow.mockReturnValue({ 'workflow-step': { sortIndex: 0 } })
        const task = { ...baseTask, genericData: false, executionMode: 'direct' }
        const tree = renderWrapper(task)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

        await act(async () => {
            jest.runAllTimers()
            await Promise.resolve()
        })
        expect(moveTasksFromOpen.mock.calls[0][2]).toBe('done')
    })

    test('opens the workflow actions immediately when a workflow task checkbox is pressed', () => {
        const task = {
            ...baseTask,
            genericData: false,
            workflowTask: true,
            userIds: ['user-1', 'reviewer-1'],
            stepHistory: ['open', 'step-1'],
        }
        let tree
        act(() => {
            tree = renderWrapper(task)
        })

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

        expect(tree.root.findByType('TaskFlowModal').props.task).toBe(task)
        expect(tree.root.findByType('CheckBoxContainer').props.checked).toBe(true)
        expect(moveTasksFromOpen).not.toHaveBeenCalled()
    })

    test('clears optimistic state when the mounted row advances between steps assigned to the same user', () => {
        const taskAtFirstStep = {
            ...baseTask,
            genericData: false,
            userIds: ['user-1', 'user-1'],
            currentReviewerId: 'user-1',
            stepHistory: ['open', 'step-1'],
        }
        let tree
        act(() => {
            tree = renderWrapper(taskAtFirstStep)
        })

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(true))
        expect(tree.root.findByType('CheckBoxContainer').props.checked).toBe(true)

        const taskAtSecondStep = {
            ...taskAtFirstStep,
            userIds: ['user-1', 'user-1', 'user-1'],
            stepHistory: ['open', 'step-1', 'step-2'],
        }
        act(() => {
            tree.update(
                <CheckBoxWrapper
                    task={taskAtSecondStep}
                    projectId={'project-1'}
                    accessGranted={true}
                    loggedUserCanUpdateObject={true}
                />
            )
        })

        expect(tree.root.findByType('CheckBoxContainer').props.checked).toBe(false)
    })

    test('keeps optimistic state during unrelated rerenders at the same workflow step', () => {
        const task = {
            ...baseTask,
            genericData: false,
            userIds: ['user-1', 'user-1'],
            currentReviewerId: 'user-1',
            stepHistory: ['open', 'step-1'],
        }
        let tree
        act(() => {
            tree = renderWrapper(task)
        })

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(true))
        act(() => {
            tree.update(
                <CheckBoxWrapper
                    task={{ ...task, name: 'Updated while transition is pending' }}
                    projectId={'project-1'}
                    accessGranted={true}
                    loggedUserCanUpdateObject={true}
                />
            )
        })

        expect(tree.root.findByType('CheckBoxContainer').props.checked).toBe(true)
    })

    test('email-linked tasks open the choice popup before completion', async () => {
        const task = {
            ...baseTask,
            gmailData: { connectionId: 'email_google_12345678', messageId: 'message-1' },
        }
        const tree = renderWrapper(task)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(true))

        expect(moveTasksFromOpen).not.toHaveBeenCalled()
        const modal = tree.root.findByType('EmailTaskCompletionModal')
        await act(async () => {
            modal.props.onComplete(false)
            await Promise.resolve()
            jest.runAllTimers()
            await Promise.resolve()
        })

        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
    })

    test('email-linked suggestions require acceptance before showing the archive choice', async () => {
        const suggestedTask = {
            ...baseTask,
            suggestedBy: 'user-2',
            gmailData: { connectionId: 'email_google_12345678', messageId: 'message-1' },
        }
        const tree = renderWrapper(suggestedTask)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

        expect(tree.root.findByType('TaskFlowModal').props.isSuggested).toBe(true)
        expect(tree.root.findAllByType('EmailTaskCompletionModal')).toHaveLength(0)
        expect(moveTasksFromOpen).not.toHaveBeenCalled()

        act(() => tree.root.findByType('TaskFlowModal').props.setVisiblePopover(false))
        const acceptedTask = { ...suggestedTask, suggestedBy: null }
        act(() => {
            tree.update(
                <CheckBoxWrapper
                    task={acceptedTask}
                    projectId={'project-1'}
                    accessGranted={true}
                    loggedUserCanUpdateObject={true}
                />
            )
        })
        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

        const emailCompletionModal = tree.root.findByType('EmailTaskCompletionModal')
        await act(async () => {
            emailCompletionModal.props.onComplete(false)
            await Promise.resolve()
            jest.runAllTimers()
            await Promise.resolve()
        })
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
    })

    test('closes the popup and starts task completion before background archiving finishes', async () => {
        let finishArchive
        performEmailLineAction.mockImplementation(
            () =>
                new Promise(resolve => {
                    finishArchive = resolve
                })
        )
        const task = {
            ...baseTask,
            gmailData: { connectionId: 'email_google_12345678', messageId: 'message-1' },
        }
        const tree = renderWrapper(task)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
        const modal = tree.root.findByType('EmailTaskCompletionModal')
        act(() => modal.props.onComplete(true))

        expect(tree.root.findAllByType('EmailTaskCompletionModal')).toHaveLength(0)
        expect(performEmailLineAction).toHaveBeenCalledWith('email_google_12345678', {
            action: 'archive',
            messageIds: ['message-1'],
        })

        await act(async () => {
            jest.runAllTimers()
            await Promise.resolve()
        })
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)

        await act(async () => {
            finishArchive()
            await Promise.resolve()
        })
    })

    test('keeps the task completed and reports a background archive failure', async () => {
        const archiveError = Object.assign(new Error('authentication expired'), {
            code: 'functions/permission-denied',
        })
        performEmailLineAction.mockRejectedValue(archiveError)
        const task = {
            ...baseTask,
            gmailData: { connectionId: 'email_google_12345678', messageId: 'message-2' },
        }
        const tree = renderWrapper(task)

        act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
        await act(async () => {
            tree.root.findByType('EmailTaskCompletionModal').props.onComplete(true)
            await Promise.resolve()
            jest.runAllTimers()
            await Promise.resolve()
        })

        expect(tree.root.findAllByType('EmailTaskCompletionModal')).toHaveLength(0)
        expect(tree.root.findByType('CheckBoxContainer').props.checked).toBe(true)
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
        expect(global.alert).toHaveBeenCalledWith("Email couldn't be archived: authentication expired")
        expect(consoleErrorSpy).toHaveBeenCalledWith(
            '[email task completion] Could not archive linked email in background',
            archiveError
        )
    })

    /**
     * AT-2404. The row owns the animation; the checkbox only starts it and is TOLD how long to wait
     * before writing. That handshake is the whole contract between the two, and getting it wrong is
     * invisible in the UI — the task still completes, it just completes over the wrong animation,
     * or writes while the row is still visibly mid-collapse.
     */
    describe('completion motion handshake', () => {
        test('starts the row animation and holds the write for exactly the returned duration', async () => {
            const beginCompletionMotion = jest.fn(() => 120)
            const tree = renderWrapper(baseTask, { beginCompletionMotion })

            act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

            expect(beginCompletionMotion).toHaveBeenCalledWith({ isCompletion: true })

            await act(async () => {
                jest.advanceTimersByTime(119)
                await Promise.resolve()
            })
            // Writing early would let the snapshot pull the row out from under its own animation.
            expect(moveTasksFromOpen).not.toHaveBeenCalled()

            await act(async () => {
                jest.advanceTimersByTime(1)
                await Promise.resolve()
            })
            expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
        })

        test('does not cross out a workflow task that is only advancing to its next step', async () => {
            getUserWorkflow.mockReturnValue({ 'ordered-step': { sortIndex: 0 } })
            const beginCompletionMotion = jest.fn(() => 1)
            const tree = renderWrapper({ ...baseTask, genericData: false }, { beginCompletionMotion })

            act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))

            // The row still animates out — it is leaving this list — but the task is NOT done, so
            // it must not be swept to 100% or tinted with the success colour.
            expect(beginCompletionMotion).toHaveBeenCalledWith({ isCompletion: false })

            await act(async () => {
                jest.runAllTimers()
                await Promise.resolve()
            })
            expect(moveTasksFromOpen.mock.calls[0][2]).toBe('ordered-step')
        })

        test('crosses out a subtask being completed', async () => {
            const beginCompletionMotion = jest.fn(() => 1)
            renderWrapper({ ...baseTask, isSubtask: true }, { beginCompletionMotion })
                .root.findByType('CheckBoxContainer')
                .props.onCheckboxPress(false)

            expect(beginCompletionMotion).toHaveBeenCalledWith({ isCompletion: true })
        })

        test('restores the row when the write fails', async () => {
            const failure = new Error('offline')
            moveTasksFromOpen.mockRejectedValueOnce(failure)
            const cancelCompletionMotion = jest.fn()
            const tree = renderWrapper(baseTask, { beginCompletionMotion: () => 1, cancelCompletionMotion })

            act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
            await act(async () => {
                jest.runAllTimers()
                await Promise.resolve()
                await Promise.resolve()
            })

            // Otherwise the failed completion leaves an invisible, zero-height row in the list.
            expect(cancelCompletionMotion).toHaveBeenCalled()
            expect(tree.root.findByType('CheckBoxContainer').props.checked).toBe(false)
        })

        test('holds a subtask for less time than a collapsing row, even with no row handler', async () => {
            // The buffer on a collapsing row exists purely to keep the write behind the collapse.
            // A subtask never collapses, so making the user wait for it would be dead time.
            const tree = renderWrapper({ ...baseTask, isSubtask: true })

            act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
            await act(async () => {
                jest.advanceTimersByTime(RETAINED_HOLD_MS)
                await Promise.resolve()
            })

            expect(setTaskStatus).toHaveBeenCalledTimes(1)
            expect(RETAINED_HOLD_MS).toBeLessThan(COMPLETION_HOLD_MS)
        })

        test.each([
            ['an ordinary row', {}],
            // Four render branches in this component differ only in which popover wraps the
            // checkbox. Repeating twenty props four times is how a new one lands on three of them
            // and silently does nothing on the fourth, so they share one spread — pinned here on
            // the branch furthest from the default.
            [
                'a row showing the email completion modal',
                { gmailData: { connectionId: 'email_google_12345678', messageId: 'message-1' } },
            ],
        ])('forwards the checkbox celebration through %s', (_description, taskOverrides) => {
            const completionCelebration = { punch: 'punch', burst: 'burst', opacity: 'opacity', animated: true }
            const tree = renderWrapper({ ...baseTask, ...taskOverrides }, { completionCelebration })

            if (taskOverrides.gmailData) {
                act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
                expect(tree.root.findAllByType('EmailTaskCompletionModal')).toHaveLength(1)
            }

            expect(tree.root.findByType('CheckBoxContainer').props.completionCelebration).toBe(completionCelebration)
        })

        test('completes normally when no row handler is supplied', async () => {
            // CheckBoxWrapper must stay usable on its own — the animation is the row's contribution,
            // not a prerequisite for completing a task.
            const tree = renderWrapper(baseTask)

            act(() => tree.root.findByType('CheckBoxContainer').props.onCheckboxPress(false))
            await act(async () => {
                jest.runAllTimers()
                await Promise.resolve()
            })

            expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
        })
    })
})

describe('AT-3216: a calendar task is Done only after an answer in the meeting popup was saved', () => {
    const START = Date.UTC(2026, 11, 3, 9, 30)
    const meetingTask = {
        ...baseTask,
        id: 'meeting-1',
        userId: 'logged-user',
        userIds: ['logged-user'],
        genericData: false,
        calendarData: { eventId: 'event-1', startMs: START, endMs: START + 30 * 60 * 1000 },
    }
    let consoleErrorSpy

    const flushCompletion = async () => {
        for (let i = 0; i < 4; i++) {
            await act(async () => {
                jest.runAllTimers()
                await Promise.resolve()
                await Promise.resolve()
            })
        }
    }
    const render = (task, extraProps) => {
        let tree
        act(() => {
            tree = renderWrapper(task, extraProps)
        })
        return tree
    }
    const container = tree => tree.root.findByType('CheckBoxContainer')
    const popups = tree => tree.root.findAllByType('MeetingReviewCompletionPopup')
    const outsideClick = tree => tree.root.find(node => node.props && node.props.onClickOutside && node.props.isOpen)
    const answer = async (tree, action) => {
        let outcome
        await act(async () => {
            outcome = popups(tree)[0]
                .props.onAnswer(action, { scope: null, duration: null })
                .then(
                    value => ({ value }),
                    error => ({ error })
                )
            await Promise.resolve()
        })
        await flushCompletion()
        return outcome
    }

    beforeEach(() => {
        jest.useFakeTimers()
        mockReduxState = { smallScreenNavigation: false, loggedUser: { uid: 'logged-user' } }
        resetMeetingReviewStoreForTests()
        moveTasksFromOpen.mockReset()
        moveTasksFromOpen.mockResolvedValue(undefined)
        offerMeetingReviewAfterCompletion.mockClear()
        applyMeetingReviewAction.mockReset()
        applyMeetingReviewAction.mockImplementation(async ({ action }) => ({
            review:
                action.type === 'rate'
                    ? { reviewStatus: 'rated', usefulness: action.usefulness }
                    : { reviewStatus: action.type },
            undo: jest.fn().mockResolvedValue(undefined),
        }))
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        consoleErrorSpy.mockRestore()
        jest.useRealTimers()
        mockReduxState = { smallScreenNavigation: false }
        act(() => resetMeetingReviewStoreForTests())
    })

    test('shows the popup dot on a ratable calendar task and nowhere else', () => {
        const regular = render(baseTask)
        const othersMeeting = render({ ...meetingTask, userId: 'colleague', userIds: ['colleague'] })
        const allDay = render({ ...meetingTask, calendarData: { ...meetingTask.calendarData, isAllDay: true } })
        const meeting = render(meetingTask)

        expect(container(regular).props.showMeetingReviewIndicator).toBe(false)
        expect(container(othersMeeting).props.showMeetingReviewIndicator).toBe(false)
        expect(container(allDay).props.showMeetingReviewIndicator).toBe(false)
        expect(container(meeting).props.showMeetingReviewIndicator).toBe(true)
    })

    test('ticking (click, keyboard, swipe, long press) opens the popup before anything is written', () => {
        const tree = render(meetingTask)

        act(() => container(tree).props.onCheckboxPress(true))

        expect(popups(tree)).toHaveLength(1)
        expect(popups(tree)[0].props).toEqual(
            expect.objectContaining({ task: meetingTask, projectId: 'project-1', uid: 'logged-user' })
        )
        expect(container(tree).props.checked).toBe(true)
        expect(moveTasksFromOpen).not.toHaveBeenCalled()
        expect(applyMeetingReviewAction).not.toHaveBeenCalled()
    })

    test.each([
        ['worthwhile', { type: 'rate', usefulness: 'worthwhile' }, 'Meeting rated toast'],
        ['partly', { type: 'rate', usefulness: 'partly' }, 'Meeting rated toast'],
        ['not helpful', { type: 'rate', usefulness: 'not_helpful' }, 'Meeting rated toast'],
        ["didn't happen", { type: 'did_not_happen' }, 'Meeting did not happen toast'],
    ])('the answer "%s" is saved first, then the task completes on the unchanged path', async (_l, action, toast) => {
        const tree = render(meetingTask)
        act(() => container(tree).props.onCheckboxPress(true))

        const outcome = await answer(tree, action)

        expect(outcome.error).toBeUndefined()
        expect(applyMeetingReviewAction).toHaveBeenCalledTimes(1)
        expect(applyMeetingReviewAction.mock.calls[0][0]).toEqual(
            expect.objectContaining({
                uid: 'logged-user',
                task: { ...meetingTask, projectId: 'project-1' },
                action,
            })
        )
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
        expect(moveTasksFromOpen).toHaveBeenCalledWith(
            'project-1',
            meetingTask,
            'done',
            null,
            null,
            { open: 15 },
            'checkbox-1',
            undefined
        )
        expect(applyMeetingReviewAction.mock.invocationCallOrder[0]).toBeLessThan(
            moveTasksFromOpen.mock.invocationCallOrder[0]
        )
        expect(popups(tree)).toHaveLength(0)
        expect(getMeetingReviewState().toast.text).toBe(toast)
        expect(typeof getMeetingReviewState().toast.undo).toBe('function')
        expect(offerMeetingReviewAfterCompletion).not.toHaveBeenCalled()
    })

    test('a failed save keeps the task open and the popup up; a retry then completes it', async () => {
        applyMeetingReviewAction.mockRejectedValueOnce(new Error('permission-denied'))
        const tree = render(meetingTask)
        act(() => container(tree).props.onCheckboxPress(true))

        const failed = await answer(tree, { type: 'rate', usefulness: 'partly' })

        expect(failed.error.meetingAnswerStage).toBe('save')
        expect(moveTasksFromOpen).not.toHaveBeenCalled()
        expect(popups(tree)).toHaveLength(1)

        const retried = await answer(tree, { type: 'rate', usefulness: 'partly' })
        expect(retried.error).toBeUndefined()
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
    })

    test('a failed completion takes the saved answer back, puts the row back and says so', async () => {
        const undo = jest.fn().mockResolvedValue(undefined)
        applyMeetingReviewAction.mockResolvedValueOnce({ review: { reviewStatus: 'did_not_happen' }, undo })
        moveTasksFromOpen.mockRejectedValueOnce(new Error('offline'))
        const cancelCompletionMotion = jest.fn()
        const tree = render(meetingTask, { cancelCompletionMotion })
        act(() => container(tree).props.onCheckboxPress(true))

        const outcome = await answer(tree, { type: 'did_not_happen' })

        expect(outcome.error.meetingAnswerStage).toBe('complete')
        expect(undo).toHaveBeenCalledTimes(1)
        expect(cancelCompletionMotion).toHaveBeenCalled()
        expect(getMeetingReviewState().toast).toEqual(
            expect.objectContaining({ text: 'Meeting answer saved complete failed' })
        )
        expect(getMeetingReviewState().toast.undo).toBeUndefined()
    })

    test.each([
        ['× / Esc / Later', tree => popups(tree)[0].props.onClose()],
        ['a click outside', tree => outsideClick(tree).props.onClickOutside()],
        [
            'Escape, backdrop and outside click together',
            tree => {
                const popover = outsideClick(tree)
                popups(tree)[0].props.onClose()
                popover.props.onClickOutside()
            },
        ],
    ])('%s leaves the task open and records nothing', async (_label, close) => {
        const tree = render(meetingTask)
        act(() => container(tree).props.onCheckboxPress(true))

        act(() => close(tree))
        await flushCompletion()

        expect(popups(tree)).toHaveLength(0)
        expect(container(tree).props.checked).toBe(false)
        expect(moveTasksFromOpen).not.toHaveBeenCalled()
        expect(applyMeetingReviewAction).not.toHaveBeenCalled()

        // Ticking again asks again.
        act(() => container(tree).props.onCheckboxPress(false))
        expect(popups(tree)).toHaveLength(1)
    })

    test('a click outside while the answer is being saved does not close the popup', async () => {
        let resolveSave
        applyMeetingReviewAction.mockImplementationOnce(() => new Promise(resolve => (resolveSave = resolve)))
        const tree = render(meetingTask)
        act(() => container(tree).props.onCheckboxPress(true))
        const popover = outsideClick(tree)
        // The popup reports that it is saving (MeetingReviewCompletionPopup does this itself).
        act(() => popups(tree)[0].props.onSavingChange(true))
        let pending
        act(() => {
            pending = popups(tree)[0].props.onAnswer({ type: 'rate', usefulness: 'worthwhile' }, {})
        })
        act(() => popover.props.onClickOutside())
        expect(popups(tree)).toHaveLength(1)

        act(() => popups(tree)[0].props.onSavingChange(false))
        await act(async () => {
            resolveSave({ review: { reviewStatus: 'rated', usefulness: 'worthwhile' }, undo: jest.fn() })
            await Promise.resolve()
        })
        await flushCompletion()
        await act(async () => {
            await pending
        })
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
    })

    test.each([
        ['rated', { reviewStatus: 'rated', usefulness: 'worthwhile' }],
        ["didn't happen", { reviewStatus: 'did_not_happen' }],
        ['not attended (older explicit answer)', { attendance: 'not_attended' }],
    ])('an appointment already answered (%s) completes directly, without dot or popup', async (_l, review) => {
        act(() => setMeetingReviewState({ reviews: { 'meeting-1': review } }))
        const tree = render(meetingTask)

        expect(container(tree).props.showMeetingReviewIndicator).toBe(false)
        act(() => container(tree).props.onCheckboxPress(false))
        expect(popups(tree)).toHaveLength(0)

        await flushCompletion()
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
        expect(applyMeetingReviewAction).not.toHaveBeenCalled()
    })

    test('a former "skipped" (Later before AT-3216) is no answer: the popup opens', () => {
        act(() => setMeetingReviewState({ reviews: { 'meeting-1': { reviewStatus: 'skipped' } } }))
        const tree = render(meetingTask)

        expect(container(tree).props.showMeetingReviewIndicator).toBe(true)
        act(() => container(tree).props.onCheckboxPress(false))
        expect(popups(tree)).toHaveLength(1)
        expect(moveTasksFromOpen).not.toHaveBeenCalled()
    })

    test('ordinary tasks are untouched: no popup, direct completion, no meeting writes', async () => {
        const tree = render(baseTask)
        expect(container(tree).props.showMeetingReviewIndicator).toBe(false)
        act(() => container(tree).props.onCheckboxPress(false))
        expect(popups(tree)).toHaveLength(0)
        await flushCompletion()
        expect(moveTasksFromOpen).toHaveBeenCalledTimes(1)
        expect(applyMeetingReviewAction).not.toHaveBeenCalled()
    })
})
