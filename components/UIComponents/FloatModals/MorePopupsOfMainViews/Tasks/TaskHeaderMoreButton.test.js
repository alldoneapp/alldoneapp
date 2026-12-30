/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer from 'react-test-renderer'

import TaskHeaderMoreButton from './TaskHeaderMoreButton'
import { clearUserOKRsHiddenInAllProjectsToday } from '../../../../../utils/backends/Users/usersFirestore'
import ProjectHelper from '../../../../SettingsView/ProjectsSettings/ProjectHelper'
import NavigationService from '../../../../../utils/NavigationService'
import { setSelectedNavItem } from '../../../../../redux/actions'
import { openProjectWiki } from '../../../../WikiView/wikiLinks'

let mockState
const mockDispatch = jest.fn()

jest.mock('react-redux', () => ({
    useSelector: jest.fn(selector => selector(mockState)),
    useDispatch: jest.fn(() => mockDispatch),
}))

jest.mock('../../../../../redux/actions', () => ({
    setSelectedNavItem: jest.fn(tab => ({ type: 'SET_SELECTED_NAV_ITEM', tab })),
}))

jest.mock('../Common/MoreButtonWrapper', () => {
    const React = require('react')
    const { View } = require('react-native')
    return React.forwardRef(({ children }, ref) => {
        React.useImperativeHandle(ref, () => ({ close: jest.fn() }))
        return <View testID="menu">{children}</View>
    })
})

jest.mock('../../MorePopupsOfEditModals/Common/ModalItem', () => {
    const React = require('react')
    const { Text } = require('react-native')
    return props => <Text {...props}>{props.text}</Text>
})

jest.mock('../../MorePopupsOfEditModals/Common/CopyLinkModalItem', () => () => null)
jest.mock('../../GoalMilestoneModal/Line', () => 'MenuLine')
jest.mock('../Common/OpenInNewWindowModalItem', () => () => null)
jest.mock('./SyncCalendarModalItem', () => () => null)
jest.mock('./DateBarOrganizeModalItem', () => () => null)
jest.mock('../../../../TaskListView/OKRs/OKRModal', () => () => null)
jest.mock('../../../../TaskListView/AutoPostpone/AutoPostponeTasksModal', () => () => null)
jest.mock('./ProjectGroupingModalItems', () => 'GroupingItems')
jest.mock('./PrioritizeTasksModalItem', () => props => <span {...props}>Prioritize tasks</span>)
jest.mock('../../../../ChatsView/ChatDV/EditorView/BotOption/RunOutOfGoldAssistantModal', () => 'GoldModal')
jest.mock('../../../../../utils/backends/openTasks', () => ({
    DATE_TASK_INDEX: 0,
    TODAY_DATE: '20260724',
}))
jest.mock('../../../../TaskListView/EmailLine/emailLineFeature', () => ({
    EMAIL_LINE_ENABLED: false,
}))
jest.mock('../../../../../utils/IntegrationProviders', () => ({
    listEmailConnections: jest.fn(() => []),
}))
jest.mock('../../../../../utils/backends/Users/usersFirestore', () => ({
    clearUserEmailLineHiddenTodayForConnections: jest.fn(),
    clearUserOKRsHiddenInAllProjectsToday: jest.fn(),
}))
jest.mock('../../../../TaskListView/OKRs/okrHelper', () => ({
    getOkrAllProjectsTodayKey: jest.fn(() => '2026-07-24'),
    getOkrUserTimezone: jest.fn(() => 'Europe/Berlin'),
}))
jest.mock('../../../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: {
        processURLProjectDetailsTab: jest.fn(),
    },
    checkIfSelectedAllProjects: jest.fn(index => index === -1),
}))
jest.mock('../../../../../utils/NavigationService', () => ({
    navigate: jest.fn(),
}))
let mockRageMode = { available: false, active: false, launch: jest.fn() }
jest.mock('../../../../RageMode/useRageMode', () => ({
    __esModule: true,
    default: () => mockRageMode,
}))
jest.mock('../../../../WikiView/wikiLinks', () => ({ openProjectWiki: jest.fn() }))

const projectId = 'project-1'
const okrs = [{ id: 'okr-1' }, { id: 'okr-2' }]

const createState = (hiddenTodayById = {}, selectedProjectIndex = 0) => ({
    selectedProjectIndex,
    loggedUserProjects: [{ id: projectId }],
    loggedUserProjectsMap: { [projectId]: { id: projectId, index: 7 } },
    okrsByProjectInTasks: { [projectId]: okrs },
    filteredOpenTasksStore: {},
    loggedUser: {
        uid: 'user-1',
        timezoneName: 'Europe/Berlin',
        okrsHiddenInAllProjectsTodayByProjectAndOkr: {
            [projectId]: hiddenTodayById,
        },
    },
})

