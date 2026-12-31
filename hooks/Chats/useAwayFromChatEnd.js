import { useCallback, useEffect, useRef, useState } from 'react'

import { isAtChatEnd } from '../../components/ChatsView/Utils/chatEnd'

// Being away has to last this long before the arrow shows. A streaming answer, an image or the
// keyboard puts the end out of view for a frame or two before the chat follows; that must not
// flash the arrow. Reaching the end hides it at once.
export const AWAY_FROM_END_DELAY_MS = 120

/**
 * AT-3438: is the reader somewhere other than the true end of the chat? Answered only from the
 * scroller's real geometry, so it cannot get stuck; the callers just say when to look again (a
 * scroll, a content or a viewport change).
 *
 * `getNode` returns the scrolling DOM element, `isHeadingToEnd` whether the chat is moving to its
 * end by itself (a jump, a send, the follow of an answer), during which the arrow stays away.
 */
export default function useAwayFromChatEnd({ getNode, isHeadingToEnd }) {
    const [awayFromEnd, setAwayFromEnd] = useState(false)
    const timerRef = useRef(null)
    const awayRef = useRef(false)
    const argsRef = useRef(null)
    argsRef.current = { getNode, isHeadingToEnd }

    const settle = useCallback(value => {
        clearTimeout(timerRef.current)
        timerRef.current = null
        if (awayRef.current === value) return
        awayRef.current = value
        setAwayFromEnd(value)
    }, [])

    const checkChatEnd = useCallback(() => {
        const node = argsRef.current.getNode()
        if (!node) return
        if (isAtChatEnd(node)) {
            settle(false)
            return
        }
        if (awayRef.current || timerRef.current !== null) return
        const confirm = () => {
            timerRef.current = null
            const current = argsRef.current.getNode()
            if (!current || isAtChatEnd(current)) return
            if (argsRef.current.isHeadingToEnd()) timerRef.current = setTimeout(confirm, AWAY_FROM_END_DELAY_MS)
            else settle(true)
        }
        timerRef.current = setTimeout(confirm, AWAY_FROM_END_DELAY_MS)
    }, [settle])

    // The chat is on its way to the end: take the arrow away now, and look again in case it does
    // not get there (the reader takes over).
    const headToChatEnd = useCallback(() => {
        settle(false)
        checkChatEnd()
    }, [settle, checkChatEnd])

    useEffect(() => () => clearTimeout(timerRef.current), [])

    return { awayFromEnd, checkChatEnd, headToChatEnd }
}
