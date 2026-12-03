const { createFakeFirestore } = require('../../Tests/fakeFirestore')
const { validateChatUi } = require('./chatUiCatalog')
const { createToolCardCollector } = require('./chatUiToolCards')
const { resetChatUiRolloutCacheForTests } = require('./chatUiTool')
const { runChatCardAction } = require('./chatUiActionCallable')
const {
    MAX_CARDS_PER_KIND,
    MAX_TASKS_ON_CARD,
    RESULT_CARD_TOOL_NAMES,
    attachToolResultCard,
    buildDraftCard,
    buildEventCard,
    buildTaskCard,
    buildTaskListCard,
    formatEventWhen,
} = require('./chatUiResultCards')

const NOW = Date.parse('2026-12-03T10:00:00Z') // a Thursday; 11:00 in Berlin
const COMMENT_PATH = 'chatComments/P1/topics/C1/comments/A1'
const TODAY = Date.parse('2026-12-03T08:00:00Z')
const NEXT_WEEK = Date.parse('2026-12-08T08:00:00Z')

const listTasks = Object.fromEntries(
    Array.from({ length: MAX_TASKS_ON_CARD + 1 }, (_, index) => [
        `items/P1/tasks/L${index + 1}`,
        { name: `List task ${index + 1}`, userId: 'owner', dueDate: TODAY },
    ])
)

const seed = (extra = {}) => ({
    'users/owner': { displayName: 'Karsten', timezone: 'Europe/Berlin', language: 'de' },
    'users/other': { displayName: 'Tina', timezone: 'Europe/Berlin' },
    'projects/P1': { name: 'Alldone', userIds: ['owner', 'other'] },
    'items/P1/tasks/T1': { name: 'Release notes', userId: 'owner', dueDate: TODAY },
    'items/P1/tasks/T2': { name: 'Invoice', userId: 'owner', dueDate: NEXT_WEEK },
    'items/P1/tasks/T3': { name: 'Plan offsite', userId: 'owner' },
    'items/P1/tasks/DONE': { name: 'Old', userId: 'owner', done: true },
    ...listTasks,
    'assistants/globalProject/items/anna': { displayName: 'Anna' },
    [COMMENT_PATH]: { commentText: 'Done.', fromAssistant: true, creatorId: 'anna' },
    ...extra,
})

const storedDraft = (extra = {}) => ({
    messageId: 'm1',
    threadId: 'th1',
    to: ['anna@example.com'],
    cc: ['ben@example.com'],
    bcc: ['secret@example.com'],
    subject: 'Re: Offer',
    body: 'Thanks, we accept the offer.\n\nBest, Karsten',
    ...extra,
})

const actionDeps = (overrides = {}) => ({
    assertObjectAccess: jest.fn(async () => {}),
    assertProjectAccess: jest.fn(async () => {}),
    resolveDraftTarget: jest.fn(async () => ({
        normalizedDraft: storedDraft(),
        account: { gmailEmail: 'k@alldone.app' },
    })),
    now: () => NOW,
    ...overrides,
})

const makeDeps = (overrides = {}) => ({
    now: () => NOW,
    resolveDraftTarget: jest.fn(async () => ({ normalizedDraft: storedDraft() })),
    actionDeps: actionDeps(),
    ...overrides,
})

// An app chat run with its answer comment and the collector storeChunks sets.
const makeRun = (db, extra = {}) => ({
    projectId: 'P1',
    requestUserId: 'owner',
    objectType: 'topics',
    objectId: 'C1',
    assistantId: 'anna',
    assistantCommentId: 'A1',
    currentToolCallId: 'call_1',
    language: 'en',
    onToolCard: createToolCardCollector(update => db.doc(COMMENT_PATH).update(update)),
    ...extra,
})

const toolCardsOf = async db => (await db.doc(COMMENT_PATH).get()).data().toolCards || []
const componentsOf = card => card.surface.createSurface.components
const byId = (card, id) => componentsOf(card).find(component => component.id === id)

const created = (taskId, extra = {}) => ({ success: true, taskId, projectId: 'P1', task: { id: taskId }, ...extra })
const updated = (taskId, extra = {}) => ({
    success: true,
    taskId,
    task: { id: taskId },
    project: { id: 'P1', name: 'Alldone' },
    changes: ['due date'],
    ...extra,
})

