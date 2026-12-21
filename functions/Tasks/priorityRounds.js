'use strict'

/**
 * AT-3177 — what the user made of Anna's Must proposal, one document per applied round of "Plan my day":
 * `users/{uid}/inboxDays/{YYYY-MM-DD}/priorityRounds/{requestId}` (server-owned like the day, see firestore.rules).
 *
 * `dailyPlans/{date}` only holds the latest plan, so a second Apply on the same day replaced the first round. There
 * the Must tasks of round one are stored Musts and are proposed as `yourMust`, as if the user had chosen them.
 * Written by dailyPlanService.js, marked by UndoActionService.js. Nothing learns from it yet.
 */

const PRIORITY_ROUND_SCHEMA_VERSION = 1
const PLAN_PRIORITIES = new Set(['must_do', 'should_do', 'could_do'])
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

const getPriorityRoundsPath = (userId, localDateKey) => `users/${userId}/inboxDays/${localDateKey}/priorityRounds`
const getPriorityRoundPath = (userId, localDateKey, requestId) =>
    `${getPriorityRoundsPath(userId, localDateKey)}/${requestId}`

/**
 * Whether an edit of a task came from a round: Apply stamps every task it changes with the round's `appliedAt`, and
 * Undo leaves that stamp alone.
 */
async function isEditOfPriorityRound({ db, userId, localDateKey, editionDate }) {
    if (!Number.isFinite(editionDate)) return false
    const rounds = await db
        .collection(getPriorityRoundsPath(userId, localDateKey))
        .where('appliedAt', '==', editionDate)
        .limit(1)
        .get()
    return rounds.docs.length > 0
}

/**
 * One row of the round. `priorityBefore` is the stored priority Apply found. `priorityChosen` is what counts for
 * today afterwards: `none` = neither Must nor Should (nor Could, in the plan card of a chat), also when a Could do or
 * Do later stays on the task. A `keep` that leaves a Should alone is a Should.
 */
function buildPriorityRoundRow({ request, task, after, mode }) {
    const priorityBefore = task.priority || 'none'
    const standing = after.priority || priorityBefore
    const isChoice = PLAN_PRIORITIES.has(standing) && !(mode === 'must' && standing === 'could_do')
    return {
        key: request.key,
        proposedTier: request.proposedTier,
        proposedRule: request.proposedRule,
        priorityBefore,
        priorityChosen: isChoice ? standing : 'none',
    }
}

/**
 * The round an undo record belongs to, or null. The owner can write undo records, so the record only names the day;
 * the path always stays below the caller's own user document.
 */
const getPriorityRoundRefOfAction = (db, userId, actionId, action) =>
    typeof action?.priorityRoundDate === 'string' && DATE_KEY.test(action.priorityRoundDate)
        ? db.doc(getPriorityRoundPath(userId, action.priorityRoundDate, actionId))
        : null

module.exports = {
    PRIORITY_ROUND_SCHEMA_VERSION,
    buildPriorityRoundRow,
    getPriorityRoundPath,
    getPriorityRoundRefOfAction,
    isEditOfPriorityRound,
}
