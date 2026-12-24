import { useMemo } from 'react'

import { chatOf } from './fixtures'

export default function useGetUnreadChats(projectId, projectNotifications, tab, enabled) {
    const unread = Object.keys(projectNotifications || {}).filter(key => projectNotifications[key]?.totalFollowed > 0)
    const key = enabled ? unread.join('|') : ''
    return useMemo(
        () => ({ chats: key ? { 20261224: [chatOf(projectId)] } : {}, stickyChats: [], total: key ? 1 : 0 }),
        [key, projectId]
    )
}
