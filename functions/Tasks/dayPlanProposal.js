'use strict'

/**
 * AT-3354 — "Plan my day" for assistants and MCP clients: what the dialog would propose right now, computed on the
 * server for the requesting user. Reads only.
 *
 * The rules are the dialog's own (functions/shared/dailyPlan/). This module reads what the dialog has in the redux
 * store: the user's Today (the queries of the nightly snapshot, inboxDayDataset.js), the goals and open milestones of
 * those tasks, last night's prediction and the goals worked on yesterday. Everything is read with the user's own
 * access: projects by `projects/{pid}.userIds`, tasks and goals by their visibility.
 *
 * Differences to the dialog: the two sliders are kept per device, so their defaults (60 / 80 %) or the caller's values
 * apply; guide (community) projects are left out, as in the nightly snapshot.
 */

const moment = require('moment-timezone')

const {
    DESTINATIONS,
    DESTINATION_SOMEDAY,
    RULE_MILESTONE_AT_RISK,
    buildMustRequest,
    buildMustView,
    buildPlanCandidates,
    countGoalWork,
    getDestinationDate,
    getGoalWorkDay,
    isForToday,
    isPlanConfirmed,
    keepConfirmedMust,
    proposeMust,
} = require('../shared/dailyPlan/dailyPlanModel')
const {
    CERTAINTY_LEVELS,
    DEFAULT_CERTAINTY,
    DEFAULT_SHOW_FROM,
    MIN_MEASURED_DAYS,
    buildSuggestionRequest,
    buildSuggestionView,
    getHeldKeys,
    getSuggestedCandidates,
    isSuggestionTicked,
    readMeasuredDays,
    readPredictions,
} = require('../shared/dailyPlan/dailyPlanSuggestions')
const { canAccessObject, isProjectMemberData } = require('../shared/privacyAccess')
const { sortProjectsInListOrder } = require('../shared/projectListOrder')
const { mapGoalData, mapMilestoneData } = require('../Utils/MapDataFuncions')

const STEP_POSTPONE = 'postpone'
const STEP_MUST = 'must'
const DAY_PLAN_STEPS = [STEP_POSTPONE, STEP_MUST]
const MAX_NAME_LENGTH = 200
// Below MAX_PLAN_TASKS in dailyPlanService.js; the dialog's Must step has the same limit.
const MAX_CARD_TASKS = 400

// Lazy: autoPostponeTasksCloud loads the feeds and the focus service.
const autoPostpone = () => require('./autoPostponeTasksCloud')

class DayPlanInputError extends Error {
    constructor(message) {
        super(message)
        this.code = 'invalid-argument'
    }
}

// ------------------------------------------------------------------ reading the user's day

/** The goals of a project's Today tasks that the user can read, and its open milestones; null when unreadable. */
async function loadGoals({ db, projectId, goalIds, userId }) {
    if (goalIds.length === 0) return { goalsById: {}, openMilestones: [] }
    try {
        const [goalDocs, milestones] = await Promise.all([
            Promise.all(goalIds.map(goalId => db.doc(`goals/${projectId}/items/${goalId}`).get())),
            db.collection(`goalsMilestones/${projectId}/milestonesItems`).where('done', '==', false).get(),
        ])
        const goalsById = {}
        goalDocs.forEach((doc, index) => {
            const goal = doc.exists ? mapGoalData(goalIds[index], doc.data() || {}) : null
            // A goal the user cannot read is unknown here, as in the app.
            if (goal && canAccessObject(goal, userId)) goalsById[goalIds[index]] = goal
        })
        return {
            goalsById,
            openMilestones: milestones.docs
                .map(doc => mapMilestoneData(doc.id, doc.data() || {}))
                .sort((a, b) => a.date - b.date),
        }
    } catch (error) {
        console.warn('[dayPlan] goals could not be read', { projectId, error: error.message })
        return null
    }
}

