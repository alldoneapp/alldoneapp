'use strict'

// Host actions on chat cards (AT-3209, catalog v1): the closed allowlist of things a Button,
// ConfirmCard or Form may do when a person presses it (Karsten approved all four groups,
// 2026-12-03): tasks (complete, postpone, create from a draft), the daily plan (apply, undo),
// calendar (create an event in a suggested slot) and Gmail (send a drafted reply, archive a mail).
//
// Two halves, both server-side:
//
// - `prepareChatCardActions` runs when `show_ui` stores the card (chatUiTool.js). It checks that every
//   object an action names exists and fits the action, and writes the HOST WORDING: what will happen,
//   in words the server derives from the real object (the draft's recipients and subject, the event's
//   title and time, how many tasks the plan moves), never from the model's label. A run steered by an
//   email can put "Yes" on a button; it cannot make the card say anything but what the button does.
//   The result is stored on the card as `ui.actions[componentId]` (server-written, so trusted).
//
// - `runHostAction` runs when somebody presses it (chatUiActionCallable.js). It acts as that person,
//   re-checks that the object still matches what the card promised (e.g. the draft is unchanged) and
//   runs the action through the SAME code the assistant tools and MCP use (`executeToolNatively` with
//   no assistant, the daily plan service, the undo service), which also writes the Updates entry that
//   code writes.
//
// Personal resources: an action in somebody's own mailbox, calendar or daily plan (`personal: true`)
// runs only for the person the run acted for (`ownerUserId`); everybody else sees it disabled with
// "Only <name> can do this". Shared objects (tasks) follow object access, checked for the presser.

const crypto = require('crypto')
const moment = require('moment-timezone')

const ACTION_DEFINITIONS = {
    completeTask: { personal: false },
    postponeTask: { personal: false },
    // AT-3241: hands an open task to its first workflow step, like ticking it in the app. Not
    // personal, but only the task owner may move a task off Open (checked by moveTaskWorkflowStep).
    startTaskWorkflow: { personal: false },
    createTask: { personal: false },
    applyDailyPlan: { personal: true, undoable: true },
    undoDailyPlan: { personal: true },
    // AT-3354: a step of "Plan my day" as proposed by `show_day_plan_card`. Server-made cards only.
    applyDayPlan: { personal: true, undoable: true },
    createCalendarEvent: { personal: true },
    sendEmailDraft: { personal: true },
    archiveEmail: { personal: true },
}

const MAX_NAMES_IN_WORDING = 3
const CALENDAR_MAX_DURATION_MS = 24 * 60 * 60 * 1000
const CALENDAR_PAST_GRACE_MS = 5 * 60 * 1000

// `message` is English, for logs, the model and MCP readers. `reason` names the failure for the app,
// which shows it in each reader's own language (`chat_ui_error_<reason>` in i18n/translations), with
// `vars` (names, never ids) filled in; `vars.detail` is what a tool or service said, shown after it.
class ChatCardActionError extends Error {
    constructor(code, message, reason = '', vars = {}) {
        super(message)
        this.code = code
        this.reason = reason
        this.vars = cleanVars(vars)
    }
}

// Only short strings travel (they are stored on the comment and sent in the callable's error).
function cleanVars(vars) {
    const clean = {}
    for (const [key, value] of Object.entries(vars || {})) {
        const text = cleanText(value, 240)
        if (text) clean[key] = text
    }
    return clean
}

const fail = (code, message, reason, vars) => {
    throw new ChatCardActionError(code, message, reason, vars)
}

// A personal action (mailbox, calendar, daily plan) pressed by somebody else than its owner.
const failOnlyOwner = spec =>
    spec?.ownerName
        ? fail('permission-denied', `Only ${spec.ownerName} can do this.`, 'onlyOwner', { name: spec.ownerName })
        : fail('permission-denied', 'Only the person this card was made for can do this.', 'onlyOwnerUnknown')

// Lazy, so the validator and the eval stay free of Firestore and the assistant core.
const defaultDeps = () => ({
    executeTool: (...args) => require('../assistantHelper').executeToolNatively(...args),
    assertObjectAccess: (...args) => require('../../shared/privacyAccess').assertObjectAccess(...args),
    assertProjectAccess: (...args) => require('../../shared/privacyAccess').assertProjectAccess(...args),
    resolveDraftTarget: (...args) => require('../../Gmail/assistantGmailDrafts').resolveDraftTarget(...args),
    sendDraft: (...args) => require('../../Gmail/assistantGmailDrafts').sendGmailDraftForUser(...args),
    findGmailMessage: (...args) => require('../../Gmail/assistantGmailDrafts').findGmailMessageSummary(...args),
    recordIntegrationToolActivity: (...args) =>
        require('../../Feeds/integrationToolFeeds').recordIntegrationToolActivity(...args),
    applyDayPlanCard: (...args) => require('../../Tasks/dayPlanCard').applyDayPlanCard(...args),
    executeApplyDailyPlan: (...args) => require('../../Tasks/dailyPlanService').executeApplyDailyPlan(...args),
    reverseAction: (...args) => require('../../shared/UndoActionService').reverseAction(...args),
    loadTaskWorkflow: (...args) => require('../../Tasks/workflowStepMove').loadTaskWorkflow(...args),
    moveTaskWorkflowStep: (...args) => require('../../Tasks/workflowStepMove').moveTaskWorkflowStep(...args),
    getFeedUser: (db, userId) => require('../../shared/UserHelper').UserHelper.getFeedUserData(db, userId),
    now: () => Date.now(),
})

