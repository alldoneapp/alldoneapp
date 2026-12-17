// AT-3309: a chat opened with unread messages starts at the FIRST unread message, not at the newest
// one, so the reader can go through them in order. Pure logic, no React and no Firebase, so the
// popup (RichCommentModal) and the full chat (ChatBoard) share it and it is tested on its own.
//
// Decisions (Karsten, 2026-12-17):
//
// - Both the chat popup and the full chat open at the first unread message when the chat has
//   unread messages; a chat without unread messages opens on the newest message as before.
// - The popup shows an "Unread messages" divider above the first unread message; the full chat
//   keeps its existing highlight of the new messages as the marker.
// - The boundary is the one the chat was OPENED with. Opening clears the unread state at once
//   (`markChatMessagesAsRead`), so it has to be captured before that, and neither that read
//   transition nor messages that arrive while the chat is open may move it.

/** Pixels left above the anchor, so the divider (or the first unread message) is not glued to the edge. */
export const UNREAD_ANCHOR_TOP_GAP = 8

/**
 * The unread state of one chat as `projectChatNotifications[projectId][chatId]` holds it: the
 * commented ids (red and grey) and the count. The count covers notifications without a comment id.
 */
export const readUnreadBoundary = chatNotifications => {
    if (!chatNotifications) return { ids: [], count: 0 }
    const ids = [
        ...(chatNotifications.followedCommentIds || []),
        ...(chatNotifications.unfollowedCommentIds || []),
    ].filter(id => typeof id === 'string' && id)
    const count = (Number(chatNotifications.totalFollowed) || 0) + (Number(chatNotifications.totalUnfollowed) || 0)
    return { ids: [...new Set(ids)], count: Math.max(count, ids.length) }
}

export const hasUnreadBoundary = boundary => !!boundary && (boundary.ids.length > 0 || boundary.count > 0)

/**
 * Which boundary should the open view keep?
 *
 * Captured once. The store may deliver the chat's unread state a moment after the view mounted, so
 * an empty capture may still be filled while the thread has not loaded yet; once the thread has
 * loaded the boundary is fixed for the rest of the mount (the read transition empties the store,
 * and a message that arrives while the chat is open is not where the reader started).
 */
export const nextOpeningBoundary = ({ captured, notifications, messagesLoaded }) => {
    if (captured?.fixed) return captured
    const current = readUnreadBoundary(notifications)
    if (hasUnreadBoundary(current)) return { ...current, fixed: true }
    if (messagesLoaded) return { ids: [], count: 0, fixed: true }
    return captured || { ids: [], count: 0, fixed: false }
}

/**
 * The id of the first unread message in a thread ordered oldest first, or null.
 *
 * By id first (unread messages are not always the newest ones, AT-3149). If none of the unread ids
 * is among the loaded messages - older than the loaded window, or notifications without ids - the
 * count decides, the way the full chat highlights new messages: the last `count` messages, clamped
 * to the oldest loaded one. Until the thread has loaded, an id that is not there yet may still come,
 * so nothing is decided from the count.
 */
export const resolveFirstUnreadMessageId = (messages, boundary, messagesLoaded) => {
    if (!hasUnreadBoundary(boundary) || !messages || messages.length === 0) return null
    const ids = new Set(boundary.ids)
    const byId = messages.find(message => ids.has(message?.id))
    if (byId) return byId.id
    if (!messagesLoaded) return null
    const index = Math.max(0, messages.length - boundary.count)
    return messages[index]?.id || null
}

/**
 * Is the view still waiting to learn where the first unread message is? Then it must not pin to
 * the newest message in the meantime, or it would visibly jump down and back up.
 */
export const isUnreadAnchorPending = (boundary, firstUnreadId, messagesLoaded) =>
    hasUnreadBoundary(boundary) && !firstUnreadId && !messagesLoaded

/**
 * The scroll offset that puts `markerRect` (the anchor's client rect) `gap` pixels below the top
 * of the scroller. Pure geometry, so it works whatever sits between the scroller and the anchor
 * ("show earlier", the email bar, the list's own wrapper).
 */
export const getAnchorScrollOffset = ({ markerTop, scrollerTop, scrollTop, gap = UNREAD_ANCHOR_TOP_GAP }) =>
    Math.max(0, Math.round((markerTop || 0) - (scrollerTop || 0) + (scrollTop || 0) - gap))

// The most comments the popup loads to show every unread one (it normally loads the newest five).
export const POPUP_UNREAD_COMMENTS_MAX = 30

/**
 * How many comments the popup loads. Opened with unread comments it loads all of them (up to
 * `POPUP_UNREAD_COMMENTS_MAX`) plus the one before, so the first unread comment is in the thread
 * and the last read one gives it context; otherwise the usual newest `baseLimit`.
 */
export const getPopupCommentsLimit = (baseLimit, unreadCount) =>
    Math.max(baseLimit, Math.min((Number(unreadCount) || 0) + 1, POPUP_UNREAD_COMMENTS_MAX))