/** What the user finished yesterday per goal; the query of `loadYesterdaysGoalWork` in the app. */
async function loadGoalWork({ db, userId, projectIds, now, toLocal }) {
    const startOfDay = getGoalWorkDay(now, toLocal)
    const startOfNextDay = startOfDay.clone().add(1, 'day')
    const doneTasks = await Promise.all(
        projectIds.map(async projectId => {
            try {
                const snapshot = await db
                    .collection(`items/${projectId}/tasks`)
                    .where('userId', '==', userId)
                    .where('inDone', '==', true)
                    .where('readerIds', 'array-contains', userId)
                    .where('completed', '>=', startOfDay.valueOf())
                    .where('completed', '<', startOfNextDay.valueOf())
                    .orderBy('completed', 'desc')
                    .get()
                return snapshot.docs.map(doc => ({ ...doc.data(), projectId }))
            } catch (error) {
                console.warn("[dayPlan] yesterday's tasks could not be read", { projectId, error: error.message })
                return []
            }
        })
    )
    return countGoalWork(doneTasks.flat())
}

/** Tonight's record with its predictions; before it exists only the number of measured days (as in the app). */
async function loadInboxDay({ db, userId, now, toLocal }) {
    const readDay = async dateKey => {
        const doc = await db.doc(`users/${userId}/inboxDays/${dateKey}`).get()
        return doc.exists ? doc.data() || null : null
    }
    const today = await readDay(toLocal(now).format('YYYY-MM-DD'))
    if (today) return today
    const yesterday = await readDay(toLocal(now).subtract(1, 'day').format('YYYY-MM-DD'))
    return { tasks: [], predictionDays: yesterday ? yesterday.predictionDays : 0 }
}

/** Whether the user has confirmed today's priorities, in the dialog or on a card, and not undone them (AT-3359). */
async function loadConfirmedToday({ db, userId, dateKey }) {
    const planDoc = await db.doc(`users/${userId}/dailyPlans/${dateKey}`).get()
    const plan = planDoc.exists ? planDoc.data() : null
    if (!plan?.actionId) return isPlanConfirmed(plan, null, dateKey)
    const undoDoc = await db.doc(`users/${userId}/undoActions/${plan.actionId}`).get()
    return isPlanConfirmed(plan, undoDoc.exists ? undoDoc.data()?.status : null, dateKey)
}

/** Everything the proposal is made of, frozen at `now`. */
async function loadDayPlanState({ db, userId, userData, now = Date.now() }) {
    const {
        collectEligibleTasksForProject,
        getEligibleActiveProjectsForUser,
        getMomentInTimezone,
        resolveTimezoneContext,
    } = autoPostpone()
    const timezoneContext = resolveTimezoneContext(userData)
    const toLocal = ms => getMomentInTimezone(ms, timezoneContext)

    // `users/{uid}.projectIds` only names candidates; membership is the project's own list.
    const projects = sortProjectsInListOrder(await getEligibleActiveProjectsForUser(userData, db), userId).filter(
        project => isProjectMemberData(project, userId)
    )
    const localDateKey = toLocal(now).format('YYYY-MM-DD')
    const [loaded, inboxDay, confirmedToday] = await Promise.all([
        Promise.all(
            projects.map(async ({ id: projectId }) => {
                const found = await collectEligibleTasksForProject({
                    projectId,
                    userId,
                    userData,
                    timezoneContext,
                    thresholdDays: 0,
                    db,
                    now,
                })
                const tasks = found
                    .filter(({ task }) => canAccessObject(task, userId))
                    .map(({ task, isObservedTask, storedPriority }) => ({
                        ...task,
                        isObservedTask,
                        priority: storedPriority,
                    }))
                const goalIds = [...new Set(tasks.map(task => task.parentGoalId).filter(Boolean))]
                return { projectId, tasks, goalIds, goals: await loadGoals({ db, projectId, goalIds, userId }) }
            })
        ),
        loadInboxDay({ db, userId, now, toLocal }),
        loadConfirmedToday({ db, userId, dateKey: localDateKey }),
    ])
    const goalWork = await loadGoalWork({
        db,
        userId,
        projectIds: loaded.filter(({ goalIds }) => goalIds.length > 0).map(({ projectId }) => projectId),
        now,
        toLocal,
    })

    const byProject = read =>
        Object.fromEntries(loaded.filter(({ goals }) => goals).map(item => [item.projectId, read(item)]))
    const goalsByProject = byProject(({ goals }) => goals.goalsById)
    const { candidates, projectIds } = buildPlanCandidates({
        openTasksMap: Object.fromEntries(
            loaded.map(({ projectId, tasks }) => [projectId, Object.fromEntries(tasks.map(task => [task.id, task]))])
        ),
        projectOrder: projects.map(({ id }) => id),
        userId,
        endOfDay: toLocal(now).endOf('day').valueOf(),
        nowMs: now,
        toLocal,
        focusTaskId: userData.inFocusTaskId || null,
        focusProjectId: userData.inFocusTaskProjectId || null,
        goalsByProject,
        openMilestonesByProject: byProject(({ goals }) => goals.openMilestones),
        // Only orders goals of closed milestones; reading all of them is not worth it. They count as general tasks.
        doneMilestonesByProject: byProject(() => []),
    })
    return {
        candidates,
        projectIds,
        projectNames: Object.fromEntries(projects.map(({ id, name }) => [id, name || ''])),
        goalsByProject,
        inboxDay,
        goalWork,
        confirmedToday,
        now,
        toLocal,
        localDateKey,
    }
}

