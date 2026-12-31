import { useEffect, useState } from 'react'

import { getChatsAmount } from '../../utils/backends/Chats/chatNumbers'

/**
 * How many chats a project has in the open tab, for the number in its strip (AT-3448).
 *
 * `loadedAmount` is the watched amount, which stops at one more than the list shows (AT-2162). Up to
 * there it is exact; beyond it one count query answers, without loading the chats.
 */
export default function useChatsAmount({ projectId, activeTab, loadedAmount, visibleAmount }) {
    const [counted, setCounted] = useState(null)
    const needsCount = loadedAmount > visibleAmount
    const key = `${projectId}:${activeTab}`

    useEffect(() => {
        if (!needsCount) return undefined
        let cancelled = false
        getChatsAmount(projectId, activeTab)
            .then(amount => {
                if (!cancelled) setCounted({ key, amount })
            })
            .catch(error => {
                if (error.code !== 'offline') console.warn('Could not count the chats of a project', error)
            })
        return () => {
            cancelled = true
        }
    }, [needsCount, projectId, activeTab, key])

    if (!needsCount) return loadedAmount
    return counted?.key === key ? counted.amount : undefined
}
