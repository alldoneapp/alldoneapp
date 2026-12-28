'use strict'

/**
 * AT-3354 — applies a step of "Plan my day" that an assistant or an MCP client put on a confirmation card.
 *
 * Only the press of the card's owner in Alldone gets here (chatUiActions.js, `applyDayPlan`: a personal action). No tool
 * calls it. What is applied was pinned on the card by the server when it was made (`buildDayPlanSelection`) and is
 * exactly what the card showed; the write is the dialog's own (`executeApplyDailyPlan`, modes `suggestions` and
 * `must`): one transaction, one undo record, the round recorded.
 *
 * Unlike the dialog, a card can lie in the chat for hours. So it is refused on another day, and a task whose priority was
 * changed since, or that is now the focus task, is left alone.
 */

const { STEP_POSTPONE } = require('./dayPlanProposal')

class DayPlanCardError extends Error {
    constructor(reason, message) {
        super(message)
        this.reason = reason
    }
}

const keyOf = ({ projectId, taskId }) => `${projectId}:${taskId}`

/** The keys of the tasks that changed since the card was made. */
async function findChangedKeys({ db, tasks, step, focusKey }) {
    const snapshots = await Promise.all(
        tasks.map(({ projectId, taskId }) => db.doc(`items/${projectId}/tasks/${taskId}`).get())
    )
    return new Set(
        tasks
            .filter((task, index) => {
                if (step === STEP_POSTPONE && keyOf(task) === focusKey) return true
                // An observed task's priority is its owner's; a missing task is skipped by the service.
                if (task.isObservedTask || !snapshots[index].exists) return false
                return (snapshots[index].data()?.priority || 'none') !== task.priorityBefore
            })
            .map(keyOf)
    )
}

async function applyDayPlanCard({ db, userId, userData, check, rows, requestId, now, executeApplyDailyPlan }) {
    const { getMomentInTimezone, resolveTimezoneContext } = require('./autoPostponeTasksCloud')
    const localNow = getMomentInTimezone(now, resolveTimezoneContext(userData))
    const { step, localDateKey, offered } = check
    if (localNow.format('YYYY-MM-DD') !== localDateKey) {
        throw new DayPlanCardError('planOtherDay', 'This card was made for another day. Ask for a new one.')
    }

    // A press that failed after its write is applied already: its own changes are no reason to skip a task, and the
    // service answers with the stored result.
    const alreadyApplied = (await db.doc(`users/${userId}/undoActions/${requestId}`).get()).exists
    const focusKey = userData.inFocusTaskId ? `${userData.inFocusTaskProjectId}:${userData.inFocusTaskId}` : null
    const changed = alreadyApplied ? new Set() : await findChangedKeys({ db, tasks: check.tasks, step, focusKey })
    const tasks = check.tasks.filter(task => !changed.has(keyOf(task)))
    // The Must step also shows and records what stays as it is; only the rows that change something count.
    const priorityBefore = new Map(check.tasks.map(task => [keyOf(task), task.priorityBefore]))
    const changingRows =
        step === STEP_POSTPONE ? rows : rows.filter(row => row.priority !== priorityBefore.get(keyOf(row)))
    if (!changingRows.some(row => !changed.has(keyOf(row)))) {
        throw new DayPlanCardError(
            'planChanged',
            'These tasks were changed since the card was made. Ask for a new one.'
        )
    }

    const result = await executeApplyDailyPlan({
        actorUserId: userId,
        data: {
            requestId,
            timezoneOffset: localNow.utcOffset(),
            localDateKey,
            mode: step === STEP_POSTPONE ? 'suggestions' : 'must',
            tasks: tasks.map(({ priorityBefore: _priorityBefore, ...task }) => task),
            ...(step === STEP_POSTPONE ? { offered } : {}),
        },
        db,
        now,
    })
    const skipped = new Set([...changed, ...(result.skipped || []).map(keyOf)])
    const appliedCount = changingRows.filter(row => !skipped.has(keyOf(row))).length
    return {
        step,
        appliedCount,
        skippedCount: changingRows.length - appliedCount,
        goalCount: result.updatedGoalCount || 0,
        actionId: result.actionId || null,
    }
}

module.exports = { DayPlanCardError, applyDayPlanCard }
