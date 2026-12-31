/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { useSelector } from 'react-redux'

import { StyleSheet } from 'react-native'
import ChatsByProject, { UNREAD_LIST_CHAT_LIMIT } from './ChatsByProject'
import ProjectSection from '../TaskListView/ProjectSection'
import { watchChatsAmount, unwatchChatsAmount } from '../../utils/backends/Chats/chatNumbers'
import useGetChats from '../../hooks/Chats/useGetChats'
import useGetUnreadChats from '../../hooks/Chats/useGetUnreadChats'
import { ALL_TAB } from '../Feeds/Utils/FeedsConstants'

const mockDispatch = jest.fn()
jest.mock('../MyDayView/AssistantLine/ProjectAssistantLine', () => 'ProjectAssistantLine')
jest.mock('react-redux', () => ({ useDispatch: () => mockDispatch, useSelector: jest.fn() }))

jest.mock('../../utils/backends/Chats/chatNumbers', () => ({
    watchChatsAmount: jest.fn(),
    unwatchChatsAmount: jest.fn(),
}))
jest.mock('../../hooks/Chats/useGetChats', () => jest.fn(() => ({})))
jest.mock('../../hooks/Chats/useGetStickyChats', () => jest.fn(() => []))
jest.mock('../../hooks/Chats/useGetUnreadChats', () => jest.fn(() => ({ chats: {}, stickyChats: [], total: 0 })))

jest.mock('./ChatsByDate', () => () => null)
jest.mock('./StickyChats', () => () => null)
jest.mock('./MarkAsRead', () => () => null)
jest.mock('./UnreadTriage/UnreadTriageMarkAsRead', () => () => null)
jest.mock('./UnreadTriage/UnreadMessagesList', () => () => 'UnreadMessagesList')
// Renders only what this suite asserts on: the header's right-hand actions.
const mockProjectHeader = jest.fn(props => props.customRight || null)
jest.mock('../TaskListView/Header/ProjectHeader', () => props => mockProjectHeader(props))
jest.mock('../TaskListView/Header/FlatStripButton', () => 'FlatStripButton')
jest.mock('./useChatsAmount', () => jest.fn(() => 4))
jest.mock('./Utils/ChatHelper', () => ({ isSomeChatEditOpen: () => false }))
jest.mock('./ArchiveUnreadEmailsButton', () => {
    const React = require('react')
    const { View } = require('react-native')
    return props => React.createElement(View, { testID: 'archive-unread-emails', projectId: props.projectId })
})
jest.mock('../UIControls/ShowMoreButton', () => () => null)
jest.mock('../UIComponents/FloatModals/MorePopupsOfMainViews/Chats/ChatsMoreButton', () => 'ChatsMoreButton')
jest.mock('../UIComponents/FloatModals/DateFormatPickerModal', () => ({ getDateFormat: () => 'DD.MM.YYYY' }))
jest.mock('../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { getTypeOfProject: () => 'normal' },
    checkIfSelectedAllProjects: index => index === -1,
}))
jest.mock('../../utils/HelperFunctions', () => ({ dismissAllPopups: jest.fn() }))
jest.mock('../../redux/actions', () => ({
    hideFloatPopup: jest.fn(),
    hideWebSideBar: jest.fn(),
    setSelectedSidebarTab: jest.fn(),
    setSelectedTypeOfProject: jest.fn(),
    switchProject: jest.fn(),
}))

const PROJECT = { id: 'project-1', index: 0 }

const buildState = (numberChatsAllTeams, selectedProjectIndex = -1) => ({
    loggedUser: { uid: 'user-1', numberChatsAllTeams },
    smallScreenNavigation: false,
    chatsActiveTab: ALL_TAB,
    selectedProjectIndex,
    projectChatNotifications: {},
})

const renderView = (state, props = {}) => {
    useSelector.mockImplementation(selector => selector(state))
    let tree
    act(() => {
        tree = renderer.create(
            <ChatsByProject
                project={PROJECT}
                isInAllProjects
                setChatXProject={jest.fn()}
                unreadOnly={false}
                {...props}
            />
        )
    })
    return tree
}

