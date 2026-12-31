import { useCallback, useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from '../UIComponents/Ghosts/ghostAnimation'
import useAwayFromChatEnd from '../../hooks/Chats/useAwayFromChatEnd'
import { getGlideStep, JUMP_REST_MS } from '../ChatsView/Utils/chatEnd'

// One moving target, rather than restarting a browser smooth-scroll for every token.
export default function useAnnaChatScroll(scroll, content, visible) {
    const reducedMotion = useReducedMotion()
    const follow = useRef(true)
    const frame = useRef(null)
    const initialized = useRef(false)
    const lastTop = useRef(0)
    const lastHeight = useRef(null)
    const lastTouch = useRef(null)
    // AT-3391: a jump the reader asked for ("Latest messages") is on its way. On iOS neither the tap on
    // the pill nor setting scrollTop ends the log's momentum, whose positions keep arriving between our
    // frames, moving up. Until the jump rests at the end, a position alone is therefore not the reader
    // taking over; only their input in the log is (wheel, finger, keys, scrollbar).
    const jumping = useRef(false)
    // AT-3438: whether to offer the arrow. While the chat follows or jumps by itself it is not.
    const { awayFromEnd, checkChatEnd, headToChatEnd } = useAwayFromChatEnd({
        getNode: () => scroll.current,
        isHeadingToEnd: () => frame.current !== null,
    })
    const cancel = useCallback(() => {
        if (frame.current !== null) cancelAnimationFrame(frame.current)
        frame.current = null
    }, [])
    const stop = useCallback(() => {
        follow.current = false
        jumping.current = false
        cancel()
    }, [cancel])
    const update = useCallback(
        ({ immediate = false } = {}) => {
            const element = scroll.current
            if (!follow.current || !element || !visible || !element.clientHeight) return
            if (immediate || reducedMotion || !initialized.current) {
                cancel()
                element.scrollTop = element.scrollHeight
                lastTop.current = element.scrollTop
                initialized.current = true
                if (!jumping.current) return
            }
            if (frame.current !== null) return
            if (!jumping.current && element.scrollHeight - element.clientHeight - element.scrollTop <= 0) return
            let previousTime
            let restingSince
            let leftAt
            const tick = time => {
                frame.current = null
                if (!follow.current || !element.isConnected) return
                const target = Math.max(0, element.scrollHeight - element.clientHeight)
                const distance = target - element.scrollTop
                const elapsed = Math.min(64, previousTime === undefined ? 16 : time - previousTime)
                previousTime = time
                const pulled = leftAt !== undefined && Math.abs(element.scrollTop - leftAt) >= 0.5
                const arrives = reducedMotion || Math.abs(distance) <= 2
                element.scrollTop = arrives ? target : element.scrollTop + getGlideStep(distance, elapsed)
                lastTop.current = leftAt = element.scrollTop
                if (Math.abs(target - element.scrollTop) >= 1) {
                    restingSince = undefined
                    frame.current = requestAnimationFrame(tick)
                } else if (jumping.current) {
                    // At the end, but momentum may still pull it away again: stay until it is quiet.
                    if (restingSince === undefined || pulled) restingSince = time
                    if (time - restingSince < JUMP_REST_MS) frame.current = requestAnimationFrame(tick)
                    else jumping.current = false
                }
            }
            frame.current = requestAnimationFrame(tick)
        },
        [scroll, reducedMotion, visible, cancel]
    )

    useLayoutEffect(() => {
        // Observe both: streamed markdown/images resize content, keyboards and the composer
        // resize the viewport. Neither necessarily changes a message prop.
        update()
        checkChatEnd()
        if (typeof ResizeObserver === 'undefined') return cancel
        const observer = new ResizeObserver(() => {
            update()
            checkChatEnd()
        })
        if (scroll.current) observer.observe(scroll.current)
        if (content.current) observer.observe(content.current)
        return () => {
            observer.disconnect()
            cancel()
        }
    }, [scroll, content, update, cancel, checkChatEnd])

    return {
        reducedMotion,
        awayFromEnd,
        follow,
        update,
        stop,
        activate: useCallback(() => {
            // Reopening is a fresh entry into the conversation. Cancel any old
            // motion and snap once; later content keeps the normal smooth follow.
            cancel()
            jumping.current = false
            follow.current = true
            initialized.current = false
            update()
            headToChatEnd()
        }, [cancel, update, headToChatEnd]),
        latest: useCallback(() => {
            jumping.current = true
            follow.current = true
            update()
            headToChatEnd()
        }, [update, headToChatEnd]),
        onScroll: useCallback(() => {
            const element = scroll.current
            if (!element || !visible || !element.clientHeight) return false
            checkChatEnd()
            // Our own frames never move upwards. A reader can take over even inside
            // the bottom tolerance, before the next streamed layout arrives.
            const gap = element.scrollHeight - element.scrollTop - element.clientHeight
            // AT-3389: a closing keyboard grows the viewport, which clamps scrollTop upwards, and gives the log
            // its full bottom padding back in the same frame. That is layout, not a reader scrolling up; the
            // resize observer brings the end back into view.
            const resized = lastHeight.current !== null && element.clientHeight !== lastHeight.current
            lastHeight.current = element.clientHeight
            // A shorter replacement may clamp scrollTop upwards while still at the bottom.
            if (gap <= 2 || jumping.current) follow.current = true
            else if (resized && follow.current) {
                lastTop.current = element.scrollTop
                return true
            } else if (element.scrollTop < lastTop.current - 1) stop()
            else if (frame.current === null)
                follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40
            lastTop.current = element.scrollTop
            return follow.current
        }, [scroll, stop, visible, checkChatEnd]),
        onWheel: useCallback(
            event => {
                if (event.deltaY < 0) stop()
            },
            [stop]
        ),
        // The log's own scrollbar: dragging it sends no other input. Its position decides again.
        onMouseDown: useCallback(() => {
            jumping.current = false
        }, []),
        onTouchStart: useCallback(event => {
            jumping.current = false
            lastTouch.current = event.touches[0]?.clientY
        }, []),
        onTouchMove: useCallback(
            event => {
                const y = event.touches[0]?.clientY
                if (lastTouch.current !== null && y > lastTouch.current) stop()
                lastTouch.current = y
            },
            [stop]
        ),
        onKeyDown: useCallback(
            event => {
                if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) stop()
            },
            [stop]
        ),
    }
}
