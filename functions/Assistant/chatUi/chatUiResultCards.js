'use strict'

// Fixed cards on tool results (AT-3209, tier A; docs/claude/assistant-models-and-tools.md, "Cards
// from tool results"). When an assistant in an app chat creates or changes a task, creates or moves
// a calendar event or writes an email draft, the SERVER shows what was written as a card under the
// answer, next to the text. The card is built from the stored object the call wrote (the task
// document, the event the calendar returned, the draft as Gmail stores it), never from the model's
// words, and goes through `attachToolCard` (chatUiToolCards.js): same catalog, same action
// preparation as `show_ui`, same channel rules (`isToolCardEnabledForRun`: only app chat runs with an
// answer comment, never WhatsApp, phone or email, and the kill switch applies).
//
// - Task (create_task, update_task): the task and "Done" (completeTask) and "Postpone" (postponeTask
//   to tomorrow, offered only while the task is due today or earlier, so it never pulls a task
//   forward; since AT-3243 the app opens its Postpone popup for this button instead and the person
//   picks the date, see ChatUi/chatUiPostpone.js). AT-3241: the buttons follow the task's workflow (shared/taskCardWorkflow.js): an open
//   task with a workflow gets "Hand to <first step>" (startTaskWorkflow) instead of Done, a task on a
//   step gets no Done, and Postpone only on the requester's own review step. No card for a task that
//   is done or that this call completed, for a comment-only update, a bulk update or a task handed to
//   an assistant (its link is in the answer already).
// - Calendar event (create_calendar_event, update_calendar_event): title, time in the requester's
//   zone and language, place, attendees and a link to the event. No actions, and no join link.
// - Email draft (create_gmail_draft, create_gmail_reply_draft, update_gmail_draft): subject,
//   recipients (never Bcc addresses, only their number), a short snippet of the stored body and
//   "Send" (sendEmailDraft, owner-only). Only a Gmail draft can be sent from a card; an Outlook draft
//   gets the card without Send. No "Archive": a card records exactly one outcome (the first press
//   locks it), so Send and Archive would exclude each other, and archiveEmail is message-level.
//
// No flooding (decided here, AT-3209): all tasks of one answer share ONE card. The first is shown with
// its buttons; from the second on, the same card (same surface) becomes one ObjectList of every task
// of the answer, without buttons, since one press would lock the card for all of them. It stops
// growing at the list maximum (10). Events and drafts get one card each, at most
// MAX_CARDS_PER_KIND per answer; a later call on the same event or draft replaces its card in place.
// Above all of this, an answer holds at most MAX_TOOL_CARDS (8).
//
// The model is told in the tool result (`cardShown`, one sentence) that the card is on screen, so it
// does not call show_ui for the same object. Nothing here ever fails the tool call: every problem is
// logged and the result goes back unchanged.

const { FIRESTORE_ID_PATTERN, LIMITS } = require('./chatUiCatalog')
const { isToolCardEnabledForRun } = require('./chatUiToolCards')
const { localMoment, resolvePostponeDate, userZone } = require('./chatUiActions')
const { noticeText, normalizeNoticeLanguage, quoteNotice } = require('../noticeLanguage')

const TASK_TOOLS = new Set(['create_task', 'update_task'])
const EVENT_TOOLS = new Set(['create_calendar_event', 'update_calendar_event'])
const DRAFT_TOOLS = new Set(['create_gmail_draft', 'create_gmail_reply_draft', 'update_gmail_draft'])
const RESULT_CARD_TOOL_NAMES = new Set([...TASK_TOOLS, ...EVENT_TOOLS, ...DRAFT_TOOLS])

const MAX_TASKS_ON_CARD = LIMITS.maxListObjects
const MAX_CARDS_PER_KIND = 3
const MAX_PEOPLE = 5
const SNIPPET_LENGTH = 160
const DAY_MS = 24 * 60 * 60 * 1000

const LOCALES = { en: 'en-GB', de: 'de-DE', es: 'es-ES' }

const cleanText = (value, max) =>
    String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)

