import { BatchWrapper } from '../../../functions/BatchWrapper/batchWrapper'
import store from '../../../redux/store'
import { getDb } from '../firestore'
import { awaitWriteAck } from '../offlineWriteAck'
import { queueObjectActivityFeedUnreadClear } from './activityFeedReadState'

/**
 * Clears the signed-in user's unread Updates entries of one object, as interacting with it does.
 * Messages (`chatNotifications`) are a separate unread state and are not touched.
 */
export async function markObjectUpdatesAsRead(projectId, objectId, objectTypes = []) {
    const userId = store.getState()?.loggedUser?.uid
    if (!projectId || !objectId || !userId || objectTypes.length === 0) return

    const db = getDb()
    const batch = new BatchWrapper(db)
    objectTypes.forEach(objectType =>
        queueObjectActivityFeedUnreadClear(db, batch, { projectId, userId, objectType, objectId })
    )
    await awaitWriteAck(batch.commit(), 'mark object updates as read')
}
