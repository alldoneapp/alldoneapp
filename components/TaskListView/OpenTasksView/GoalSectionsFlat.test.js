import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { StyleSheet } from 'react-native'

// AT-3448: both goal sections inside a flat list, where they use its group distance. The other suites
// draw them without the list, so a mistake in that branch took the whole task board down unnoticed.

const mockStoreState = {
    currentUser: { uid: 'logged-user' },
    loggedUser: { uid: 'logged-user', isAnonymous: false, unlockedKeysByGuides: [], projectIds: ['project-1'] },
    isMiddleScreen: false,
    smallScreenNavigation: false,
    dismissibleActive: false,
    activeEditMode: false,
    activeDragGoalMode: null,
    subtaskByTaskStore: {},
    goalsByProjectInTasks: {},
    optimisticGoalPostpones: {},
}

jest.mock('../../../redux/store', () => ({
    __esModule: true,
    default: {
        getState: () => mockStoreState,
        dispatch: jest.fn(),
        subscribe: () => () => {},
    },
}))
jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockStoreState),
    useDispatch: () => jest.fn(),
    shallowEqual: (a, b) => a === b,
    // `@hello-pangea/dnd` reads `connect` at module scope, and it is reached from this tree through
    // `DismissibleItem` → `HelperFunctions` → the settings barrel. Omitting it fails the whole
    // suite at import time, several files away from anything under test.
    connect: () => Component => Component,
    Provider: ({ children }) => children,
    batch: fn => fn(),
}))
jest.mock('../../../utils/BackendBridge', () => ({
    __esModule: true,
    default: { watchGoal: jest.fn(), unwatch: jest.fn() },
}))
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { checkIfLoggedUserIsNormalUserInGuide: () => false },
}))
jest.mock('../../Guides/guidesHelper', () => ({ objectIsLockedForUser: () => false }))
jest.mock('../../../utils/SharedHelper', () => ({
    __esModule: true,
    default: { checkIfUserHasAccessToProject: () => true },
}))
jest.mock('../../../hooks/useProjectPostponePreview', () => ({ __esModule: true, default: () => null }))
jest.mock('../../GoalsView/GoalItem', () => 'GoalItem')
jest.mock('./TasksList', () => 'TasksList')
jest.mock('./NewTaskSection', () => 'NewTaskSection')
jest.mock('../../GoalsView/SortModeActiveInfo', () => 'SortModeActiveInfo')
jest.mock('../GoalIndicator', () => 'GoalIndicator')
jest.mock('../../UIComponents/FloatModals/LockedGoalModal/LockedGoalModal', () => 'LockedGoalModal')

import EmptyGoal from './EmptyGoal'
import ParentGoalSection from './ParentGoalSection'
import { FlatListContext, flatListStyles } from '../flatList'

const goal = { id: 'goal-1', ownerId: 'logged-user', lockKey: '', assigneesReminderDate: {} }

it.each([
    ['ParentGoalSection', <ParentGoalSection projectId="project-1" goalId="goal-1" taskList={[]} dateIndex={0} />],
    ['EmptyGoal', <EmptyGoal projectId="project-1" goal={goal} dateIndex={0} />],
])('%s keeps the distance of a group in a flat list', (name, section) => {
    mockStoreState.goalsByProjectInTasks = { 'project-1': { 'goal-1': goal } }
    let tree
    act(() => {
        tree = renderer.create(<FlatListContext.Provider value={true}>{section}</FlatListContext.Provider>)
    })
    expect(tree.root.findAllByType('GoalItem')).toHaveLength(1)
    // The outer view is Animated, whose double under Jest keeps the style on the element only.
    const styles = tree.root.findAll(node => !!node.props.style).map(node => StyleSheet.flatten(node.props.style))
    expect(styles).toContainEqual(expect.objectContaining(StyleSheet.flatten(flatListStyles.group)))
})