const shorten = (value, max) => {
    const text = cleanText(value, max + 1)
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

const peopleList = (values, max = MAX_PEOPLE) => {
    const people = (Array.isArray(values) ? values : []).map(value => cleanText(value, 120)).filter(Boolean)
    const shown = people.slice(0, max).join(', ')
    return people.length > max ? `${shown} +${people.length - max}` : shown
}

const isHttpsUrl = value => {
    if (typeof value !== 'string' || value.length > 500) return false
    try {
        const url = new URL(value)
        return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password
    } catch (_) {
        return false
    }
}

const text = (id, value, variant) => ({ id, component: 'Text', text: value, ...(variant ? { variant } : {}) })

// ---------------------------------------------------------------------------------------------
// The cards. Pure: they take what was stored and the reader's language, and return
// `{ fallbackText, components }` in the chat catalog.

/**
 * One task with its buttons, or without them (`actions: false`, e.g. a task this answer completed).
 * `primary` is the main button: 'complete' (Done), 'startWorkflow' (hand an open task to its first
 * workflow step, AT-3241) or null for none. `postpone` is the postponeTask target ('tomorrow') or
 * null to leave the button out.
 */
function buildTaskCard({ language, task, actions = true, primary = 'complete', postpone = 'tomorrow' }) {
    const ref = { projectId: task.projectId, taskId: task.taskId }
    const objectCard = {
        id: actions ? 'task' : 'root',
        component: 'ObjectCard',
        objectType: 'task',
        objectId: task.taskId,
        projectId: task.projectId,
    }
    const fallbackText = noticeText(language, 'card.task', {
        task: quoteNotice(language, shorten(task.name, 200) || noticeText(language, 'task.unnamed')),
    })
    if (!actions || (!primary && !postpone)) return { fallbackText, components: [objectCard] }
    const components = [
        {
            id: 'root',
            component: 'Column',
            children: ['task', ...(primary ? ['done'] : []), ...(postpone ? ['postpone'] : [])],
        },
        objectCard,
    ]
    if (primary) {
        const startsWorkflow = primary === 'startWorkflow'
        components.push(
            {
                id: 'done',
                component: 'Button',
                child: 'done_label',
                variant: 'primary',
                action: { event: { name: startsWorkflow ? 'startTaskWorkflow' : 'completeTask', context: ref } },
            },
            text('done_label', noticeText(language, startsWorkflow ? 'card.task.startWorkflow' : 'card.task.done'))
        )
    }
    if (postpone) {
        components.push(
            {
                id: 'postpone',
                component: 'Button',
                child: 'postpone_label',
                action: { event: { name: 'postponeTask', context: { ...ref, to: postpone } } },
            },
            text('postpone_label', noticeText(language, 'card.task.postpone'))
        )
    }
    return { fallbackText, components }
}

/** Every task of one answer, as one live list (no buttons). */
function buildTaskListCard({ language, tasks }) {
    const shown = tasks.slice(0, MAX_TASKS_ON_CARD)
    return {
        fallbackText: noticeText(language, 'card.tasks', {
            tasks: shown
                .map(task => quoteNotice(language, shorten(task.name, 120) || noticeText(language, 'task.unnamed')))
                .join(', '),
        }).slice(0, LIMITS.maxFallbackLength),
        components: [
            {
                id: 'root',
                component: 'ObjectList',
                objectType: 'task',
                items: shown.map(task => ({ objectId: task.taskId, projectId: task.projectId })),
            },
        ],
    }
}

// The requester's zone as Intl takes it: an IANA name, or a fixed offset such as "+01:00".
function intlTimeZone(zone) {
    if (zone?.timeZone) return zone.timeZone
    const offset = Number(zone?.offset) || 0
    const minutes = Math.abs(offset)
    const pad = value => String(value).padStart(2, '0')
    return `${offset < 0 ? '-' : '+'}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

// An event time as the calendar returned it: Google gives RFC 3339 with an offset; Microsoft a wall
// time plus a zone name (UTC as we ask Graph for it). Returns ms, or NaN when it cannot be placed.
function eventInstant(value) {
    const dateTime = typeof value?.dateTime === 'string' ? value.dateTime.trim() : ''
    if (!dateTime) return NaN
    if (/(Z|[+-]\d{2}:?\d{2})$/i.test(dateTime)) return Date.parse(dateTime)
    const moment = require('moment-timezone')
    const zoneName = typeof value.timeZone === 'string' ? value.timeZone.trim() : ''
    if (!zoneName || /^(utc|etc\/utc|gmt)$/i.test(zoneName)) return Date.parse(`${dateTime.slice(0, 23)}Z`)
    if (moment.tz.zone(zoneName)) return moment.tz(dateTime, zoneName).valueOf()
    return NaN
}

/** "Thu, 10 Dec 2026, 14:00–15:00 CET" in the reader's language and the requester's zone. */
function formatEventWhen(event, zone, language) {
    const locale = LOCALES[normalizeNoticeLanguage(language)]
    try {
        if (typeof event?.start?.date === 'string') {
            // An all-day event; Google's end date is exclusive.
            const first = Date.parse(`${event.start.date}T00:00:00Z`)
            if (!Number.isFinite(first)) return ''
            const end = typeof event.end?.date === 'string' ? Date.parse(`${event.end.date}T00:00:00Z`) : NaN
            const last = Number.isFinite(end) && end - DAY_MS > first ? end - DAY_MS : first
            const format = new Intl.DateTimeFormat(locale, {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                timeZone: 'UTC',
            })
            return last > first ? format.formatRange(new Date(first), new Date(last)) : format.format(new Date(first))
        }
        const start = eventInstant(event?.start)
        if (!Number.isFinite(start)) return ''
        const end = eventInstant(event?.end)
        const format = new Intl.DateTimeFormat(locale, {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            timeZone: intlTimeZone(zone),
            timeZoneName: 'short',
        })
        return Number.isFinite(end) && end > start
            ? format.formatRange(new Date(start), new Date(end))
            : format.format(new Date(start))
    } catch (_) {
        return ''
    }
}

/** A calendar event as the calendar returned it (`result.event`), without actions. */
function buildEventCard({ language, event, zone }) {
    const title = shorten(event.summary, 200) || noticeText(language, 'card.event.untitled')
    const when = formatEventWhen(event, zone, language)
    const place = shorten(event.location, 200)
    const attendees = peopleList(
        (Array.isArray(event.attendees) ? event.attendees : [])
            .filter(attendee => attendee && !attendee.resource)
            .map(attendee => attendee.displayName || attendee.email)
    )
    const people = attendees ? noticeText(language, 'card.event.with', { people: attendees }) : ''
    const link = isHttpsUrl(event.htmlLink) ? event.htmlLink : ''
    const children = ['title', ...(when ? ['when'] : []), ...(place ? ['place'] : []), ...(people ? ['people'] : [])]
    const components = [
        { id: 'root', component: 'Card', child: 'body' },
        { id: 'body', component: 'Column', children: [...children, ...(link ? ['open'] : [])] },
        text('title', title, 'title'),
    ]
    if (when) components.push(text('when', when, 'body'))
    if (place) components.push(text('place', place, 'caption'))
    if (people) components.push(text('people', shorten(people, 600), 'caption'))
    if (link) {
        components.push({ id: 'open', component: 'Link', label: noticeText(language, 'card.event.open'), url: link })
    }
    return {
        fallbackText: [quoteNotice(language, title), when, place, people].filter(Boolean).join(' · '),
        components,
    }
}

/**
 * An email draft. `draft` is what the mailbox stores (`{ subject, to, cc, bccCount, snippet }`);
 * `canSend` adds the Send button (a Gmail draft the requester's mailbox returned).
 */
function buildDraftCard({ language, draft, draftId, webUrl, provider, canSend }) {
    const subject = shorten(draft.subject, 200) || noticeText(language, 'card.draft.noSubject')
    const to = peopleList(draft.to)
    const cc = peopleList(draft.cc)
    const recipients = [
        to ? noticeText(language, 'card.draft.to', { people: to }) : '',
        cc ? noticeText(language, 'card.draft.cc', { people: cc }) : '',
        draft.bccCount > 0 ? noticeText(language, 'card.draft.bcc', { count: draft.bccCount }) : '',
    ]
        .filter(Boolean)
        .join(' · ')
    const snippet = shorten(draft.snippet, SNIPPET_LENGTH)
    const link = isHttpsUrl(webUrl) ? webUrl : ''
    const children = [
        'title',
        ...(recipients ? ['recipients'] : []),
        ...(snippet ? ['snippet'] : []),
        ...(canSend ? ['send'] : []),
        ...(link ? ['open'] : []),
    ]
    const components = [
        { id: 'root', component: 'Card', child: 'body' },
        { id: 'body', component: 'Column', children },
        text('title', subject, 'title'),
    ]
    if (recipients) components.push(text('recipients', shorten(recipients, 600), 'caption'))
    if (snippet) components.push(text('snippet', snippet, 'body'))
    if (canSend) {
        components.push(
            {
                id: 'send',
                component: 'Button',
                child: 'send_label',
                variant: 'primary',
                action: { event: { name: 'sendEmailDraft', context: { draftId } } },
            },
            text('send_label', noticeText(language, 'card.draft.send'))
        )
    }
    if (link) {
        components.push({
            id: 'open',
            component: 'Link',
            label: noticeText(language, provider === 'microsoft' ? 'card.draft.openOutlook' : 'card.draft.openGmail'),
            url: link,
        })
    }
    return {
        fallbackText: noticeText(language, 'card.draft', {
            subject: quoteNotice(language, subject),
            people: to || cc || '–',
        }),
        components,
    }
}

// ---------------------------------------------------------------------------------------------
// What the model is told. One sentence, so it neither shows the same object again with show_ui
// nor has to describe the buttons. No URL: a model pastes one into its answer.

const hintFor = ({ what, buttons = [] }) =>
    `${what} is already shown as a card under your answer${
        buttons.length ? ` with ${buttons.join(' and ')} button${buttons.length === 1 ? '' : 's'}` : ''
    }; do not call show_ui for it.`

const TASK_LIST_HINT =
    'This task and the other tasks you created or changed in this answer are already shown as one card under your answer; do not call show_ui for them.'

// ---------------------------------------------------------------------------------------------
// Per answer: which cards this answer already carries, so tasks merge into one card and a later call
// on the same event or draft replaces its card. Keyed by the answer's collector (`onToolCard`, one
// per answer comment) and reset when the run opens a new answer comment.

const answerStates = new WeakMap()
let anchorSequence = 0

function answerStateOf(runtime) {
    const commentId = runtime.assistantCommentId || null
    const current = answerStates.get(runtime.onToolCard)
    if (current && current.commentId === commentId) return current
    const fresh = { commentId, tasks: null, anchors: new Map(), counts: { event: 0, draft: 0 } }
    answerStates.set(runtime.onToolCard, fresh)
    return fresh
}

// The call id a card's surface is named after (`tool_<id>`); one per object, so its next card lands
// in the same place.
const newAnchor = (runtime, kind) => runtime.currentToolCallId || `${kind}_${Date.now()}_${++anchorSequence}`

async function readRequester(db, runtime) {
    let userData = {}
    try {
        const snapshot = await db.doc(`users/${runtime.requestUserId}`).get()
        userData = snapshot.exists ? snapshot.data() || {} : {}
    } catch (_) {}
    return {
        language: normalizeNoticeLanguage(runtime.language || userData.language),
        zone: userZone(userData),
    }
}

// Tries each card in turn (with actions first, then without) until one is attached. A card whose
// actions cannot be prepared (`invalid`) falls back to the next; any other refusal ends it.
async function attachFirst({ db, runtime, tool, anchor, variants, deps }) {
    for (const variant of variants) {
        const attached = await deps.attachToolCard(
            runtime,
            { tool, toolCallId: anchor, fallbackText: variant.card.fallbackText, components: variant.card.components },
            { db, actionDeps: deps.actionDeps }
        )
        if (attached?.attached) return variant
        if (attached?.reason !== 'invalid') return null
    }
    return null
}

// Where the stored task stands in the workflow it runs through (owner's steps plus any delegation
// review), for the buttons its card may carry.
async function taskWorkflowStateFor({ db, projectId, task, deps }) {
    const { taskCardWorkflowState } = require('../../shared/taskCardWorkflow')
    const workflow = await deps.loadTaskWorkflow(db, projectId, task)
    return taskCardWorkflowState(task, workflow || {})
}

async function attachTaskCard({ db, runtime, toolName, toolArgs, result, requester, state, deps }) {
    // A bulk update, a task handed to an assistant (the answer links it already) and a list of
    // possible matches get no card.
    if (Array.isArray(result.updated) || result.delegatedTask || result.responsibleAssistant) return null
    if (result.continuesInCurrentConversation) return null
    const taskId = String(result.taskId || result.task?.id || '')
    const projectId = String(
        (toolName === 'update_task' ? result.project?.id : result.projectId) || result.projectId || ''
    )
    if (!FIRESTORE_ID_PATTERN.test(taskId) || !FIRESTORE_ID_PATTERN.test(projectId)) return null
    // A comment is not a change of the task.
    if (toolName === 'update_task' && Array.isArray(result.changes) && result.changes.length === 0) return null

    const snapshot = await db.doc(`items/${projectId}/tasks/${taskId}`).get()
    if (!snapshot.exists) return null
    const stored = snapshot.data() || {}
    const done = !!(stored.done || stored.inDone) || (toolName === 'update_task' && toolArgs.completed === true)
    const entry = { taskId, projectId, name: stored.extendedName || stored.name || '', done }

    const group = state.tasks || { anchor: newAnchor(runtime, 'tasks'), items: [] }
    const index = group.items.findIndex(item => item.taskId === taskId)
    if (index === -1 && (done || group.items.length >= MAX_TASKS_ON_CARD)) return null
    const items = index === -1 ? [...group.items, entry] : group.items.map((item, at) => (at === index ? entry : item))

    let variants
    if (items.length > 1) {
        variants = [
            {
                card: buildTaskListCard({ language: requester.language, tasks: items }),
                hint: TASK_LIST_HINT,
            },
        ]
    } else {
        const plain = {
            card: buildTaskCard({ language: requester.language, task: entry, actions: false }),
            hint: hintFor({ what: 'This task' }),
        }
        // AT-3241: the buttons follow where the task stands in its workflow (shared/taskCardWorkflow.js):
        // Done only without a workflow, an open task with one is handed to its first step, and a task
        // on a step gets no Done (Postpone only on the requester's own review step).
        const state = entry.done
            ? null
            : await taskWorkflowStateFor({ db, projectId, task: stored, deps }).catch(error => {
                  console.warn('[chat ui] task workflow unreadable for its card', { error: error?.message })
                  return undefined
              })
        if (entry.done || state === undefined) {
            variants = [plain]
        } else {
            const { taskCardActionFits } = require('../../shared/taskCardWorkflow')
            const fits = name =>
                taskCardActionFits(name, state, {
                    viewerUid: runtime.requestUserId,
                    taskOwnerUid: stored.userId,
                })
            const primary = fits('completeTask') ? 'complete' : fits('startTaskWorkflow') ? 'startWorkflow' : null
            // Postpone only moves a task that is due today or earlier (or has no date) to tomorrow, never
            // one already planned for later, which "tomorrow" would pull forward.
            const due = Number(stored.dueDate)
            const dueDay = Number.isFinite(due) && due > 0 ? localMoment(due, requester.zone) : null
            const tomorrow = resolvePostponeDate('tomorrow', deps.now(), requester.zone)
            const postpone =
                fits('postponeTask') && (!dueDay || (dueDay.isValid() && dueDay.format('YYYY-MM-DD') < tomorrow))
                    ? 'tomorrow'
                    : null
            const buttons = [
                ...(primary === 'complete' ? ['Done'] : []),
                ...(primary === 'startWorkflow'
                    ? [`Hand to “${state.nextStepLabel || 'first step'}” (starts its workflow, does not complete it)`]
                    : []),
                ...(postpone ? ['Postpone'] : []),
            ]
            variants = buttons.length
                ? [
                      {
                          card: buildTaskCard({ language: requester.language, task: entry, primary, postpone }),
                          hint: hintFor({ what: 'This task', buttons }),
                      },
                      plain,
                  ]
                : [plain]
        }
    }
    const attached = await attachFirst({ db, runtime, tool: toolName, anchor: group.anchor, variants, deps })
    if (attached) state.tasks = { anchor: group.anchor, items }
    return attached?.hint || null
}

async function attachEventCard({ db, runtime, toolName, result, requester, state, deps }) {
    const event = result.event
    if (!event || typeof event !== 'object') return null
    const key = `event:${event.eventId || ''}`
    const known = event.eventId ? state.anchors.get(key) : null
    if (!known && state.counts.event >= MAX_CARDS_PER_KIND) return null
    const anchor = known || newAnchor(runtime, 'event')
    const attached = await attachFirst({
        db,
        runtime,
        tool: toolName,
        anchor,
        variants: [
            {
                card: buildEventCard({ language: requester.language, event, zone: requester.zone }),
                hint: hintFor({ what: 'This event' }),
            },
        ],
        deps,
    })
    if (!attached) return null
    if (!known) {
        state.counts.event += 1
        if (event.eventId) state.anchors.set(key, anchor)
    }
    return attached.hint
}

async function attachDraftCard({ db, runtime, toolName, result, requester, state, deps }) {
    const provider = result.provider === 'microsoft' ? 'microsoft' : 'gmail'
    const draftId = String(result.draftId || '')
    const key = `draft:${draftId}`
    const known = draftId ? state.anchors.get(key) : null
    if (!known && state.counts.draft >= MAX_CARDS_PER_KIND) return null

    // A Gmail draft is read back as the mailbox stores it: the card shows what Send would send. If it
    // cannot be read, the card shows what the call reported and offers no Send.
    let stored = null
    if (provider === 'gmail' && FIRESTORE_ID_PATTERN.test(draftId)) {
        try {
            const target = await deps.resolveDraftTarget({ userId: runtime.requestUserId, draftId })
            stored = target && !target.error ? target.normalizedDraft || null : null
        } catch (error) {
            console.warn('[chat ui] draft for its card unreadable', { tool: toolName, error: error?.message })
        }
    }
    const list = value => (Array.isArray(value) ? value : [])
    const draft = stored
        ? {
              subject: stored.subject,
              to: list(stored.to),
              cc: list(stored.cc),
              bccCount: list(stored.bcc).length,
              snippet: stored.body,
          }
        : {
              subject: result.subject || (result.targetSubject ? `Re: ${result.targetSubject}` : ''),
              to: list(result.to),
              cc: list(result.cc),
              bccCount: list(result.bcc).length,
              snippet: '',
          }
    const hasRecipients = draft.to.length + draft.cc.length + draft.bccCount > 0
    const card = canSend =>
        buildDraftCard({ language: requester.language, draft, draftId, webUrl: result.webUrl, provider, canSend })
    const plain = { card: card(false), hint: hintFor({ what: 'This draft' }) }
    const variants =
        stored && hasRecipients
            ? [{ card: card(true), hint: hintFor({ what: 'This draft', buttons: ['Send'] }) }, plain]
            : [plain]
    const anchor = known || newAnchor(runtime, 'draft')
    const attached = await attachFirst({ db, runtime, tool: toolName, anchor, variants, deps })
    if (!attached) return null
    if (!known) {
        state.counts.draft += 1
        if (draftId) state.anchors.set(key, anchor)
    }
    return attached.hint
}

const defaultDeps = () => ({
    attachToolCard: (...args) => require('./chatUiToolCards').attachToolCard(...args),
    resolveDraftTarget: (...args) => require('../../Gmail/assistantGmailDrafts').resolveDraftTarget(...args),
    loadTaskWorkflow: (...args) => require('../../Tasks/workflowStepMove').loadTaskWorkflow(...args),
    now: () => Date.now(),
    actionDeps: undefined,
})

/**
 * Called by executeToolNatively with every tool result of a run that carries the answer's card hook
 * (`runtime.onToolCard`). For the tools in RESULT_CARD_TOOL_NAMES that succeeded, attaches the card
 * and returns the result with `cardShown` (the sentence for the model); otherwise, and on any
 * failure, returns `result` itself, unchanged. Never throws.
 */
async function attachToolResultCard({ db, runtime, toolName, toolArgs = {}, result, deps } = {}) {
    if (!RESULT_CARD_TOOL_NAMES.has(toolName) || !result || typeof result !== 'object' || result.success !== true) {
        return result
    }
    if (typeof runtime?.onToolCard !== 'function') return result
    try {
        const resolved = { ...defaultDeps(), ...(deps || {}) }
        const database = db || require('firebase-admin').firestore()
        // Checked before any read: most runs that reach here still show no card (another channel).
        if (!(await isToolCardEnabledForRun({ db: database, toolRuntimeContext: runtime }))) return result
        const requester = await readRequester(database, runtime)
        const state = answerStateOf(runtime)
        const args = { db: database, runtime, toolName, toolArgs: toolArgs || {}, result, requester, state }
        const attach = TASK_TOOLS.has(toolName)
            ? attachTaskCard
            : EVENT_TOOLS.has(toolName)
              ? attachEventCard
              : attachDraftCard
        const hint = await attach({ ...args, deps: resolved })
        return hint ? { ...result, cardShown: hint } : result
    } catch (error) {
        console.warn('[chat ui] result card not attached', { tool: toolName, error: error?.message })
        return result
    }
}

module.exports = {
    MAX_CARDS_PER_KIND,
    MAX_TASKS_ON_CARD,
    RESULT_CARD_TOOL_NAMES,
    attachToolResultCard,
    buildDraftCard,
    buildEventCard,
    buildTaskCard,
    buildTaskListCard,
    formatEventWhen,
}