const withDeps = deps => ({ ...defaultDeps(), ...(deps || {}) })

const cleanText = (value, max = 120) =>
    String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
const quote = value => `"${cleanText(value, 80)}"`
const listNames = (names, total = names.length) => {
    const shown = names.slice(0, MAX_NAMES_IN_WORDING).map(quote)
    const more = total - shown.length
    return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ')
}
const taskName = task => cleanText(task?.extendedName || task?.name || '', 120) || 'Untitled task'

async function readUserData(db, userId) {
    if (!userId) return {}
    const snapshot = await db.doc(`users/${userId}`).get()
    return snapshot.exists ? snapshot.data() || {} : {}
}

const userDisplayName = (userData, fallback = 'Someone') =>
    cleanText(userData?.displayName || userData?.name || '', 60) || fallback

// The user's zone: an IANA name when the profile has one, else a fixed offset in minutes.
function userZone(userData = {}) {
    const iana = [userData.timezone, userData.preferredTimezone].find(
        value => typeof value === 'string' && value.trim() && moment.tz.zone(value.trim())
    )
    if (iana) return { timeZone: iana.trim(), offset: null }
    const { TaskRetrievalService } = require('../../shared/TaskRetrievalService')
    const raw =
        (userData.timezone !== undefined ? userData.timezone : null) ??
        (userData.timezoneOffset !== undefined ? userData.timezoneOffset : null) ??
        (userData.timezoneMinutes !== undefined ? userData.timezoneMinutes : null) ??
        (userData.preferredTimezone !== undefined ? userData.preferredTimezone : null)
    const offset = TaskRetrievalService.normalizeTimezoneOffset(raw)
    return { timeZone: '', offset: Number.isFinite(offset) ? offset : 0 }
}

const localMoment = (ms, zone) => (zone.timeZone ? moment(ms).tz(zone.timeZone) : moment(ms).utcOffset(zone.offset))
const zoneOffsetMinutes = (ms, zone) => localMoment(ms, zone).utcOffset()

/** The YYYY-MM-DD a postpone target names, in the presser's own day. */
function resolvePostponeDate(to, now, zone) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) return to
    const today = localMoment(now, zone).startOf('day')
    if (to === 'tomorrow') return today.clone().add(1, 'day').format('YYYY-MM-DD')
    // Next week = the coming Monday (ISO weeks start on Monday).
    return today.clone().add(1, 'week').startOf('isoWeek').format('YYYY-MM-DD')
}

const postponeWording = to =>
    to === 'tomorrow' ? 'tomorrow' : to === 'nextWeek' ? 'next week' : moment(to, 'YYYY-MM-DD').format('ddd D MMM YYYY')

async function readTaskForUser({ db, deps, userId, projectId, taskId }) {
    try {
        await deps.assertObjectAccess(db, userId, projectId, 'tasks', taskId)
    } catch (error) {
        fail(
            'not-found',
            `task "${taskId}" in project "${projectId}" cannot be used (${error?.message || 'no access'})`,
            'taskUnavailable'
        )
    }
    const snapshot = await db.doc(`items/${projectId}/tasks/${taskId}`).get()
    if (!snapshot.exists) fail('not-found', `task "${taskId}" does not exist`, 'taskUnavailable')
    return snapshot.data() || {}
}

// AT-3241: where the task stands in the workflow it runs through (shared/taskCardWorkflow.js).
async function readTaskCardState({ db, deps, projectId, task }) {
    const { taskCardWorkflowState } = require('../../shared/taskCardWorkflow')
    const workflow = await deps.loadTaskWorkflow(db, projectId, task)
    return taskCardWorkflowState(task, workflow || {})
}

const stepWording = state => cleanText(state?.stepLabel || state?.nextStepLabel || '', 80) || 'a workflow step'

// A task action that does not fit where the task stands now (the card may be older than the move).
// Done never skips a workflow; Postpone never moves an assistant's or somebody else's step.
function failTaskActionDoesNotFit(name, task, state) {
    const { TASK_CARD_POSITIONS } = require('../../shared/taskCardWorkflow')
    const nameOfTask = taskName(task)
    if (state?.kind === TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW) {
        fail(
            'failed-precondition',
            `${quote(nameOfTask)} goes through its workflow; completing it here would skip ${quote(stepWording(state))}. Open the task to start its workflow.`,
            'taskHasWorkflow',
            { task: nameOfTask, step: stepWording(state) }
        )
    }
    if (name === 'startTaskWorkflow' && state?.kind === TASK_CARD_POSITIONS.OPEN) {
        fail('failed-precondition', `${quote(nameOfTask)} has no workflow step to hand it to.`, 'workflowChanged', {
            task: nameOfTask,
        })
    }
    if (name === 'postponeTask' && state?.kind === TASK_CARD_POSITIONS.HUMAN_STEP) {
        fail(
            'permission-denied',
            `${quote(nameOfTask)} waits at ${quote(stepWording(state))} for another member; only they can postpone it.`,
            'taskNotYourStep',
            { task: nameOfTask, step: stepWording(state) }
        )
    }
    fail(
        'failed-precondition',
        `${quote(nameOfTask)} is at the workflow step ${quote(stepWording(state))}. Open the task to continue it there.`,
        'taskInWorkflow',
        { task: nameOfTask, step: stepWording(state) }
    )
}

