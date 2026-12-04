import { translate } from '../../i18n/TranslationService'
import { getMeetingReviewChipText } from '../../components/MeetingReview/meetingReviewChipText'
import { hasMeetingAnswer } from '../../functions/shared/meetingReview/meetingReviewConstants'
import { getStoredReview, isRatableMeetingTask, resolveTaskMeetingCategory } from './meetingReviewSelectors'
import { getMeetingReviewState, requestMeetingReview, showMeetingReviewToast } from './meetingReviewStore'

/**
 * AT-3204 — the meeting rating opens from the checkbox in the standard completion popup (anchored
 * to the checkbox on desktop, the standard bottom sheet on mobile).
 *
 * AT-3216 (2026-12-04, decided with the user) — the answer is REQUIRED before the calendar task is
 * Done. One of four explicit answers (👍 worthwhile, 〰️ partly, 👎 not helpful, ⊘ "didn't happen")
 * is SAVED FIRST; only after that write succeeded is the task completed. If the answer cannot be
 * saved, the task stays open and the dialog stays open for a retry. If the completion then fails,
 * the answer is taken back again, so there is never "open + answered by this attempt" nor
 * "done without answer". × / Esc / outside click / "Later" only close: the task stays open and
 * nothing is recorded ("skipped" no longer exists as a way out; a pending category or duration
 * change is still saved on "Later", as before). Undo in the toast reopens the task AND removes the
 * answer.
 *
 * Kept free of Firestore imports (task rows import this); the actions and backend are required
 * lazily.
 */

/** The four answers that complete a calendar task. */
export const isMeetingAnswerAction = action => action?.type === 'rate' || action?.type === 'did_not_happen'

/** The stored review of this task already holds an explicit answer (rating, didn't happen, not attended). */
export const taskHasMeetingAnswer = (task, state = getMeetingReviewState()) =>
    hasMeetingAnswer(getStoredReview(task, state))

/**
 * True when completing this task needs an answer in the meeting dialog first. Also drives the small
 * popup dot on the checkbox. Same set of appointments as AT-3137/AT-3204 (own, timed, not
 * cancelled/declined, not a subtask, not done); a former "skipped" is not an answer (AT-3216).
 *
 * @param {object} task
 * @param {string} uid logged-in user
 * @param {boolean} hasAnswer the stored review holds an explicit answer (see taskHasMeetingAnswer)
 */
export const shouldOpenMeetingReviewPopup = (task, uid, hasAnswer) =>
    !!task && !task.done && !task.isSubtask && isRatableMeetingTask(task, uid) && !hasAnswer

const loadActions = () => require('./meetingReviewActions')

/**
 * Runs one non-completing action of the popup now (a category or duration kept on "Later", or
 * "attended after all"). Throws on failure so the popup can show the error inline.
 */
export const applyMeetingReviewActionNow = ({ uid, task, action, scope = null, duration = null }) =>
    loadActions().applyMeetingReviewAction({ uid, task, action, scope, duration })

/** Reopens a calendar task completed through the meeting dialog (Undo in the toast). */
export const reopenCompletedCalendarTask = async (projectId, taskId) => {
    const backendModule = require('../BackendBridge')
    const Backend = backendModule.default || backendModule
    const { moveTasksFromDone } = require('../backends/Tasks/tasksFirestore')
    const { OPEN_STEP } = require('../../components/TaskListView/Utils/TasksHelper')
    const stored = await Backend.getTaskData(projectId, taskId)
    if (!stored || !stored.done) return false
    await moveTasksFromDone(projectId, { ...stored, id: stored.id || taskId }, OPEN_STEP)
    return true
}

export const MEETING_ANSWER_STAGE_SAVE = 'save'
export const MEETING_ANSWER_STAGE_COMPLETE = 'complete'

/** The text to show for an error thrown by saveMeetingAnswerThenComplete. */
export const getMeetingAnswerErrorText = error =>
    translate(
        error?.meetingAnswerStage === MEETING_ANSWER_STAGE_COMPLETE
            ? 'Meeting answer saved complete failed'
            : 'Meeting review save failed'
    )

