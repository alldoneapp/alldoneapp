/**
 * @jest-environment jsdom
 */
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'

import useChatAutoScroll from './useChatAutoScroll'
import { AWAY_FROM_END_DELAY_MS } from './useAwayFromChatEnd'
import { JUMP_REST_MS } from '../../components/ChatsView/Utils/chatEnd'

jest.mock('../../components/UIComponents/Ghosts/ghostAnimation', () => ({ useReducedMotion: () => false }))

// AT-3438: the floating arrow back to the newest message.
const VIEWPORT = 500
let node
let geometry
let chat
let tree

const Harness = () => {
    const scrollViewRef = React.useRef({
        getScrollableNode: () => node,
        scrollToEnd: () => (node.scrollTop = geometry.content - geometry.viewport),
        scrollTo: ({ y }) => (node.scrollTop = y),
    })
    chat = useChatAutoScroll({ scrollViewRef, newestMessageSignal: 'm1:1' })
    return null
}

const gap = () => geometry.content - geometry.viewport - node.scrollTop
const report = () =>
    act(() =>
        chat.handleScrollPosition({
            scrollY: node.scrollTop,
            contentHeight: geometry.content,
            viewportHeight: geometry.viewport,
        })
    )
const scrollTo = top => {
    node.scrollTop = top
    report()
}
const wait = ms => act(() => jest.advanceTimersByTime(ms))

beforeEach(() => {
    jest.useFakeTimers()
    geometry = { content: 2000, viewport: VIEWPORT }
    node = document.createElement('div')
    document.body.appendChild(node)
    Object.defineProperty(node, 'scrollHeight', { get: () => geometry.content })
    Object.defineProperty(node, 'clientHeight', { get: () => geometry.viewport })
    act(() => {
        tree = TestRenderer.create(<Harness />)
    })
    wait(1)
    report()
})

afterEach(() => {
    act(() => tree.unmount())
    node.remove()
    jest.useRealTimers()
})

it('offers the way back a few pixels from the end, and drops it at the end at once', () => {
    wait(1000)
    expect(chat.awayFromEnd).toBe(false)
    scrollTo(1480)
    wait(AWAY_FROM_END_DELAY_MS)
    expect(chat.awayFromEnd).toBe(true)
    scrollTo(1500)
    expect(chat.awayFromEnd).toBe(false)
})

it('stays away while the chat follows an answer that grows', () => {
    for (let i = 0; i < 20; i++) {
        geometry.content += 40
        wait(16)
        act(() => chat.handleContentSizeChange(300, geometry.content))
        report()
        wait(100)
        expect(chat.awayFromEnd).toBe(false)
    }
    expect(gap()).toBe(0)
})

it('jumps to an end that moves on the way, whatever momentum reports', () => {
    scrollTo(200)
    wait(200)
    act(() => chat.jumpToLatest())
    expect(chat.awayFromEnd).toBe(false)
    wait(60)
    geometry.content += 700
    act(() => chat.handleContentSizeChange(300, geometry.content))
    scrollTo(node.scrollTop - 30)
    wait(2000)
    expect(gap()).toBe(0)
    expect(chat.isPinned()).toBe(true)
    expect(chat.awayFromEnd).toBe(false)

    // Over: the position is the reader's again.
    wait(JUMP_REST_MS)
    scrollTo(900)
    wait(200)
    expect(node.scrollTop).toBe(900)
    expect(chat.isPinned()).toBe(false)
    expect(chat.awayFromEnd).toBe(true)
})

it('lets the reader take over during the jump', () => {
    scrollTo(200)
    act(() => chat.jumpToLatest())
    wait(40)
    act(() => {
        node.dispatchEvent(new Event('touchstart'))
    })
    const top = node.scrollTop
    wait(1000)
    expect(node.scrollTop).toBe(top)
    expect(chat.isPinned()).toBe(false)
    expect(chat.awayFromEnd).toBe(true)
})

// Opening the keyboard at the end: the scroll event comes before the layout report.
it('follows the end when the viewport shrinks, instead of reading it as the reader scrolling', () => {
    geometry.viewport = 280
    report()
    expect(gap()).toBe(0)
    expect(chat.isPinned()).toBe(true)
})

it('still reads scrolling up during such a change as the reader', () => {
    geometry.viewport = 280
    scrollTo(1300)
    expect(node.scrollTop).toBe(1300)
    expect(chat.isPinned()).toBe(false)
})
