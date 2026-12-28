import { useMemo } from 'react'

import { messagesByProject } from './fixtures'

export default function useGetUnreadChatMessages(projectId, chatId, chatType, unreadCommentIds) {
    const key = (unreadCommentIds || []).join('|')
    const messages = useMemo(
        () => (messagesByProject[projectId] || []).filter(message => key.split('|').includes(message.id)),
        [projectId, key]
    )
    return { messages, loaded: true }
}
