// The unread state: recorded, and cleared in the redux store as the Firestore listener would.
import store from '../../redux/store'
import { setChatNotificationsInProject } from '../../redux/actions'

const record = (name, ...args) => {
    window.__calls = [...(window.__calls || []), { name, args }]
}

export const toNotifications = (projectId, commentIds) =>
    commentIds.map((commentId, index) => ({
        chatId: `${projectId}-chat`,
        commentId,
        followed: true,
        date: Date.now() - index,
        chatType: 'topics',
        creatorId: 'assistant-1',
        creatorType: 'assistant',
    }))

const remove = (projectId, commentIds) => {
    const chat = store.getState().projectChatNotifications[projectId]?.[`${projectId}-chat`]
    const left = (chat?.followedCommentIds || []).filter(id => commentIds && !commentIds.includes(id))
    store.dispatch(setChatNotificationsInProject(projectId, toNotifications(projectId, left)))
}

export const markMessagesAsRead = async projectId => {
    record('markProjectRead', projectId)
    remove(projectId, null)
}
export const markChatMessagesAsRead = async projectId => remove(projectId, null)
export const markChatCommentsAsRead = async (refs = []) => {
    record(
        'markCommentsRead',
        refs.map(ref => ref.commentId)
    )
    ;[...new Set(refs.map(ref => ref.projectId))].forEach(projectId =>
        remove(
            projectId,
            refs.filter(ref => ref.projectId === projectId).map(ref => ref.commentId)
        )
    )
}
export const clearChatCommentsForLinkedEmails = async linkedEmails => {
    await markChatCommentsAsRead(linkedEmails.flatMap(email => email.commentRefs || []))
    return async () => {}
}
export const markAlldoneChatsReadForLinkedEmails = clearChatCommentsForLinkedEmails
export const markChatCommentsAsReadByMessageIds = async () => {}
export const getCommentRefsFromLinkedEmails = () => []
export const collectUnreadCommentRefs = () => []
export const resolveLinkedEmailCommentRefs = async () => []
export const captureChatNotifications = async () => []
export const restoreChatNotifications = async () => {}
