import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { StyleSheet } from 'react-native'
import { useSelector } from 'react-redux'

import FloatingAddTaskButton from './FloatingAddTaskButton'
import SharedHelper from '../../utils/SharedHelper'
import ProjectHelper from '../SettingsView/ProjectsSettings/ProjectHelper'
import { useVoiceCall } from '../UIComponents/AssistantVoiceCallProvider'
import { AUTOMATIC_PROJECT_OPTION } from '../UIComponents/FloatModals/SelectProjectModal/projectPickerConstants'
import { getMostVisibleTaskProjectId } from './visibleTaskProject'
import useVirtualKeyboardVisible from '../../hooks/useVirtualKeyboardVisible'

const mockDispatch = jest.fn()
const mockClearStoredWebShareTarget = jest.fn()

jest.mock('react-redux', () => ({ useDispatch: () => mockDispatch, useSelector: jest.fn() }))
// react-test-renderer has no DOM to portal into; the column test checks the portal's target.
const mockCreatePortal = jest.fn(node => node)
jest.mock('react-dom', () => ({
    ...jest.requireActual('react-dom'),
    createPortal: (...args) => mockCreatePortal(...args),
}))
let mockSafeAreaInsets = { right: 3, bottom: 5 }
let mockWindowSize = { windowWidth: 466, windowHeight: 678 }
jest.mock('../../hooks/useModalSizing', () => () => ({
    safeAreaInsets: mockSafeAreaInsets,
    ...mockWindowSize,
}))
jest.mock('../../hooks/useVirtualKeyboardVisible', () => jest.fn(() => false))
let mockWorkspaceViewport = { active: false }
let mockScreenInsets = { right: 0, bottom: 0 }
jest.mock('../../hooks/useWorkspaceViewport', () => () => mockWorkspaceViewport)
jest.mock('../../utils/safeAreaInsets', () => ({ getSafeAreaInsets: () => mockScreenInsets }))
jest.mock('../UIComponents/AssistantVoiceCallProvider', () => ({ useVoiceCall: jest.fn() }))
jest.mock('../../utils/SharedHelper', () => ({ accessGranted: jest.fn(() => true) }))
jest.mock('../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { checkIfLoggedUserIsNormalUserInGuide: jest.fn(() => false) },
    checkIfSelectedAllProjects: index => index === -1,
    checkIfSelectedProject: index => index > -1,
}))
jest.mock('../Tags/AddTaskTag', () => 'AddTaskTag')
jest.mock('./visibleTaskProject', () => ({ getMostVisibleTaskProjectId: jest.fn() }))
jest.mock('../../redux/actions', () => ({
    clearPendingWebShareTarget: () => ({ type: 'Clear pending web share target' }),
    setTasksArrowButtonIsExpanded: value => ({
        type: 'Tasks arrow button is expanded',
        tasksArrowButtonIsExpanded: value,
    }),
}))
jest.mock('../../utils/webShareTarget', () => ({
    clearStoredWebShareTarget: () => mockClearStoredWebShareTarget(),
}))

const baseState = {
    selectedProjectIndex: -1,
    loggedUserProjects: [{ id: 'project-1' }],
    loggedUser: { uid: 'user-1' },
    currentUser: { uid: 'user-1' },
    taskViewToggleSection: 'Open',
    taskEditorCount: 0,
    blockShortcuts: false,
}

const renderButton = (overrides = {}, callStatus = 'idle', slot = 'board') => {
    const state = { ...baseState, ...overrides }
    useSelector.mockImplementation(selector => selector(state))
    useVoiceCall.mockReturnValue({ status: callStatus })
    return renderer.create(<FloatingAddTaskButton slot={slot} />)
}