// ------------------------------------------------------------------ the caller's choices

const keyOf = ({ projectId, taskId }) => `${projectId}:${taskId}`

const readThreshold = (value, name) => {
    if (value === undefined || value === null) return null
    if (!CERTAINTY_LEVELS.includes(value)) {
        throw new DayPlanInputError(`${name} must be one of ${CERTAINTY_LEVELS.join(', ')} (percent).`)
    }
    return value
}

/** The dialog's two sliders: one that would cross the other takes it along. */
function readThresholds({ showFrom, tickFrom }) {
    const show = readThreshold(showFrom, 'showFrom')
    const tick = readThreshold(tickFrom, 'tickFrom')
    if (show !== null && tick !== null && show > tick) {
        throw new DayPlanInputError('showFrom must not be above tickFrom.')
    }
    const resolvedTick = tick ?? Math.max(DEFAULT_CERTAINTY, show ?? 0)
    return { showFrom: show ?? Math.min(DEFAULT_SHOW_FROM, resolvedTick), tickFrom: resolvedTick }
}

function readRefs(value, name) {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw new DayPlanInputError(`${name} must be a list of { projectId, taskId }.`)
    return value.map((item, index) => {
        if (typeof item?.projectId !== 'string' || typeof item?.taskId !== 'string') {
            throw new DayPlanInputError(`${name}[${index}] needs the projectId and taskId from get_day_plan.`)
        }
        return { ...item, key: keyOf(item) }
    })
}

const isDestination = (value, localDateKey) =>
    DESTINATIONS.some(({ key }) => key === value) ||
    (typeof value === 'string' && moment.utc(value, 'YYYY-MM-DD', true).isValid() && value > localDateKey)

/** The changes to the proposal, checked against it: a wrong id or date refuses the call instead of being dropped. */
function readChoices({ args, state, suggested }) {
    const candidatesByKey = new Map(state.candidates.map(candidate => [candidate.key, candidate]))
    const seen = new Set()
    const read = (name, isAllowed, reason) =>
        readRefs(args[name], name).map(ref => {
            if (!isAllowed(ref.key)) throw new DayPlanInputError(`${name}: task "${ref.taskId}" ${reason}`)
            if (seen.has(ref.key)) throw new DayPlanInputError(`Task "${ref.taskId}" is listed twice.`)
            seen.add(ref.key)
            return ref
        })
    const isSuggested = key => suggested.has(key)
    const notSuggested = 'is not among the postpone suggestions (see get_day_plan, or lower showFrom).'
    const isOwnToday = key => candidatesByKey.has(key) && !candidatesByKey.get(key).isObservedTask
    const notOwnToday = "is not on the user's Today, or only observed (its priority is the owner's)."

    const ticks = {}
    const destinations = {}
    read('postpone', isSuggested, notSuggested).forEach(({ key, taskId, to }) => {
        ticks[key] = true
        if (to === undefined || to === null) return
        if (!isDestination(to, state.localDateKey)) {
            throw new DayPlanInputError(
                `postpone: "${to}" for task "${taskId}" must be ${DESTINATIONS.map(item => item.key).join(', ')} or a date after today as YYYY-MM-DD.`
            )
        }
        destinations[key] = to
    })
    read('keep', isSuggested, notSuggested).forEach(({ key }) => (ticks[key] = false))
    const priorities = {}
    read('must', isOwnToday, notOwnToday).forEach(({ key }) => (priorities[key] = 'must_do'))
    read('should', isOwnToday, notOwnToday).forEach(({ key }) => (priorities[key] = 'should_do'))
    read('clear', isOwnToday, notOwnToday).forEach(({ key }) => (priorities[key] = 'none'))
    return { ticks, destinations, priorities }
}

