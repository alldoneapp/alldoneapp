import { useCallback, useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from '../UIComponents/Ghosts/ghostAnimation'

// One moving target, rather than restarting a browser smooth-scroll for every token.
export default function useAnnaChatScroll(scroll, content, visible) {
    const reducedMotion = useReducedMotion()
    const follow = useRef(true)
    const frame = useRef(null)
    const initialized = useRef(false)
    const lastTop = useRef(0)
    const lastHeight = useRef(null)
    const lastTouch = useRef(null)
    const cancel = useCallback(() => {
        if (frame.current !== null) cancelAnimationFrame(frame.current)
        frame.current = null
    }, [])
    const stop = useCallback(() => {
        follow.current = false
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
                return
            }
            if (frame.current !== null || element.scrollHeight - element.clientHeight - element.scrollTop <= 0) return
            let previousTime
            const tick = time => {
                frame.current = null
                if (!follow.current || !element.isConnected) return
                const target = Math.max(0, element.scrollHeight - element.clientHeight)
                const distance = target - element.scrollTop
                const elapsed = Math.min(64, previousTime === undefined ? 16 : time - previousTime)
                previousTime = time
                const step = Math.max(1, Math.abs(distance) * (1 - Math.exp(-elapsed / 65)))
                element.scrollTop = Math.abs(distance) <= 2 ? target : element.scrollTop + Math.sign(distance) * step
                lastTop.current = element.scrollTop
                if (Math.abs(target - element.scrollTop) >= 1) frame.current = requestAnimationFrame(tick)
            }
            frame.current = requestAnimationFrame(tick)
        },
        [scroll, reducedMotion, visible, cancel]
    )

    useLayoutEffect(() => {
        // Observe both: streamed markdown/images resize content, keyboards and the composer
        // resize the viewport. Neither necessarily changes a message prop.
        update()
        if (typeof ResizeObserver === 'undefined') return cancel
        const observer = new ResizeObserver(() => update())
        if (scroll.current) observer.observe(scroll.current)
        if (content.current) observer.observe(content.current)
        return () => {
            observer.disconnect()
            cancel()
        }
    }, [scroll, content, update, cancel])

    return {
        reducedMotion,
        follow,
        update,
        stop,
        activate: useCallback(() => {
            // Reopening is a fresh entry into the conversation. Cancel any old
            // motion and snap once; later content keeps the normal smooth follow.
            cancel()
            follow.current = true
            initialized.current = false
            update()
        }, [cancel, update]),
        latest: useCallback(() => {
            follow.current = true
            update()
        }, [update]),
        onScroll: useCallback(() => {
            const element = scroll.current
            if (!element || !visible || !element.clientHeight) return false
            // Our own frames never move upwards. A reader can take over even inside
            // the bottom tolerance, before the next streamed layout arrives.
            const gap = element.scrollHeight - element.scrollTop - element.clientHeight
            // AT-3389: a closing keyboard grows the viewport, which clamps scrollTop upwards, and gives the log
            // its full bottom padding back in the same frame. That is layout, not a reader scrolling up; the
            // resize observer brings the end back into view.
            const resized = lastHeight.current !== null && element.clientHeight !== lastHeight.current
            lastHeight.current = element.clientHeight
            // A shorter replacement may clamp scrollTop upwards while still at the bottom.
            if (gap <= 2) follow.current = true
            else if (resized && follow.current) {
                lastTop.current = element.scrollTop
                return true
            } else if (element.scrollTop < lastTop.current - 1) stop()
            else if (frame.current === null)
                follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40
            lastTop.current = element.scrollTop
            return follow.current
        }, [scroll, stop, visible]),
        onWheel: useCallback(
            event => {
                if (event.deltaY < 0) stop()
            },
            [stop]
        ),
        onTouchStart: useCallback(event => {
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
