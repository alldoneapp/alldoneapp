// AT-3212: "Open follow-up reminder" under the "… replied. The follow-up reminder for this email is
// cleared." comment. The server stores the reminder task on that comment
// (`emailFollowUpReminder: { projectId, taskId }`, functions/Gmail/sentEmailFollowUp/), and only the
// server can write it (firestore.rules). This module decides whether the logged user gets a link:
// never from the comment text, never for an old comment without the field, never for a task that is
// gone or that the viewer may not open. It reveals nothing about the target: the link has a fixed
// label and is simply absent when any check fails.

import { FEED_PUBLIC_FOR_ALL } from '../../components/Feeds/Utils/FeedsConstants'

export const EMAIL_FOLLOW_UP_REMINDER_FIELD = 'emailFollowUpReminder'

const REFERENCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/

/** The comment's reminder task as `{ projectId, taskId }`, or null when it does not name exactly one. */
export const readEmailFollowUpReminder = comment => {
    const reference = comment?.[EMAIL_FOLLOW_UP_REMINDER_FIELD]
    if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return null
    const { projectId, taskId } = reference
    if (typeof projectId !== 'string' || typeof taskId !== 'string') return null
    if (!REFERENCE_ID_PATTERN.test(projectId) || !REFERENCE_ID_PATTERN.test(taskId)) return null
    return { projectId, taskId }
}

/** Same visibility as the task lists: the owner, or `isPublicFor` names the project or the viewer. */
export const canViewerOpenTask = (task, viewerId) => {
    if (!task || typeof task !== 'object' || !viewerId) return false
    if (task.userId === viewerId) return true
    if (!Array.isArray(task.isPublicFor)) return false
    return task.isPublicFor.includes(FEED_PUBLIC_FOR_ALL) || task.isPublicFor.includes(viewerId)
}

/**
 * Resolves the reference for the viewer. `loadTask(projectId, taskId)` reads the task (done or not)
 * under the viewer's own Firestore rules; a missing task, a failed or denied read, a non-member and an
 * anonymous visitor all give null, which renders no link.
 */
export async function resolveEmailFollowUpReminder({ reference, viewer, isMember, loadTask }) {
    if (!reference || !viewer?.uid || viewer.isAnonymous || !isMember) return null
    let task = null
    try {
        task = await loadTask(reference.projectId, reference.taskId)
    } catch (error) {
        return null
    }
    return canViewerOpenTask(task, viewer.uid) ? reference : null
}