async function assertTaskActionFits({ db, deps, name, userId, projectId, task, pinnedStepId = null }) {
    const { taskCardActionFits } = require('../../shared/taskCardWorkflow')
    const state = await readTaskCardState({ db, deps, projectId, task })
    if (!taskCardActionFits(name, state, { viewerUid: userId, taskOwnerUid: task.userId, pinnedStepId })) {
        failTaskActionDoesNotFit(name, task, state)
    }
    return state
}

async function readProjectForUser({ db, deps, userId, projectId }) {
    try {
        await deps.assertProjectAccess(db, userId, projectId)
    } catch (error) {
        fail(
            'permission-denied',
            `project "${projectId}" cannot be used (${error?.message || 'no access'})`,
            'projectUnavailable'
        )
    }
    const snapshot = await db.doc(`projects/${projectId}`).get()
    return snapshot.exists ? snapshot.data() || {} : {}
}

function parseEventTime(value, zone) {
    const hasOffset = /(Z|[+-]\d{2}:\d{2})$/.test(value)
    const parsed = hasOffset
        ? moment.parseZone(value, moment.ISO_8601, true)
        : zone.timeZone
          ? moment.tz(value, moment.ISO_8601, true, zone.timeZone)
          : moment.utc(value, moment.ISO_8601, true).subtract(zone.offset, 'minutes')
    return parsed.isValid() ? parsed.valueOf() : NaN
}

function formatEventWindow(startMs, endMs, zone) {
    const start = localMoment(startMs, zone)
    const end = localMoment(endMs, zone)
    const sameDay = start.format('YYYY-MM-DD') === end.format('YYYY-MM-DD')
    const zoneLabel = zone.timeZone || `UTC${start.format('Z')}`
    return `${start.format('ddd D MMM YYYY, HH:mm')}–${end.format(sameDay ? 'HH:mm' : 'ddd D MMM, HH:mm')} (${zoneLabel})`
}

const draftDigest = draft =>
    crypto
        .createHash('sha256')
        .update(
            JSON.stringify([
                draft.to || [],
                draft.cc || [],
                draft.bcc || [],
                draft.subject || '',
                draft.body || '',
                draft.threadId || '',
            ])
        )
        .digest('hex')

// ---------------------------------------------------------------------------------------------
// Preparing: existence checks and host wording, when the card is stored.