const renderMenu = hiddenTodayById => {
    mockState = createState(hiddenTodayById)
    return renderer.create(<TaskHeaderMoreButton projectIdOverride={projectId} userId="user-1" />)
}

const findItems = tree => tree.root.findAll(node => typeof node.props.text === 'string')

describe('TaskHeaderMoreButton project wiki', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('opens the wiki of the selected project for a member', () => {
        mockState = createState()
        mockState.loggedUser.projectIds = [projectId]
        const tree = renderer.create(<TaskHeaderMoreButton userId="user-1" />)
        const wikiItem = findItems(tree).find(node => node.props.text === 'Project wiki')

        wikiItem.props.onPress()

        expect(openProjectWiki).toHaveBeenCalledWith(projectId)
    })

    it('offers no wiki to a guest of a shared project, nor in All Projects', () => {
        mockState = createState()
        mockState.loggedUser.projectIds = ['another-project']
        const guest = renderer.create(<TaskHeaderMoreButton userId="user-1" />)
        expect(findItems(guest).map(node => node.props.text)).not.toContain('Project wiki')

        mockState = createState({}, -1)
        mockState.loggedUser.projectIds = [projectId]
        const allProjects = renderer.create(<TaskHeaderMoreButton userId="user-1" />)
        expect(findItems(allProjects).map(node => node.props.text)).not.toContain('Project wiki')
    })
})

describe('TaskHeaderMoreButton project navigation', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('shows Open Project first with a separator for a project row in All Projects', () => {
        mockState = createState({}, -1)
        const tree = renderer.create(<TaskHeaderMoreButton projectIdOverride={projectId} userId="user-1" />)
        const items = findItems(tree)

        expect(items[0].props.text).toBe('Open Project')
        expect(items[0].props.shortcut).toBe('1')
        expect(tree.root.findByType('span').props).toMatchObject({ projectId, shortcut: '2' })
        expect(items.find(node => node.props.text === 'Auto-postpone tasks').props.shortcut).toBe('3')
        expect(tree.root.findAllByType('MenuLine')).toHaveLength(1)

        items[0].props.onPress()

        expect(setSelectedNavItem).toHaveBeenCalledWith('PROJECT_PROPERTIES')
        expect(NavigationService.navigate).toHaveBeenCalledWith('ProjectDetailedView', { projectIndex: 7 })
    })

    it('shows Open Project in the selected project header and opens its Properties tab', () => {
        mockState = createState()
        const tree = renderer.create(<TaskHeaderMoreButton userId="user-1" />)
        const openProjectItem = findItems(tree).find(node => node.props.text === 'Open Project')

        openProjectItem.props.onPress()

        expect(setSelectedNavItem).toHaveBeenCalledWith('PROJECT_PROPERTIES')
        expect(mockDispatch).toHaveBeenCalledWith({ type: 'SET_SELECTED_NAV_ITEM', tab: 'PROJECT_PROPERTIES' })
        expect(NavigationService.navigate).toHaveBeenCalledWith('ProjectDetailedView', { projectIndex: 7 })
    })

    it('offers prioritization across all projects without an Open Project item', () => {
        mockState = createState({}, -1)
        const tree = renderer.create(<TaskHeaderMoreButton userId="user-1" />)
        const items = findItems(tree)

        expect(items.map(node => node.props.text)).not.toContain('Open Project')
        expect(tree.root.findByType('span').props).toMatchObject({ projectId: null, shortcut: '1' })
        expect(items.find(node => node.props.text === 'Auto-postpone tasks').props.shortcut).toBe('2')
        expect(tree.root.findAllByType('MenuLine')).toHaveLength(0)
    })

    it('keeps the All Projects header scope when a project remains selected in the store', () => {
        mockState = createState()
        const tree = renderer.create(<TaskHeaderMoreButton projectIdOverride={null} userId="user-1" />)
        expect(tree.root.findByType('span').props).toMatchObject({ projectId: null, shortcut: '1' })
        expect(findItems(tree).map(node => node.props.text)).not.toContain('Open Project')
    })

    it('reuses the gold modal and clears it when closing the menu', () => {
        mockState = createState()
        const tree = renderer.create(<TaskHeaderMoreButton userId="user-1" />)
        renderer.act(() => tree.root.findByType('span').props.onRunOutOfGold())
        const wrapper = tree.root.find(node => typeof node.props.onCloseModal === 'function')
        expect(wrapper.props.customModal.type).toBe('GoldModal')
        renderer.act(() => wrapper.props.onCloseModal())
        expect(wrapper.props.customModal).toBeNull()
    })
})

