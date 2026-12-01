import { useSelector } from 'react-redux'

export const UNREAD_DOT_FOLLOWED = 'followed'
export const UNREAD_DOT_UNFOLLOWED = 'unfollowed'

/**
 * Unread state of one object's comments for the signed-in viewer, read from the existing
 * `projectChatNotifications[projectId][chatId]` entry (fed by `chatNotifications/{pid}/{uid}`).
 * Followed unread wins over unfollowed, the same as the chat list badge (red vs grey).
 */
export const getCommentUnreadDotState = chatNotifications => {
    if (!chatNotifications) return null
    if (chatNotifications.totalFollowed > 0) return UNREAD_DOT_FOLLOWED
    if (chatNotifications.totalUnfollowed > 0) return UNREAD_DOT_UNFOLLOWED
    return null
}

/**
 * Selects only this task's entry and returns a string, so a row re-renders only when its own
 * unread state changes, never on another task's notification.
 */
export const useTaskCommentUnreadDot = (projectId, taskId) =>
    useSelector(state => getCommentUnreadDotState(state.projectChatNotifications?.[projectId]?.[taskId]))
