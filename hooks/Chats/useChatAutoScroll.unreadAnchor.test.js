/**
 * @jest-environment jsdom
 */

// AT-3309: a chat opened with unread messages opens at the first of them and keeps it near the top
// while messages load late and the read state clears; it never drops to the newest message on its
// own. Without unread messages it opens on the newest message as always (AT-2439).

import React from 'react'
import renderer, { act } from 'react-test-renderer'

import useChatAutoScroll from './useChatAutoScroll'
import useOpeningUnreadBoundary from './useOpeningUnreadBoundary'
import { UNREAD_ANCHOR_TOP_GAP } from '../../components/ChatsView/Utils/openingUnreadBoundary'

const SCROLLER_TOP = 100

const makeScroller = () => {
    const node = document.createElement('div')
    node.scrollTop = 0
    node.getBoundingClientRect = () => ({ top: SCROLLER_TOP })
    const scrollView = {
        scrollTo: jest.fn(({ y }) => {
            node.scrollTop = y
        }),
        scrollToEnd: jest.fn(),
        getScrollableNode: () => node,
    }
    return { node, scrollViewRef: { current: scrollView }, scrollView }
}

// The marker sits `offset` px from the top of the scroll content.
const makeMarker = (scroller, offset) => {
    const marker = { offset }
    marker.getBoundingClientRect = () => ({ top: SCROLLER_TOP + marker.offset - scroller.node.scrollTop })
    return marker
}

const lastScrollY = scrollView => scrollView.scrollTo.mock.calls[scrollView.scrollTo.mock.calls.length - 1]?.[0]?.y

let api
const Harness = ({ scrollViewRef, newestMessageSignal, unreadAnchor }) => {
    api = useChatAutoScroll({ scrollViewRef, newestMessageSignal, unreadAnchor })
    return null
}

// The same hooks wired the way RichCommentModal and ChatBoard do.
let boundary
const ChatHarness = ({ scrollViewRef, threadKey, chatNotifications, messages, markerRef }) => {
    boundary = useOpeningUnreadBoundary(threadKey, chatNotifications, messages)
    const last = messages[messages.length - 1]
    api = useChatAutoScroll({
        scrollViewRef,
        newestMessageSignal: `${last?.id || ''}`,
        unreadAnchor: { id: boundary.firstUnreadId, pending: boundary.pending, ref: markerRef },
    })
    return null
}
const loadedThread = (...ids) =>
    Object.assign(
        ids.map(id => ({ id })),
        { loaded: true }
    )
const loadingThread = (...ids) =>
    Object.assign(
        ids.map(id => ({ id })),
        { loaded: false }
    )
const unreadNotifications = ids => ({
    followedCommentIds: ids,
    unfollowedCommentIds: [],
    totalFollowed: ids.length,
    totalUnfollowed: 0,
})

