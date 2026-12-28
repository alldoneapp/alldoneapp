/**
 * @jest-environment jsdom
 */

// AT-3236: the chat tab of a task (and every other ChatBoard chat) draws its messages as chat
// bubbles, as Assistant Mode does: your own on the right, everyone else's on the left. Header
// (avatar, name, time, edit pencil) and content stay inside the bubble; the swipe row around it
// stays opaque (AT-2963, MessageItemQueuedLayout.test.js).

import React from 'react'
import { StyleSheet } from 'react-native'
import renderer, { act } from 'react-test-renderer'

import MessageItem from './MessageItem'
import { CHAT_BUBBLE_MAX_WIDTH } from './chatMessageBubble'

let mockActiveChatMessageId = ''
let mockCreator = { displayName: 'Karsten Wysk', photoURL: { uri: 'avatar.png' }, isProjectUser: true }
let mockLoading = false

jest.mock('react-native-gesture-handler/Swipeable', () => {
    const React = require('react')
    const { View } = require('react-native')
    return React.forwardRef(function Swipeable({ children }, ref) {
        React.useImperativeHandle(ref, () => ({ close: () => {} }))
        return <View testID="swipeable">{children}</View>
    })
})
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            loggedUser: { uid: 'user-1', isAnonymous: false },
            showFloatPopup: 0,
            activeChatMessageId: mockActiveChatMessageId,
            loggedUserProjectsMap: { 'project-2': { id: 'project-2', name: 'Other', color: '#7C70FF' } },
        }),
}))
jest.mock('../../../../redux/actions', () => ({
    setQuotedText: jest.fn(),
    setActiveChatMessageId: jest.fn(),
}))
jest.mock('../../../../utils/SharedHelper', () => ({ accessGranted: () => true }))
jest.mock('../../../ContactsView/Utils/useGetUserPresentationData', () => () => mockCreator)
jest.mock('../../Utils/ChatHelper', () => ({ getTimestampInMilliseconds: value => value }))
jest.mock('./messageLoadingState', () => ({
    ...jest.requireActual('./messageLoadingState'),
    resolveEffectiveMessageLoading: () => mockLoading,
}))
jest.mock('../../../TaskListView/SwipeAreasContainer', () => 'SwipeAreasContainer')
jest.mock('./MessageItemHeader', () => 'MessageItemHeader')
jest.mock('./MessageItemContent', () => 'MessageItemContent')

const renderMessage = message => {
    let tree
    act(() => {
        tree = renderer.create(
            <MessageItem
                chat={{ id: 'chat-1' }}
                projectId="project-1"
                message={{
                    id: 'comment-1',
                    creatorId: 'user-1',
                    commentText: 'Bitte als Chat-Bubbles darstellen.',
                    lastChangeDate: 1,
                    ...message,
                }}
                serverTime={1}
                objectType="tasks"
            />
        )
    })
    return tree
}

const bubbleOf = tree => tree.root.findByProps({ testID: 'message-item-bubble' })
const bubbleStyle = tree => StyleSheet.flatten(bubbleOf(tree).props.style)

describe('MessageItem chat bubbles (AT-3236)', () => {
    beforeEach(() => {
        mockActiveChatMessageId = ''
        mockLoading = false
        mockCreator = { displayName: 'Karsten Wysk', photoURL: { uri: 'avatar.png' }, isProjectUser: true }
    })

    it('draws your own message as a bubble on the right with the header and content inside', () => {
        const tree = renderMessage()
        const style = bubbleStyle(tree)
        expect(style).toEqual(expect.objectContaining({ alignSelf: 'flex-end', maxWidth: CHAT_BUBBLE_MAX_WIDTH }))
        expect(style.backgroundColor).toBeTruthy()
        const bubble = bubbleOf(tree)
        expect(bubble.findByType('MessageItemHeader').props.inBubble).toBe(true)
        expect(bubble.findByType('MessageItemHeader').props.onAccent).toBe(true)
        expect(bubble.findByType('MessageItemContent').props.onAccent).toBe(true)
        expect(bubble.findByType('MessageItemContent').props.bodyContainerStyle).toEqual({ marginLeft: 0 })
    })

    it("draws an assistant's answer and another person's message on the left", () => {
        mockCreator = { displayName: 'Alldone CTO', isAssistant: true }
        expect(bubbleStyle(renderMessage({ creatorId: 'cto', fromAssistant: true })).alignSelf).toBe('flex-start')

        mockCreator = { displayName: 'Daniel', isProjectUser: true }
        expect(bubbleStyle(renderMessage({ creatorId: 'user-2' })).alignSelf).toBe('flex-start')
    })

    it('keeps an answer an assistant wrote in your name on the assistant side', () => {
        mockCreator = { displayName: 'Anna', isAssistant: true }
        expect(bubbleStyle(renderMessage({ creatorId: 'user-1', fromAssistant: true })).alignSelf).toBe('flex-start')
    })

    it('shows a live Thinking card at the bubble width without a bubble around it', () => {
        mockCreator = { displayName: 'Alldone CTO', isAssistant: true }
        mockLoading = true
        const style = bubbleStyle(
            renderMessage({
                creatorId: 'cto',
                fromAssistant: true,
                isLoading: true,
                assistantRun: { kind: 'chat', status: 'running' },
            })
        )
        expect(style).toEqual(expect.objectContaining({ alignSelf: 'flex-start', width: CHAT_BUBBLE_MAX_WIDTH }))
        expect(style.backgroundColor).toBeUndefined()
        expect(style.borderWidth).toBeUndefined()
    })

    it('keeps a plain loading text (no chat run) in its bubble', () => {
        mockCreator = { displayName: 'Alldone CTO', isAssistant: true }
        mockLoading = true
        const style = bubbleStyle(renderMessage({ creatorId: 'cto', fromAssistant: true, isLoading: true }))
        expect(style.backgroundColor).toBeTruthy()
        expect(style.width).toBeUndefined()
    })

    it('gives the edit composer the full row width while the message is being edited', () => {
        mockActiveChatMessageId = 'comment-1'
        expect(bubbleStyle(renderMessage())).toEqual({ alignSelf: 'stretch' })
        expect(renderMessage().root.findByType('MessageItemHeader').props.onAccent).toBe(false)
        mockActiveChatMessageId = 'another-message'
        expect(bubbleStyle(renderMessage()).alignSelf).toBe('flex-end')
    })
    // AT-3395
    it('tints a message about another project and names that project in the header', () => {
        mockCreator = { displayName: 'Anna', isAssistant: true }
        const answer = { creatorId: 'anna', fromAssistant: true }
        const plain = bubbleStyle(renderMessage(answer))
        const about = projectId =>
            renderMessage({ ...answer, sourceObject: { projectId, objectType: 'tasks', objectId: 't1' } })

        const tree = about('project-2')
        const tinted = bubbleStyle(tree)
        expect(tinted.backgroundColor).not.toBe(plain.backgroundColor)
        expect(tinted.borderColor).not.toBe(plain.borderColor)
        // Side, shape and size still say who is speaking.
        const { backgroundColor, borderColor } = plain
        expect({ ...tinted, backgroundColor, borderColor }).toEqual(plain)
        expect(tree.root.findByType('MessageItemHeader').props.foreignProject).toMatchObject({ name: 'Other' })

        for (const same of ['project-1', 'unknown-project']) {
            expect(bubbleStyle(about(same))).toEqual(plain)
            expect(about(same).root.findByType('MessageItemHeader').props.foreignProject).toBeNull()
        }
    })
})
