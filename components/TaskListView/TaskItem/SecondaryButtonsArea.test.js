import React from 'react'
import renderer, { act } from 'react-test-renderer'

import SecondaryButtonsArea from './SecondaryButtonsArea'
import ExecutionModeButton from './ExecutionModeButton'
import { colors } from '../../styles/global'
import { updateFocusedTask } from '../../../utils/backends/Tasks/tasksFirestore'
import { prepareTaskFocusChange } from '../../../utils/taskFocusInteraction'

const mockState = {
    smallScreen: false,
    loggedUser: { uid: 'user-1', inFocusTaskId: null },
    taskViewToggleSection: 'Tasks',
    optimisticFocusTaskId: null,
    optimisticFocusActive: false,
    blockShortcuts: false,
}

jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock('react-tiny-popover', () => 'Popover')
jest.mock('react-hot-keys', () => 'Hotkeys')
jest.mock('../../UIComponents/ModalShell/AppPopover', () => {
    const React = require('react')
    const { View } = require('react-native')
    return ({ content, children }) => (
        <View>
            {children}
            {content}
        </View>
    )
})
jest.mock('../../UIComponents/FloatModals/PrivacyModal/PrivacyButton', () => 'PrivacyButton')
jest.mock('../../UIComponents/FloatModals/HighlightColorModal/HighlightButton', () => 'HighlightButton')
jest.mock('../../UIComponents/FloatModals/MorePopupsOfEditModals/Tasks/TaskMoreButton', () => 'TaskMoreButton')
jest.mock('../../UIComponents/FloatModals/TaskParentGoalModal/TaskParentGoalModal', () => 'TaskParentGoalModal')
jest.mock('../../UIControls/DueDateButton', () => 'DueDateButton')
jest.mock('../../UIControls/CommentButton', () => 'CommentButton')
jest.mock('../../UIControls/FollowUpButton', () => 'FollowUpButton')
jest.mock('../../UIControls/TranscribeButton', () => 'TranscribeButton')
jest.mock('../../UIControls/GhostButton', () => 'GhostButton')
jest.mock('./OpenDvButton', () => 'OpenDvButton')
jest.mock('../../../utils/backends/Tasks/tasksFirestore', () => ({ updateFocusedTask: jest.fn() }))
jest.mock('../../../utils/HelperFunctions', () => ({
    execShortcutFn: jest.fn(),
    popoverToTop: jest.fn(),
}))
jest.mock('../../../utils/BackendBridge', () => ({ getGoalData: jest.fn() }))
jest.mock('../../TaskListView/Utils/TasksHelper', () => ({ objectIsPublicForLoggedUser: jest.fn() }))
jest.mock('../../../utils/Gmail/gmailTaskUtils', () => ({ isInboxSummaryGmailTask: jest.fn(() => false) }))
jest.mock('../../../utils/taskFocusInteraction', () => ({ prepareTaskFocusChange: jest.fn() }))
jest.mock('../../../hooks/useFloatPopupLock', () => () => ({ acquire: jest.fn(), release: jest.fn() }))
jest.mock('../../../i18n/TranslationService', () => ({ translate: text => text }))

