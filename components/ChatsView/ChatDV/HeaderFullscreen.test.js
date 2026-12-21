import React from 'react'
import renderer from 'react-test-renderer'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import ChatHeader from './Header'
import UserHeader from '../../UserDetailedView/Header/Header'
import SharedHelper from '../../../utils/SharedHelper'
import { useDetailViewInColumn } from '../../TopBar/StatusColumn/DetailViewStatusColumn'
import { DV_TAB_CHAT_BOARD, DV_TAB_USER_CHAT } from '../../../utils/TabNavigationConstants'

// AT-3307: the fullscreen chat no longer shows the "active assistant" bar (close, assistant avatar
// and name, Gold) above the messages, in any detail view. The header is just the title then, with
// no wrapper or reserved height left behind; the assistant stays named on each of its messages.

jest.mock('react-redux', () => ({ useSelector: jest.fn() }))
jest.mock('../../../utils/SharedHelper', () => ({ accessGranted: jest.fn() }))
jest.mock('../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('./BackButton', () => () => null)
jest.mock('./TagList', () => () => null)
jest.mock('./ChatTitle', () => () => null)
jest.mock('./ChatTitleEdition', () => () => null)
jest.mock('../../UserDetailedView/Header/UserTitle', () => () => null)
jest.mock('../../UserDetailedView/Header/Indicator', () => () => null)
jest.mock('../../UserDetailedView/Header/BackButton', () => () => null)
jest.mock('../../UserDetailedView/Header/TagList', () => () => null)
jest.mock('../../TopBar/StatusColumn/DetailViewStatusColumn', () => ({
    __esModule: true,
    default: ({ children }) => children,
    DETAIL_COLUMN_ACTIONS: 'actions',
    DETAIL_COLUMN_BACK: 'back',
    StatusColumnSlot: ({ children }) => (typeof children === 'function' ? children(32) : children),
    StatusColumnIconButton: 'StatusColumnIconButton',
    useDetailViewInColumn: jest.fn(() => false),
}))

const setState = (selectedNavItem, accessGranted) => {
    useSelector.mockImplementation(selector =>
        selector({
            loggedUser: { uid: 'user-1', isAnonymous: !accessGranted },
            smallScreenNavigation: false,
            isMiddleScreen: false,
            selectedNavItem,
        })
    )
    SharedHelper.accessGranted.mockReturnValue(accessGranted)
}

const chat = { id: 'chat-1', title: 'Synthetic topic' }

describe('topic chat header in fullscreen (AT-3307)', () => {
    const render = (isFullscreen, { inColumn = false, accessGranted = true } = {}) => {
        setState(DV_TAB_CHAT_BOARD, accessGranted)
        useDetailViewInColumn.mockReturnValue(inColumn)
        return renderer.create(
            <ChatHeader
                projectId="project-1"
                chat={chat}
                assistantId="assistant-1"
                isFullscreen={isFullscreen}
                setFullscreen={jest.fn()}
            />
        )
    }

    it('renders only the title row for a member: no assistant bar and no empty wrapper under it', () => {
        const tree = render(true)
        const topLevel = tree.toJSON()

        // The fragment is one element now (the title row); before, a padded bar row followed it.
        expect(Array.isArray(topLevel)).toBe(false)
        expect(tree.root.findAllByType('StatusColumnIconButton')).toHaveLength(0)
        expect(
            tree.root.findAllByType(View).some(view => StyleSheet.flatten(view.props.style)?.paddingTop === 32)
        ).toBe(false)
    })

    it('keeps the exit-fullscreen X in the iPhone Duo status column', () => {
        const tree = render(true, { inColumn: true })
        const [button] = tree.root.findAllByType('StatusColumnIconButton')

        expect(button.props.icon).toBe('x')
        expect(button.props.testID).toBe('chat-exit-fullscreen')
    })

    it('keeps the tag row outside fullscreen', () => {
        const tree = render(false)

        expect(Array.isArray(tree.toJSON())).toBe(true)
    })
})

describe('user chat header in fullscreen (AT-3307)', () => {
    const render = (isFullscreen, accessGranted) => {
        setState(DV_TAB_USER_CHAT, accessGranted)
        return renderer.create(
            <UserHeader
                contact={{ uid: 'user-2', assistantId: 'assistant-1' }}
                project={{ id: 'project-1', index: 0 }}
                isFullscreen={isFullscreen}
                setFullscreen={jest.fn()}
            />
        )
    }

    it.each([
        ['a project member', true],
        ['a shared viewer', false],
    ])('releases the 140px the assistant bar used to reserve for %s', (description, accessGranted) => {
        const tree = render(true, accessGranted)
        const [header, titleRow] = tree.root.findAllByType(View)

        // AT-3337: the regular header is a minimum height (a long name wraps), so fullscreen drops it.
        expect(StyleSheet.flatten(header.props.style).minHeight).toBe(0)
        expect(StyleSheet.flatten(header.props.style).height).toBeUndefined()
        expect(StyleSheet.flatten(header.props.style).paddingBottom).toBe(0)
        expect(StyleSheet.flatten(titleRow.props.style).paddingBottom).toBe(8)
        expect(header.props.children.filter(Boolean)).toHaveLength(1)
    })

    it('keeps the regular header height outside fullscreen, growing for a wrapped name (AT-3337)', () => {
        const tree = render(false, true)
        const header = tree.root.findAllByType(View)[0]

        expect(StyleSheet.flatten(header.props.style).minHeight).toBe(140)
        expect(StyleSheet.flatten(header.props.style).height).toBeUndefined()
    })
})
