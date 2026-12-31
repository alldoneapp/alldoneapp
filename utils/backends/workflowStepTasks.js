import { getDb, getLoggedUserAccessReaderId } from './firestore'

/**
 * The open tasks (and their subtasks) of a workflow owner that `reviewerUid` has already reviewed or
 * is reviewing: the candidates to correct when a step of that workflow is edited or removed.
 *
 * firestore.rules allow a task LIST only when the query itself proves read access, so it filters on
 * `readerIds`. A query takes one `array-contains`, so the reviewer is matched here instead. Without
 * the `readerIds` filter the whole query is `permission-denied`, whatever tasks exist.
 *
 * Equality filters only, on purpose: Firestore serves those by merging existing indexes. Subtasks go
 * by `isSubtask`, because done top-level tasks also carry `parentDone: false`.
 */
export const getOpenTasksReviewedBy = async (projectId, ownerId, reviewerUid) => {
    const readerId = getLoggedUserAccessReaderId()
    const tasksRef = getDb().collection(`items/${projectId}/tasks`)

    const [tasks, subtasks] = await Promise.all([
        tasksRef
            .where('userId', '==', ownerId)
            .where('done', '==', false)
            .where('parentId', '==', null)
            .where('readerIds', 'array-contains', readerId)
            .get(),
        tasksRef
            .where('userId', '==', ownerId)
            .where('parentDone', '==', false)
            .where('isSubtask', '==', true)
            .where('readerIds', 'array-contains', readerId)
            .get(),
    ])

    const isReviewed = doc => {
        const { userIds } = doc.data()
        return Array.isArray(userIds) && userIds.includes(reviewerUid)
    }

    return { tasks: tasks.docs.filter(isReviewed), subtasks: subtasks.docs.filter(isReviewed) }
}