describe('ChatsByProject chats-amount watcher', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        useGetChats.mockReturnValue({})
    })

    it('shows the selected project assistant even with no chats, without duplicating it in All Projects', () => {
        const selected = renderView(buildState(undefined, 0), { isInAllProjects: false })
        expect(selected.root.findByType('ProjectAssistantLine').props.project).toBe(PROJECT)
        act(() => selected.unmount())
        const all = renderView(buildState(3))
        expect(all.root.findAllByType('ProjectAssistantLine')).toHaveLength(0)
        act(() => all.unmount())
    })

    it('lists unread messages instead of topics on the Unread filter', () => {
        useGetUnreadChats.mockReturnValue({
            chats: { 20261118: [{ id: 'chat-1', lastEditionDate: 1794989380988 }] },
            stickyChats: [{ id: 'chat-sticky', stickyData: { days: 2 } }],
            total: 2,
        })
        const tree = renderView(buildState(3), { unreadOnly: true })

        expect(JSON.stringify(tree.toJSON())).toContain('UnreadMessagesList')
        const list = tree.root.findAll(node => node.props && Array.isArray(node.props.chats))[0]
        expect(list.props.chats.map(chat => chat.id)).toEqual(['chat-sticky', 'chat-1'])
        // Every unread chat, not the first page: the Unread chip counts all of their messages.
        expect(useGetUnreadChats.mock.calls[useGetUnreadChats.mock.calls.length - 1][4]).toBe(UNREAD_LIST_CHAT_LIMIT)
        act(() => tree.unmount())
    })

    it('keeps the project line with the bulk actions at the top on the Unread filter only (AT-3355)', () => {
        // All Projects draws no line for a project without chats.
        const chats = { 20261224: [{ id: 'chat-1', lastEditionDate: 1798100000000 }] }
        useGetChats.mockReturnValue(chats)
        useGetUnreadChats.mockReturnValue({ chats, stickyChats: [], total: 1 })
        const stickyOf = (isInAllProjects, unreadOnly) => {
            mockProjectHeader.mockClear()
            const tree = renderView(buildState(3, isInAllProjects ? -1 : 0), { isInAllProjects, unreadOnly })
            const values = [...new Set(mockProjectHeader.mock.calls.map(([props]) => props.sticky))]
            act(() => tree.unmount())
            return values
        }

        expect(stickyOf(true, true)).toEqual([true])
        expect(stickyOf(false, true)).toEqual([true])
        expect(stickyOf(true, false)).toEqual([false])
        expect(stickyOf(false, false)).toEqual([false])
    })

    it('caps the amount query at the number of chats it renders in All Projects', () => {
        renderView(buildState(3))

        expect(watchChatsAmount).toHaveBeenCalledTimes(1)
        const [projectId, , , activeTab, visibleAmount] = watchChatsAmount.mock.calls[0]
        expect(projectId).toBe('project-1')
        expect(activeTab).toBe(ALL_TAB)
        // Without this argument the watcher reads the project's entire chats collection.
        expect(visibleAmount).toBe(3)
    })

    it('falls back to the default page size when the user has no configured amount', () => {
        renderView(buildState(undefined, 0), { isInAllProjects: false })

        expect(watchChatsAmount.mock.calls[0][4]).toBe(10)
    })

    it('re-subscribes with a larger cap when the list is expanded', () => {
        // A project with more chats than fit on one page, so the "show more" button is rendered.
        useGetChats.mockReturnValue({ 20260806: [{ id: 'chat-1', lastEditionDate: 1786000000000 }] })
        const state = buildState(undefined, 0)
        useSelector.mockImplementation(selector => selector(state))

        let tree
        act(() => {
            tree = renderer.create(<ChatsByProject project={PROJECT} setChatXProject={jest.fn()} unreadOnly={false} />)
        })

        expect(watchChatsAmount.mock.calls[0][4]).toBe(10)

        // The watcher reports the capped amount (toRender + 1), which is what makes the button show.
        act(() => watchChatsAmount.mock.calls[0][2](11))

        const showMore = tree.root
            .findAllByProps({ expanded: false })
            .find(node => typeof node.props.expand === 'function')
        act(() => showMore.props.expand())

        expect(unwatchChatsAmount).toHaveBeenCalled()
        expect(watchChatsAmount).toHaveBeenCalledTimes(2)
        expect(watchChatsAmount.mock.calls[1][4]).toBe(20)
    })

    it('stops watching on unmount', () => {
        const tree = renderView(buildState(3))
        act(() => tree.unmount())
        expect(unwatchChatsAmount).toHaveBeenCalledTimes(1)
    })
})

