import store from '../../redux/store'
import { getDb } from '../../utils/backends/firestore'
import { BatchWrapper } from '../../functions/BatchWrapper/batchWrapper'
import { awaitWriteAck, isAppOffline } from '../../utils/backends/offlineWriteAck'
import { markChatMessagesAsRead } from '../../utils/backends/Chats/chatReadNotifications'
import { queueObjectActivityFeedUnreadClear } from '../../utils/backends/Feeds/activityFeedReadState'
import { getFollowedFeedAmount } from '../../utils/notificationBadges'
import { getAnnaActivityObject } from './annaActivityGroups'
import { getAnnaActivityReadTargets } from './annaActivityReadTargets'
import { collectAnnaActivity } from './useAnnaActivityNotices'

// AT-3075: "Mark as read" on an Assistant-mode activity card. It clears exactly what opening the
// item would clear, through the same persisted read state the app's red badges read, so the card's
// edge, the chat bubble and every unread counter move together. Nothing is hidden locally:
//   chat/{projectId}/{chatId}/{commentId}            -> the whole chat, as opening it does
//                                                      (`markChatMessagesAsRead`, ChatBoard/RichCommentModal)
//   feed/{projectId}/{objectType}/{objectId}/{feedId} -> the object's Updates entries, as
//                                                      interacting with it does (`queueObjectActivityFeedUnreadClear`)

export async function markAnnaActivityRead(notices = []) {
    const userId = store.getState()?.loggedUser?.uid
    const { chats, feeds } = getAnnaActivityReadTargets(notices)
    if (!userId || chats.length + feeds.length === 0) return
    // Clearing a chat also asks the server to retire its email/push notifications; offline that
    // half cannot run, so the action fails fast rather than half-applying (offline.md).
    if (isAppOffline()) {
        const error = new Error('Mark as read needs a connection')
        error.code = 'offline'
        throw error
    }

    const work = chats.map(({ projectId, chatId }) => markChatMessagesAsRead(projectId, chatId))
    if (feeds.length) {
        const db = getDb()
        const batch = new BatchWrapper(db)
        feeds.forEach(feed => queueObjectActivityFeedUnreadClear(db, batch, { ...feed, userId }))
        work.push(awaitWriteAck(batch.commit(), 'mark Anna activity as read'))
    }
    // Every target is attempted; a failure of one does not keep the others unread.
    const failure = (await Promise.allSettled(work)).find(result => result.status === 'rejected')
    if (failure) throw failure.reason
}

/**
 * AT-3373: opening an artifact's card in the popup marks it as read, as the card's own button does:
 * every unread Updates entry of that artifact, from the same badge state, and nothing else. Messages
 * in the artifact's chat stay unread (the popup does not show them; opening its comments reads them).
 */
export async function markAnnaArtifactUpdatesRead({ projectId, artifactId }) {
    const state = store.getState()
    if (!state?.loggedUser?.uid) return
    const unread = collectAnnaActivity({
        user: state.loggedUser,
        projects: [],
        feeds: state.followedFeedsData || {},
        feedAmount: getFollowedFeedAmount(state),
        chats: {},
    })
    await markAnnaActivityRead(
        unread.filter(notice => {
            const object = getAnnaActivityObject(notice)
            return (
                object?.projectId === projectId && object.objectType === 'artifacts' && object.objectId === artifactId
            )
        })
    )
}