const attach = (db, runtime, toolName, result, { toolArgs = {}, deps = makeDeps() } = {}) =>
    attachToolResultCard({ db, runtime, toolName, toolArgs, result, deps })

beforeEach(() => {
    resetChatUiRolloutCacheForTests()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
    console.warn.mockRestore()
})

describe('the cards are valid catalog cards in the reader’s language', () => {
    const valid = card => {
        const result = validateChatUi(card)
        expect(result.errors).toBeUndefined()
        return result.ok
    }

    test('a task card: the task, Done and Postpone, labelled in en, de and es', () => {
        const task = { projectId: 'P1', taskId: 'T1', name: 'Release notes' }
        const labels = language => {
            const card = buildTaskCard({ language, task })
            expect(valid(card)).toBe(true)
            const done = card.components.find(component => component.id === 'done_label').text
            const postpone = card.components.find(component => component.id === 'postpone_label').text
            return [done, postpone, card.fallbackText]
        }
        expect(labels('en')).toEqual(['Done', 'Postpone', 'Task “Release notes”'])
        expect(labels('de')).toEqual(['Erledigt', 'Verschieben', 'Aufgabe „Release notes“'])
        expect(labels('es')).toEqual(['Hecho', 'Posponer', 'Tarea “Release notes”'])
        expect(labels('fr')).toEqual(labels('en'))

        const card = buildTaskCard({ language: 'en', task })
        expect(card.components.find(component => component.id === 'postpone').action.event).toEqual({
            name: 'postponeTask',
            context: { projectId: 'P1', taskId: 'T1', to: 'tomorrow' },
        })
        const withoutPostpone = buildTaskCard({ language: 'en', task, postpone: null })
        expect(valid(withoutPostpone)).toBe(true)
        expect(withoutPostpone.components.map(component => component.id)).toEqual([
            'root',
            'task',
            'done',
            'done_label',
        ])
        const plain = buildTaskCard({ language: 'en', task, actions: false })
        expect(valid(plain)).toBe(true)
        expect(plain.components).toEqual([
            { id: 'root', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'P1' },
        ])
    })

    test('a task list is one ObjectList, never more than the catalog allows', () => {
        const tasks = Array.from({ length: MAX_TASKS_ON_CARD + 3 }, (_, index) => ({
            projectId: 'P1',
            taskId: `L${index}`,
            name: `Task ${index}`,
        }))
        const card = buildTaskListCard({ language: 'de', tasks })
        expect(valid(card)).toBe(true)
        expect(card.components[0].items).toHaveLength(MAX_TASKS_ON_CARD)
        expect(card.fallbackText).toMatch(/^Aufgaben: „Task 0“, „Task 1“/)
    })

    test('an event card: title, time in the requester’s zone and language, place, people, link', () => {
        const event = {
            eventId: 'e1',
            summary: 'Kickoff',
            start: { dateTime: '2026-12-10T14:00:00+01:00' },
            end: { dateTime: '2026-12-10T15:00:00+01:00' },
            location: 'Room 1',
            attendees: [
                { email: 'a@example.com' },
                { email: 'b@example.com', displayName: 'Ben' },
                { email: 'room@example.com', resource: true },
            ],
            htmlLink: 'https://www.google.com/calendar/event?eid=abc',
        }
        const card = buildEventCard({ language: 'de', event, zone: { timeZone: 'Europe/Berlin' } })
        expect(valid(card)).toBe(true)
        const texts = Object.fromEntries(card.components.filter(c => c.text).map(c => [c.id, c.text]))
        expect(texts).toEqual({
            title: 'Kickoff',
            when: expect.stringMatching(/^Do\., 10\. Dez\. 2026, 14:00.15:00/),
            place: 'Room 1',
            people: 'Mit a@example.com, Ben',
        })
        expect(card.components.find(component => component.component === 'Link')).toEqual({
            id: 'open',
            component: 'Link',
            label: 'Im Kalender öffnen',
            url: event.htmlLink,
        })
        expect(card.components.some(component => component.action)).toBe(false)

        // Not an https address: no link.
        const noLink = buildEventCard({ language: 'en', event: { ...event, htmlLink: 'javascript:x' }, zone: {} })
        expect(valid(noLink)).toBe(true)
        expect(noLink.components.some(component => component.component === 'Link')).toBe(false)
    })

    test('event times: an offset zone, Microsoft’s UTC wall time, an all-day range', () => {
        expect(
            formatEventWhen(
                {
                    start: { dateTime: '2026-12-10T13:00:00.0000000', timeZone: 'UTC' },
                    end: { dateTime: '2026-12-10T13:30:00.0000000', timeZone: 'UTC' },
                },
                { timeZone: '', offset: -180 },
                'en'
            )
        ).toBe('Thu, 10 Dec 2026, 10:00–10:30 GMT-3')
        // Google's end date of an all-day event is exclusive.
        expect(formatEventWhen({ start: { date: '2026-12-21' }, end: { date: '2026-12-24' } }, {}, 'es')).toMatch(
            /^lun, 21 dic.*mié, 23 dic 2026$/
        )
        expect(formatEventWhen({ start: { date: '2026-12-21' }, end: { date: '2026-12-22' } }, {}, 'en')).toBe(
            'Mon, 21 Dec 2026'
        )
        expect(formatEventWhen({ start: {} }, {}, 'en')).toBe('')
    })

    test('a draft card names no Bcc address, shortens the body and offers Send only when asked', () => {
        const draft = {
            subject: 'Re: Offer',
            to: ['anna@example.com'],
            cc: ['ben@example.com'],
            bccCount: 2,
            snippet: 'Thanks, we accept. '.repeat(30),
        }
        const card = buildDraftCard({
            language: 'en',
            draft,
            draftId: 'r-1',
            webUrl: 'https://mail.google.com/mail/u/0/#drafts?compose=m1',
            provider: 'gmail',
            canSend: true,
        })
        expect(valid(card)).toBe(true)
        expect(card.components.find(component => component.id === 'recipients').text).toBe(
            'To: anna@example.com · Cc: ben@example.com · 2 Bcc'
        )
        const snippet = card.components.find(component => component.id === 'snippet').text
        expect(snippet.length).toBeLessThanOrEqual(160)
        expect(snippet.endsWith('…')).toBe(true)
        expect(card.components.find(component => component.id === 'send').action.event).toEqual({
            name: 'sendEmailDraft',
            context: { draftId: 'r-1' },
        })
        expect(card.fallbackText).toBe('Email draft “Re: Offer” to anna@example.com')

        const outlook = buildDraftCard({
            language: 'es',
            draft: { ...draft, subject: '', bccCount: 0, snippet: '' },
            draftId: 'AAMk=',
            webUrl: 'https://outlook.office.com/mail/drafts',
            provider: 'microsoft',
            canSend: false,
        })
        expect(valid(outlook)).toBe(true)
        expect(outlook.components.some(component => component.id === 'send')).toBe(false)
        expect(outlook.components.find(component => component.id === 'title').text).toBe('(sin asunto)')
        expect(outlook.components.find(component => component.id === 'open').label).toBe('Abrir en Outlook')
    })
})

