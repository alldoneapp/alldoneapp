import { useSelector } from 'react-redux'

import SharedHelper from '../../utils/SharedHelper'
import useGetUnreadChatMessages from '../../hooks/Chats/useGetUnreadChatMessages'
import { getLinkedEmailsFromMessages } from './ChatDV/linkedEmailActions'
import { useRegisterUnreadLinkedEmails } from './unreadEmailArchiveContext'

// The row shows no email, so it offers none to the "Archive emails" buttons: they only ever act on
// emails the user can see (Chats > Unread).
const NO_EMAILS = []

/**
 * Hands a chat's unread emails to the Gmail read sync (AT-2376), so an email read or archived in
 * Gmail stops being unread here too. Renders nothing, and is mounted only for chats with unread
 * messages, which keeps the comment subscription off every other row.
 */
export default function ChatUnreadEmailsSource({ projectId, chat, unreadCommentIds }) {
    const loggedUser = useSelector(state => state.loggedUser)
    const { messages } = useGetUnreadChatMessages(projectId, chat.id, chat.type, unreadCommentIds)
    const unreadLinkedEmails = SharedHelper.accessGranted(loggedUser, projectId)
        ? getLinkedEmailsFromMessages(messages, { projectId, chatId: chat.id })
        : NO_EMAILS

    useRegisterUnreadLinkedEmails(`${projectId}:${chat.id}`, projectId, NO_EMAILS, unreadLinkedEmails)
    return null
}
