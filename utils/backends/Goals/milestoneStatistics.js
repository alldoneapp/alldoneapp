import { count, FieldPath, getAggregateFromServer, sum } from 'firebase/firestore'

import { getDb } from '../firestore'
import store from '../../../redux/store'
import { isBrowserOffline } from '../../connectionState'
import { FEED_PUBLIC_FOR_ALL } from '../../../components/Feeds/Utils/FeedsConstants'
import { OPEN_STEP } from '../../../components/TaskListView/Utils/TasksHelper'

/**
 * "N Tasks · N Story Points" under a milestone header, asked as ONE aggregation query.
 *
 * This used to be a live listener per header that downloaded every matching task only to count
 * them. The backlog header's window is open-ended (up to the year 5000), which on the main
 * project meant ~1,165 documents / ~5.7 MB per header, re-sent on every change. An aggregation
 * is billed at one read per 1,000 index entries and uses the index the old query already had.
 *
 * `readerIds` is the access check, so the old client-side `isPublicFor` re-check is gone: the
 * projection is derived from `isPublicFor` and the rules enforce it.
 */
export const getMilestoneTasksStatistics = async (projectId, milestoneInitialDate, milestoneEndDate, inDone) => {
    if (isBrowserOffline()) {
        const offlineError = new Error('Milestone statistics need an internet connection')
        offlineError.code = 'offline'
        throw offlineError
    }

    const { uid, isAnonymous } = store.getState().loggedUser
    const query = getDb()
        .collection(`items/${projectId}/tasks`)
        .where('readerIds', 'array-contains', isAnonymous ? FEED_PUBLIC_FOR_ALL : uid)
        .where('dueDate', '>', milestoneInitialDate)
        .where('dueDate', '<=', milestoneEndDate)
        .where('done', '==', inDone)
        .where('parentId', '==', null)

    // Keep using the compat instance's delegate: it is the client that owns the app's cache and
    // connection. Never create a second Firestore instance for modular helpers (see CLAUDE.md).
    const snapshot = await getAggregateFromServer(query._delegate, {
        tasksAmount: count(),
        storyPointsAmount: sum(new FieldPath('estimations', String(OPEN_STEP))),
    })
    const { tasksAmount, storyPointsAmount } = snapshot.data()
    return {
        tasksAmount: tasksAmount || 0,
        storyPointsAmount: Number.isFinite(storyPointsAmount) ? storyPointsAmount : 0,
    }
}
