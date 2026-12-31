/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { useSelector } from 'react-redux'

import ChatListRow, { getChatPreviewText } from './ChatListRow'
import ChatUnreadEmailsSource from './ChatUnreadEmailsSource'
import { onOpenChat } from './Utils/ChatHelper'

jest.mock('react-redux', () => ({ useSelector: jest.fn() }))
jest.mock('./ChatUnreadEmailsSource', () => jest.fn(() => null))
jest.mock('./Utils/ChatHelper', () => ({ onOpenChat: jest.fn() }))
jest.mock('../TaskListView/FlatText', () => 'FlatText')
jest.mock('../TaskListView/TaskHierarchy', () => ({ useTaskHierarchyBackground: () => undefined }))
jest.mock('../UIComponents/ProjectMoveIndicator', () => () => null)
jest.mock('../Icon', () => () => null)
jest.mock('../../assets/svg/SVGGenericUser', () => () => null)
jest.mock('../ModalsManager/modalsManager', () => ({ exitsOpenModals: () => false }))
jest.mock('../../utils/HelperFunctions', () => ({ dismissAllPopups: jest.fn() }))
jest.mock('../ContactsView/Utils/useGetUserPresentationData', () => id => ({ displayName: `Name ${id}` }))
jest.mock('../UIComponents/FloatModals/DateFormatPickerModal', () => ({
    getDateFormat: () => 'DD.MM.YYYY',
    getTimeFormat: () => 'HH:mm',
}))
jest.mock('../../i18n/TranslationService', () => ({ translate: text => text }))

const PROJECT = { id: 'project-1', index: 0 }
const CHAT = {
    id: 'chat-1',
    title: 'A chat',
    lastEditionDate: new Date(2026, 11, 30, 18, 5).getTime(),
    type: 'topics',
    stickyData: { days: 0 },
    commentsData: { lastComment: 'See **you** at six', lastCommentOwnerId: 'user-2' },
    hasStar: '#FFFFFF',
    members: ['user-1', 'user-3'],
}
const FOLLOWED = { totalFollowed: 1, totalUnfollowed: 0, followedNotifications: [{ commentId: 'f1', date: 1 }] }
const UNFOLLOWED = { totalFollowed: 0, totalUnfollowed: 1, unfollowedNotifications: [{ commentId: 'u1', date: 1 }] }

const buildState = (notifications, isLoadingData = 0) => ({
    loggedUser: { uid: 'user-1' },
    isLoadingData,
    showFloatPopup: 0,
    projectChatNotifications: { 'project-1': { 'chat-1': notifications } },
})

const renderRow = (notifications, chat = CHAT, props = {}) => {
    const state = buildState(notifications)
    useSelector.mockImplementation(selector => selector(state))
    let tree
    act(() => {
        tree = renderer.create(<ChatListRow chat={chat} project={PROJECT} openEditModal={jest.fn()} {...props} />)
    })
    return tree
}
const texts = tree => tree.root.findAllByType('FlatText').map(node => node.props.children)
const byId = (tree, testID) => tree.root.findAll(node => node.props.testID === testID)

describe('ChatListRow (AT-3448)', () => {
    beforeEach(() => jest.clearAllMocks())

    it('shows the title, the last message with its writer, and the time', () => {
        const tree = renderRow(undefined)
        expect(texts(tree)).toEqual(['A chat', 'Name user-2: See you at six'])
        expect(byId(tree, 'flat-row-right')[0].props.children).toBe('18:05')
    })

    it('calls the signed-in user "You" and leaves the line out without a message', () => {
        const own = { ...CHAT, commentsData: { lastComment: 'Done', lastCommentOwnerId: 'user-1' } }
        expect(texts(renderRow(undefined, own))[1]).toBe('You: Done')
        expect(texts(renderRow(undefined, { ...CHAT, commentsData: null }))).toEqual(['A chat'])
        expect(getChatPreviewText({ comment: '', isOwn: false, ownerName: 'Anna' })).toBe('')
    })

    it('marks a chat with unread messages with one dot and hands its emails to the read sync', () => {
        const tree = renderRow(FOLLOWED)
        expect(byId(tree, 'flat-row-unread').length).toBeGreaterThan(0)
        expect(ChatUnreadEmailsSource.mock.calls[0][0]).toEqual(
            expect.objectContaining({ projectId: 'project-1', chat: CHAT, unreadCommentIds: ['f1'] })
        )
    })

    it('marks unfollowed messages too, and nothing in a read chat', () => {
        expect(byId(renderRow(UNFOLLOWED), 'flat-row-unread').length).toBeGreaterThan(0)
        ChatUnreadEmailsSource.mockClear()
        expect(byId(renderRow({ totalFollowed: 0, totalUnfollowed: 0 }), 'flat-row-unread')).toHaveLength(0)
        expect(ChatUnreadEmailsSource).not.toHaveBeenCalled()
    })

    it('opens the chat from the row and the editor from the avatar', () => {
        const openEditModal = jest.fn()
        const tree = renderRow(undefined, CHAT, { openEditModal })
        act(() => byId(tree, 'flat-chat-row')[0].props.onPress())
        expect(onOpenChat).toHaveBeenCalledWith('project-1', CHAT)
        act(() => byId(tree, 'flat-row-leading')[0].props.onPress())
        expect(openEditModal).toHaveBeenCalledTimes(1)
    })

    // AT-2200: the global loading counter steps through many values while All projects loads.
    it('does not subscribe to the loading counter', () => {
        const selectors = []
        const state = buildState(FOLLOWED, 1)
        useSelector.mockImplementation(selector => {
            selectors.push(selector)
            return selector(state)
        })
        act(() => {
            renderer.create(<ChatListRow chat={CHAT} project={PROJECT} />)
        })
        selectors.forEach(selector => expect(selector({ ...state, isLoadingData: 0 })).toBe(selector(state)))
    })
})
