import { useEffect, useState } from 'react'

import {
    isUnreadAnchorPending,
    nextOpeningBoundary,
    resolveFirstUnreadMessageId,
} from '../../components/ChatsView/Utils/openingUnreadBoundary'

/**
 * AT-3309: where the unread messages began when this chat was opened.
 *
 * Opening a chat clears its unread state right away, so the boundary is captured on the first
 * render (or, if the store delivers it a moment later, before the thread has loaded) and kept for
 * the lifetime of the view: neither the read transition nor a message that arrives while the chat
 * is open moves it (`nextOpeningBoundary`). A different chat starts over.
 *
 * @returns {{ firstUnreadId: string|null, pending: boolean }} the first unread message to open at
 *          (null when the chat was opened without unread messages), and whether that is still
 *          unknown because the thread is loading.
 */
export default function useOpeningUnreadBoundary(threadKey, chatNotifications, messages) {
    const messagesLoaded = !!messages?.loaded
    const [state, setState] = useState(() => ({
        threadKey,
        boundary: nextOpeningBoundary({ captured: null, notifications: chatNotifications, messagesLoaded }),
    }))
    const captured = state.threadKey === threadKey ? state.boundary : null
    const boundary = nextOpeningBoundary({ captured, notifications: chatNotifications, messagesLoaded })

    useEffect(() => {
        if (boundary !== state.boundary || threadKey !== state.threadKey) setState({ threadKey, boundary })
    })

    const firstUnreadId = resolveFirstUnreadMessageId(messages, boundary, messagesLoaded)
    return { firstUnreadId, pending: isUnreadAnchorPending(boundary, firstUnreadId, messagesLoaded) }
}
