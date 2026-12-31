import { useCallback, useEffect, useRef, useState } from 'react'

import { resolveStickToBottom, shouldPinToBottom } from '../../components/ChatsView/Utils/chatAutoScroll'
import { getAnchorScrollOffset } from '../../components/ChatsView/Utils/openingUnreadBoundary'
import { canGlide, glideToChatEnd, isAtChatEnd } from '../../components/ChatsView/Utils/chatEnd'
import { useReducedMotion } from '../../components/UIComponents/Ghosts/ghostAnimation'
import useAwayFromChatEnd from './useAwayFromChatEnd'

// AT-3309: input that means "the reader is moving the thread themselves". Only these end the hold
// on the first unread message; scroll events cannot, because the browser's own scroll anchoring and
// our re-alignments while messages load produce them too.
export const READER_INPUT_EVENTS = ['wheel', 'touchstart', 'keydown', 'mousedown']

// An upper bound on how long a smooth scroll to the newest message may be in flight. It is a
// safety net, not the mechanism: the grace normally ends the moment the scroller reports that it
// arrived, or that the reader took over (see `handleScrollPosition`).
export const SMOOTH_SCROLL_MAX_MS = 700

/**
 * Keeps a chat scroller parked on the newest message, and offers a way back when it is not
 * (AT-2439).
 *
 * The rule is in `chatAutoScroll.js`; this owns the wiring, which is the half that is easy to get
 * wrong. Three different reports can put the newest message out of view and each needs its own
 * hook-up — missing any one of them is what made the old implementation unreliable in a way that
 * looked random to the user:
 *
 *   - `onContentSizeChange` — the load-bearing one. A message's height is NOT final on the render
 *     that introduced it (markdown, code blocks, images and attachments settle a frame or more
 *     later, and a streamed answer grows for as long as it is being written), so anything that
 *     scrolls on "a message changed" alone aims at the previous content height and stops short.
 *     This report arrives after the height is real, and again for every later growth.
 *   - the newest-message signal — the fast one. A plain-text message whose height is final on
 *     first render gets to the bottom within a tick instead of waiting for a layout pass, and a
 *     re-render that reuses the exact same content height reports no content-size change at all.
 *   - `onLayout` — the viewport can shrink instead of the content growing (mobile keyboard, a
 *     composer growing to several lines). That changes no content size and fires no scroll event,
 *     so nothing else would notice.
 *
 * The pin lives in a ref rather than state on purpose: it is written on every scroll frame and
 * read only by those sites, so keeping it out of the render cycle avoids re-rendering the whole
 * message list while the user drags. `hasNewMessagesBelow` is the one piece that must render, and
 * it is mirrored in a ref so the scroll path only ever calls `setState` on an actual change.
 *
 * AT-3309 - opening at the first unread message. When the chat was opened with unread messages the
 * caller passes `unreadAnchor`: `id` of the first unread message (null while unknown), `pending`
 * while the thread is still loading and the id may still come, and `ref` to an element rendered
 * right above that message (the popup's divider, the full chat's marker). The thread then is NOT
 * pinned: it HOLDS the anchor `UNREAD_ANCHOR_TOP_GAP` below the top of the scroller and re-aligns
 * on every height change, so messages that load late (an older page, images, a second snapshot)
 * or the read transition never push it away or down to the newest message. The hold ends when the
 * reader moves the thread themselves (`READER_INPUT_EVENTS`), sends (`pinToBottom`) or opens
 * earlier messages (`releasePin`); from then on the AT-2439 rules apply as before. Without unread
 * messages nothing changes.
 *
 * AT-3438 - `awayFromEnd` says whether the reader is anywhere but at the true end, for the floating
 * arrow, whose press is `jumpToLatest`. It only reads the position and has no say in what is
 * followed or held.
 */
