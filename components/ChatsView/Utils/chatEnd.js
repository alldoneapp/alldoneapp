// AT-3438: where a chat's true end is and how to get there, shared by every transcript (the full
// chat, the comment popup and the assistant chat) so they all agree on "at the bottom".

// Room for sub-pixel layout only. This is NOT the 50px `CHAT_STICK_TO_BOTTOM_TOLERANCE`: that one
// decides whether new messages are followed, this one whether the reader sees the very end.
export const CHAT_END_TOLERANCE = 4

// How long a requested jump has to rest at the end, with nothing pulling it back, before it is over.
export const JUMP_REST_MS = 150

// The reader's own input on the scroller. Only these end a jump they asked for: on iOS a flick keeps
// decelerating after the tap, and its positions look just like someone scrolling up (AT-3391).
const TAKE_OVER_EVENTS = ['wheel', 'touchstart', 'keydown', 'mousedown']

export const getDistanceFromChatEnd = node => Math.max(0, node.scrollHeight - node.clientHeight - node.scrollTop)

export const isAtChatEnd = node => getDistanceFromChatEnd(node) <= CHAT_END_TOLERANCE

// One frame of the glide towards a moving target (exponential ease-out, frame-rate independent).
export const getGlideStep = (distance, elapsedMs) =>
    Math.sign(distance) * Math.max(1, Math.abs(distance) * (1 - Math.exp(-elapsedMs / 65)))

export const canGlide = node => !!node?.addEventListener && typeof requestAnimationFrame === 'function'

/**
 * Glides `node` to its end and stays until it rests there. The target is read on every frame, so
 * content that arrives or grows on the way is included. `onEnd(arrived)` runs once: true at the
 * end, false when the reader took over. Returns a function that cancels without calling it.
 */
export const glideToChatEnd = (node, { reducedMotion = false, onEnd }) => {
    let frame = null
    let previousTime
    let restingSince
    let leftAt

    const cancel = () => {
        cancelAnimationFrame(frame)
        TAKE_OVER_EVENTS.forEach(type => node.removeEventListener(type, takeOver))
    }
    const finish = arrived => {
        cancel()
        onEnd(arrived)
    }
    const takeOver = () => finish(false)

    const tick = time => {
        if (!node.isConnected) return finish(false)
        const target = Math.max(0, node.scrollHeight - node.clientHeight)
        const distance = target - node.scrollTop
        const elapsed = Math.min(64, previousTime === undefined ? 16 : time - previousTime)
        previousTime = time
        const pulled = leftAt !== undefined && Math.abs(node.scrollTop - leftAt) >= 0.5
        node.scrollTop =
            reducedMotion || Math.abs(distance) <= 2 ? target : node.scrollTop + getGlideStep(distance, elapsed)
        leftAt = node.scrollTop
        if (Math.abs(target - leftAt) >= 1) restingSince = undefined
        else if (restingSince === undefined || pulled) restingSince = time
        else if (time - restingSince >= JUMP_REST_MS) return finish(true)
        frame = requestAnimationFrame(tick)
    }

    TAKE_OVER_EVENTS.forEach(type => node.addEventListener(type, takeOver, { passive: true }))
    frame = requestAnimationFrame(tick)
    return cancel
}

/**
 * The floating button sits over the chat but outside its scroller, so a wheel or a swipe that starts
 * on it would move nothing: a dead spot right where a thumb starts. These handlers pass both on.
 */
export const createScrollThrough = getNode => {
    let lastY = null
    const scrollBy = distance => {
        const node = getNode()
        if (node) node.scrollTop += distance
    }
    return {
        // deltaMode 1 counts lines instead of pixels.
        onWheel: event => scrollBy(event.deltaY * (event.deltaMode === 1 ? 20 : 1)),
        onTouchStart: event => {
            lastY = event.touches[0].clientY
        },
        onTouchMove: event => {
            const y = event.touches[0].clientY
            scrollBy(lastY - y)
            lastY = y
        },
    }
}