const PREPARE = {
    async completeTask({ db, deps, ownerUserId, context }) {
        const task = await readTaskForUser({ db, deps, userId: ownerUserId, ...context })
        if (task.done || task.inDone) fail('failed-precondition', `task ${quote(taskName(task))} is already done`)
        // AT-3241: Done never skips a workflow. The model reads this and offers the right button.
        const state = await readTaskCardState({ db, deps, projectId: context.projectId, task })
        const { TASK_CARD_POSITIONS, isActiveWorkflowStep } = require('../../shared/taskCardWorkflow')
        if (state?.kind === TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW) {
            fail(
                'failed-precondition',
                `task ${quote(taskName(task))} goes through a workflow, so completing it would skip its steps; use startTaskWorkflow to hand it to its first step ${quote(stepWording(state))}`
            )
        }
        if (isActiveWorkflowStep(state)) {
            fail(
                'failed-precondition',
                `task ${quote(taskName(task))} is at the workflow step ${quote(stepWording(state))}; show it without completeTask`
            )
        }
        const name = taskName(task)
        return { host: { kind: 'completeTask', taskName: name, text: `Complete ${quote(name)}` } }
    },

    async startTaskWorkflow({ db, deps, ownerUserId, context }) {
        const task = await readTaskForUser({ db, deps, userId: ownerUserId, ...context })
        if (task.done || task.inDone) fail('failed-precondition', `task ${quote(taskName(task))} is already done`)
        const { TASK_CARD_POSITIONS } = require('../../shared/taskCardWorkflow')
        const state = await readTaskCardState({ db, deps, projectId: context.projectId, task })
        if (state?.kind !== TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW) {
            fail(
                'failed-precondition',
                state?.kind === TASK_CARD_POSITIONS.OPEN
                    ? `task ${quote(taskName(task))} has no workflow; use completeTask`
                    : `task ${quote(taskName(task))} is already at the workflow step ${quote(stepWording(state))}`
            )
        }
        if (task.userId !== ownerUserId) {
            fail('failed-precondition', `only the owner of task ${quote(taskName(task))} can start its workflow`)
        }
        const name = taskName(task)
        const step = stepWording(state)
        return {
            host: {
                kind: 'startTaskWorkflow',
                taskName: name,
                stepName: step,
                stepIsAi: !!state.nextStepIsAi,
                text: `Hand ${quote(name)} to its first workflow step ${quote(step)} (not done yet)`,
            },
            // The step the wording names: a press refuses when the workflow changed since.
            check: { stepId: state.nextStepId },
        }
    },

    async postponeTask({ db, deps, ownerUserId, context }) {
        const task = await readTaskForUser({ db, deps, userId: ownerUserId, ...context })
        if (task.done || task.inDone) fail('failed-precondition', `task ${quote(taskName(task))} is already done`)
        const { taskCardActionFits } = require('../../shared/taskCardWorkflow')
        const state = await readTaskCardState({ db, deps, projectId: context.projectId, task })
        if (!taskCardActionFits('postponeTask', state, { viewerUid: ownerUserId, taskOwnerUid: task.userId })) {
            fail(
                'failed-precondition',
                `task ${quote(taskName(task))} is at the workflow step ${quote(stepWording(state))}, which is not the user's own; show it without postponeTask`
            )
        }
        const name = taskName(task)
        return {
            host: {
                kind: 'postponeTask',
                taskName: name,
                to: context.to,
                text: `Postpone ${quote(name)} to ${postponeWording(context.to)}`,
            },
        }
    },

    async createTask({ db, deps, ownerUserId, context }) {
        const project = await readProjectForUser({ db, deps, userId: ownerUserId, projectId: context.projectId })
        const projectName = cleanText(project.name, 80) || 'the project'
        // On a Form the name may come from what the presser types (catalog: a required `name` field).
        const name = cleanText(context.name, 200) || null
        return {
            host: {
                kind: 'createTask',
                name,
                projectName,
                dueDate: context.dueDate || null,
                text: `${name ? `Create the task ${quote(name)}` : 'Create a task'} in ${projectName}${
                    context.dueDate ? `, due ${moment(context.dueDate, 'YYYY-MM-DD').format('ddd D MMM YYYY')}` : ''
                }`,
            },
        }
    },

    async applyDailyPlan({ db, deps, ownerUserId, context }) {
        const read = async ref => taskName(await readTaskForUser({ db, deps, userId: ownerUserId, ...ref }))
        const seen = new Set()
        for (const ref of [...context.plan, ...context.postpone]) {
            const key = `${ref.projectId}:${ref.taskId}`
            if (seen.has(key)) fail('invalid-argument', `task "${ref.taskId}" is listed twice`)
            seen.add(key)
        }
        const planned = await Promise.all(context.plan.map(read))
        const postponed = await Promise.all(context.postpone.map(read))
        const parts = []
        if (planned.length)
            parts.push(
                `plan ${planned.length} task${planned.length === 1 ? '' : 's'} for today (${listNames(planned)})`
            )
        if (postponed.length)
            parts.push(
                `postpone ${postponed.length} task${postponed.length === 1 ? '' : 's'} (${listNames(postponed)})`
            )
        const text = parts.join(' and ')
        return {
            host: {
                kind: 'applyDailyPlan',
                plannedCount: planned.length,
                postponedCount: postponed.length,
                plannedNames: planned.slice(0, MAX_NAMES_IN_WORDING),
                postponedNames: postponed.slice(0, MAX_NAMES_IN_WORDING),
                text: text.charAt(0).toUpperCase() + text.slice(1),
            },
        }
    },

    async undoDailyPlan({ db, ownerUserId, deps }) {
        const plan = await latestDailyPlan(db, ownerUserId)
        if (!plan) fail('failed-precondition', 'there is no applied daily plan to undo')
        const userData = await readUserData(db, ownerUserId)
        const zone = userZone(userData)
        if (plan.localDateKey !== localMoment(deps.now(), zone).format('YYYY-MM-DD')) {
            fail('failed-precondition', 'the latest applied daily plan is not from today')
        }
        const plannedCount = Array.isArray(plan.planned) ? plan.planned.length : 0
        const postponedCount = Array.isArray(plan.postponedTaskKeys) ? plan.postponedTaskKeys.length : 0
        return {
            host: {
                kind: 'undoDailyPlan',
                plannedCount,
                postponedCount,
                text: `Undo today’s plan (${plannedCount} planned, ${postponedCount} postponed)`,
            },
            check: { actionId: plan.actionId || plan.requestId, localDateKey: plan.localDateKey },
        }
    },

    // AT-3354: only `show_day_plan_card` hands over a selection, computed by the server from the owner's own day.
    // The host wording has counts and ids, never task names: every member of the chat can read the comment.
    async applyDayPlan({ runtime, ownerUserId, context }) {
        const selection = runtime?.dayPlanSelection
        if (
            !selection ||
            selection.userId !== ownerUserId ||
            selection.step !== context.step ||
            selection.localDateKey !== context.localDateKey
        ) {
            fail('invalid-argument', 'can only be offered with show_day_plan_card')
        }
        const { step, localDateKey, rows, check } = selection
        const count = priority => rows.filter(row => row.priority === priority).length
        const facts =
            step === 'postpone'
                ? { postponeCount: rows.length }
                : { mustCount: count('must_do'), shouldCount: count('should_do'), clearCount: count('none') }
        return {
            host: {
                kind: 'applyDayPlan',
                step,
                localDateKey,
                ...facts,
                rows,
                text:
                    step === 'postpone'
                        ? `Postpone ${rows.length} task${rows.length === 1 ? '' : 's'}`
                        : `Set today’s priorities (${facts.mustCount} Must, ${facts.shouldCount} Should)`,
            },
            check,
        }
    },

    async createCalendarEvent({ db, ownerUserId, context, deps }) {
        const userData = await readUserData(db, ownerUserId)
        const zone =
            context.timeZone && moment.tz.zone(context.timeZone)
                ? { timeZone: context.timeZone, offset: null }
                : userZone(userData)
        const start = parseEventTime(context.start, zone)
        const end = parseEventTime(context.end, zone)
        if (!Number.isFinite(start) || !Number.isFinite(end))
            fail('invalid-argument', 'start and end must be valid times')
        if (end <= start) fail('invalid-argument', 'end must be after start')
        if (end - start > CALENDAR_MAX_DURATION_MS)
            fail('invalid-argument', 'an event from a card lasts at most 24 hours')
        if (start < deps.now() - CALENDAR_PAST_GRACE_MS) fail('invalid-argument', 'the event starts in the past')
        const shownZone = userZone(userData).timeZone ? userZone(userData) : zone
        const attendees = (context.attendees || []).map(email => email.toLowerCase())
        const when = formatEventWindow(start, end, shownZone)
        return {
            host: {
                kind: 'createCalendarEvent',
                summary: cleanText(context.summary, 200),
                start,
                end,
                timeZone: shownZone.timeZone || null,
                attendees,
                text: `Create the calendar event ${quote(context.summary)} on ${when}${
                    attendees.length
                        ? ` with ${attendees.slice(0, 5).join(', ')}${attendees.length > 5 ? ` and ${attendees.length - 5} more` : ''}`
                        : ''
                }`,
            },
        }
    },

    async sendEmailDraft({ ownerUserId, context, deps }) {
        const target = await deps.resolveDraftTarget({ userId: ownerUserId, draftId: context.draftId })
        if (!target || target.error || !target.normalizedDraft) {
            fail('not-found', `Gmail draft "${context.draftId}" was not found in the connected mailbox`)
        }
        const draft = target.normalizedDraft
        if (!draft.to.length && !draft.cc.length && !draft.bcc.length)
            fail('failed-precondition', 'the draft has no recipients')
        const account = cleanText(target.account?.gmailEmail, 120)
        // Bcc addresses are not written into the card, which every reader of the chat can read; the
        // owner sees how many there are, and the digest refuses a send if they changed.
        const bccCount = draft.bcc.length
        const recipients = draft.to.concat(draft.cc.map(address => `${address} (cc)`))
        return {
            host: {
                kind: 'sendEmailDraft',
                subject: cleanText(draft.subject, 200),
                to: draft.to,
                cc: draft.cc,
                bccCount,
                account: account || null,
                text: `Send the email ${quote(draft.subject || '(no subject)')} to ${recipients.join(', ') || 'Bcc only'}${
                    bccCount ? ` and ${bccCount} Bcc recipient${bccCount === 1 ? '' : 's'}` : ''
                }${account ? ` from ${account}` : ''}`,
            },
            check: { draftMessageId: draft.messageId || '', digest: draftDigest(draft) },
        }
    },

    async archiveEmail({ ownerUserId, context, deps }) {
        const message = await deps.findGmailMessage({ userId: ownerUserId, messageId: context.messageId })
        if (!message) fail('not-found', `email "${context.messageId}" was not found in the connected mailbox`)
        const subject = cleanText(message.subject, 200)
        const from = cleanText(message.from, 120)
        return {
            host: {
                kind: 'archiveEmail',
                subject,
                from,
                account: cleanText(message.account, 120) || null,
                text: `Archive the email ${quote(subject || '(no subject)')}${from ? ` from ${from}` : ''}`,
            },
            check: { threadId: message.threadId || '' },
        }
    },
}

