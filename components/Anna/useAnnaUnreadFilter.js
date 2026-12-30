import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { getAnnaUnreadCommentIds } from './annaUnreadComments'

const NONE = []
// A reply that arrives on screen is unread for a moment, until it is acknowledged
// (useAnnaMessageReadState). Only messages that stay unread longer offer the filter by themselves.
export const ANNA_UNREAD_SETTLE_MS = 1000

export const getAnnaMessageKey = (projectId, chatId, messageId) => `${projectId}/${chatId}/${messageId}`

function useSettled(value) {
    const [settled, setSettled] = useState(false)
    useEffect(() => {
        if (!value) {
            setSettled(false)
            return
        }
        const timer = setTimeout(() => setSettled(true), ANNA_UNREAD_SETTLE_MS)
        return () => clearTimeout(timer)
    }, [value])
    return value && settled
}

/**
 * "Unread only" in Assistant mode: the chat shows just its unread activity cards and messages.
 *
 * A card leaves the filtered chat as soon as it is read. A message is acknowledged simply by being on
 * screen, so it stays (`shownMessages`) until the filter goes off or the conversation is left:
 * otherwise it would vanish while it is being read. The filter ends by itself once there is nothing
 * left to show, and with a project switch.
 *
 * `threads` are the threads on screen, `unreadCards` the unread activity notices filed in them.
 */
export default function useAnnaUnreadFilter({ threads, unreadCards, projectId, switching, active }) {
    const [on, setOn] = useState(false)
    const [kept, setKept] = useState(NONE)
    // A string, so a change in any other chat does not render the conversation again.
    const unreadKey = useSelector(state =>
        threads
            .flatMap(thread => {
                const chatId = thread.chatId || thread.id
                return getAnnaUnreadCommentIds(state.projectChatNotifications?.[thread.projectId]?.[chatId]).map(id =>
                    getAnnaMessageKey(thread.projectId, chatId, id)
                )
            })
            .join(' ')
    )
    const unreadMessages = useMemo(() => (unreadKey ? unreadKey.split(' ') : NONE), [unreadKey])
    const shownMessages = useMemo(() => (on ? new Set([...kept, ...unreadMessages]) : null), [on, kept, unreadMessages])

    const showAll = useCallback(() => {
        setOn(false)
        setKept(NONE)
    }, [])
    const toggle = useCallback(() => {
        setKept(NONE)
        setOn(value => !value)
    }, [])

    const wasActive = useRef(active)
    useEffect(() => {
        // Coming back to the conversation starts over with what is still unread.
        const returned = active && !wasActive.current
        wasActive.current = active
        if (!on) return
        setKept(current => {
            if (returned) return unreadMessages
            const next = [...new Set([...current, ...unreadMessages])]
            return next.length === current.length ? current : next
        })
    }, [on, active, unreadMessages])

    const empty = on && !unreadCards.length && !shownMessages.size
    useLayoutEffect(() => {
        if (empty) showAll()
    }, [empty, showAll])
    useLayoutEffect(showAll, [projectId, switching, showAll])

    const messagesStayUnread = useSettled(unreadMessages.length > 0)
    return {
        on,
        shownMessages,
        offered: on || unreadCards.length > 0 || messagesStayUnread,
        // As activity notices, for markAnnaActivityRead.
        unread: [...unreadCards, ...unreadMessages.map(key => ({ id: `chat/${key}`, kind: 'chat' }))],
        toggle,
        showAll,
    }
}