describe('ChatsByProject collapse button', () => {
    const ONE_CHAT = { 20260806: [{ id: 'chat-1', lastEditionDate: 1786000000000 }] }

    beforeEach(() => {
        jest.clearAllMocks()
        useGetChats.mockReturnValue({})
    })

    const findContractButtons = tree =>
        tree.root.findAllByProps({ expanded: true }).filter(node => typeof node.props.contract === 'function')

    it('is hidden while the list is still showing its first page', () => {
        // A project with fewer chats than one page: `atEnd` is true, but there is nothing to
        // collapse. Rendering the button here used to drive toRender to 0 and break the list.
        useGetChats.mockReturnValue(ONE_CHAT)
        const state = buildState(undefined, 0)
        useSelector.mockImplementation(selector => selector(state))

        let tree
        act(() => {
            tree = renderer.create(<ChatsByProject project={PROJECT} setChatXProject={jest.fn()} unreadOnly={false} />)
        })
        act(() => watchChatsAmount.mock.calls[0][2](1))

        expect(findContractButtons(tree)).toHaveLength(0)
    })

    // Hiding the button is what actually prevents the underflow; the Math.max clamp in
    // contractChat is defence in depth for a stale press or a changed page size. This guards the
    // resulting invariant end to end: every page size handed to Firestore stays positive.
    it('keeps every requested page size positive across expand and collapse', () => {
        useGetChats.mockReturnValue(ONE_CHAT)
        const state = buildState(undefined, 0)
        useSelector.mockImplementation(selector => selector(state))

        let tree
        act(() => {
            tree = renderer.create(<ChatsByProject project={PROJECT} setChatXProject={jest.fn()} unreadOnly={false} />)
        })

        // Expand to a second page, then collapse twice - one more time than there is to collapse.
        act(() => watchChatsAmount.mock.calls[0][2](11))
        const expandButton = tree.root
            .findAllByProps({ expanded: false })
            .find(node => typeof node.props.expand === 'function')
        act(() => expandButton.props.expand())

        act(() => watchChatsAmount.mock.calls[1][2](21))
        // Grab the handler itself: after the first press the button unmounts, but a double click
        // (or a queued press) can still invoke the same callback a second time.
        const contract = findContractButtons(tree)[0].props.contract
        act(() => contract())
        act(() => contract())

        // Back at the first page the button is gone, and every query stayed positive.
        expect(findContractButtons(tree)).toHaveLength(0)
        const requestedAmounts = watchChatsAmount.mock.calls.map(call => call[4])
        expect(requestedAmounts).toEqual([10, 20, 10])
        requestedAmounts.forEach(amount => expect(amount).toBeGreaterThan(0))
    })
})

describe('ChatsByProject bulk email archive', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        useGetChats.mockReturnValue({})
    })

    it('offers a project-scoped archive on the project line of the Unread filter in All Projects', () => {
        // An All Projects section only renders at all once the project has chats.
        const chats = { 20260806: [{ id: 'chat-1', lastEditionDate: 1786000000000 }] }
        useGetUnreadChats.mockReturnValue({ chats, stickyChats: [], total: 1 })
        const tree = renderView(buildState(3), { unreadOnly: true })

        expect(tree.root.findByProps({ testID: 'archive-unread-emails' }).props.projectId).toBe('project-1')
        expect(tree.root.findByType('ChatsMoreButton').props.projectId).toBe('project-1')
    })

    it('offers it on the project line of a single project view too', () => {
        const tree = renderView(buildState(undefined, 0), { isInAllProjects: false, unreadOnly: true })

        expect(tree.root.findByProps({ testID: 'archive-unread-emails' }).props.projectId).toBe('project-1')
        expect(tree.root.findByType('ChatsMoreButton').props.projectId).toBe('project-1')
    })

    // AT-3448: the topic rows show no emails, so there is nothing to archive there; the "+" takes the place.
    it('offers a new chat instead on the other filters, and says how many chats there are', () => {
        const tree = renderView(buildState(undefined, 0), { isInAllProjects: false })

        expect(tree.root.findAllByProps({ testID: 'archive-unread-emails' })).toHaveLength(0)
        expect(tree.root.findByType('FlatStripButton').props.testID).toBe('add-chat-project-1')
        expect(mockProjectHeader.mock.calls[0][0].amount).toBe(4)
    })
})

// AT-3112: a tag filter with no match in a project hides its whole section in All Projects.
describe('ChatsByProject on a tag filter with no match in the project', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        useGetUnreadChats.mockReturnValue({
            chats: { 20261118: [{ id: 'chat-1', lastEditionDate: 1794989380988 }] },
            stickyChats: [],
            total: 1,
        })
    })

    const sectionDisplay = tree => StyleSheet.flatten(tree.root.findByType(ProjectSection).props.style)?.display
    const reportEmpty = (tree, empty) => {
        const list = tree.root.findAll(node => node.props && node.props.onFilteredEmptyChange)[0]
        act(() => list.props.onFilteredEmptyChange(empty))
    }

    it('hides the section, header included, and keeps the list mounted to bring it back', () => {
        const tree = renderView(buildState(3), { unreadOnly: true })
        expect(sectionDisplay(tree)).not.toBe('none')

        reportEmpty(tree, true)
        expect(sectionDisplay(tree)).toBe('none')
        // Still mounted: its subscriptions notice the filter change or a new matching message.
        expect(JSON.stringify(tree.toJSON())).toContain('UnreadMessagesList')

        reportEmpty(tree, false)
        expect(sectionDisplay(tree)).not.toBe('none')
        act(() => tree.unmount())
    })

    it('keeps the section of the selected project, whose header carries the page navigation', () => {
        const tree = renderView(buildState(undefined, 0), { unreadOnly: true, isInAllProjects: false })
        reportEmpty(tree, true)
        expect(sectionDisplay(tree)).not.toBe('none')
        act(() => tree.unmount())
    })
})
