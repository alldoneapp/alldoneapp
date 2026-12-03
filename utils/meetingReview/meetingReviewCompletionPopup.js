import { translate } from '../../i18n/TranslationService'
import { getMeetingReviewChipText } from '../../components/MeetingReview/meetingReviewChipText'
import { isRatableMeetingTask, resolveTaskMeetingCategory } from './meetingReviewSelectors'
import { showMeetingReviewToast } from './meetingReviewStore'

/**
 * AT-3204 — the meeting rating opens from the checkbox in the standard completion popup (anchored
 * to the checkbox on desktop, the standard bottom sheet on mobile) instead of the separate card
 * MeetingReviewHost showed after the row had already gone.
 *
 * What the user picks in that popup is a DECISION; it is applied only after the completion is
 * written, exactly where AT-3137 offered the sheet (`offerMeetingReviewAfterCompletion`), so a failed
 * completion still never leaves a rating behind and the rating never gates the completion: Esc,
 * "Later", × and a click outside all complete the task (decided with the user, 2026-12-03).
 *
 * Kept free of Firestore imports (task rows import this); the actions module is required lazily.
 */

export const MEETING_REVIEW_DECISION_ACTION = 'action'
export const MEETING_REVIEW_DECISION_SKIP = 'skip'
export const MEETING_REVIEW_DECISION_NONE = 'none'

/**
 * True when ticking this task's checkbox opens the meeting rating popup — the same conditions under
 * which AT-3137 offered the sheet after completion. Also drives the small popup dot on the checkbox.
 *
 * @param {object} task
 * @param {string} uid logged-in user
 * @param {string|null} storedReviewStatus `reviewStatus` of the stored private review, if any
 */
export const shouldOpenMeetingReviewPopup = (task, uid, storedReviewStatus) =>
    !!task && !task.done && !task.isSubtask && isRatableMeetingTask(task, uid) && !storedReviewStatus

const loadActions = () => require('./meetingReviewActions')

/**
 * Runs one action of the popup now (used for "attended after all", which keeps the popup open).
 * Throws on failure so the popup can show the error inline, as the host did.
 */
export const applyMeetingReviewActionNow = ({ uid, task, action, scope = null, duration = null }) =>
    loadActions().applyMeetingReviewAction({ uid, task, action, scope, duration })

/**
 * Applies the popup's decision once the task is done. Mirrors MeetingReviewHost's handleAction and
 * handleLater: a rating shows the "Rated: …" toast with Undo, "Later" records a skip so we do not ask
 * again, the statistics link records nothing. A failed save is reported in the toast, because the
 * row (and its popup) is gone by then.
 *
 * @param {{uid:string, task:object, decision:{type:string, action?:object, scope?:string, duration?:object}}} params
 */
export const applyMeetingReviewDecision = async ({ uid, task, decision }) => {
    if (!uid || !task || !decision || decision.type === MEETING_REVIEW_DECISION_NONE) return null
    try {
        const { applyMeetingReviewAction } = loadActions()
        if (decision.type === MEETING_REVIEW_DECISION_SKIP) {
            return await applyMeetingReviewAction({ uid, task, action: { type: 'skip' } })
        }
        const { action, scope = null, duration = null } = decision
        const result = await applyMeetingReviewAction({ uid, task, action, scope, duration })
        if (action.type === 'rate') {
            showMeetingReviewToast({
                text: translate('Meeting rated toast', {
                    summary: getMeetingReviewChipText(result.review, resolveTaskMeetingCategory(task)),
                }),
                undo: result.undo,
            })
        }
        return result
    } catch (error) {
        console.error('[meetingReview] could not save', error)
        if (decision.type !== MEETING_REVIEW_DECISION_SKIP) {
            showMeetingReviewToast({ text: translate('Meeting review save failed') })
        }
        return null
    }
}