async function latestDailyPlan(db, userId) {
    const snapshot = await db.collection(`users/${userId}/dailyPlans`).orderBy('appliedAt', 'desc').limit(1).get()
    const doc = snapshot.docs[0]
    return doc ? doc.data() || null : null
}

/**
 * Checks every host action of a validated card and writes its host wording. Returns
 * `{ ok: true, actions }` (`actions` keyed by component id, stored as `ui.actions`) or
 * `{ ok: false, errors }` with messages the model can act on. Never throws for a bad card.
 */
async function prepareChatCardActions({ db, ui, runtime, deps }) {
    const resolved = withDeps(deps)
    const { actionReferencesOf } = require('./chatUiCatalog')
    const references = actionReferencesOf(ui).filter(reference => reference.host)
    if (!references.length) return { ok: true, actions: {} }
    const ownerUserId = runtime?.requestUserId
    if (!ownerUserId) return { ok: false, errors: ['Actions need the person this run acts for.'] }

    const ownerName = userDisplayName(await readUserData(db, ownerUserId).catch(() => ({})))
    const actions = {}
    const errors = []
    for (const reference of references) {
        const definition = ACTION_DEFINITIONS[reference.name]
        try {
            const prepared = await PREPARE[reference.name]({
                db,
                deps: resolved,
                ownerUserId,
                context: reference.context,
                runtime,
            })
            actions[reference.componentId] = {
                name: reference.name,
                personal: definition.personal,
                ownerUserId,
                ownerName,
                host: prepared.host,
                ...(prepared.check ? { check: prepared.check } : {}),
            }
        } catch (error) {
            errors.push(
                `${reference.componentId}: ${reference.name} ${error instanceof ChatCardActionError ? error.message : 'could not be checked'}.`
            )
            if (!(error instanceof ChatCardActionError)) {
                console.warn('[chat ui] action check failed', { action: reference.name, error: error?.message })
            }
        }
    }
    return errors.length ? { ok: false, errors } : { ok: true, actions }
}

// ---------------------------------------------------------------------------------------------
// Running: when somebody presses it.