/**
 * AT-3216 — the one order every completion path uses: save the answer, then complete.
 *
 * @param {object} params
 * @param {string} params.uid
 * @param {object} params.task the open calendar task (with projectId)
 * @param {object} params.action one of the four answers (see isMeetingAnswerAction)
 * @param {Function} params.complete completes the task; resolves true when it is Done, false when
 *   the user cancelled a follow-up question (recurring date basis), throws when the write failed
 * @param {boolean} [params.notifyCompletionFailure] show the failure as a toast (the caller's dialog
 *   is already gone, e.g. the checkbox popup)
 * @returns {Promise<{review:object, undo:Function}|null>} null when the completion was cancelled
 * @throws an Error with `meetingAnswerStage` = 'save' (nothing changed) or 'complete' (the answer
 *   was taken back; the task is still open)
 */
export const saveMeetingAnswerThenComplete = async ({
    uid,
    task,
    action,
    scope = null,
    duration = null,
    complete,
    notifyCompletionFailure = false,
}) => {
    if (!isMeetingAnswerAction(action)) throw new Error('Not a meeting answer')
    const { applyMeetingReviewAction } = loadActions()
    let result
    try {
        result = await applyMeetingReviewAction({ uid, task, action, scope, duration })
    } catch (error) {
        console.error('[meetingReview] could not save the answer', error)
        const wrapped = error instanceof Error ? error : new Error(String(error))
        wrapped.meetingAnswerStage = MEETING_ANSWER_STAGE_SAVE
        throw wrapped
    }

    let completed
    try {
        completed = await complete()
    } catch (error) {
        console.error('[meetingReview] could not complete the task after the answer', error)
        await Promise.resolve()
            .then(() => result.undo())
            .catch(undoError => console.error('[meetingReview] could not take the answer back', undoError))
        if (notifyCompletionFailure) showMeetingReviewToast({ text: translate('Meeting answer saved complete failed') })
        const wrapped = error instanceof Error ? error : new Error(String(error))
        wrapped.meetingAnswerStage = MEETING_ANSWER_STAGE_COMPLETE
        throw wrapped
    }

    if (completed === false) {
        // The user backed out of a follow-up question: the task is still open, so is the answer.
        await Promise.resolve()
            .then(() => result.undo())
            .catch(undoError => console.error('[meetingReview] could not take the answer back', undoError))
        return null
    }

    const projectId = task.projectId
    const undo = async () => {
        // Reopen first: if that fails the task stays done WITH its answer (consistent).
        await reopenCompletedCalendarTask(projectId, task.id)
        await result.undo()
    }
    showMeetingReviewToast({
        text:
            action.type === 'did_not_happen'
                ? translate('Meeting did not happen toast')
                : translate('Meeting rated toast', {
                      summary: getMeetingReviewChipText(result.review, resolveTaskMeetingCategory(task)),
                  }),
        undo,
    })
    return { review: result.review, undo }
}

const getLoggedUserId = () => {
    try {
        return require('../../redux/store').default.getState().loggedUser?.uid || null
    } catch (error) {
        return null
    }
}

/**
 * AT-3216 — the guard for every OTHER way the app marks a task Done (task detail status picker and
 * workflow steps, comment popup "Done", follow-up and manage-task popups, workflow popup). For an
 * own calendar task without an answer it does not complete: it opens the meeting dialog
 * (MeetingReviewHost) with `complete` attached, which runs only after the answer was saved.
 * Returns true when it took over (the caller must not complete), false for every other task, which
 * the caller completes exactly as before. Assistants, MCP and automations do not come through here.
 *
 * @param {{task:object, projectId:string, complete:Function, uid?:string}} params `complete` resolves
 *   once the task is Done and throws when the write failed
 */
export const interceptCalendarTaskCompletion = ({ task, projectId, complete, uid = getLoggedUserId() }) => {
    try {
        if (!task?.calendarData || typeof complete !== 'function') return false
        if (!shouldOpenMeetingReviewPopup(task, uid, taskHasMeetingAnswer(task))) return false
        requestMeetingReview({
            task: { ...task, projectId: task.projectId || projectId },
            projectId: task.projectId || projectId,
            completion: { complete },
        })
        return true
    } catch (error) {
        console.error('[meetingReview] could not open the meeting dialog before completion', error)
        return false
    }
}
