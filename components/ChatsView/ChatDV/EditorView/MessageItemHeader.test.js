/**
 * @jest-environment jsdom
 */

import React from 'react'
import { StyleSheet, Text } from 'react-native'
import renderer from 'react-test-renderer'

import MessageItemHeader from './MessageItemHeader'
import AssistantAvatar from '../../../AdminPanel/Assistants/AssistantAvatar'
import MessageSendStatus from './MessageSendStatus'
import { createServerClock } from '../../../../hooks/Chats/useServerClock'

jest.mock('../../../../i18n/TranslationService', () => ({
    translate: (value, params = {}) =>
        value === 'Actor via MCP client' ? `${params.name} (via ${params.client})` : value,
}))

jest.mock('../../../../utils/BackendBridge', () => ({}))

jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
}))

jest.mock('../../Utils/ChatHelper', () => ({ parseLastEdited: () => 'now' }))

jest.mock('../../../ContactsView/Utils/ContactsHelper', () => ({
    navigateToUserProfile: jest.fn(),
}))

jest.mock('../../../../utils/NavigationService', () => ({
    navigate: jest.fn(),
}))

jest.mock('../../../../redux/actions', () => ({
    setSelectedNavItem: jest.fn(),
}))

jest.mock('../../../AdminPanel/Assistants/assistantsHelper', () => ({
    getAssistantProjectId: jest.fn(),
}))

describe('MessageItemHeader', () => {
    const defaultProps = {
        projectId: 'project-1',
        message: {
            id: 'comment-1',
            creatorId: 'user-1',
            lastChangeDate: 1,
        },
        serverClock: createServerClock(1),
        creatorData: {
            photoURL: { uri: 'avatar.png' },
            displayName: 'Ada',
            isProjectUser: true,
            isUnknownUser: false,
        },
        onEditPress: jest.fn(),
        editDisabled: true,
        accessGranted: true,
    }

    test.each(['carl.png', { uri: 'carl.png' }, undefined])(
        'uses the assistant avatar before the name (%s)',
        photoURL => {
            const tree = renderer.create(
                <MessageItemHeader
                    {...defaultProps}
                    message={{ ...defaultProps.message, creatorId: 'carl' }}
                    creatorData={{ displayName: 'Carl', isAssistant: true, photoURL }}
                />
            )
            const header = tree.root.findByProps({ testID: 'message-item-header' })
            expect(header.findByType(AssistantAvatar).props).toEqual(
                expect.objectContaining({
                    assistantId: 'carl',
                    photoURL: photoURL?.uri || photoURL,
                    size: 24,
                })
            )
        }
    )

    test('places a new email badge at the right of the comment header', () => {
        const tree = renderer.create(<MessageItemHeader {...defaultProps} linkedEmailNew />)
        const header = tree.root.findByProps({ testID: 'message-item-header' })
        const badge = header.findByProps({ testID: 'email-new-badge' })

        expect(StyleSheet.flatten(badge.props.style)).toEqual(
            expect.objectContaining({
                marginLeft: 'auto',
                marginRight: 8,
            })
        )
    })

    test('does not render the badge for other comments', () => {
        const tree = renderer.create(<MessageItemHeader {...defaultProps} linkedEmailNew={false} />)

        expect(tree.root.findAllByProps({ testID: 'email-new-badge' })).toHaveLength(0)
    })

    const headerName = tree =>
        tree.root
            .findAllByType(Text)
            .map(node => node.props.children)
            .find(children => typeof children === 'string' && children.startsWith('Ada'))

    test('shows a comment an MCP client wrote under the user, with the client', () => {
        const tree = renderer.create(
            <MessageItemHeader
                {...defaultProps}
                message={{ ...defaultProps.message, via: 'mcp', viaClient: 'Claude' }}
            />
        )
        expect(headerName(tree)).toBe('Ada (via Claude)')
    })

    test("shows the user's own comment under their name alone", () => {
        const tree = renderer.create(<MessageItemHeader {...defaultProps} />)
        expect(headerName(tree)).toBe('Ada')
    })

    // AT-3236: inside a chat bubble MessageItem shows the queued note on its own line.
    test('leaves the queued note to the bubble, but keeps the sync status inline', () => {
        const queued = { id: 'p1', userId: 'user-1', status: 'queued' }
        const pending = { id: 'p2', userId: 'user-1', status: 'pending' }
        const statusOf = (pendingSend, inBubble) =>
            renderer
                .create(
                    <MessageItemHeader
                        {...defaultProps}
                        message={{ ...defaultProps.message, pendingSend }}
                        inBubble={inBubble}
                    />
                )
                .root.findAllByType(MessageSendStatus)
        expect(statusOf(queued, true)).toHaveLength(0)
        expect(statusOf(queued, false)).toHaveLength(1)
        expect(statusOf(pending, true)).toHaveLength(1)
    })

    test('drops the top margin in a bubble, whose inset replaces it', () => {
        const style = inBubble =>
            StyleSheet.flatten(
                renderer
                    .create(<MessageItemHeader {...defaultProps} inBubble={inBubble} />)
                    .root.findByProps({ testID: 'message-item-header' }).props.style
            )
        expect(style(false).marginTop).toBe(8)
        expect(style(true).marginTop).toBe(0)
    })
})