// The daily plan and undo services throw errors with a code and a message written for the person.
async function asCardError(work, fallback, reason) {
    try {
        return await work()
    } catch (error) {
        if (error instanceof ChatCardActionError) throw error
        if (error && typeof error.code === 'string' && typeof error.message === 'string') {
            const detail = cleanText(error.message, 240)
            fail('failed-precondition', detail || fallback, reason, { detail })
        }
        throw error
    }
}

const toolSucceeded = result => !!result && result.success !== false && !result.error

const toolDetail = result => cleanText(result?.error || result?.message || '', 240)
const toolError = (result, fallback) => toolDetail(result) || fallback
// A tool call that failed: the fallback names it, the tool's own words follow as `detail`.
const failTool = (result, fallback, reason) =>
    fail('aborted', toolError(result, fallback), reason, { detail: toolDetail(result) })

function runtimeFor({ projectId, zone, language }) {
    return {
        // Not 'mcp': the presser acts in the app, so feeds are theirs, without an agent marker.
        sourceChannel: 'chat_card',
        userTimezoneOffset: zone.offset ?? null,
        language: language || '',
        projectId,
        objectType: null,
        objectId: null,
    }
}

const RUN = {
    async completeTask({ db, deps, uid, context, presser }) {
        const task = await readTaskForUser({ db, deps, userId: uid, ...context })
        const name = taskName(task)
        if (task.done || task.inDone) return { text: `${quote(name)} was already done`, ...taskRef(context) }
        // AT-3241: re-checked at the press. A card made before the task entered its workflow must not
        // complete it past its steps.
        await assertTaskActionFits({ db, deps, name: 'completeTask', userId: uid, projectId: context.projectId, task })
        const result = await deps.executeTool(
            'update_task',
            { taskId: context.taskId, projectId: context.projectId, completed: true },
            context.projectId,
            null,
            uid,
            {},
            runtimeFor({ projectId: context.projectId, ...presser })
        )
        if (!toolSucceeded(result)) failTool(result, 'The task could not be completed.', 'taskNotCompleted')
        return { text: `Completed ${quote(name)}`, ...taskRef(context) }
    },

    async postponeTask({ db, deps, uid, context, presser }) {
        const task = await readTaskForUser({ db, deps, userId: uid, ...context })
        const name = taskName(task)
        if (task.done || task.inDone)
            fail('failed-precondition', `${quote(name)} is already done.`, 'taskAlreadyDone', { task: name })
        await assertTaskActionFits({ db, deps, name: 'postponeTask', userId: uid, projectId: context.projectId, task })
        const dueDate = resolvePostponeDate(context.to, deps.now(), presser.zone)
        const result = await deps.executeTool(
            'update_task',
            { taskId: context.taskId, projectId: context.projectId, dueDate },
            context.projectId,
            null,
            uid,
            {},
            runtimeFor({ projectId: context.projectId, ...presser })
        )
        if (!toolSucceeded(result)) failTool(result, 'The task could not be postponed.', 'taskNotPostponed')
        return {
            text: `Postponed ${quote(name)} to ${moment(dueDate, 'YYYY-MM-DD').format('ddd D MMM YYYY')}`,
            dueDate,
            ...taskRef(context),
        }
    },

    // AT-3241: the same move as ticking an open task in the app, through the code of
    // move_task_workflow_step (owner only, one step, pinned to Open and to the step the card names).
    async startTaskWorkflow({ db, deps, uid, context, spec, conversation }) {
        const task = await readTaskForUser({ db, deps, userId: uid, ...context })
        const name = taskName(task)
        if (task.done || task.inDone)
            fail('failed-precondition', `${quote(name)} is already done.`, 'taskAlreadyDone', { task: name })
        const pinnedStepId = spec?.check?.stepId
        if (!pinnedStepId) fail('failed-precondition', 'This card’s action was not prepared.', 'askAgain')
        const state = await readTaskCardState({ db, deps, projectId: context.projectId, task })
        const { TASK_CARD_POSITIONS } = require('../../shared/taskCardWorkflow')
        if (state?.kind !== TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW && state?.kind !== TASK_CARD_POSITIONS.OPEN) {
            fail(
                'failed-precondition',
                `${quote(name)} has moved on since this card was made; it is at ${quote(stepWording(state))}.`,
                'taskMoved',
                { task: name, step: stepWording(state) }
            )
        }
        if (state.kind !== TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW || state.nextStepId !== pinnedStepId) {
            fail(
                'failed-precondition',
                'The task’s workflow changed since this card was made. Open the task.',
                'workflowChanged',
                { task: name }
            )
        }
        if (task.userId !== uid) {
            fail('permission-denied', 'Only the task owner can start its workflow.', 'onlyTaskOwner', { task: name })
        }
        let feedUser = null
        try {
            feedUser = await deps.getFeedUser(db, uid)
        } catch (_) {}
        const result = await deps.moveTaskWorkflowStep({
            db,
            projectId: context.projectId,
            taskId: context.taskId,
            actorUserId: uid,
            to: pinnedStepId,
            expectedStepId: 'open',
            humanTurn: true,
            feedUser,
            // As move_task_workflow_step: a move from the task's own chat names no other conversation.
            fromConversation:
                conversation?.objectId &&
                !(conversation.objectType === 'tasks' && conversation.objectId === context.taskId)
                    ? conversation
                    : null,
        })
        if (!result?.success) {
            const code = result?.code
            if (code === 'task_moved')
                fail('failed-precondition', toolError(result, 'The task has moved since.'), 'taskMoved', {
                    task: name,
                    step: cleanText(result?.workflow?.current?.label, 80),
                })
            if (code === 'not_your_step' || code === 'not_a_member')
                fail(
                    'permission-denied',
                    toolError(result, 'Only the task owner can start its workflow.'),
                    'onlyTaskOwner',
                    {
                        task: name,
                    }
                )
            if (code === 'task_done')
                fail('failed-precondition', `${quote(name)} is already done.`, 'taskAlreadyDone', { task: name })
            if (code === 'would_skip_steps' || code === 'unknown_step' || code === 'no_workflow')
                fail('failed-precondition', toolError(result, 'The workflow changed.'), 'workflowChanged', {
                    task: name,
                })
            failTool(result, 'The workflow could not be started.', 'workflowNotStarted')
        }
        return {
            text: `Handed ${quote(name)} to ${quote(cleanText(result.to?.label, 80) || stepWording(state))}`,
            ...taskRef(context),
        }
    },

    async createTask({ db, deps, uid, context, presser }) {
        if (!cleanText(context.name, 200)) fail('invalid-argument', 'Give the task a name.', 'taskNameMissing')
        const project = await readProjectForUser({ db, deps, userId: uid, projectId: context.projectId })
        const result = await deps.executeTool(
            'create_task',
            {
                name: context.name,
                projectId: context.projectId,
                ...(context.dueDate ? { dueDate: context.dueDate } : {}),
                ...(context.description ? { description: context.description } : {}),
                // The person pressed the button: it is their own request.
                taskOrigin: 'user_request',
            },
            context.projectId,
            null,
            uid,
            {},
            runtimeFor({ projectId: context.projectId, ...presser })
        )
        if (!toolSucceeded(result)) failTool(result, 'The task could not be created.', 'taskNotCreated')
        const taskId = result.taskId || result.task?.id || result.id || null
        const projectId = result.projectId || context.projectId
        return {
            text: `Created ${quote(context.name)} in ${cleanText(project.name, 80) || 'the project'}`,
            ...(taskId ? { objectType: 'task', projectId, objectId: taskId } : {}),
        }
    },

    async applyDailyPlan({ db, deps, uid, context, presser, requestKey }) {
        const now = deps.now()
        const offset = zoneOffsetMinutes(now, presser.zone)
        const tasks = []
        for (const ref of context.plan) tasks.push({ ...ref, decision: 'plan', priority: ref.priority || 'should_do' })
        for (const ref of context.postpone) tasks.push({ ...ref, decision: 'postpone' })
        const decisions = await Promise.all(
            tasks.map(async item => {
                const snapshot = await db.doc(`items/${item.projectId}/tasks/${item.taskId}`).get()
                const task = snapshot.exists ? snapshot.data() || {} : {}
                const observed =
                    task.userId !== uid && Array.isArray(task.observersIds) && task.observersIds.includes(uid)
                return {
                    projectId: item.projectId,
                    taskId: item.taskId,
                    decision: item.decision,
                    isObservedTask: observed,
                    ...(item.decision === 'plan' ? { priority: item.priority } : {}),
                }
            })
        )
        const result = await asCardError(
            () =>
                deps.executeApplyDailyPlan({
                    actorUserId: uid,
                    data: {
                        // One request per card: a retried press is the same plan, which the service applies once.
                        requestId: `chatcard_${requestKey}`,
                        timezoneOffset: offset,
                        localDateKey: localMoment(now, presser.zone).format('YYYY-MM-DD'),
                        tasks: decisions,
                    },
                    db,
                }),
            'The plan could not be applied.',
            'planNotApplied'
        )
        const skipped = Array.isArray(result.skipped) ? result.skipped.length : 0
        return {
            text: `Planned ${result.plannedCount ?? 0}, postponed ${result.postponedCount ?? 0}${
                skipped ? `, ${skipped} skipped (no longer due today, done or changed)` : ''
            }`,
            undo: result.actionId ? { actionId: result.actionId } : null,
        }
    },

    // AT-3354: exactly what the card showed, through the dialog's own write (Tasks/dayPlanCard.js).
    async applyDayPlan({ db, deps, uid, spec, userData, requestKey }) {
        if (!spec.check?.tasks?.length) fail('failed-precondition', 'This card’s action was not prepared.', 'askAgain')
        let applied
        try {
            applied = await deps.applyDayPlanCard({
                db,
                userId: uid,
                userData,
                check: spec.check,
                rows: spec.host.rows,
                requestId: `chatcard_${requestKey}`,
                now: deps.now(),
                executeApplyDailyPlan: deps.executeApplyDailyPlan,
            })
        } catch (error) {
            if (error?.reason) fail('failed-precondition', error.message, error.reason)
            return asCardError(() => Promise.reject(error), 'The plan could not be applied.', 'planNotApplied')
        }
        const { actionId, ...counts } = applied
        const tasks = `${counts.appliedCount} task${counts.appliedCount === 1 ? '' : 's'}`
        return {
            text: `${counts.step === 'postpone' ? `Postponed ${tasks}` : `Set the priority of ${tasks}`}${
                counts.skippedCount ? `, ${counts.skippedCount} skipped (changed since the card was made)` : ''
            }`,
            ...counts,
            undo: actionId ? { actionId } : null,
        }
    },

    async undoDailyPlan({ db, deps, uid, spec }) {
        const actionId = spec.check?.actionId
        if (!actionId) fail('failed-precondition', 'This card does not name a plan to undo.', 'nothingToUndo')
        await asCardError(
            () => deps.reverseAction({ db, userId: uid, actionId, direction: 'undo' }),
            'The plan could not be undone.',
            'planNotUndone'
        )
        return { text: 'Undid today’s plan' }
    },

    async createCalendarEvent({ deps, uid, context, presser, spec, projectId }) {
        if (Number(spec.host?.start) < deps.now() - CALENDAR_PAST_GRACE_MS) {
            fail('failed-precondition', 'This time has passed. Ask for a new slot.', 'slotPassed')
        }
        const args = {
            summary: context.summary,
            start: context.start,
            end: context.end,
            ...(context.timeZone ? { timeZone: context.timeZone } : {}),
            ...(context.attendees?.length ? { attendees: context.attendees } : {}),
        }
        const result = await deps.executeTool(
            'create_calendar_event',
            args,
            projectId,
            null,
            uid,
            {},
            runtimeFor({ projectId, ...presser })
        )
        if (!toolSucceeded(result)) failTool(result, 'The event could not be created.', 'eventNotCreated')
        return {
            text: `Created the calendar event ${quote(context.summary)}`,
            ...(typeof result.joinUrl === 'string' && /^https:\/\//.test(result.joinUrl)
                ? { url: result.joinUrl }
                : {}),
        }
    },

    async sendEmailDraft({ db, deps, uid, context, spec }) {
        const target = await deps.resolveDraftTarget({ userId: uid, draftId: context.draftId })
        if (!target || target.error || !target.normalizedDraft) {
            fail('failed-precondition', 'The draft no longer exists. It may have been sent or deleted.', 'draftGone')
        }
        const draft = target.normalizedDraft
        const unchanged =
            (draft.messageId || '') === (spec.check?.draftMessageId || '') && draftDigest(draft) === spec.check?.digest
        if (!unchanged) {
            fail(
                'failed-precondition',
                'The draft changed after this card was made, so it was not sent. Check it in Gmail and send it there.',
                'draftChanged'
            )
        }
        const result = await deps.sendDraft({ target, draftId: context.draftId })
        if (!toolSucceeded(result)) failTool(result, 'The email could not be sent.', 'emailNotSent')
        await deps.recordIntegrationToolActivity({
            db,
            toolName: 'send_gmail_draft',
            toolArgs: {},
            result: { ...result, success: true, subject: draft.subject, to: draft.to },
            userId: uid,
            getFeedUser: () => require('../../shared/UserHelper').UserHelper.getFeedUserData(db, uid),
        })
        return { text: `Sent ${quote(draft.subject || '(no subject)')}` }
    },

    async archiveEmail({ deps, uid, context, presser, projectId, spec }) {
        const result = await deps.executeTool(
            'update_gmail_email',
            { messageId: context.messageId, removeLabelIds: ['INBOX'] },
            projectId,
            null,
            uid,
            {},
            runtimeFor({ projectId, ...presser })
        )
        if (!toolSucceeded(result)) failTool(result, 'The email could not be archived.', 'emailNotArchived')
        return { text: `Archived ${quote(spec.host?.subject || result.subject || 'the email')}` }
    },
}

