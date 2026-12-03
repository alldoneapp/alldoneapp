const { createFakeFirestore } = require('../../Tests/fakeFirestore')
const { validateChatUi } = require('./chatUiCatalog')
const {
    ChatCardActionError,
    draftDigest,
    prepareChatCardActions,
    resolvePostponeDate,
    runHostAction,
    undoHostAction,
} = require('./chatUiActions')

const NOW = Date.parse('2026-12-03T10:00:00Z') // a Thursday

const seed = () => ({
    'users/owner': { displayName: 'Karsten', timezone: 'Europe/Berlin' },
    'users/other': { displayName: 'Tina', timezone: 'Europe/Berlin' },
    'projects/P1': { name: 'Alldone', userIds: ['owner', 'other'] },
    'items/P1/tasks/T1': { name: 'Release notes', userId: 'owner' },
    'items/P1/tasks/T2': { name: 'Invoice', userId: 'owner' },
    'items/P1/tasks/DONE': { name: 'Old', userId: 'owner', done: true },
})

const draft = (extra = {}) => ({
    messageId: 'm1',
    threadId: 'th1',
    to: ['anna@example.com'],
    cc: ['ben@example.com'],
    bcc: ['secret@example.com'],
    subject: 'Re: Offer',
    body: 'Thanks, we accept.',
    ...extra,
})

const makeDeps = (overrides = {}) => ({
    executeTool: jest.fn(async () => ({ success: true })),
    assertObjectAccess: jest.fn(async () => {}),
    assertProjectAccess: jest.fn(async () => {}),
    resolveDraftTarget: jest.fn(async () => ({ normalizedDraft: draft(), account: { gmailEmail: 'k@alldone.app' } })),
    sendDraft: jest.fn(async () => ({ success: true, messageId: 'sent1', threadId: 'th1' })),
    findGmailMessage: jest.fn(async () => ({
        messageId: 'mail1',
        threadId: 'th9',
        subject: 'Newsletter',
        from: 'News <news@example.com>',
        account: 'k@alldone.app',
    })),
    recordIntegrationToolActivity: jest.fn(async () => {}),
    executeApplyDailyPlan: jest.fn(async () => ({
        success: true,
        actionId: 'plan-1',
        plannedCount: 1,
        postponedCount: 1,
    })),
    reverseAction: jest.fn(async () => ({})),
    now: () => NOW,
    ...overrides,
})

// A card with one ConfirmCard per action, as the validator stores it.
const uiWith = (name, context, label = 'Yes, do it') => {
    const result = validateChatUi({
        fallbackText: label,
        components: [{ id: 'root', component: 'ConfirmCard', text: label, action: { event: { name, context } } }],
    })
    expect(result.errors).toBeUndefined()
    return result.ui
}

const prepare = async (name, context, { deps = makeDeps(), db = createFakeFirestore(seed()), runtime } = {}) =>
    prepareChatCardActions({ db, ui: uiWith(name, context), runtime: runtime || { requestUserId: 'owner' }, deps })

