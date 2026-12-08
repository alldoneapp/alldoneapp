// Lookups for task cards (AT-3241) that reach into the app's redux-backed helpers. Kept in their own
// module, required lazily, so a chat message (and its tests) loads no store or contact helpers until a
// task card is drawn.

/**
 * The workflow the task runs through, as every other task surface reads it (useGetTaskWorkflow,
 * TaskFlowModal, workflowReviewerPhoto): the task owner's saved steps for the project (a user, a
 * workstream or, for an assistant's own workflow task, the assistant) plus any delegation review.
 * Null when the owner is not known to this app (yet): then the card offers no task action rather
 * than guessing that there is no workflow.
 */
export function taskWorkflowFor(projectId, task) {
    try {
        const TasksHelper = require('../../../../TaskListView/Utils/TasksHelper').default
        const { getDelegatedTaskWorkflow } = require('../../../../../utils/delegatedTaskWorkflow')
        const owner = TasksHelper.getTaskOwner(task?.userId, projectId)
        if (!owner) return null
        return getDelegatedTaskWorkflow(owner.workflow?.[projectId] || {}, task) || {}
    } catch (_) {
        return null
    }
}

/** A user's or an assistant's display name, as the app shows reviewers elsewhere. */
export function personName(uid) {
    if (!uid) return ''
    try {
        const { getUserPresentationData } = require('../../../../ContactsView/Utils/ContactsHelper')
        const person = getUserPresentationData(uid)
        return (person && !person.isUnknownUser && (person.displayName || person.shortName)) || ''
    } catch (_) {
        return ''
    }
}