describe('useChatAutoScroll opening at the first unread message (AT-3309)', () => {
    let tree
    beforeEach(() => {
        jest.useFakeTimers()
        api = null
        boundary = null
    })
    afterEach(() => {
        act(() => tree?.unmount())
        tree = null
        jest.useRealTimers()
    })

    it('opens a chat without unread messages on the newest message, unchanged', () => {
        const scroller = makeScroller()
        act(() => {
            tree = renderer.create(<Harness scrollViewRef={scroller.scrollViewRef} newestMessageSignal="m5" />)
        })
        act(() => jest.runAllTimers())
        expect(scroller.scrollView.scrollToEnd).toHaveBeenCalled()
        act(() => api.handleContentSizeChange(300, 1200))
        expect(scroller.scrollView.scrollToEnd).toHaveBeenCalledTimes(2)
        expect(scroller.scrollView.scrollTo).not.toHaveBeenCalled()
    })

    it('puts the first of several unread messages near the top and never scrolls to the end', () => {
        const scroller = makeScroller()
        const markerRef = { current: makeMarker(scroller, 640) }
        const anchor = { id: 'c3', pending: false, ref: markerRef }
        act(() => {
            tree = renderer.create(
                <Harness scrollViewRef={scroller.scrollViewRef} newestMessageSignal="c5" unreadAnchor={anchor} />
            )
        })
        act(() => jest.runAllTimers())
        expect(lastScrollY(scroller.scrollView)).toBe(640 - UNREAD_ANCHOR_TOP_GAP)
        expect(scroller.scrollView.scrollToEnd).not.toHaveBeenCalled()
        expect(api.isHoldingAnchor()).toBe(true)
        // The browser reports our own alignment: that is not the reader leaving.
        act(() => api.handleScrollPosition({ scrollY: 632, contentHeight: 1400, viewportHeight: 400 }))
        expect(api.isHoldingAnchor()).toBe(true)
        expect(api.hasNewMessagesBelow).toBe(false)
    })

    it('holds the position while the thread loads late, then aligns to the anchor', () => {
        const scroller = makeScroller()
        const markerRef = { current: null }
        act(() => {
            tree = renderer.create(
                <Harness
                    scrollViewRef={scroller.scrollViewRef}
                    newestMessageSignal=""
                    unreadAnchor={{ id: null, pending: true, ref: markerRef }}
                />
            )
        })
        act(() => jest.runAllTimers())
        // Messages arrive in steps; nothing pins to the newest one meanwhile.
        act(() => api.handleContentSizeChange(300, 400))
        act(() => api.handleContentSizeChange(300, 900))
        expect(scroller.scrollView.scrollToEnd).not.toHaveBeenCalled()

        markerRef.current = makeMarker(scroller, 300)
        act(() => {
            tree.update(
                <Harness
                    scrollViewRef={scroller.scrollViewRef}
                    newestMessageSignal="c5"
                    unreadAnchor={{ id: 'c3', pending: false, ref: markerRef }}
                />
            )
        })
        act(() => jest.runAllTimers())
        expect(lastScrollY(scroller.scrollView)).toBe(300 - UNREAD_ANCHOR_TOP_GAP)

        // Older messages and images load above the anchor and push it down: it is re-aligned.
        markerRef.current.offset = 820
        act(() => api.handleContentSizeChange(300, 1500))
        expect(lastScrollY(scroller.scrollView)).toBe(820 - UNREAD_ANCHOR_TOP_GAP)
        // The viewport changes (keyboard, composer): still the anchor, not the end.
        markerRef.current.offset = 830
        act(() => api.handleViewportLayout())
        expect(lastScrollY(scroller.scrollView)).toBe(830 - UNREAD_ANCHOR_TOP_GAP)
        expect(scroller.scrollView.scrollToEnd).not.toHaveBeenCalled()
    })

    it('opens normally when the thread loads without the unread messages it waited for', () => {
        const scroller = makeScroller()
        act(() => {
            tree = renderer.create(
                <Harness
                    scrollViewRef={scroller.scrollViewRef}
                    newestMessageSignal=""
                    unreadAnchor={{ id: null, pending: true, ref: { current: null } }}
                />
            )
        })
        act(() => {
            tree.update(
                <Harness
                    scrollViewRef={scroller.scrollViewRef}
                    newestMessageSignal="c2"
                    unreadAnchor={{ id: null, pending: false, ref: { current: null } }}
                />
            )
        })
        act(() => jest.runAllTimers())
        expect(scroller.scrollView.scrollToEnd).toHaveBeenCalled()
        expect(api.isHoldingAnchor()).toBe(false)
    })

    it.each(['wheel', 'touchstart', 'keydown', 'mousedown'])(
        'hands the thread to the reader on their own input (%s)',
        type => {
            const scroller = makeScroller()
            const markerRef = { current: makeMarker(scroller, 640) }
            act(() => {
                tree = renderer.create(
                    <Harness
                        scrollViewRef={scroller.scrollViewRef}
                        newestMessageSignal="c5"
                        unreadAnchor={{ id: 'c3', pending: false, ref: markerRef }}
                    />
                )
            })
            act(() => jest.runAllTimers())
            const alignments = scroller.scrollView.scrollTo.mock.calls.length

            act(() => {
                scroller.node.dispatchEvent(new Event(type))
            })
            expect(api.isHoldingAnchor()).toBe(false)
            markerRef.current.offset = 900
            act(() => api.handleContentSizeChange(300, 1600))
            expect(scroller.scrollView.scrollTo).toHaveBeenCalledTimes(alignments)
            // Reaching the newest message by hand re-arms the normal follow.
            act(() => api.handleScrollPosition({ scrollY: 1200, contentHeight: 1600, viewportHeight: 400 }))
            act(() => api.handleContentSizeChange(300, 1700))
            expect(scroller.scrollView.scrollToEnd).toHaveBeenCalledTimes(1)
        }
    )

    it('sending a message ends the hold and goes to the newest message', () => {
        const scroller = makeScroller()
        const markerRef = { current: makeMarker(scroller, 640) }
        act(() => {
            tree = renderer.create(
                <Harness
                    scrollViewRef={scroller.scrollViewRef}
                    newestMessageSignal="c5"
                    unreadAnchor={{ id: 'c3', pending: false, ref: markerRef }}
                />
            )
        })
        act(() => api.pinToBottom({ animated: true }))
        expect(scroller.scrollView.scrollToEnd).toHaveBeenCalledWith({ animated: true })
        expect(api.isHoldingAnchor()).toBe(false)
    })

    it('keeps the opening boundary and position through the read transition and late messages', () => {
        const scroller = makeScroller()
        const markerRef = { current: null }
        const props = { scrollViewRef: scroller.scrollViewRef, threadKey: 'p1:t1', markerRef }
        const notifications = unreadNotifications(['c3', 'c4', 'c5'])

        // Opened from the unread popup; the thread has not arrived yet.
        act(() => {
            tree = renderer.create(
                <ChatHarness {...props} chatNotifications={notifications} messages={loadingThread()} />
            )
        })
        expect(boundary).toEqual({ firstUnreadId: null, pending: true })

        // Opening marks the chat read: the unread state empties before the thread lands.
        act(() => {
            tree.update(<ChatHarness {...props} chatNotifications={undefined} messages={loadingThread()} />)
        })
        expect(boundary.pending).toBe(true)

        // A first, partial snapshot (only the newest messages), then the full thread.
        markerRef.current = makeMarker(scroller, 200)
        act(() => {
            tree.update(<ChatHarness {...props} chatNotifications={undefined} messages={loadingThread('c4', 'c5')} />)
        })
        act(() => jest.runAllTimers())
        expect(boundary.firstUnreadId).toBe('c4')
        expect(lastScrollY(scroller.scrollView)).toBe(200 - UNREAD_ANCHOR_TOP_GAP)

        markerRef.current.offset = 520
        act(() => {
            tree.update(
                <ChatHarness
                    {...props}
                    chatNotifications={undefined}
                    messages={loadedThread('c1', 'c2', 'c3', 'c4', 'c5')}
                />
            )
        })
        act(() => jest.runAllTimers())
        expect(boundary.firstUnreadId).toBe('c3')
        expect(lastScrollY(scroller.scrollView)).toBe(520 - UNREAD_ANCHOR_TOP_GAP)

        // A new message arrives (unread for a moment) while the chat is open: the boundary and the
        // position stay where the reader started.
        act(() => {
            tree.update(
                <ChatHarness
                    {...props}
                    chatNotifications={unreadNotifications(['c6'])}
                    messages={loadedThread('c1', 'c2', 'c3', 'c4', 'c5', 'c6')}
                />
            )
        })
        act(() => api.handleContentSizeChange(300, 1800))
        act(() => jest.runAllTimers())
        expect(boundary.firstUnreadId).toBe('c3')
        expect(lastScrollY(scroller.scrollView)).toBe(520 - UNREAD_ANCHOR_TOP_GAP)
        expect(scroller.scrollView.scrollToEnd).not.toHaveBeenCalled()
    })

    it('opens a chat without unread messages at the end, also when messages load late', () => {
        const scroller = makeScroller()
        const props = { scrollViewRef: scroller.scrollViewRef, threadKey: 'p1:t1', markerRef: { current: null } }
        act(() => {
            tree = renderer.create(<ChatHarness {...props} chatNotifications={undefined} messages={loadingThread()} />)
        })
        act(() => {
            tree.update(<ChatHarness {...props} chatNotifications={undefined} messages={loadedThread('c1', 'c2')} />)
        })
        act(() => jest.runAllTimers())
        act(() => api.handleContentSizeChange(300, 900))
        expect(boundary).toEqual({ firstUnreadId: null, pending: false })
        expect(scroller.scrollView.scrollToEnd).toHaveBeenCalled()
        expect(scroller.scrollView.scrollTo).not.toHaveBeenCalled()
    })
})