/** Both steps of the dialog with the caller's thresholds and changes. Pure. */
function buildDayPlan(state, args = {}) {
    const { candidates, projectIds, inboxDay, goalWork, confirmedToday } = state
    const thresholds = readThresholds(args)
    const suggested = getSuggestedCandidates(
        candidates,
        readPredictions(inboxDay),
        thresholds.showFrom,
        goalWork,
        thresholds.tickFrom
    )
    const { ticks, destinations, priorities } = readChoices({ args, state, suggested })
    const suggestionView = buildSuggestionView(candidates, projectIds, suggested, { ticks, destinations })
    // As in the dialog: a choice confirmed today stands, nothing is proposed on top of it.
    const proposal = confirmedToday
        ? keepConfirmedMust(candidates)
        : proposeMust(candidates, getHeldKeys(suggested, ticks), goalWork)
    const mustView = buildMustView(candidates, projectIds, proposal, priorities)
    return { thresholds, suggested, ticks, suggestionView, mustView }
}

// ------------------------------------------------------------------ the preview

const nameOf = candidate => String(candidate.task.name || candidate.name || '').slice(0, MAX_NAME_LENGTH)
const dateOf = (key, { now, toLocal }) =>
    key === DESTINATION_SOMEDAY ? null : toLocal(getDestinationDate(key, now, toLocal)).format('YYYY-MM-DD')
const goalNameOf = (state, { projectId, goalId }) =>
    (goalId && state.goalsByProject[projectId]?.[goalId]?.name) || undefined

function describePostponeStep(state, { thresholds, suggested, ticks, suggestionView }) {
    const measuredDays = readMeasuredDays(state.inboxDay)
    const head = { showFrom: thresholds.showFrom, tickFrom: thresholds.tickFrom, measuredDays }
    if (measuredDays === null) return { status: 'unavailable', ...head, projects: [] }
    if (measuredDays < MIN_MEASURED_DAYS) {
        return { status: 'measuring', ...head, neededDays: MIN_MEASURED_DAYS, projects: [] }
    }
    const describeRow = row => {
        const { confidence, preselect, continued, sure } = suggested.get(row.key)
        const preselected = isSuggestionTicked(row, suggested, ticks)
        const whyNot = continued
            ? 'worked_on_goal_yesterday'
            : !sure
              ? 'below_tick_from'
              : !preselect
                ? 'prediction_less_reliable_in_project'
                : undefined
        return {
            taskId: row.candidate.taskId,
            name: nameOf(row.candidate),
            certainty: Math.round(confidence * 100),
            preselected,
            ...(!preselected && whyNot ? { whyNotPreselected: whyNot } : {}),
            to: row.destinationKey,
            date: dateOf(row.destinationKey, state),
            timesPostponed: row.candidate.timesPostponed,
        }
    }
    return {
        status: 'ready',
        ...head,
        suggestedCount: suggestionView.rows.length,
        preselectedCount: suggestionView.ticked.length,
        leftTodayAfter: state.candidates.length - suggestionView.ticked.length,
        projects: suggestionView.projects.map(project => ({
            projectId: project.projectId,
            project: state.projectNames[project.projectId],
            goals: project.goals.map(({ goal, rows }) => ({
                goal: goal ? goal.name : null,
                tasks: rows.map(describeRow),
            })),
        })),
    }
}