export default function useChatAutoScroll({ scrollViewRef, newestMessageSignal, unreadAnchor = null }) {
    const anchorId = unreadAnchor?.id || null
    const anchorPending = !!unreadAnchor?.pending
    const anchorRef = unreadAnchor?.ref
    const anchorActive = !!anchorId || anchorPending
    // 'none' (pinned to the newest message as always), 'waiting' (opened with unread messages, the
    // first one is not known yet), 'holding' (kept at the first unread message) or 'released' (the
    // reader took over; never goes back).
    const anchorModeRef = useRef(anchorActive ? 'waiting' : 'none')
    // Starts pinned: opening a chat puts you on the newest message - unless it was opened with
    // unread messages, which it opens at instead.
    const stickToBottomRef = useRef(anchorModeRef.current === 'none')
    const contentHeightRef = useRef(0)
    const lastScrollYRef = useRef(0)
    const viewportHeightRef = useRef(0)
    const smoothScrollUntilRef = useRef(0)
    const [hasNewMessagesBelow, setHasNewMessagesBelowState] = useState(false)
    const hasNewMessagesBelowRef = useRef(false)

    const setHasNewMessagesBelow = useCallback(value => {
        if (hasNewMessagesBelowRef.current === value) return
        hasNewMessagesBelowRef.current = value
        setHasNewMessagesBelowState(value)
    }, [])

    const reducedMotion = useReducedMotion()
    // Cancels the running `jumpToLatest`, null when there is none.
    const cancelJumpRef = useRef(null)

    const getScrollNode = useCallback(() => scrollViewRef.current?.getScrollableNode?.() || null, [scrollViewRef])
    const {
        awayFromEnd,
        checkChatEnd: checkAwayFromEnd,
        headToChatEnd,
    } = useAwayFromChatEnd({
        getNode: getScrollNode,
        isHeadingToEnd: () =>
            !!cancelJumpRef.current || (stickToBottomRef.current && Date.now() < smoothScrollUntilRef.current),
    })

    const checkChatEnd = useCallback(() => {
        checkAwayFromEnd()
        // Content that shrank until it fits sends no scroll event, but nothing is below any more.
        const node = getScrollNode()
        if (hasNewMessagesBelowRef.current && node && isAtChatEnd(node)) setHasNewMessagesBelow(false)
    }, [checkAwayFromEnd, getScrollNode, setHasNewMessagesBelow])

    const stopJump = useCallback(() => {
        cancelJumpRef.current?.()
        cancelJumpRef.current = null
    }, [])
    useEffect(() => stopJump, [stopJump])

    const isHoldingAnchor = useCallback(
        () => anchorModeRef.current === 'holding' || anchorModeRef.current === 'waiting',
        []
    )

    const endAnchorHold = useCallback(() => {
        if (anchorModeRef.current === 'holding' || anchorModeRef.current === 'waiting') {
            anchorModeRef.current = 'released'
        }
    }, [])

    // Puts the anchor near the top of the scroller. Measured from the rendered elements rather
    // than added up from layout reports, so it holds whatever sits above the anchor.
    const alignToAnchor = useCallback(() => {
        if (anchorModeRef.current !== 'holding') return false
        const scrollNode = scrollViewRef.current?.getScrollableNode?.()
        const marker = anchorRef?.current
        if (!scrollNode?.getBoundingClientRect || !marker?.getBoundingClientRect) return false
        const y = getAnchorScrollOffset({
            markerTop: marker.getBoundingClientRect().top,
            scrollerTop: scrollNode.getBoundingClientRect().top,
            scrollTop: scrollNode.scrollTop,
        })
        scrollViewRef.current?.scrollTo({ x: 0, y, animated: false })
        return true
    }, [scrollViewRef, anchorRef])

    const scrollToEnd = useCallback(
        ({ animated = false } = {}) => {
            // A smooth scroll delivers a scroll event per frame on the way down, and none of those
            // frames is at the bottom yet — so without this they would read as "the reader moved
            // away" and switch the pin off during the very scroll that was meant to arm it.
            if (animated) smoothScrollUntilRef.current = Date.now() + SMOOTH_SCROLL_MAX_MS
            scrollViewRef.current?.scrollToEnd({ animated })
        },
        [scrollViewRef]
    )

    /**
     * Re-arm and go. For actions that are an unambiguous "show me what happens next" — sending a
     * message above all, which must work from anywhere in the thread including after opening older
     * messages. `animated` is for the deliberate, user-initiated jumps (sending, the pill); the
     * automatic follow while an answer streams stays instant, because animating three to ten
     * scrolls a second would only smear the text the user is trying to read.
     */
    const pinToBottom = useCallback(
        ({ animated = false } = {}) => {
            // An instant pin ends where a running jump is going anyway, so only a smooth scroll of
            // its own has to replace it.
            if (animated) stopJump()
            endAnchorHold()
            stickToBottomRef.current = true
            setHasNewMessagesBelow(false)
            scrollToEnd({ animated })
            headToChatEnd()
        },
        [scrollToEnd, setHasNewMessagesBelow, endAnchorHold, stopJump, headToChatEnd]
    )

    /**
     * The floating arrow's press. Unlike a browser smooth scroll it follows an end that is still
     * moving and outlasts iOS momentum (`glideToChatEnd`), so it always lands on the newest message.
     */
    const jumpToLatest = useCallback(() => {
        const node = getScrollNode()
        if (!canGlide(node)) {
            pinToBottom({ animated: true })
            return
        }
        stopJump()
        endAnchorHold()
        stickToBottomRef.current = true
        setHasNewMessagesBelow(false)
        cancelJumpRef.current = glideToChatEnd(node, {
            reducedMotion,
            onEnd: arrived => {
                cancelJumpRef.current = null
                if (!arrived) {
                    stickToBottomRef.current = resolveStickToBottom({
                        scrollY: node.scrollTop,
                        contentHeight: node.scrollHeight,
                        viewportHeight: node.clientHeight,
                    })
                }
                checkChatEnd()
            },
        })
        headToChatEnd()
    }, [
        getScrollNode,
        pinToBottom,
        stopJump,
        endAnchorHold,
        setHasNewMessagesBelow,
        reducedMotion,
        checkChatEnd,
        headToChatEnd,
    ])

    /**
     * Stand down without moving. For a deliberate jump away from the newest message whose content
     * arrives later ("show earlier"): without this, that arriving content would be pinned back to
     * the bottom before any scroll event could report where the reader actually went.
     */
    const releasePin = useCallback(() => {
        stopJump()
        endAnchorHold()
        stickToBottomRef.current = false
    }, [endAnchorHold, stopJump])

    const handleScrollPosition = useCallback(
        ({ scrollY, contentHeight, viewportHeight }) => {
            const previousContentHeight = contentHeightRef.current
            const previousViewportHeight = viewportHeightRef.current
            const previousScrollY = lastScrollYRef.current
            contentHeightRef.current = contentHeight
            viewportHeightRef.current = viewportHeight
            lastScrollYRef.current = scrollY
            checkChatEnd()
            // Our own alignment or the browser keeping the anchor in place: not the reader.
            if (isHoldingAnchor()) return
            // The jump decides itself when it is over, whatever positions momentum reports meanwhile.
            if (cancelJumpRef.current) return

            if (resolveStickToBottom({ scrollY, contentHeight, viewportHeight })) {
                // Arrived. Anything reported after this is the reader again, so the grace ends here
                // rather than running out the clock.
                smoothScrollUntilRef.current = 0
                stickToBottomRef.current = true
                setHasNewMessagesBelow(false)
                return
            }

            if (Date.now() < smoothScrollUntilRef.current) {
                // Our own animation only ever moves DOWN toward the newest message, so a frame that
                // moved up is the reader taking over — browsers cancel a smooth scroll on wheel or
                // touch input. Hand control straight back instead of ignoring them for the rest of
                // the window, which would make scrolling away right after sending feel broken.
                if (scrollY >= previousScrollY) return
                smoothScrollUntilRef.current = 0
            }

            // A keyboard that takes the viewport, or an answer that grows, can deliver a scroll event
            // before its layout report. The end moved, not the reader: nobody scrolled up, so follow
            // it (AT-3438; the assistant chat has the same rule since AT-3389).
            const endMoved =
                previousViewportHeight > 0 &&
                (contentHeight > previousContentHeight || viewportHeight < previousViewportHeight)
            if (stickToBottomRef.current && endMoved && scrollY >= previousScrollY) {
                scrollToEnd()
                return
            }

            stickToBottomRef.current = false
        },
        [setHasNewMessagesBelow, isHoldingAnchor, checkChatEnd, scrollToEnd]
    )

    const handleContentSizeChange = useCallback(
        (contentWidth, contentHeight) => {
            const previousContentHeight = contentHeightRef.current
            contentHeightRef.current = contentHeight
            if (cancelJumpRef.current) return
            if (isHoldingAnchor()) {
                alignToAnchor()
                checkChatEnd()
                return
            }
            if (shouldPinToBottom({ stickToBottom: stickToBottomRef.current, contentHeight, previousContentHeight })) {
                scrollToEnd()
            }
            checkChatEnd()
        },
        [scrollToEnd, isHoldingAnchor, alignToAnchor, checkChatEnd]
    )

    const handleViewportLayout = useCallback(() => {
        if (cancelJumpRef.current) return
        if (isHoldingAnchor()) alignToAnchor()
        else if (stickToBottomRef.current) scrollToEnd()
        checkChatEnd()
    }, [scrollToEnd, isHoldingAnchor, alignToAnchor, checkChatEnd])

    // AT-3309: the first unread message became known (or moved to an older one that loaded late).
    useEffect(() => {
        const mode = anchorModeRef.current
        if (mode === 'released') return undefined
        if (anchorId) {
            anchorModeRef.current = 'holding'
            stickToBottomRef.current = false
            setHasNewMessagesBelow(false)
            alignToAnchor()
            // Once more after the browser has laid the new content out.
            const timeout = setTimeout(alignToAnchor)
            return () => clearTimeout(timeout)
        }
        if (anchorPending) {
            if (mode === 'none') {
                anchorModeRef.current = 'waiting'
                stickToBottomRef.current = false
            }
            return undefined
        }
        if (mode === 'waiting' || mode === 'holding') {
            // Loaded, but there is nothing to open at after all: behave like a normal opening.
            anchorModeRef.current = 'none'
            stickToBottomRef.current = true
            scrollToEnd()
        }
        return undefined
    }, [anchorId, anchorPending, alignToAnchor, scrollToEnd, setHasNewMessagesBelow])

    // AT-3309: the reader's own input ends the hold. Mirrored into the scroller's DOM node because
    // a scroll event alone cannot tell the reader from the layout.
    useEffect(() => {
        if (!anchorActive) return undefined
        const scrollNode = scrollViewRef.current?.getScrollableNode?.()
        if (!scrollNode?.addEventListener) return undefined
        const onReaderInput = () => endAnchorHold()
        READER_INPUT_EVENTS.forEach(type => scrollNode.addEventListener(type, onReaderInput, { passive: true }))
        return () => READER_INPUT_EVENTS.forEach(type => scrollNode.removeEventListener(type, onReaderInput))
    }, [anchorActive, scrollViewRef, endAnchorHold])

    useEffect(() => {
        // Held at the first unread message: the messages below are the ones being read, not news.
        if (isHoldingAnchor()) return undefined
        if (!stickToBottomRef.current) {
            // Something arrived below the fold while the reader is up in the thread. Their position
            // is theirs to keep — offer the jump rather than taking it.
            setHasNewMessagesBelow(true)
            return undefined
        }
        const timeout = setTimeout(scrollToEnd)
        return () => clearTimeout(timeout)
    }, [newestMessageSignal, scrollToEnd, setHasNewMessagesBelow, isHoldingAnchor])

    return {
        handleScrollPosition,
        handleContentSizeChange,
        handleViewportLayout,
        pinToBottom,
        releasePin,
        jumpToLatest,
        hasNewMessagesBelow,
        awayFromEnd,
        getScrollNode,
        isPinned: useCallback(() => stickToBottomRef.current, []),
        isHoldingAnchor,
    }
}