describe('FloatingAddTaskButton (AT-2575)', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        useVirtualKeyboardVisible.mockReturnValue(false)
        getMostVisibleTaskProjectId.mockReturnValue(null)
        SharedHelper.accessGranted.mockReturnValue(true)
        ProjectHelper.checkIfLoggedUserIsNormalUserInGuide.mockReturnValue(false)
    })

    it.each(['Open', 'In progress', 'Workflow', 'Done'])('stays available on the %s board tab', tab => {
        const addTask = renderButton({ taskViewToggleSection: tab }).root.findByType('AddTaskTag')

        expect(addTask.props.projectId).toBe(AUTOMATIC_PROJECT_OPTION)
        expect(addTask.props.showProjectSelector).toBe(true)
    })

    it('opens directly in the selected project context', () => {
        const addTask = renderButton({ selectedProjectIndex: 0 }).root.findByType('AddTaskTag')

        expect(addTask.props.projectId).toBe('project-1')
        expect(addTask.props.getInitialProjectId()).toBe('project-1')
        expect(getMostVisibleTaskProjectId).not.toHaveBeenCalled()
        expect(addTask.props.showProjectSelector).toBeUndefined()

        act(() => addTask.props.setPressedShowMoreMainSection())
        expect(mockDispatch).toHaveBeenCalledWith({
            type: 'Tasks arrow button is expanded',
            tasksArrowButtonIsExpanded: true,
        })
    })

    it.each(['Open', 'In progress', 'Workflow', 'Done'])('resolves scroll context on each %s opening', tab => {
        const addTask = renderButton({ taskViewToggleSection: tab }).root.findByType('AddTaskTag')
        getMostVisibleTaskProjectId.mockReturnValue('project-1')
        expect(addTask.props.getInitialProjectId()).toBe('project-1')
        getMostVisibleTaskProjectId.mockReturnValue('project-2')
        expect(addTask.props.getInitialProjectId()).toBe('project-2')
        getMostVisibleTaskProjectId.mockReturnValue(null)
        expect(addTask.props.getInitialProjectId()).toBe(AUTOMATIC_PROJECT_OPTION)
    })

    it('keeps Automatic in mixed-project My Day even if a project section is rendered', () => {
        getMostVisibleTaskProjectId.mockReturnValue('project-1')
        const addTask = renderButton({
            loggedUser: { ...baseState.loggedUser, showAllProjectsByTime: true },
        }).root.findByType('AddTaskTag')
        expect(addTask.props.getInitialProjectId()).toBe(AUTOMATIC_PROJECT_OPTION)
        expect(getMostVisibleTaskProjectId).not.toHaveBeenCalled()
    })

    it.each([
        ['All Projects', {}],
        ['mixed-project My Day', { loggedUser: { ...baseState.loggedUser, showAllProjectsByTime: true } }],
    ])('opens on Automatic when held in %s', (_view, overrides) => {
        getMostVisibleTaskProjectId.mockReturnValue('project-1')
        const addTask = renderButton(overrides).root.findByType('AddTaskTag')

        expect(addTask.props.holdToDictate).toBe(true)
        expect(addTask.props.holdToDictateProjectId).toBe(AUTOMATIC_PROJECT_OPTION)
    })

    it('opens on the open project when held inside a selected project (PT-5424)', () => {
        const addTask = renderButton({ selectedProjectIndex: 0 }).root.findByType('AddTaskTag')

        expect(addTask.props.holdToDictate).toBe(true)
        expect(addTask.props.holdToDictateProjectId).toBe('project-1')
    })

    it.each(['connecting', 'connected', 'ending'])('is hidden while a voice call is %s', status => {
        expect(renderButton({}, status).root.findAllByType('AddTaskTag')).toHaveLength(0)
    })

    it('does not show on a selected project the user cannot update', () => {
        SharedHelper.accessGranted.mockReturnValue(false)

        expect(renderButton({ selectedProjectIndex: 0 }).root.findAllByType('AddTaskTag')).toHaveLength(0)
    })

    it('does not add tasks from an assistant board', () => {
        expect(
            renderButton({
                selectedProjectIndex: 0,
                currentUser: { uid: 'assistant-1', temperature: 0.4 },
            }).root.findAllByType('AddTaskTag')
        ).toHaveLength(0)
    })

    it('preserves the All Projects shared-link auto-open flow', () => {
        const addTask = renderButton({
            pendingWebShareTarget: { id: 'share-1', taskName: 'https://example.com/article' },
        }).root.findByType('AddTaskTag')

        expect(addTask.props.initialTaskName).toBe('https://example.com/article')
        expect(addTask.props.autoOpenKey).toBe('share-1')

        act(() => addTask.props.onAutoOpen())
        expect(mockClearStoredWebShareTarget).toHaveBeenCalledTimes(1)
        expect(mockDispatch).toHaveBeenCalledWith({ type: 'Clear pending web share target' })
    })

    // The side insets come from <body>'s padding; adding them here doubled them
    // (a whole inset in from the iPhone Duo's status-bar column). The mocked
    // right inset of 3 must therefore not show up.
    it('is anchored to the safe bottom-right corner of the screen, adding only the bottom inset', () => {
        const tree = renderButton()
        const wrapper = tree.root.findByProps({ testID: 'floating-add-task-button' })
        const styles = StyleSheet.flatten(wrapper.props.style)
        const addTask = tree.root.findByType('AddTaskTag')

        expect(styles).toMatchObject({ position: 'absolute', right: 24, bottom: 29, zIndex: 9000 })
        expect(mockCreatePortal).not.toHaveBeenCalled()
        expect(addTask.props.floating).toBe(true)
        expect(addTask.props.plusShortcutEnabled).toBe(true)
    })

    // iPhone Duo, 2026-12-11 / 2026-12-15: the outer display's status-bar column (84px) is empty below
    // the clock, and the home indicator sits under the content rather than under the column, so the
    // "+" uses the fixed 18px corner offset regardless of safeAreaInsets.bottom.
    it('sits centred in a right inset column wide enough for it', () => {
        mockSafeAreaInsets = { right: 84, bottom: 34 }
        try {
            const tree = renderButton({}, 'idle', 'column')
            const wrapper = tree.root.findByProps({ testID: 'floating-add-task-button' })
            // Above the inset paint (z-index 1) on <body>, which covers the app tree in the column.
            expect(StyleSheet.flatten(wrapper.props.style)).toMatchObject({
                position: 'fixed',
                right: 20,
                bottom: 18,
                zIndex: 2,
            })
            expect(mockCreatePortal).toHaveBeenLastCalledWith(expect.anything(), document.body)
        } finally {
            mockSafeAreaInsets = { right: 3, bottom: 5 }
        }
    })

    // iPhone Duo outer display rotated to landscape (678x466): the front camera cutout sits in the
    // bottom-right corner of the right status-bar column, so the "+" lifts above it to 68px.
    it('lifts the "+" above the bottom-right camera cutout in short landscape (678x466)', () => {
        mockSafeAreaInsets = { right: 84, bottom: 21 }
        mockWindowSize = { windowWidth: 678, windowHeight: 466 }
        try {
            const tree = renderButton({}, 'idle', 'column')
            const wrapper = tree.root.findByProps({ testID: 'floating-add-task-button' })
            expect(StyleSheet.flatten(wrapper.props.style)).toMatchObject({
                position: 'fixed',
                right: 20,
                bottom: 68,
                zIndex: 2,
            })
        } finally {
            mockSafeAreaInsets = { right: 3, bottom: 5 }
            mockWindowSize = { windowWidth: 466, windowHeight: 678 }
        }
    })

    // AT-3322 follow-up: turned 180° in landscape, the closed Duo's empty inset is on the left; the "+"
    // sits at the bottom of the rail there (Karsten), with the 18px corner gap (the camera is at the top),
    // in App mode and beside the chat (Anna mode: the pane hidden).
    it.each([
        ['App', { active: false }, { left: 84, right: 0, bottom: 21 }],
        ['Anna', { active: true, hidden: true }, { left: 0, right: 0, bottom: 0 }],
    ])('sits at the bottom of a left inset column, %s mode', (_mode, viewport, paneInsets) => {
        mockSafeAreaInsets = paneInsets
        mockScreenInsets = { left: 84, right: 0, bottom: 21 }
        mockWorkspaceViewport = viewport
        mockWindowSize = { windowWidth: 678, windowHeight: 466 }
        try {
            const findButton = tree => tree.root.findAllByProps({ testID: 'floating-add-task-button' })
            expect(findButton(renderButton())).toHaveLength(0)
            const tree = renderButton({}, 'idle', 'column')
            const style = StyleSheet.flatten(findButton(tree)[0].props.style)
            expect(style).toMatchObject({ position: 'fixed', left: 20, bottom: 18, zIndex: 2 })
            expect(style.right).toBeUndefined()
            expect(mockCreatePortal).toHaveBeenLastCalledWith(expect.anything(), document.body)
        } finally {
            mockSafeAreaInsets = { right: 3, bottom: 5 }
            mockScreenInsets = { right: 0, bottom: 0 }
            mockWorkspaceViewport = { active: false }
            mockWindowSize = { windowWidth: 466, windowHeight: 678 }
        }
    })

    // iPhone Duo P2, 2026-12-11: in the column the "+" shows on every screen (AppNavigator's instance),
    // so the board's instance steps aside there, and the app-wide one stays away from the board.
    it('shows exactly one instance: the board below the list, the app-wide one in the column', () => {
        const findButton = tree => tree.root.findAllByProps({ testID: 'floating-add-task-button' })
        expect(findButton(renderButton())).toHaveLength(1)
        expect(findButton(renderButton({}, 'idle', 'column'))).toHaveLength(0)
        mockSafeAreaInsets = { right: 84, bottom: 5 }
        try {
            expect(findButton(renderButton())).toHaveLength(0)
            expect(findButton(renderButton({}, 'idle', 'column'))).toHaveLength(1)
        } finally {
            mockSafeAreaInsets = { right: 3, bottom: 5 }
        }
    })

    // In Both, Anna's workspace takes the right inset off Alldone's pane; the pane still ends at the
    // column (only its 19px frame between), so the "+" takes the column, as it does beside the chat
    // alone (a hidden pane). Without a column it stays in the pane, out of sight with it.
    it("takes the screen's column beside the chat when Alldone's pane reaches it", () => {
        const findButton = tree => tree.root.findAllByProps({ testID: 'floating-add-task-button' })
        const innerWidth = window.innerWidth
        mockSafeAreaInsets = { right: 0, bottom: 5 }
        mockScreenInsets = { right: 84, bottom: 5 }
        window.innerWidth = 951
        try {
            mockWorkspaceViewport = { active: true, right: 848 }
            const tree = renderButton({}, 'idle', 'column')
            expect(StyleSheet.flatten(findButton(tree)[0].props.style)).toMatchObject({
                position: 'fixed',
                right: 20,
                bottom: 18,
            })
            expect(findButton(renderButton())).toHaveLength(0)
            mockWorkspaceViewport = { active: true, right: 848, hidden: true }
            expect(findButton(renderButton({}, 'idle', 'column'))).toHaveLength(1)
            expect(findButton(renderButton())).toHaveLength(0)
            mockScreenInsets = { right: 0, bottom: 5 }
            expect(findButton(renderButton({}, 'idle', 'column'))).toHaveLength(0)
            expect(findButton(renderButton())).toHaveLength(1)
        } finally {
            window.innerWidth = innerWidth
            mockWorkspaceViewport = { active: false }
            mockScreenInsets = { right: 0, bottom: 0 }
            mockSafeAreaInsets = { right: 3, bottom: 5 }
        }
    })

    it('draws the shadow on the circular action itself', () => {
        const button = renderButton().root.findByType('AddTaskTag')
        const styles = StyleSheet.flatten(button.props.style)

        expect(styles).toMatchObject({
            width: 56,
            height: 56,
            borderRadius: 28,
            boxShadow: '0px 6px 16px rgba(4,20,47,0.24)',
        })
    })

    it('hides without unmounting while a task editor is active', () => {
        const tree = renderButton({ taskEditorCount: 1 })
        const wrapper = tree.root.findByProps({ testID: 'floating-add-task-button' })

        expect(tree.root.findAllByType('AddTaskTag')).toHaveLength(1)
        expect(StyleSheet.flatten(wrapper.props.style).opacity).toBe(0)
        expect(wrapper.props.pointerEvents).toBe('none')
        expect(wrapper.props.accessibilityElementsHidden).toBe(true)
        expect(tree.root.findByType('AddTaskTag').props.plusShortcutEnabled).toBe(false)
    })

    it('disables the plus shortcut while global shortcuts are blocked', () => {
        const addTask = renderButton({ blockShortcuts: true }).root.findByType('AddTaskTag')

        expect(addTask.props.plusShortcutEnabled).toBe(false)
    })

    describe('software keyboard (AT-3076)', () => {
        it('hides without unmounting while the keyboard is visible', () => {
            useVirtualKeyboardVisible.mockReturnValue(true)
            const tree = renderButton()
            const wrapper = tree.root.findByProps({ testID: 'floating-add-task-button' })
            const addTask = tree.root.findByType('AddTaskTag')

            // Still mounted: AddTaskTag owns the popup and the web-share auto-open.
            expect(StyleSheet.flatten(wrapper.props.style).opacity).toBe(0)
            expect(wrapper.props.pointerEvents).toBe('none')
            expect(wrapper.props.accessibilityElementsHidden).toBe(true)
            expect(wrapper.props.importantForAccessibility).toBe('no-hide-descendants')
            expect(addTask.props.plusShortcutEnabled).toBe(false)
        })

        it('keeps the web-share auto-open wired while hidden by the keyboard', () => {
            useVirtualKeyboardVisible.mockReturnValue(true)
            const addTask = renderButton({
                pendingWebShareTarget: { id: 'share-1', taskName: 'https://example.com/article' },
            }).root.findByType('AddTaskTag')

            expect(addTask.props.autoOpenKey).toBe('share-1')
        })

        it('comes back, in the same place, once the keyboard is dismissed', () => {
            useVirtualKeyboardVisible.mockReturnValue(true)
            const tree = renderButton()

            useVirtualKeyboardVisible.mockReturnValue(false)
            act(() => tree.update(<FloatingAddTaskButton />))
            const wrapper = tree.root.findByProps({ testID: 'floating-add-task-button' })
            const styles = StyleSheet.flatten(wrapper.props.style)

            expect(styles.opacity).toBeUndefined()
            expect(styles).toMatchObject({ position: 'absolute', right: 24, bottom: 29 })
            expect(wrapper.props.pointerEvents).toBe('auto')
            expect(wrapper.props.accessibilityElementsHidden).toBe(false)
            expect(tree.root.findByType('AddTaskTag').props.plusShortcutEnabled).toBe(true)
        })
    })
})
