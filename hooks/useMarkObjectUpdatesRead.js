import { useContext, useEffect, useRef } from 'react'
import { useSelector } from 'react-redux'

import { AnnaAppShownContext } from '../components/Anna/AnnaTopStripContext'
import { subscribePageVisible } from '../utils/appResume'
import { markObjectUpdatesAsRead } from '../utils/backends/Feeds/objectUpdatesRead'

const isPageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

/**
 * The object's unread Updates entries as `objectType/feedId`, comma separated ('' for none). A string,
 * so a component only renders again when they change. The object is found by its id alone: the feed
 * entry knows its type, while the views name theirs differently (a member's chat is `contacts`, the
 * member's updates are `users`).
 */
export function getUnreadObjectUpdates(state, projectId, objectId) {
    if (!projectId || !objectId) return ''
    const unread = new Set()
    ;[state.followedFeedsData, state.allFeedsData].forEach(feedsData =>
        (feedsData?.[projectId] || []).forEach(feed => {
            if (feed?.objectId === objectId && feed.objectTypes) unread.add(`${feed.objectTypes}/${feed.id}`)
        })
    )
    return [...unread].sort().join(',')
}

/**
 * AT-3421: an open object, or its open comment popup, has its Updates read, as an open chat has its
 * messages read. Also covers entries that load later or arrive while it stays open.
 *
 * Only what the user can see counts. With the page in the background, or Alldone hidden behind the
 * assistant chat (`AnnaAppShownContext`), the entries stay unread until the object is back on screen:
 * reading them there would drop the red badge and the push for something nobody saw.
 *
 * @param {string} projectId
 * @param {string} objectId
 * @param {{ inPopup?: boolean }} [options] `inPopup`: the caller is a popup, which is in front even
 *        while Alldone itself is hidden (the comment popup over the assistant chat).
 */
export default function useMarkObjectUpdatesRead(projectId, objectId, { inPopup = false } = {}) {
    const appShown = useContext(AnnaAppShownContext)
    const shown = inPopup || appShown
    const unread = useSelector(state => getUnreadObjectUpdates(state, projectId, objectId))
    // A refused write comes back as the same entries; trying them again would never end.
    const attempted = useRef('')

    useEffect(() => {
        if (!unread || !shown) return undefined

        const markRead = () => {
            const attempt = `${projectId}/${objectId}/${unread}`
            if (isPageHidden() || attempted.current === attempt) return
            attempted.current = attempt
            const objectTypes = [...new Set(unread.split(',').map(entry => entry.split('/')[0]))]
            markObjectUpdatesAsRead(projectId, objectId, objectTypes).catch(error =>
                console.error('[updates read] Could not clear unread updates', {
                    projectId,
                    objectId,
                    code: error?.code,
                    message: error?.message,
                })
            )
        }

        markRead()
        return subscribePageVisible(markRead)
    }, [projectId, objectId, unread, shown])
}