describe('attachToolResultCard: tasks', () => {
    test('a created task gets the task, Done and Postpone, prepared like a show_ui card', async () => {
        const db = createFakeFirestore(seed())
        const runtime = makeRun(db)
        const original = created('T1')
        const result = await attach(db, runtime, 'create_task', original)

        expect(result).toEqual({
            ...original,
            cardShown:
                'This task is already shown as a card under your answer with Done and Postpone buttons; do not call show_ui for it.',
        })
        expect(result.cardShown).not.toMatch(/https?:|\//)
        const [card] = await toolCardsOf(db)
        expect(card.surface.createSurface.surfaceId).toBe('tool_call_1')
        expect(card.source).toEqual({ tool: 'create_task', toolCallId: 'call_1' })
        expect(byId(card, 'task')).toMatchObject({ component: 'ObjectCard', objectId: 'T1', projectId: 'P1' })
        // The host wording the callable reads, written from the stored task.
        expect(card.actions).toEqual({
            done: expect.objectContaining({
                name: 'completeTask',
                personal: false,
                ownerUserId: 'owner',
                host: expect.objectContaining({ kind: 'completeTask', taskName: 'Release notes' }),
            }),
            postpone: expect.objectContaining({
                name: 'postponeTask',
                host: expect.objectContaining({ kind: 'postponeTask', to: 'tomorrow' }),
            }),
        })
    })

    test('the words come from the run’s language, else the requester’s app language', async () => {
        const german = createFakeFirestore(seed())
        await attach(german, makeRun(german, { language: '' }), 'create_task', created('T1'))
        const [deCard] = await toolCardsOf(german)
        expect(byId(deCard, 'done_label').text).toBe('Erledigt')
        expect(deCard.fallbackText).toBe('Aufgabe „Release notes“')

        const spanish = createFakeFirestore(seed())
        await attach(spanish, makeRun(spanish, { language: 'es-ES' }), 'create_task', created('T1'))
        const [esCard] = await toolCardsOf(spanish)
        expect(byId(esCard, 'done_label').text).toBe('Hecho')
        expect(byId(esCard, 'postpone_label').text).toBe('Posponer')
    })

    test('Postpone is left out for a task already planned after today', async () => {
        const db = createFakeFirestore(seed())
        const result = await attach(db, makeRun(db), 'update_task', updated('T2'))
        const [card] = await toolCardsOf(db)
        expect(byId(card, 'postpone')).toBeUndefined()
        expect(Object.keys(card.actions)).toEqual(['done'])
        expect(result.cardShown).toMatch(/with Done button;/)

        // No due date at all: postponing to tomorrow is fine.
        const undated = createFakeFirestore(seed())
        await attach(undated, makeRun(undated), 'create_task', created('T3'))
        expect(Object.keys((await toolCardsOf(undated))[0].actions)).toEqual(['done', 'postpone'])
    })

    test('no card for a done or just completed task, a comment, a bulk update, a handed-off task or a failure', async () => {
        const cases = [
            ['update_task', updated('T1'), { completed: true }],
            ['update_task', updated('DONE')],
            ['update_task', updated('T1', { changes: [] }), { comment: 'Noted' }],
            ['update_task', { success: true, updated: [{ id: 'T1' }], failed: [] }, { updateAll: true }],
            ['create_task', created('T1', { responsibleAssistant: { assistantId: 'dev' } })],
            ['create_task', created('T1', { delegatedTask: { taskId: 'T1' } })],
            ['create_task', { success: false, message: 'nope' }],
            ['update_task', { success: false, matches: [] }],
            ['create_task', created('MISSING')],
            ['create_task', created('bad/id')],
        ]
        for (const [toolName, result, toolArgs] of cases) {
            const db = createFakeFirestore(seed())
            await expect(attach(db, makeRun(db), toolName, result, { toolArgs })).resolves.toBe(result)
            expect(await toolCardsOf(db)).toEqual([])
        }
    })

    test('several tasks in one answer share one card, a list without buttons, that stops growing', async () => {
        const db = createFakeFirestore(seed())
        const runtime = makeRun(db)
        const first = await attach(db, runtime, 'create_task', created('L1'))
        expect(first.cardShown).toMatch(/Done and Postpone/)

        const results = []
        for (let index = 2; index <= MAX_TASKS_ON_CARD; index += 1) {
            runtime.currentToolCallId = `call_${index}`
            results.push(await attach(db, runtime, 'create_task', created(`L${index}`)))
        }
        expect(
            results.every(result => /other tasks you created or changed in this answer/.test(result.cardShown))
        ).toBe(true)
        const cards = await toolCardsOf(db)
        expect(cards).toHaveLength(1)
        expect(cards[0].surface.createSurface.surfaceId).toBe('tool_call_1')
        expect(componentsOf(cards[0])).toEqual([
            {
                id: 'root',
                component: 'ObjectList',
                objectType: 'task',
                items: Array.from({ length: MAX_TASKS_ON_CARD }, (_, index) => ({
                    objectId: `L${index + 1}`,
                    projectId: 'P1',
                })),
            },
        ])
        expect(cards[0].actions).toBeUndefined()
        expect(cards[0].fallbackText).toMatch(/^Tasks: “List task 1”, “List task 2”/)

        // The eleventh is not added and the model is not told it is shown.
        runtime.currentToolCallId = 'call_overflow'
        const overflow = created(`L${MAX_TASKS_ON_CARD + 1}`)
        await expect(attach(db, runtime, 'create_task', overflow)).resolves.toBe(overflow)
        expect(componentsOf((await toolCardsOf(db))[0])[0].items).toHaveLength(MAX_TASKS_ON_CARD)

        // A task already on the card may still change (here: completed); the list stays one card.
        runtime.currentToolCallId = 'call_complete'
        const completed = await attach(db, runtime, 'update_task', updated('L2', { changes: ['completed'] }), {
            toolArgs: { completed: true },
        })
        expect(completed.cardShown).toMatch(/other tasks/)
        expect(await toolCardsOf(db)).toHaveLength(1)
    })

    test('a task created and then completed in the same answer keeps its card, without buttons', async () => {
        const db = createFakeFirestore(seed())
        const runtime = makeRun(db)
        await attach(db, runtime, 'create_task', created('T1'))
        runtime.currentToolCallId = 'call_2'
        const result = await attach(db, runtime, 'update_task', updated('T1', { changes: ['completed'] }), {
            toolArgs: { completed: true },
        })
        expect(result.cardShown).toBe(
            'This task is already shown as a card under your answer; do not call show_ui for it.'
        )
        const cards = await toolCardsOf(db)
        expect(cards).toHaveLength(1)
        expect(cards[0].surface.createSurface.surfaceId).toBe('tool_call_1')
        expect(componentsOf(cards[0])).toEqual([
            { id: 'root', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'P1' },
        ])
        expect(cards[0].actions).toBeUndefined()
    })

    test('a new answer comment of the same run starts a new task card', async () => {
        const db = createFakeFirestore(
            seed({ 'chatComments/P1/topics/C1/comments/A2': { fromAssistant: true, creatorId: 'anna' } })
        )
        const writes = []
        const runtime = makeRun(db, { onToolCard: createToolCardCollector(async update => writes.push(update)) })
        await attach(db, runtime, 'create_task', created('T1'))
        runtime.assistantCommentId = 'A2'
        runtime.currentToolCallId = 'call_9'
        const result = await attach(db, runtime, 'create_task', created('T3'))
        expect(result.cardShown).toMatch(/Done and Postpone/)
        // The second card is a single task again, on its own surface.
        const last = writes[writes.length - 1].toolCards
        expect(last[last.length - 1].surface.createSurface.surfaceId).toBe('tool_call_9')
        expect(byId(last[last.length - 1], 'task').objectId).toBe('T3')
    })

    test('a press on the task card runs through the callable like a show_ui card', async () => {
        const db = createFakeFirestore(seed())
        await attach(db, makeRun(db), 'create_task', created('T1'))
        const runHostAction = jest.fn(async () => ({ text: 'Completed "Release notes"' }))
        const response = await runChatCardAction({
            db,
            uid: 'other',
            data: {
                projectId: 'P1',
                objectType: 'topics',
                objectId: 'C1',
                commentId: 'A1',
                surfaceId: 'tool_call_1',
                componentId: 'done',
            },
            deps: { assertObjectAccess: jest.fn(async () => {}), runHostAction },
            now: () => NOW,
        })
        expect(response).toMatchObject({ ok: true, status: 'done' })
        expect(runHostAction).toHaveBeenCalledWith(
            expect.objectContaining({
                uid: 'other',
                name: 'completeTask',
                context: { projectId: 'P1', taskId: 'T1' },
                spec: expect.objectContaining({ name: 'completeTask', ownerUserId: 'owner' }),
            })
        )
    })
})

describe('attachToolResultCard: calendar events', () => {
    const eventResult = (eventId, extra = {}) => ({
        success: true,
        provider: 'google',
        calendarId: 'primary',
        event: {
            eventId,
            summary: `Meeting ${eventId}`,
            start: { dateTime: '2026-12-10T14:00:00+01:00' },
            end: { dateTime: '2026-12-10T15:00:00+01:00' },
            attendees: [{ email: 'a@example.com' }],
            htmlLink: `https://www.google.com/calendar/event?eid=${eventId}`,
        },
        joinUrl: 'https://meet.google.com/abc-defg-hij',
        ...extra,
    })

    test('a created event is shown in the requester’s zone; a later change replaces its card', async () => {
        const db = createFakeFirestore(seed())
        const runtime = makeRun(db, { language: 'de' })
        const result = await attach(db, runtime, 'create_calendar_event', eventResult('e1'))
        expect(result.cardShown).toBe(
            'This event is already shown as a card under your answer; do not call show_ui for it.'
        )
        let [card] = await toolCardsOf(db)
        expect(byId(card, 'when').text).toMatch(/^Do\., 10\. Dez\. 2026, 14:00.15:00 Uhr MEZ$/)
        expect(byId(card, 'people').text).toBe('Mit a@example.com')
        expect(card.actions).toBeUndefined()
        // The join link is not put on a card every chat member can read.
        expect(JSON.stringify(card)).not.toContain('meet.google.com')

        runtime.currentToolCallId = 'call_2'
        const moved = eventResult('e1')
        moved.event.start = { dateTime: '2026-12-11T09:00:00+01:00' }
        moved.event.end = { dateTime: '2026-12-11T09:30:00+01:00' }
        await attach(db, runtime, 'update_calendar_event', moved)
        const cards = await toolCardsOf(db)
        expect(cards).toHaveLength(1)
        ;[card] = cards
        expect(card.surface.createSurface.surfaceId).toBe('tool_call_1')
        expect(byId(card, 'when').text).toMatch(/^Fr\., 11\. Dez\. 2026, 09:00.09:30/)
    })

    test(`at most ${MAX_CARDS_PER_KIND} event cards per answer`, async () => {
        const db = createFakeFirestore(seed())
        const runtime = makeRun(db)
        const results = []
        for (let index = 1; index <= MAX_CARDS_PER_KIND + 1; index += 1) {
            runtime.currentToolCallId = `call_${index}`
            results.push(await attach(db, runtime, 'create_calendar_event', eventResult(`e${index}`)))
        }
        expect(results.map(result => !!result.cardShown)).toEqual([...Array(MAX_CARDS_PER_KIND).fill(true), false])
        expect(await toolCardsOf(db)).toHaveLength(MAX_CARDS_PER_KIND)
    })
})

describe('attachToolResultCard: email drafts', () => {
    const draftResult = (extra = {}) => ({
        success: true,
        draftId: 'r-1',
        messageId: 'm1',
        gmailEmail: 'k@alldone.app',
        subject: 'Re: Offer',
        to: ['anna@example.com'],
        cc: ['ben@example.com'],
        bcc: ['secret@example.com'],
        webUrl: 'https://mail.google.com/mail/u/0/?authuser=k%40alldone.app#drafts?compose=m1',
        ...extra,
    })

    test('a Gmail draft is shown as stored, with Send for its owner only, and no Bcc address', async () => {
        const db = createFakeFirestore(seed())
        const deps = makeDeps()
        const result = await attach(db, makeRun(db), 'create_gmail_draft', draftResult(), { deps })
        expect(result.cardShown).toBe(
            'This draft is already shown as a card under your answer with Send button; do not call show_ui for it.'
        )
        expect(deps.resolveDraftTarget).toHaveBeenCalledWith({ userId: 'owner', draftId: 'r-1' })
        const [card] = await toolCardsOf(db)
        expect(byId(card, 'recipients').text).toBe('To: anna@example.com · Cc: ben@example.com · 1 Bcc')
        expect(byId(card, 'snippet').text).toBe('Thanks, we accept the offer. Best, Karsten')
        expect(card.actions.send).toEqual(
            expect.objectContaining({ name: 'sendEmailDraft', personal: true, ownerUserId: 'owner' })
        )
        expect(JSON.stringify(card)).not.toContain('secret@example.com')

        const denied = runChatCardAction({
            db,
            uid: 'other',
            data: {
                projectId: 'P1',
                objectType: 'topics',
                objectId: 'C1',
                commentId: 'A1',
                surfaceId: 'tool_call_1',
                componentId: 'send',
            },
            deps: { assertObjectAccess: jest.fn(async () => {}), runHostAction: jest.fn() },
            now: () => NOW,
        })
        await expect(denied).rejects.toMatchObject({ code: 'permission-denied' })
    })

    test('a reply draft gets Send and no Archive; an update of the same draft replaces its card', async () => {
        const db = createFakeFirestore(seed())
        const runtime = makeRun(db)
        await attach(db, runtime, 'create_gmail_reply_draft', draftResult({ targetMessageId: 'in1' }))
        runtime.currentToolCallId = 'call_2'
        await attach(db, runtime, 'update_gmail_draft', draftResult({ changed: true }))
        const cards = await toolCardsOf(db)
        expect(cards).toHaveLength(1)
        expect(Object.keys(cards[0].actions)).toEqual(['send'])
        expect(cards[0].source).toEqual({ tool: 'update_gmail_draft', toolCallId: 'call_1' })
    })

    test('an Outlook draft or an unreadable Gmail draft is shown without Send', async () => {
        const outlookDb = createFakeFirestore(seed())
        const deps = makeDeps()
        const outlook = await attach(
            outlookDb,
            makeRun(outlookDb),
            'create_gmail_draft',
            draftResult({
                provider: 'microsoft',
                draftId: 'AAMkAG=',
                webUrl: 'https://outlook.office.com/mail/drafts',
            }),
            { deps }
        )
        expect(deps.resolveDraftTarget).not.toHaveBeenCalled()
        expect(outlook.cardShown).toBe(
            'This draft is already shown as a card under your answer; do not call show_ui for it.'
        )
        const [outlookCard] = await toolCardsOf(outlookDb)
        expect(outlookCard.actions).toBeUndefined()
        expect(byId(outlookCard, 'open').label).toBe('Open in Outlook')
        expect(byId(outlookCard, 'snippet')).toBeUndefined()

        const unreadableDb = createFakeFirestore(seed())
        await attach(unreadableDb, makeRun(unreadableDb), 'create_gmail_draft', draftResult(), {
            deps: makeDeps({ resolveDraftTarget: jest.fn(async () => ({ error: 'not found' })) }),
        })
        const [unreadable] = await toolCardsOf(unreadableDb)
        expect(unreadable.actions).toBeUndefined()
        expect(byId(unreadable, 'recipients').text).toBe('To: anna@example.com · Cc: ben@example.com · 1 Bcc')
    })

    test('a Send that cannot be prepared falls back to the card without it', async () => {
        const db = createFakeFirestore(seed())
        const deps = makeDeps({
            actionDeps: actionDeps({ resolveDraftTarget: jest.fn(async () => ({ error: 'gone' })) }),
        })
        const result = await attach(db, makeRun(db), 'create_gmail_draft', draftResult(), { deps })
        expect(result.cardShown).not.toMatch(/Send/)
        const [card] = await toolCardsOf(db)
        expect(card.actions).toBeUndefined()
        expect(byId(card, 'send')).toBeUndefined()
    })
})

describe('attachToolResultCard: where cards are not shown, and never failing the call', () => {
    test('other tools are passed through untouched', async () => {
        const db = createFakeFirestore(seed())
        const result = { success: true, noteId: 'N1' }
        expect(RESULT_CARD_TOOL_NAMES.has('create_note')).toBe(false)
        await expect(attach(db, makeRun(db), 'create_note', result)).resolves.toBe(result)
    })

    test('no card on WhatsApp text runs, phone and email runs, without an answer, or with the kill switch', async () => {
        const runtimes = db => [
            // A WhatsApp text run holds its own `show_ui` card and has no tool card hook.
            makeRun(db, {
                sourceChannel: 'whatsapp',
                whatsAppRunGuard: { assertActive: () => {} },
                onShowUi: jest.fn(),
                assistantCommentId: undefined,
                onToolCard: undefined,
            }),
            // Even with a hook: a delegated run under the WhatsApp guard, voice and email channels.
            makeRun(db, { whatsAppRunGuard: { assertActive: () => {} } }),
            makeRun(db, { channel: 'whatsapp_call' }),
            makeRun(db, { channel: 'phone_call' }),
            makeRun(db, { channel: 'browser_call' }),
            makeRun(db, { channel: 'email' }),
            makeRun(db, { channel: 'gmail' }),
            makeRun(db, { assistantCommentId: undefined }),
        ]
        const db = createFakeFirestore(seed())
        for (const runtime of runtimes(db)) {
            const result = created('T1')
            await expect(attach(db, runtime, 'create_task', result)).resolves.toBe(result)
        }
        expect(await toolCardsOf(db)).toEqual([])

        resetChatUiRolloutCacheForTests()
        const off = createFakeFirestore(seed({ 'chatUiSettings/rollout': { enabled: false } }))
        const result = created('T1')
        await expect(attach(off, makeRun(off), 'create_task', result)).resolves.toBe(result)
        expect(await toolCardsOf(off)).toEqual([])
    })

    test('a failing write or read returns the result unchanged', async () => {
        const db = createFakeFirestore(seed())
        const failingWrite = makeRun(db, {
            onToolCard: jest.fn(async () => {
                throw new Error('unavailable')
            }),
        })
        const result = created('T1')
        await expect(attach(db, failingWrite, 'create_task', result)).resolves.toBe(result)

        const brokenDb = {
            doc: jest.fn(path => {
                if (path === 'chatUiSettings/rollout') return { get: async () => ({ exists: false }) }
                throw new Error('firestore down')
            }),
        }
        await expect(attach(brokenDb, makeRun(db), 'create_task', result)).resolves.toBe(result)
    })
})
