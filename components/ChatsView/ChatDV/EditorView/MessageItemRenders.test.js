/**
 * @jest-environment jsdom
 */

// AT-3457: a row of the chat renders when something about it changes, and only then. It used to render
// every second with the whole chat, which also hid that parts of it never subscribed to what they show.

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Provider } from 'react-redux'
import { createStore } from 'redux'

import MessageItem from './MessageItem'
import { ASSISTANT_LOADING_TIMEOUT_MS } from './messageLoadingState'

const mockHeader = jest.fn()
jest.mock('react-native-gesture-handler/Swipeable', () => {
    const React = require('react')
    const { View } = require('react-native')
    return React.forwardRef(function Swipeable({ children, enabled }, ref) {
        React.useImperativeHandle(ref, () => ({ close: () => {} }))
        return (
            <View testID="swipeable" enabled={enabled}>
                {children}
            </View>
        )
    })
})
jest.mock('../../../../redux/actions', () => ({ setQuotedText: jest.fn(), setActiveChatMessageId: jest.fn() }))
jest.mock('../../../../utils/SharedHelper', () => ({ accessGranted: user => !user.isAnonymous }))
jest.mock('../../../ContactsView/Utils/useGetUserPresentationData', () => () => ({ displayName: 'Ada' }))
jest.mock('../../../TaskListView/SwipeAreasContainer', () => 'SwipeAreasContainer')
jest.mock('./MessageItemHeader', () => props => {
    mockHeader(props)
    return null
})
jest.mock('./MessageItemContent', () => 'MessageItemContent')
jest.mock('./MessageSendStatus', () => 'MessageSendStatus')

const initial = { loggedUser: { uid: 'user-1', gold: 1 }, activeChatMessageId: '', loggedUserProjectsMap: {} }
const chat = { id: 'chat-1', type: 'tasks' }
let store
const element = message => (
    <Provider store={store}>
        <MessageItem chat={chat} projectId="project-1" message={message} objectType="tasks" />
    </Provider>
)
const message = { id: 'm1', creatorId: 'user-1', commentText: 'Hi', lastChangeDate: 1 }
const mount = value => {
    let tree
    act(() => {
        tree = renderer.create(element(value))
    })
    return tree
}

beforeEach(() => {
    store = createStore((state = initial, action) => ({ ...state, ...action.patch }))
    mockHeader.mockClear()
})

it('stays still when the chat around it renders, the user earns Gold or another message is edited', () => {
    const tree = mount(message)
    mockHeader.mockClear()
    act(() => tree.update(element(message)))
    act(() => void store.dispatch({ type: 'x', patch: { loggedUser: { uid: 'user-1', gold: 2 } } }))
    act(() => void store.dispatch({ type: 'x', patch: { activeChatMessageId: 'm2' } }))
    expect(mockHeader).not.toHaveBeenCalled()
    act(() => tree.update(element({ ...message, commentText: 'Changed' })))
    expect(mockHeader).toHaveBeenCalledTimes(1)
})

it('can be swiped from the start, and not while it is being edited', () => {
    const tree = mount(message)
    const enabled = () => tree.root.findByProps({ testID: 'swipeable' }).props.enabled
    expect(enabled()).toBe(true)
    act(() => tree.root.findByType('MessageItemContent').props.onEditToggle(true))
    expect(enabled()).toBe(false)
    act(() => tree.root.findByType('MessageItemContent').props.onEditToggle(false))
    expect(enabled()).toBe(true)
})

it('stops showing a dead answer as loading by itself', () => {
    jest.useFakeTimers()
    try {
        const tree = mount({ ...message, isLoading: true, lastChangeDate: Date.now() })
        const loading = () => tree.root.findByType('MessageItemContent').props.isLoading
        expect(loading()).toBe(true)
        act(() => jest.advanceTimersByTime(ASSISTANT_LOADING_TIMEOUT_MS - 1000))
        expect(loading()).toBe(true)
        act(() => jest.advanceTimersByTime(1100))
        expect(loading()).toBe(false)
    } finally {
        jest.useRealTimers()
    }
})