describe('SecondaryButtonsArea', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockState.smallScreen = false
    })

    test('does not offer workflow bypass while adding an inline task', () => {
        const tree = renderer.create(
            <SecondaryButtonsArea
                tmpTask={{ done: false, calendarData: null, parentGoalId: null }}
                hasName={true}
                adding={true}
                projectId="project-1"
                accessGranted={true}
                loggedUserCanUpdateObject={false}
            />
        )

        expect(tree.root.findAllByType(ExecutionModeButton)).toHaveLength(0)
    })

    test('starts a new mobile inline task deselected and toggles focus selection on and off', () => {
        mockState.smallScreen = true

        const InlineTaskFocusHarness = () => {
            const [newTaskInFocus, setNewTaskInFocus] = React.useState(false)

            return (
                <SecondaryButtonsArea
                    tmpTask={{
                        done: false,
                        calendarData: null,
                        parentGoalId: null,
                        parentGoalIsPublicFor: [0],
                        isSubtask: false,
                        userId: 'user-1',
                    }}
                    hasName={true}
                    adding={true}
                    projectId="project-1"
                    accessGranted={true}
                    loggedUserCanUpdateObject={true}
                    newTaskInFocus={newTaskInFocus}
                    setNewTaskInFocus={setNewTaskInFocus}
                />
            )
        }

        const tree = renderer.create(<InlineTaskFocusHarness />)
        const getFocusButton = () =>
            tree.root.findAllByType('GhostButton').find(button => button.props.icon === 'crosshair')

        expect(getFocusButton().props.title).toBeNull()
        expect(getFocusButton().props.iconColor).toBe(colors.Text03)
        expect(getFocusButton().props.buttonStyle.backgroundColor).toBe('transparent')
        expect(getFocusButton().props.accessibilityState).toEqual({ selected: false })

        act(() => getFocusButton().props.onPress())

        expect(getFocusButton().props.title).toBeNull()
        expect(getFocusButton().props.iconColor).toBe(colors.Primary100)
        expect(getFocusButton().props.buttonStyle.backgroundColor).toBe(colors.Primary050)
        expect(getFocusButton().props.accessibilityState).toEqual({ selected: true })

        act(() => getFocusButton().props.onPress())

        expect(getFocusButton().props.title).toBeNull()
        expect(getFocusButton().props.iconColor).toBe(colors.Text03)
        expect(getFocusButton().props.buttonStyle.backgroundColor).toBe('transparent')
        expect(getFocusButton().props.accessibilityState).toEqual({ selected: false })
        expect(prepareTaskFocusChange).not.toHaveBeenCalled()
        expect(updateFocusedTask).not.toHaveBeenCalled()
    })

    describe('narrow action bar (AT-3324)', () => {
        const task = {
            done: false,
            calendarData: null,
            parentGoalId: null,
            parentGoalIsPublicFor: [0],
            isSubtask: false,
            userId: 'user-1',
        }
        const renderArea = props =>
            renderer.create(
                <SecondaryButtonsArea
                    tmpTask={task}
                    hasName={true}
                    adding={false}
                    projectId="project-1"
                    accessGranted={true}
                    loggedUserCanUpdateObject={true}
                    {...props}
                />
            )
        const styles = tree => ({
            open: tree.root.findByType('OpenDvButton').props,
            date: tree.root.findByType('DueDateButton').props.style,
            more: tree.root.findByType('TaskMoreButton').props.buttonStyle,
            ghosts: tree.root.findAllByType('GhostButton').map(button => button.props.buttonStyle),
        })

        test('keeps the regular phone spacing when the bar has room', () => {
            mockState.smallScreen = true
            const { open, date, more } = styles(renderArea({ availableWidth: 400 }))

            expect(open.compact).toBe(false)
            expect(open.buttonItemStyle).toEqual({ marginRight: 8 })
            expect(date).toEqual({ marginRight: 8 })
            expect(more).toEqual({ marginRight: 8 })
        })

        test('tightens every gap, keeping 40px buttons, in the reported 324px bar', () => {
            mockState.smallScreen = true
            // 324 - 2 * 9 padding - 40 Save; six controls (open, date, comment, focus, goal, more).
            const { open, date, more, ghosts } = styles(renderArea({ availableWidth: 266 }))

            expect(open.compact).toBe(true)
            expect(open.buttonItemStyle).toEqual({ marginRight: 4 })
            expect(date).toEqual({ marginRight: 4 })
            expect(more).toEqual({ marginRight: 4 })
            ghosts.forEach(style => expect(style.marginRight).toBe(4))
        })

        test('counts only the controls it renders (no goal button before the task has a name)', () => {
            mockState.smallScreen = true
            // Five controls: (230 - 200) / 5 = 6px gaps; six would need 36px buttons.
            const { date } = styles(renderArea({ availableWidth: 230, hasName: false }))

            expect(date).toEqual({ marginRight: 6 })
        })

        test('narrows the buttons, never below 32px, only when gaps alone are not enough', () => {
            mockState.smallScreen = true
            const { date } = styles(renderArea({ availableWidth: 204 }))

            expect(date).toEqual({
                marginRight: 2,
                width: 32,
                paddingLeft: 0,
                paddingRight: 0,
                justifyContent: 'center',
            })
        })

        test('leaves the titled desktop buttons alone', () => {
            mockState.smallScreen = false
            const { open, date } = styles(renderArea({ availableWidth: 200 }))

            expect(open.compact).toBe(false)
            expect(date).toEqual({ marginRight: 4 })
        })
    })

    test('returns the parent-goal save so the picker waits for persistence before closing', async () => {
        const saveResult = Promise.resolve({ parentGoalId: 'goal-1' })
        const setParentGoalBeforeSave = jest.fn(() => saveResult)
        const dismissEditMode = jest.fn()
        const tree = renderer.create(
            <SecondaryButtonsArea
                tmpTask={{
                    id: 'task-1',
                    done: false,
                    calendarData: null,
                    parentGoalId: null,
                    isSubtask: false,
                    userId: 'user-1',
                }}
                hasName={true}
                adding={false}
                projectId="project-1"
                accessGranted={true}
                loggedUserCanUpdateObject={true}
                isAssistant={false}
                setParentGoalBeforeSave={setParentGoalBeforeSave}
                dismissEditMode={dismissEditMode}
            />
        )

        await act(async () => {
            await tree.root
                .findAllByType('GhostButton')
                .find(button => button.props.icon === 'target')
                .props.onPress()
        })

        const modal = tree.root.findByType('TaskParentGoalModal')
        const goal = { id: 'goal-1', projectId: 'project-1' }
        const result = modal.props.setActiveGoal(goal, goal.projectId)

        expect(result).toBe(saveResult)
        expect(setParentGoalBeforeSave).toHaveBeenCalledWith(goal, goal.projectId)
        expect(dismissEditMode).not.toHaveBeenCalled()

        act(() => modal.props.closeModal())

        expect(dismissEditMode).toHaveBeenCalledWith(true)
    })

    test('ignores a parent-goal close callback after the task row was re-bucketed and unmounted', async () => {
        const dismissEditMode = jest.fn()
        const tree = renderer.create(
            <SecondaryButtonsArea
                tmpTask={{
                    id: 'task-1',
                    done: false,
                    calendarData: null,
                    parentGoalId: null,
                    isSubtask: false,
                    userId: 'user-1',
                }}
                hasName={true}
                adding={false}
                projectId="project-1"
                accessGranted={true}
                loggedUserCanUpdateObject={true}
                isAssistant={false}
                setParentGoalBeforeSave={jest.fn()}
                dismissEditMode={dismissEditMode}
            />
        )

        await act(async () => {
            await tree.root
                .findAllByType('GhostButton')
                .find(button => button.props.icon === 'target')
                .props.onPress()
        })

        const staleCloseModal = tree.root.findByType('TaskParentGoalModal').props.closeModal

        act(() => tree.unmount())
        act(() => staleCloseModal())

        expect(dismissEditMode).not.toHaveBeenCalled()
    })
})