describe('TaskHeaderMoreButton grouping of All projects (AT-3439)', () => {
    afterEach(() => {
        mockRageMode = { available: false, active: false, launch: jest.fn() }
    })

    // Prioritize, Auto-postpone, Copy link, Open in new window, Sync calendar[, Rage mode].
    it.each([
        [false, 6],
        [true, 7],
    ])('offers it last, after the number keys of the other items (rage mode: %s)', (available, firstShortcut) => {
        mockRageMode = { available, active: false, launch: jest.fn() }
        mockState = createState({}, -1)
        const tree = renderer.create(<TaskHeaderMoreButton projectIdOverride={null} userId="user-1" />)
        expect(tree.root.findByType('GroupingItems').props.firstShortcut).toBe(firstShortcut)
        const menu = tree.root.findAll(node => node.props.testID === 'menu')[0]
        expect([].concat(menu.props.children).flat().filter(Boolean).pop().type).toBe('GroupingItems')
    })

    it('is not in the menu of a project, neither selected nor as a row of All projects', () => {
        mockState = createState()
        expect(
            renderer.create(<TaskHeaderMoreButton userId="user-1" />).root.findAllByType('GroupingItems')
        ).toHaveLength(0)
        mockState = createState({}, -1)
        expect(
            renderer
                .create(<TaskHeaderMoreButton projectIdOverride={projectId} userId="user-1" />)
                .root.findAllByType('GroupingItems')
        ).toHaveLength(0)
    })
})

describe('TaskHeaderMoreButton OKR actions', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('moves the remaining OKR actions into the project menu when all OKRs are done today', () => {
        const tree = renderMenu({
            'okr-1': '2026-07-24',
            'okr-2': '2026-07-24',
        })
        const labels = findItems(tree).map(node => node.props.text)

        expect(labels).toEqual(expect.arrayContaining(['OKR History', 'Undo all OKRs for today', 'Add OKR']))
        expect(labels).not.toContain('Show all')
    })

    it('preserves the existing project menu when OKRs remain for today', () => {
        const tree = renderMenu({
            'okr-1': '2026-07-24',
        })
        const labels = findItems(tree).map(node => node.props.text)

        expect(labels).not.toContain('OKR History')
        expect(labels).not.toContain('Undo all OKRs for today')
        expect(labels).not.toContain('Add OKR')
        expect(labels).not.toContain('Show all')
    })

    it('undoes every project OKR completed today from the project menu', () => {
        const tree = renderMenu({
            'okr-1': '2026-07-24',
            'okr-2': '2026-07-24',
        })
        const undoItem = findItems(tree).find(node => node.props.text === 'Undo all OKRs for today')

        undoItem.props.onPress()

        expect(clearUserOKRsHiddenInAllProjectsToday).toHaveBeenCalledWith('user-1', projectId, ['okr-1', 'okr-2'])
    })

    it('opens OKR history from the project menu', () => {
        const tree = renderMenu({
            'okr-1': '2026-07-24',
            'okr-2': '2026-07-24',
        })
        const historyItem = findItems(tree).find(node => node.props.text === 'OKR History')

        historyItem.props.onPress()

        expect(ProjectHelper.processURLProjectDetailsTab).toHaveBeenCalledWith(
            expect.anything(),
            'PROJECT_OKRS',
            projectId
        )
    })
})

describe('TaskHeaderMoreButton rage mode', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockRageMode = { available: true, active: false, launch: jest.fn() }
    })

    afterEach(() => {
        mockRageMode = { available: false, active: false, launch: jest.fn() }
    })

    it('offers Rage mode with crosshair icon in the All Projects menu and launches it on press', () => {
        mockState = createState({}, -1)
        const tree = renderer.create(<TaskHeaderMoreButton projectIdOverride={null} userId="user-1" />)
        const rageItem = findItems(tree).find(node => node.props.text === 'Rage mode')

        expect(rageItem).toBeTruthy()
        expect(rageItem.props.icon).toBe('crosshair')

        rageItem.props.onPress()
        expect(mockRageMode.launch).toHaveBeenCalledTimes(1)
    })

    it('hides Rage mode on project task menus and when unavailable', () => {
        mockState = createState()
        const projectTree = renderer.create(<TaskHeaderMoreButton projectIdOverride={projectId} userId="user-1" />)
        expect(findItems(projectTree).find(node => node.props.text === 'Rage mode')).toBeUndefined()

        mockRageMode = { available: false, active: false, launch: jest.fn() }
        mockState = createState({}, -1)
        const allProjectsTree = renderer.create(<TaskHeaderMoreButton projectIdOverride={null} userId="user-1" />)
        expect(findItems(allProjectsTree).find(node => node.props.text === 'Rage mode')).toBeUndefined()
    })
})
