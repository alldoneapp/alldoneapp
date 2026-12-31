import { useEffect, useState } from 'react'
import v4 from 'uuid/v4'

import {
    getAllNotesAmount,
    getFollowedNotesAmount,
    unwatchNotesAmount,
    watchAllNotesAmount,
    watchFollowedNotesAmount,
} from '../../utils/backends/Notes/noteNumbers'
import { FOLLOWED_TAB } from '../Feeds/Utils/FeedsConstants'

const NOTES_AMOUNT_REFRESH_INTERVAL = 30000

/**
 * How many notes a project has in the open tab, for the number in its strip (AT-3448).
 *
 * In All projects this is a cheap count query, repeated now and then: a listener would load every
 * note of every project. A single project keeps its live listener.
 */
export default function useNotesAmount({ projectId, activeTab, inAllProjects }) {
    const [amount, setAmount] = useState(0)

    useEffect(() => {
        const followed = activeTab === FOLLOWED_TAB

        if (inAllProjects) {
            let cancelled = false
            let refreshTimeout

            const refreshAmount = async () => {
                try {
                    const newAmount = followed
                        ? await getFollowedNotesAmount([projectId])
                        : await getAllNotesAmount([projectId])
                    if (!cancelled) setAmount(newAmount)
                } catch (error) {
                    if (error.code !== 'offline') console.warn('Could not count the notes of a project', error)
                } finally {
                    if (!cancelled) refreshTimeout = setTimeout(refreshAmount, NOTES_AMOUNT_REFRESH_INTERVAL)
                }
            }

            refreshAmount()
            return () => {
                cancelled = true
                clearTimeout(refreshTimeout)
            }
        }

        const watcherKeys = [v4()]
        const watchAmount = followed ? watchFollowedNotesAmount : watchAllNotesAmount
        watchAmount([projectId], watcherKeys, setAmount)
        return () => unwatchNotesAmount(watcherKeys)
    }, [projectId, activeTab, inAllProjects])

    return amount
}