const taskRef = context => ({ objectType: 'task', projectId: context.projectId, objectId: context.taskId })

/**
 * Runs one host action for the person who pressed it. `spec` is the stored `ui.actions[componentId]`
 * (server-written), `context` the stored, validated arguments (never the client's). Throws
 * `ChatCardActionError` with a message for the person; returns `{ text, ...result }`.
 */
async function runHostAction({ db, uid, name, context, spec, projectId, requestKey, conversation, deps }) {
    const resolved = withDeps(deps)
    const definition = ACTION_DEFINITIONS[name]
    if (!definition || !RUN[name])
        fail('invalid-argument', 'This card carries an action the app does not know.', 'unknownAction')
    if (definition.personal && spec?.ownerUserId !== uid) {
        failOnlyOwner(spec)
    }
    const userData = await readUserData(db, uid)
    const presser = { zone: userZone(userData), language: userData.language || '' }
    return RUN[name]({ db, deps: resolved, uid, context, spec, presser, userData, projectId, requestKey, conversation })
}

/** The follow-up undo of an applied daily plan, offered on the card that applied it. */
async function undoHostAction({ db, uid, state, spec, deps }) {
    const resolved = withDeps(deps)
    if (spec?.ownerUserId !== uid) {
        failOnlyOwner(spec)
    }
    if (!state?.undo?.actionId) fail('failed-precondition', 'There is nothing to undo.', 'nothingToUndo')
    await asCardError(
        () => resolved.reverseAction({ db, userId: uid, actionId: state.undo.actionId, direction: 'undo' }),
        'This could not be undone.',
        'undoFailed'
    )
    return { text: 'Undone' }
}

module.exports = {
    ACTION_DEFINITIONS,
    ChatCardActionError,
    draftDigest,
    failOnlyOwner,
    formatEventWindow,
    localMoment,
    prepareChatCardActions,
    resolvePostponeDate,
    runHostAction,
    undoHostAction,
    userDisplayName,
    userZone,
}