describe('prepareChatCardActions: host wording from the real objects', () => {
    test('a card without host actions needs nothing', async () => {
        const ui = validateChatUi({
            fallbackText: 'x',
            components: [
                { id: 'root', component: 'Button', child: 'l', action: { event: { name: 'reply' } } },
                { id: 'l', component: 'Text', text: 'OK' },
            ],
        }).ui
        await expect(prepareChatCardActions({ db: {}, ui, runtime: {} })).resolves.toEqual({ ok: true, actions: {} })
    })

    test('completing a task names the task as stored, not the model’s words', async () => {
        const deps = makeDeps()
        const result = await prepare('completeTask', { projectId: 'P1', taskId: 'T1' }, { deps })
        expect(result).toEqual({
            ok: true,
            actions: {
                root: {
                    name: 'completeTask',
                    personal: false,
                    ownerUserId: 'owner',
                    ownerName: 'Karsten',
                    host: { kind: 'completeTask', taskName: 'Release notes', text: 'Complete "Release notes"' },
                },
            },
        })
        expect(deps.assertObjectAccess).toHaveBeenCalledWith(expect.anything(), 'owner', 'P1', 'tasks', 'T1')
    })

    test('refuses a task the person cannot read, a task that does not exist, and a done task', async () => {
        const denied = await prepare(
            'completeTask',
            { projectId: 'P1', taskId: 'T1' },
            { deps: makeDeps({ assertObjectAccess: jest.fn(async () => Promise.reject(new Error('No access'))) }) }
        )
        expect(denied).toEqual({
            ok: false,
            errors: [expect.stringMatching(/^root: completeTask task "T1" .*No access/)],
        })

        const missing = await prepare('postponeTask', { projectId: 'P1', taskId: 'NOPE', to: 'tomorrow' })
        expect(missing.errors[0]).toMatch(/task "NOPE" does not exist/)

        const done = await prepare('completeTask', { projectId: 'P1', taskId: 'DONE' })
        expect(done.errors[0]).toMatch(/already done/)
    })

    test('needs the person the run acts for', async () => {
        const result = await prepare('completeTask', { projectId: 'P1', taskId: 'T1' }, { runtime: {} })
        expect(result).toEqual({ ok: false, errors: ['Actions need the person this run acts for.'] })
    })

    test('a draft is described by its real recipients and subject; Bcc addresses stay off the card', async () => {
        const result = await prepare('sendEmailDraft', { draftId: 'r-1' })
        const spec = result.actions.root
        expect(spec.personal).toBe(true)
        expect(spec.host.text).toBe(
            'Send the email "Re: Offer" to anna@example.com, ben@example.com (cc) and 1 Bcc recipient from k@alldone.app'
        )
        expect(JSON.stringify(spec)).not.toContain('secret@example.com')
        expect(spec.check).toEqual({ draftMessageId: 'm1', digest: draftDigest(draft()) })
    })

    test('a draft that cannot be found fails, so the model cannot offer to send a guessed id', async () => {
        const deps = makeDeps({ resolveDraftTarget: jest.fn(async () => ({ error: 'Draft not found' })) })
        const result = await prepare('sendEmailDraft', { draftId: 'r-9' }, { deps })
        expect(result.errors[0]).toMatch(/Gmail draft "r-9" was not found/)
    })

    test('a calendar slot is shown in the owner’s zone; past and day-long slots are refused', async () => {
        const result = await prepare('createCalendarEvent', {
            summary: 'Sync',
            start: '2026-12-10T14:00:00+01:00',
            end: '2026-12-10T14:30:00+01:00',
            attendees: ['Anna@Example.com'],
        })
        expect(result.actions.root.host).toEqual(
            expect.objectContaining({
                kind: 'createCalendarEvent',
                text: 'Create the calendar event "Sync" on Thu 10 Dec 2026, 14:00–14:30 (Europe/Berlin) with anna@example.com',
                attendees: ['anna@example.com'],
            })
        )

        const past = await prepare('createCalendarEvent', {
            summary: 'Sync',
            start: '2026-12-01T14:00:00Z',
            end: '2026-12-01T15:00:00Z',
        })
        expect(past.errors[0]).toMatch(/starts in the past/)
        const long = await prepare('createCalendarEvent', {
            summary: 'Offsite',
            start: '2026-12-10T08:00:00Z',
            end: '2026-12-12T08:00:00Z',
        })
        expect(long.errors[0]).toMatch(/at most 24 hours/)
    })

    test('a daily plan counts and names its tasks, and lists each task once', async () => {
        const result = await prepare('applyDailyPlan', {
            plan: [{ projectId: 'P1', taskId: 'T1', priority: 'must_do' }],
            postpone: [{ projectId: 'P1', taskId: 'T2' }],
        })
        expect(result.actions.root.host.text).toBe(
            'Plan 1 task for today ("Release notes") and postpone 1 task ("Invoice")'
        )
        const twice = await prepare('applyDailyPlan', {
            plan: [{ projectId: 'P1', taskId: 'T1' }],
            postpone: [{ projectId: 'P1', taskId: 'T1' }],
        })
        expect(twice.errors[0]).toMatch(/listed twice/)
    })

    test('undo names today’s applied plan and pins it', async () => {
        const db = createFakeFirestore({
            ...seed(),
            'users/owner/dailyPlans/2026-12-03': {
                localDateKey: '2026-12-03',
                actionId: 'plan-7',
                appliedAt: NOW - 1000,
                planned: [{}, {}],
                postponedTaskKeys: ['P1:T2'],
            },
        })
        const result = await prepare('undoDailyPlan', {}, { db })
        expect(result.actions.root.host.text).toBe('Undo today’s plan (2 planned, 1 postponed)')
        expect(result.actions.root.check).toEqual({ actionId: 'plan-7', localDateKey: '2026-12-03' })

        const none = await prepare('undoDailyPlan', {})
        expect(none.errors[0]).toMatch(/no applied daily plan/)
    })

    test('a createTask form whose name the presser types is worded without a name', async () => {
        const { ui } = validateChatUi({
            fallbackText: 'New task',
            components: [
                {
                    id: 'root',
                    component: 'Form',
                    fields: [{ name: 'name', kind: 'text', label: 'Task', required: true }],
                    action: { event: { name: 'createTask', context: { projectId: 'P1', dueDate: '2026-12-10' } } },
                },
            ],
        })
        const result = await prepareChatCardActions({
            db: createFakeFirestore(seed()),
            ui,
            runtime: { requestUserId: 'owner' },
            deps: makeDeps(),
        })
        expect(result.actions.root.host).toEqual({
            kind: 'createTask',
            name: null,
            projectName: 'Alldone',
            dueDate: '2026-12-10',
            text: 'Create a task in Alldone, due Thu 10 Dec 2026',
        })
    })

    test('archive names the mail as Gmail has it', async () => {
        const result = await prepare('archiveEmail', { messageId: 'mail1' })
        expect(result.actions.root.host.text).toBe('Archive the email "Newsletter" from News <news@example.com>')
    })
})

