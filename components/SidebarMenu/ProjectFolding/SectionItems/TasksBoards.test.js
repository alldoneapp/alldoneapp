import React from 'react'
import renderer, { act } from 'react-test-renderer'

const mockState = {
    loggedUser: { uid: 'me', themeName: 'modern', numberUsersSidebar: 0, sidebarNavigationMode: 'sharedLinkSimple' },
    currentUser: { uid: 'me' },
    projectUsers: {},
    projectContacts: {},
    projectWorkstreams: {},
    projectAssistants: {},
    globalAssistants: [],
}

jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock('../../../../hooks/useProjectData', () => () => {})
jest.mock('../../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { getProjectById: () => ({ isTemplate: false }) },
}))
jest.mock('../../../../Themes/Themes', () => ({ getTheme: () => ({ userList: () => ({}), showMore: () => ({}) }) }))
jest.mock('../../Themes', () => ({ Themes: {} }))
jest.mock('../../../Workstreams/WorkstreamHelper', () => ({ WORKSTREAM_ID_PREFIX: 'ws@' }))
jest.mock(
    '../../Items/UserItem',
    () =>
        ({ user }) =>
            `user:${user.uid}`
)
jest.mock(
    '../../Items/ContactItem',
    () =>
        ({ contact }) =>
            `contact:${contact.uid}`
)
jest.mock(
    '../../Items/AssistantItem',
    () =>
        ({ assistant }) =>
            `assistant:${assistant.uid}`
)
jest.mock(
    '../../Items/WorkstreamItem',
    () =>
        ({ workstream }) =>
            `workstream:${workstream.uid}`
)
jest.mock(
    '../../Items/WikiItem',
    () =>
        ({ projectId }) =>
            `wiki:${projectId}`
)
jest.mock(
    '../../Items/ChatsItem',
    () =>
        ({ projectId }) =>
            `chats:${projectId}`
)
jest.mock('../InvitePeople/InvitePeopleWrapper', () => () => 'settings')
jest.mock(
    '../../../UIControls/ShowMoreButton',
    () =>
        ({ expanded }) =>
            expanded ? 'show less' : 'show more'
)

import TasksBoards from './TasksBoards'

const rows = component => {
    const flatten = node => (typeof node === 'string' ? [node] : (node?.children || []).flatMap(flatten))
    return flatten(component.toJSON())
}

function mount(props = {}) {
    let component
    act(() => {
        component = renderer.create(
            <TasksBoards
                projectId="p1"
                projectColor="#39CCCC"
                projectIndex={0}
                projectType="active"
                isShared={false}
                globalAssistantIds={[]}
                {...props}
            />
        )
    })
    return component
}

beforeEach(() => {
    mockState.loggedUser.numberUsersSidebar = 0
    mockState.projectUsers = { p1: [{ uid: 'me' }, { uid: 'derek' }, { uid: 'luis' }] }
})

describe('TasksBoards', () => {
    it('lists the wiki and then the chats under the people, directly above the project settings', () => {
        expect(rows(mount())).toEqual(['user:me', 'user:derek', 'user:luis', 'wiki:p1', 'chats:p1', 'settings'])
    })

    it('keeps the wiki and the chats in reach when the people are cut off behind "show more"', () => {
        mockState.loggedUser.numberUsersSidebar = 2

        expect(rows(mount())).toEqual(['user:me', 'user:derek', 'wiki:p1', 'chats:p1', 'show more'])
    })

    // `undefined`: a user who never picked a sidebar gets "Anna on top" (AT-3122).
    it.each(['advanced', 'sectionsTop', undefined])(
        'leaves the wiki and the chats out in the %s sidebar, which lists them as sections',
        mode => {
            mockState.loggedUser.sidebarNavigationMode = mode
            try {
                expect(rows(mount())).toEqual(['user:me', 'user:derek', 'user:luis', 'settings'])
            } finally {
                mockState.loggedUser.sidebarNavigationMode = 'sharedLinkSimple'
            }
        }
    )

    describe('in the people variant', () => {
        beforeEach(() => {
            mockState.loggedUser.sidebarNavigationMode = 'people'
            mockState.projectContacts = { p1: [{ uid: 'customer', recorderUserId: 'me', openTasksAmount: 2 }] }
            mockState.projectWorkstreams = { p1: [{ uid: 'ws@default' }] }
            mockState.projectAssistants = { p1: [{ uid: 'cto', temperature: 'TEMPERATURE_NORMAL' }] }
            mockState.globalAssistants = [
                { uid: 'anna', temperature: 'TEMPERATURE_NORMAL' },
                { uid: 'elsewhere', temperature: 'TEMPERATURE_NORMAL' },
            ]
        })
        afterEach(() => {
            mockState.loggedUser.sidebarNavigationMode = 'sharedLinkSimple'
            mockState.projectContacts = {}
            mockState.projectWorkstreams = {}
            mockState.projectAssistants = {}
            mockState.globalAssistants = []
        })

        it('lists only the members and the assistants of the project', () => {
            expect(rows(mount({ globalAssistantIds: ['anna'] }))).toEqual([
                'user:me',
                'user:derek',
                'user:luis',
                'assistant:anna',
                'assistant:cto',
            ])
        })

        it('counts only them for "show more"', () => {
            mockState.loggedUser.numberUsersSidebar = 4
            expect(rows(mount())).not.toContain('show more')
            mockState.loggedUser.numberUsersSidebar = 3
            expect(rows(mount())).toEqual(['user:me', 'user:derek', 'user:luis', 'show more'])
        })
    })

    it('has no wiki and no chats row for a guest of a shared project', () => {
        const guestRows = rows(mount({ isShared: true }))
        expect(guestRows).not.toContain('wiki:p1')
        expect(guestRows).not.toContain('chats:p1')
    })
})