function describeMustStep(state, { mustView }) {
    const describeRow = ({ candidate, rule, priority }) => ({
        projectId: candidate.projectId,
        project: state.projectNames[candidate.projectId],
        taskId: candidate.taskId,
        name: nameOf(candidate),
        ...(goalNameOf(state, candidate) ? { goal: goalNameOf(state, candidate) } : {}),
        alreadySet: candidate.priority === priority,
        ...(rule ? { reason: rule } : {}),
        ...(rule === RULE_MILESTONE_AT_RISK
            ? { milestoneDate: state.toLocal(candidate.milestone.date).format('YYYY-MM-DD') }
            : {}),
    })
    const rowsWith = priority => mustView.rows.filter(row => row.priority === priority).map(describeRow)
    return {
        ...(state.confirmedToday ? { confirmedToday: true } : {}),
        must: rowsWith('must_do'),
        should: rowsWith('should_do'),
    }
}

/** The answer of `get_day_plan`. */
function describeDayPlan(state, plan, { step = null } = {}) {
    return {
        date: state.localDateKey,
        openToday: state.candidates.length,
        ...(step !== STEP_MUST ? { postponeStep: describePostponeStep(state, plan) } : {}),
        ...(step !== STEP_POSTPONE ? { mustStep: describeMustStep(state, plan) } : {}),
        changed: false,
    }
}

// ------------------------------------------------------------------ what a card pins

/**
 * One step as a confirmation card stores it: `rows` is what the user is shown, `check` what is applied when they press
 * (dayPlanCard.js). Both hold ids, dates and priorities, never names: the comment is readable by every member of
 * the chat, the tasks may not be. Null when the step would change nothing.
 */
function buildDayPlanSelection(state, plan, step) {
    const priorityByKey = new Map(state.candidates.map(({ key, priority }) => [key, priority]))
    const withPriority = task => ({ ...task, priorityBefore: priorityByKey.get(keyOf(task)) })
    if (step === STEP_POSTPONE) {
        const { ticked } = plan.suggestionView
        if (ticked.length === 0) return null
        if (ticked.length > MAX_CARD_TASKS) {
            throw new DayPlanInputError(`One card can postpone at most ${MAX_CARD_TASKS} tasks. Raise tickFrom.`)
        }
        const { tasks, offered } = buildSuggestionRequest(plan.suggestionView, plan.suggested)
        return {
            step,
            localDateKey: state.localDateKey,
            rows: plan.suggestionView.projects.flatMap(project =>
                project.rows
                    .filter(row => isSuggestionTicked(row, plan.suggested, plan.ticks))
                    .map(({ candidate, destinationKey }) => ({
                        projectId: candidate.projectId,
                        taskId: candidate.taskId,
                        to: destinationKey,
                        date: dateOf(destinationKey, state),
                    }))
            ),
            check: { step, localDateKey: state.localDateKey, tasks: tasks.map(withPriority), offered },
        }
    }
    const shown = plan.mustView.projects
        .flatMap(project => project.rows)
        .filter(
            row => !row.candidate.isObservedTask && (isForToday(row.priority) || isForToday(row.candidate.priority))
        )
    if (shown.every(row => row.priority === row.candidate.priority)) return null
    return {
        step,
        localDateKey: state.localDateKey,
        rows: shown.map(({ candidate, priority }) => ({
            projectId: candidate.projectId,
            taskId: candidate.taskId,
            priority,
        })),
        // Every row, as the dialog sends it: the ones left alone only record the proposal.
        check: {
            step,
            localDateKey: state.localDateKey,
            tasks: buildMustRequest(plan.mustView).map(withPriority),
        },
    }
}

module.exports = {
    DAY_PLAN_STEPS,
    DayPlanInputError,
    STEP_MUST,
    STEP_POSTPONE,
    buildDayPlan,
    buildDayPlanSelection,
    describeDayPlan,
    loadDayPlanState,
}