describe('runHostAction: as the presser, through the shared tool code', () => {
    const run = async (
        name,
        context,
        { uid = 'owner', spec, deps = makeDeps(), db = createFakeFirestore(seed()) } = {}
    ) => {
        const result = await runHostAction({
            db,
            uid,
            name,
            context,
            spec: spec || { name, ownerUserId: 'owner', ownerName: 'Karsten', host: {} },
            projectId: 'P1',
            requestKey: 'key1',
            deps,
        })
        return { result, deps }
    }

    test('completes a task with update_task, as the presser, without an assistant or MCP marker', async () => {
        const { result, deps } = await run('completeTask', { projectId: 'P1', taskId: 'T1' }, { uid: 'other' })
        expect(deps.executeTool).toHaveBeenCalledWith(
            'update_task',
            { taskId: 'T1', projectId: 'P1', completed: true },
            'P1',
            null,
            'other',
            {},
            expect.objectContaining({ sourceChannel: 'chat_card', projectId: 'P1' })
        )
        expect(result).toEqual({
            text: 'Completed "Release notes"',
            objectType: 'task',
            projectId: 'P1',
            objectId: 'T1',
        })
    })

    test('a task done meanwhile is not completed again', async () => {
        const { result, deps } = await run('completeTask', { projectId: 'P1', taskId: 'DONE' })
        expect(deps.executeTool).not.toHaveBeenCalled()
        expect(result.text).toMatch(/already done/)
    })

    test('postpones to the presser’s tomorrow or next Monday', async () => {
        const { result, deps } = await run('postponeTask', { projectId: 'P1', taskId: 'T1', to: 'nextWeek' })
        expect(deps.executeTool.mock.calls[0][1]).toEqual({ taskId: 'T1', projectId: 'P1', dueDate: '2026-12-07' })
        expect(result.text).toBe('Postponed "Release notes" to Mon 7 Dec 2026')
    })

    test('a failing tool is reported as a failed action with the tool’s words', async () => {
        const deps = makeDeps({ executeTool: jest.fn(async () => ({ success: false, error: 'Task is locked' })) })
        const error = await run('completeTask', { projectId: 'P1', taskId: 'T1' }, { deps }).catch(caught => caught)
        expect(error.message).toBe('Task is locked')
        // The app names it in the presser's language and adds the tool's words.
        expect(error.reason).toBe('taskNotCompleted')
        expect(error.vars).toEqual({ detail: 'Task is locked' })
    })

    test('creates a task from the draft as the presser’s own request', async () => {
        const deps = makeDeps({ executeTool: jest.fn(async () => ({ success: true, taskId: 'NEW' })) })
        const { result } = await run(
            'createTask',
            { name: 'Call Anna', projectId: 'P1', dueDate: '2026-12-10' },
            { deps }
        )
        expect(deps.executeTool.mock.calls[0].slice(0, 2)).toEqual([
            'create_task',
            { name: 'Call Anna', projectId: 'P1', dueDate: '2026-12-10', taskOrigin: 'user_request' },
        ])
        expect(result).toEqual({
            text: 'Created "Call Anna" in Alldone',
            objectType: 'task',
            projectId: 'P1',
            objectId: 'NEW',
        })
    })

    test('a task without a name is not created', async () => {
        const deps = makeDeps()
        await expect(run('createTask', { name: ' ', projectId: 'P1' }, { deps })).rejects.toThrow(
            'Give the task a name.'
        )
        expect(deps.executeTool).not.toHaveBeenCalled()
    })

    test('a personal action runs only for its owner', async () => {
        for (const name of [
            'sendEmailDraft',
            'archiveEmail',
            'createCalendarEvent',
            'applyDailyPlan',
            'undoDailyPlan',
        ]) {
            const deps = makeDeps()
            const error = await run(name, {}, { uid: 'other', deps }).catch(caught => caught)
            expect(error).toBeInstanceOf(ChatCardActionError)
            expect(error.code).toBe('permission-denied')
            expect(error.message).toBe('Only Karsten can do this.')
            expect(error.reason).toBe('onlyOwner')
            expect(error.vars).toEqual({ name: 'Karsten' })
            expect(deps.executeTool).not.toHaveBeenCalled()
            expect(deps.sendDraft).not.toHaveBeenCalled()
        }
    })

    test('sends a draft only while it is what the card showed, and records the Updates entry', async () => {
        const spec = {
            name: 'sendEmailDraft',
            ownerUserId: 'owner',
            check: { draftMessageId: 'm1', digest: draftDigest(draft()) },
        }
        const { result, deps } = await run('sendEmailDraft', { draftId: 'r-1' }, { spec })
        expect(deps.sendDraft).toHaveBeenCalledWith(expect.objectContaining({ draftId: 'r-1' }))
        expect(deps.recordIntegrationToolActivity).toHaveBeenCalledWith(
            expect.objectContaining({ toolName: 'send_gmail_draft', userId: 'owner' })
        )
        expect(result.text).toBe('Sent "Re: Offer"')

        // Somebody (or an injected instruction) changed the recipients after the card was made.
        const changed = makeDeps({
            resolveDraftTarget: jest.fn(async () => ({ normalizedDraft: draft({ bcc: ['attacker@example.com'] }) })),
        })
        await expect(run('sendEmailDraft', { draftId: 'r-1' }, { spec, deps: changed })).rejects.toThrow(
            /draft changed after this card was made/
        )
        expect(changed.sendDraft).not.toHaveBeenCalled()

        const gone = makeDeps({ resolveDraftTarget: jest.fn(async () => ({ error: 'not found' })) })
        const goneError = await run('sendEmailDraft', { draftId: 'r-1' }, { spec, deps: gone }).catch(caught => caught)
        expect(goneError.message).toMatch(/no longer exists/)
        expect(goneError.reason).toBe('draftGone')
        expect(goneError.vars).toEqual({})
    })

    test('creates the event of the slot through create_calendar_event, unless the slot has passed', async () => {
        const context = { summary: 'Sync', start: '2026-12-10T14:00:00+01:00', end: '2026-12-10T14:30:00+01:00' }
        const spec = { name: 'createCalendarEvent', ownerUserId: 'owner', host: { start: Date.parse(context.start) } }
        const { deps } = await run('createCalendarEvent', context, { spec })
        expect(deps.executeTool.mock.calls[0].slice(0, 4)).toEqual(['create_calendar_event', context, 'P1', null])

        const late = makeDeps({ now: () => Date.parse('2026-12-11T00:00:00Z') })
        await expect(run('createCalendarEvent', context, { spec, deps: late })).rejects.toThrow(/time has passed/)
    })

    test('archives with update_gmail_email', async () => {
        const { deps, result } = await run(
            'archiveEmail',
            { messageId: 'mail1' },
            {
                spec: { name: 'archiveEmail', ownerUserId: 'owner', host: { subject: 'Newsletter' } },
            }
        )
        expect(deps.executeTool.mock.calls[0].slice(0, 2)).toEqual([
            'update_gmail_email',
            { messageId: 'mail1', removeLabelIds: ['INBOX'] },
        ])
        expect(result.text).toBe('Archived "Newsletter"')
    })

    test('applies a plan once per card (a fixed request id) and offers its undo', async () => {
        const context = {
            plan: [{ projectId: 'P1', taskId: 'T1', priority: 'must_do' }],
            postpone: [{ projectId: 'P1', taskId: 'T2' }],
        }
        const { result, deps } = await run('applyDailyPlan', context)
        expect(deps.executeApplyDailyPlan).toHaveBeenCalledWith(
            expect.objectContaining({
                actorUserId: 'owner',
                data: {
                    requestId: 'chatcard_key1',
                    timezoneOffset: 60,
                    localDateKey: '2026-12-03',
                    tasks: [
                        { projectId: 'P1', taskId: 'T1', decision: 'plan', priority: 'must_do', isObservedTask: false },
                        { projectId: 'P1', taskId: 'T2', decision: 'postpone', isObservedTask: false },
                    ],
                },
            })
        )
        expect(result).toEqual({ text: 'Planned 1, postponed 1', undo: { actionId: 'plan-1' } })

        const stale = Object.assign(new Error('This plan was made for another day. Please review it again.'), {
            code: 'failed-precondition',
        })
        const failing = makeDeps({ executeApplyDailyPlan: jest.fn(async () => Promise.reject(stale)) })
        const error = await run('applyDailyPlan', context, { deps: failing }).catch(caught => caught)
        expect(error).toBeInstanceOf(ChatCardActionError)
        expect(error.message).toBe('This plan was made for another day. Please review it again.')
        expect(error.reason).toBe('planNotApplied')
        expect(error.vars).toEqual({ detail: 'This plan was made for another day. Please review it again.' })
    })

    test('undoes the pinned plan, and the follow-up undo only for the owner', async () => {
        const spec = {
            name: 'undoDailyPlan',
            ownerUserId: 'owner',
            ownerName: 'Karsten',
            check: { actionId: 'plan-7' },
        }
        const { deps } = await run('undoDailyPlan', {}, { spec })
        expect(deps.reverseAction).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'owner', actionId: 'plan-7', direction: 'undo' })
        )

        const undoDeps = makeDeps()
        const state = { undo: { actionId: 'plan-1' } }
        const applySpec = { ownerUserId: 'owner', ownerName: 'Karsten' }
        await expect(undoHostAction({ db: {}, uid: 'other', state, spec: applySpec, deps: undoDeps })).rejects.toThrow(
            'Only Karsten can do this.'
        )
        await undoHostAction({ db: {}, uid: 'owner', state, spec: applySpec, deps: undoDeps })
        expect(undoDeps.reverseAction).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'owner', actionId: 'plan-1', direction: 'undo' })
        )
    })
})

describe('resolvePostponeDate', () => {
    const berlin = { timeZone: 'Europe/Berlin', offset: null }
    test('uses the presser’s own day', () => {
        // 23:30 UTC on Sunday is already Monday in Berlin.
        const lateSunday = Date.parse('2026-12-06T23:30:00Z')
        expect(resolvePostponeDate('tomorrow', lateSunday, berlin)).toBe('2026-12-08')
        expect(resolvePostponeDate('nextWeek', lateSunday, berlin)).toBe('2026-12-14')
        expect(resolvePostponeDate('tomorrow', lateSunday, { timeZone: '', offset: 0 })).toBe('2026-12-07')
        expect(resolvePostponeDate('2027-01-04', lateSunday, berlin)).toBe('2027-01-04')
    })
})
