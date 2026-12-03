const { createFakeFirestore } = require('../../Tests/fakeFirestore')
const { validateChatUi } = require('./chatUiCatalog')
const { ChatCardActionError } = require('./chatUiActions')
const { RUNNING_STALE_MS } = require('./chatUiState')
const { normalizeRequest, runChatCardAction } = require('./chatUiActionCallable')

const COMMENT_PATH = 'chatComments/P1/topics/C1/comments/A1'
const NOW = 1_000_000_000

const cardComponents = [
    { id: 'root', component: 'Column', children: ['pick', 'yes', 'done', 'mail', 'form'] },
    {
        id: 'pick',
        component: 'ChoicePicker',
        options: [
            { label: 'Alldone', value: 'p1' },
            { label: 'Privat', value: 'p2' },
        ],
    },
    { id: 'yes', component: 'Button', child: 'yes_l', action: { event: { name: 'reply' } } },
    { id: 'yes_l', component: 'Text', text: { '@path': '/answer' } },
    {
        id: 'done',
        component: 'Button',
        child: 'done_l',
        action: { event: { name: 'completeTask', context: { projectId: 'P1', taskId: 'T1' } } },
    },
    { id: 'done_l', component: 'Text', text: 'Yes!' },
    {
        id: 'mail',
        component: 'ConfirmCard',
        text: 'Send it?',
        action: { event: { name: 'sendEmailDraft', context: { draftId: 'r-1' } } },
    },
    {
        id: 'form',
        component: 'Form',
        fields: [
            { name: 'topic', kind: 'text', label: 'Topic', required: true },
            {
                name: 'size',
                kind: 'select',
                label: 'Size',
                options: [
                    { label: 'Small', value: 's' },
                    { label: 'Large', value: 'l' },
                ],
            },
            { name: 'who', kind: 'assignee', label: 'Who' },
        ],
    },
]

const storedUi = (components = cardComponents, surfaceId = 'card_1', actions) => {
    const result = validateChatUi(
        { fallbackText: 'Card', components, dataModel: { answer: 'Sounds good' } },
        { surfaceId }
    )
    expect(result.errors).toBeUndefined()
    return {
        ...result.ui,
        ...(actions ? { actions } : {}),
        toolCallId: 'call1',
        assistantId: 'anna',
        createdAt: 1,
    }
}

const ACTIONS = {
    done: {
        name: 'completeTask',
        personal: false,
        ownerUserId: 'owner',
        ownerName: 'Karsten',
        host: { text: 'Complete "Release notes"' },
    },
    mail: {
        name: 'sendEmailDraft',
        personal: true,
        ownerUserId: 'owner',
        ownerName: 'Karsten',
        host: { text: 'Send the email "Re: Offer" to anna@example.com' },
    },
}

const seed = (comment = {}) => ({
    [COMMENT_PATH]: {
        commentText: 'Here you go.',
        fromAssistant: true,
        creatorId: 'anna',
        ui: storedUi(cardComponents, 'card_1', ACTIONS),
        ...comment,
    },
    'assistants/globalProject/items/anna': { displayName: 'Anna' },
    'users/owner': { displayName: 'Karsten' },
    'users/other': { displayName: 'Tina' },
    'projects/P1': { name: 'Alldone', userIds: ['owner', 'other'] },
})

const makeDeps = (overrides = {}) => ({
    assertObjectAccess: jest.fn(async () => {}),
    assertProjectAccess: jest.fn(async () => {}),
    runHostAction: jest.fn(async () => ({
        text: 'Completed "Release notes"',
        objectType: 'task',
        projectId: 'P1',
        objectId: 'T1',
    })),
    undoHostAction: jest.fn(async () => ({ text: 'Undone' })),
    ...overrides,
})

const press = ({ db, uid = 'owner', deps = makeDeps(), clock = () => NOW, ...data }) =>
    runChatCardAction({
        db,
        uid,
        deps,
        now: clock,
        data: { projectId: 'P1', objectType: 'topics', objectId: 'C1', commentId: 'A1', surfaceId: 'card_1', ...data },
    })

const stateOf = async db => (await db.doc(COMMENT_PATH).get()).data().uiState?.card_1

// The reason and names the app translates (chatUiErrors.js), as `reason|vars`.
const reasonOf = promise =>
    promise.then(
        () => 'resolved',
        error => `${error.reason}|${JSON.stringify(error.vars)}`
    )

const codeOf = promise =>
    promise.then(
        () => 'resolved',
        error => (error instanceof ChatCardActionError ? error.code : `unexpected: ${error.message}`)
    )

describe('where the press points', () => {
    const base = { projectId: 'p1', objectId: 'c1', commentId: 'm1', surfaceId: 'card_1', componentId: 'b1' }

    it('reads a topic chat the client calls "chats" as its comment collection "topics" (seen 2026-12-03)', () => {
        expect(normalizeRequest({ ...base, objectType: 'chats' }).objectType).toBe('topics')
        expect(normalizeRequest({ ...base, objectType: 'topics' }).objectType).toBe('topics')
    })

    it('takes the chats an assistant answers in, and nothing else', () => {
        for (const type of ['tasks', 'notes', 'goals', 'contacts', 'skills', 'assistants', 'artifacts']) {
            expect(normalizeRequest({ ...base, objectType: type }).objectType).toBe(type)
        }
        expect(() => normalizeRequest({ ...base, objectType: 'projects' })).toThrow('objectType is invalid.')
        expect(() => normalizeRequest({ ...base, objectType: 'users' })).toThrow('objectType is invalid.')
        expect(() => normalizeRequest({ ...base, objectType: '../x' })).toThrow('objectType is invalid.')
    })
})

describe('who may press, and on what', () => {
    test('signed in, with a well-formed request, in a chat the presser can read', async () => {
        const db = createFakeFirestore(seed())
        await expect(codeOf(press({ db, uid: null, componentId: 'yes' }))).resolves.toBe('permission-denied')
        await expect(codeOf(press({ db, componentId: 'yes', objectType: 'users' }))).resolves.toBe('invalid-argument')
        await expect(codeOf(press({ db, componentId: 'yes', commentId: '../x' }))).resolves.toBe('invalid-argument')
        await expect(codeOf(press({ db, componentId: 'a.b' }))).resolves.toBe('invalid-argument')
        await expect(codeOf(press({ db, componentId: 'yes', values: [1] }))).resolves.toBe('invalid-argument')

        const deps = makeDeps({ assertObjectAccess: jest.fn(async () => Promise.reject(new Error('no'))) })
        await expect(codeOf(press({ db, deps, componentId: 'yes' }))).resolves.toBe('permission-denied')
        expect(deps.assertObjectAccess).toHaveBeenCalledWith(db, 'owner', 'P1', 'topics', 'C1')
        expect(await stateOf(db)).toBeUndefined()
    })

    test('a card counts only on an assistant’s answer: a person’s own comment cannot carry one', async () => {
        for (const comment of [{ fromAssistant: false }, { creatorId: 'owner' }, { fromAssistant: undefined }]) {
            const db = createFakeFirestore(seed(comment))
            await expect(codeOf(press({ db, componentId: 'yes' }))).resolves.toBe('failed-precondition')
        }
    })

    // A card an MCP client posted with add_chat_comment (AT-3209): the user's own comment, with the
    // MCP marker, and a card the server stamped for that user (chatUiCommentCard.js).
    describe('on a comment an MCP client posted', () => {
        const mcpComment = (author = { via: 'mcp', viaClient: 'Claude', uid: 'owner' }, comment = {}) => ({
            fromAssistant: false,
            creatorId: 'owner',
            via: 'mcp',
            viaClient: 'Claude',
            ui: { ...storedUi(cardComponents, 'card_1', ACTIONS), toolCallId: null, assistantId: null, author },
            ...comment,
        })

        test('any member who can read the chat answers it, first answer wins', async () => {
            const db = createFakeFirestore(seed(mcpComment()))
            const first = await press({ db, uid: 'other', componentId: 'pick', values: { value: 'p2' } })
            expect(first).toEqual(expect.objectContaining({ ok: true, status: 'answered', alreadyAnswered: false }))
            expect(await stateOf(db)).toEqual(
                expect.objectContaining({ label: 'Privat', by: { uid: 'other', name: 'Tina' } })
            )
        })

        test('an action in the poster’s own mailbox stays theirs', async () => {
            const db = createFakeFirestore(seed(mcpComment()))
            const deps = makeDeps()
            await expect(
                codeOf(press({ db, deps, uid: 'other', componentId: 'mail', values: { decision: 'approve' } }))
            ).resolves.toBe('permission-denied')
            expect(deps.runHostAction).not.toHaveBeenCalled()
        })

        test.each([
            ['no stamp', mcpComment(null)],
            ['a stamp for somebody else', mcpComment({ via: 'mcp', uid: 'other' })],
            ['a stamp without the MCP marker', mcpComment({ uid: 'owner' })],
            ['no MCP marker on the comment', mcpComment(undefined, { via: null })],
            ['a comment by somebody else', mcpComment(undefined, { creatorId: 'other' })],
        ])('refuses a card with %s', async (_, comment) => {
            const db = createFakeFirestore(seed(comment))
            await expect(codeOf(press({ db, componentId: 'yes' }))).resolves.toBe('failed-precondition')
        })

        test('only its one card counts, never tool cards on it', async () => {
            const toolCard = storedUi([{ id: 'root', component: 'Text', text: 'x' }], 'tool_1')
            const db = createFakeFirestore(seed(mcpComment(undefined, { toolCards: [toolCard] })))
            await expect(codeOf(press({ db, componentId: 'root', surfaceId: 'tool_1' }))).resolves.toBe('not-found')
        })
    })

    test('an unknown card or component is not found', async () => {
        const db = createFakeFirestore(seed())
        await expect(codeOf(press({ db, componentId: 'yes', surfaceId: 'card_2' }))).resolves.toBe('not-found')
        await expect(codeOf(press({ db, componentId: 'nope' }))).resolves.toBe('not-found')
        await expect(codeOf(press({ db, componentId: 'yes', commentId: 'A2' }))).resolves.toBe('not-found')
        // A Text cannot be pressed.
        await expect(codeOf(press({ db, componentId: 'done_l' }))).resolves.toBe('invalid-argument')
    })

    test('every refusal names its reason, so the app says it in the presser’s language', async () => {
        const db = createFakeFirestore(seed())
        await expect(reasonOf(press({ db, uid: null, componentId: 'yes' }))).resolves.toBe('signIn|{}')
        await expect(reasonOf(press({ db, componentId: 'yes', commentId: '../x' }))).resolves.toBe('badRequest|{}')
        await expect(reasonOf(press({ db, componentId: 'nope' }))).resolves.toBe('cardGone|{}')
        await expect(reasonOf(press({ db, componentId: 'yes', commentId: 'A2' }))).resolves.toBe('answerGone|{}')
        await expect(reasonOf(press({ db, componentId: 'done_l' }))).resolves.toBe('cannotPress|{}')
        await expect(
            reasonOf(press({ db, uid: 'other', componentId: 'mail', values: { decision: 'approve' } }))
        ).resolves.toBe('onlyOwner|{"name":"Karsten"}')
    })
})

describe('replies', () => {
    test('a picked option is recorded first and handed back to post once, under a fixed id', async () => {
        const db = createFakeFirestore(seed())
        const first = await press({ db, uid: 'other', componentId: 'pick', values: { value: 'p2' } })

        expect(first).toEqual({
            ok: true,
            status: 'answered',
            alreadyAnswered: false,
            state: expect.objectContaining({ label: 'Privat', value: 'p2', by: { uid: 'other', name: 'Tina' } }),
            reply: { text: 'Privat', messageId: expect.stringMatching(/^[0-9a-f]{20}$/) },
        })
        expect(await stateOf(db)).toEqual(first.state)

        // The same person retrying (a lost response) gets the same message id, so the post is not doubled.
        const retry = await press({ db, uid: 'other', componentId: 'pick', values: { value: 'p2' } })
        expect(retry.alreadyAnswered).toBe(true)
        expect(retry.reply).toEqual(first.reply)

        // Anybody else now sees the card answered, with nothing to post.
        const late = await press({ db, uid: 'owner', componentId: 'pick', values: { value: 'p1' } })
        expect(late).toEqual(expect.objectContaining({ alreadyAnswered: true, reply: null }))
        expect((await stateOf(db)).label).toBe('Privat')
    })

    test('only one of the card’s own options can be picked', async () => {
        const db = createFakeFirestore(seed())
        await expect(codeOf(press({ db, componentId: 'pick', values: { value: 'p9' } }))).resolves.toBe(
            'invalid-argument'
        )
    })

    test('a reply button posts its own label, read from the card (data bindings included)', async () => {
        const db = createFakeFirestore(seed())
        const result = await press({ db, componentId: 'yes', values: { value: 'ignored', label: 'Delete everything' } })
        expect(result.reply.text).toBe('Sounds good')
        expect((await stateOf(db)).label).toBe('Sounds good')
    })

    test('a form is checked against its fields and posted as lines', async () => {
        const db = createFakeFirestore(seed())
        await expect(codeOf(press({ db, componentId: 'form', values: { fields: { size: 's' } } }))).resolves.toBe(
            'invalid-argument'
        )
        await expect(
            codeOf(press({ db, componentId: 'form', values: { fields: { topic: 'x', size: 'xl' } } }))
        ).resolves.toBe('invalid-argument')
        await expect(
            codeOf(press({ db, componentId: 'form', values: { fields: { topic: 'x', who: 'stranger' } } }))
        ).resolves.toBe('invalid-argument')
        expect(await stateOf(db)).toBeUndefined()

        const result = await press({
            db,
            componentId: 'form',
            values: { fields: { topic: ' Launch ', size: 'l', who: 'other', extra: 'dropped' } },
        })
        expect(result.reply.text).toBe('Topic: Launch\nSize: Large\nWho: Tina')
        expect(result.state.label).toBe('Topic: Launch; Size: Large; Who: Tina')
    })
})

describe('host actions', () => {
    test('run once, from the stored card, and the outcome is saved for everyone', async () => {
        const db = createFakeFirestore(seed())
        const deps = makeDeps()
        // Whatever the browser sends besides where it pressed is ignored.
        const result = await press({
            db,
            deps,
            uid: 'other',
            componentId: 'done',
            values: { context: { taskId: 'T9' } },
        })

        expect(deps.runHostAction).toHaveBeenCalledWith(
            expect.objectContaining({
                uid: 'other',
                name: 'completeTask',
                context: { projectId: 'P1', taskId: 'T1' },
                spec: ACTIONS.done,
                projectId: 'P1',
                requestKey: expect.stringMatching(/^[0-9a-f]{32}$/),
            })
        )
        expect(result).toEqual(
            expect.objectContaining({ ok: true, status: 'done', alreadyAnswered: false, reply: null })
        )
        const stored = await stateOf(db)
        expect(stored).toEqual({
            status: 'done',
            kind: 'action',
            componentId: 'done',
            action: 'completeTask',
            label: 'Complete "Release notes"',
            by: { uid: 'other', name: 'Tina' },
            at: NOW,
            result: { text: 'Completed "Release notes"', objectType: 'task', projectId: 'P1', objectId: 'T1' },
        })

        const again = await press({ db, deps, componentId: 'done' })
        expect(again.alreadyAnswered).toBe(true)
        expect(deps.runHostAction).toHaveBeenCalledTimes(1)
    })

    test('a press while another runs does not run it twice; a crashed claim expires', async () => {
        const running = {
            status: 'running',
            kind: 'action',
            componentId: 'done',
            at: NOW - 1000,
            claimId: 'x',
            by: { uid: 'owner' },
        }
        const db = createFakeFirestore(seed({ uiState: { card_1: running } }))
        const deps = makeDeps()
        const busy = await press({ db, deps, componentId: 'done' })
        expect(busy).toEqual(expect.objectContaining({ status: 'running', alreadyAnswered: true }))
        expect(deps.runHostAction).not.toHaveBeenCalled()

        const later = await press({ db, deps, componentId: 'done', clock: () => NOW + RUNNING_STALE_MS })
        expect(later.status).toBe('done')
        expect(deps.runHostAction).toHaveBeenCalledTimes(1)
    })

    test('a failed action is saved with its reason and may be pressed again', async () => {
        const db = createFakeFirestore(seed())
        const failing = makeDeps({
            runHostAction: jest.fn(async () => {
                throw new ChatCardActionError(
                    'failed-precondition',
                    'The draft changed after this card was made.',
                    'draftChanged'
                )
            }),
        })
        const failed = await press({ db, deps: failing, componentId: 'mail', values: { decision: 'approve' } })
        expect(failed.status).toBe('failed')
        // `error` stays English for the model; the app shows `errorReason` in each reader's language.
        expect(await stateOf(db)).toEqual(
            expect.objectContaining({
                status: 'failed',
                error: 'The draft changed after this card was made.',
                errorReason: 'draftChanged',
            })
        )
        expect((await stateOf(db)).errorVars).toBeUndefined()

        const toolFailing = makeDeps({
            runHostAction: jest.fn(async () => {
                throw new ChatCardActionError('aborted', 'Gmail is not connected', 'emailNotSent', {
                    detail: 'Gmail is not connected',
                })
            }),
        })
        await press({ db, deps: toolFailing, componentId: 'mail', values: { decision: 'approve' } })
        expect(await stateOf(db)).toEqual(
            expect.objectContaining({ errorReason: 'emailNotSent', errorVars: { detail: 'Gmail is not connected' } })
        )

        // An unexpected error does not leak its message.
        const crashing = makeDeps({ runHostAction: jest.fn(async () => Promise.reject(new Error('socket hang up'))) })
        jest.spyOn(console, 'error').mockImplementation(() => {})
        await press({ db, deps: crashing, componentId: 'mail', values: { decision: 'approve' } })
        expect((await stateOf(db)).error).toBe('The action failed. Try again.')
        expect((await stateOf(db)).errorReason).toBe('actionFailed')
        expect((await stateOf(db)).errorVars).toBeUndefined()
        console.error.mockRestore()

        const deps = makeDeps({ runHostAction: jest.fn(async () => ({ text: 'Sent "Re: Offer"' })) })
        const retried = await press({ db, deps, componentId: 'mail', values: { decision: 'approve' } })
        expect(retried.status).toBe('done')
        expect(await stateOf(db)).not.toHaveProperty('error')
    })

    test('a personal action is only the owner’s to run or reject', async () => {
        const db = createFakeFirestore(seed())
        const deps = makeDeps()
        for (const decision of ['approve', 'reject']) {
            const error = await press({ db, deps, uid: 'other', componentId: 'mail', values: { decision } }).catch(
                caught => caught
            )
            expect(error.code).toBe('permission-denied')
            expect(error.message).toBe('Only Karsten can do this.')
        }
        expect(deps.runHostAction).not.toHaveBeenCalled()
        expect(await stateOf(db)).toBeUndefined()

        const rejected = await press({ db, deps, componentId: 'mail', values: { decision: 'reject' } })
        expect(rejected.state).toEqual(
            expect.objectContaining({
                status: 'answered',
                kind: 'reject',
                label: 'Send the email "Re: Offer" to anna@example.com',
            })
        )
        expect(rejected.reply).toBeNull()
        expect(deps.runHostAction).not.toHaveBeenCalled()
    })

    test('a ConfirmCard needs an explicit decision', async () => {
        const db = createFakeFirestore(seed())
        await expect(codeOf(press({ db, componentId: 'mail', values: {} }))).resolves.toBe('invalid-argument')
    })

    test('an action the server never prepared does not run', async () => {
        const db = createFakeFirestore(seed({ ui: storedUi(cardComponents, 'card_1') }))
        const deps = makeDeps()
        await expect(codeOf(press({ db, deps, componentId: 'done' }))).resolves.toBe('failed-precondition')
        expect(deps.runHostAction).not.toHaveBeenCalled()
    })

    test('a createTask form fills the stored draft with what the presser typed', async () => {
        const components = [
            {
                id: 'root',
                component: 'Form',
                fields: [
                    { name: 'name', kind: 'text', label: 'Title', value: 'Call Anna', required: true },
                    { name: 'dueDate', kind: 'date', label: 'Due' },
                    { name: 'projectId', kind: 'project', label: 'Project' },
                ],
                action: { event: { name: 'createTask', context: { name: 'Call Anna', projectId: 'P1' } } },
            },
        ]
        const actions = {
            root: {
                name: 'createTask',
                personal: false,
                ownerUserId: 'owner',
                host: { text: 'Create the task "Call Anna" in Alldone' },
            },
        }
        const db = createFakeFirestore(seed({ ui: storedUi(components, 'card_1', actions) }))
        const deps = makeDeps({ runHostAction: jest.fn(async () => ({ text: 'Created "Call Ben"' })) })

        await expect(
            codeOf(press({ db, componentId: 'root', values: { fields: { name: 'x', dueDate: 'soon' } } }))
        ).resolves.toBe('invalid-argument')
        await expect(
            reasonOf(press({ db, componentId: 'root', values: { fields: { name: 'x', dueDate: 'soon' } } }))
        ).resolves.toBe('fieldDate|{"field":"Due"}')
        const noAccess = makeDeps({ assertProjectAccess: jest.fn(async () => Promise.reject(new Error('no'))) })
        await expect(
            codeOf(
                press({ db, deps: noAccess, componentId: 'root', values: { fields: { name: 'x', projectId: 'P9' } } })
            )
        ).resolves.toBe('permission-denied')

        await press({
            db,
            deps,
            uid: 'other',
            componentId: 'root',
            values: { fields: { name: 'Call Ben', dueDate: '2026-12-10' } },
        })
        expect(deps.runHostAction.mock.calls[0][0].context).toEqual({
            name: 'Call Ben',
            projectId: 'P1',
            dueDate: '2026-12-10',
        })
    })

    test('a createTask form without a name in its draft takes the typed name, and needs it', async () => {
        const components = [
            {
                id: 'root',
                component: 'Form',
                fields: [{ name: 'name', kind: 'text', label: 'Task', required: true }],
                action: { event: { name: 'createTask', context: { projectId: 'P1' } } },
            },
        ]
        const actions = {
            root: {
                name: 'createTask',
                personal: false,
                ownerUserId: 'owner',
                host: { text: 'Create a task in Alldone' },
            },
        }
        const db = createFakeFirestore(seed({ ui: storedUi(components, 'card_1', actions) }))
        const deps = makeDeps({ runHostAction: jest.fn(async () => ({ text: 'Created "Call Ben"' })) })

        await expect(codeOf(press({ db, deps, componentId: 'root', values: { fields: { name: ' ' } } }))).resolves.toBe(
            'invalid-argument'
        )
        expect(deps.runHostAction).not.toHaveBeenCalled()
        await press({ db, deps, componentId: 'root', values: { fields: { name: 'Call Ben' } } })
        expect(deps.runHostAction.mock.calls[0][0].context).toEqual({ name: 'Call Ben', projectId: 'P1' })
    })
})

describe('undo', () => {
    const doneState = {
        status: 'done',
        kind: 'action',
        componentId: 'done',
        label: 'x',
        result: { text: 'Planned 3' },
        undo: { actionId: 'plan-1' },
        by: { uid: 'owner', name: 'Karsten' },
        at: 1,
    }

    test('undoes once and records who did', async () => {
        const db = createFakeFirestore(seed({ uiState: { card_1: doneState } }))
        const deps = makeDeps()
        const result = await press({ db, deps, componentId: 'done', values: { undo: true } })
        expect(deps.undoHostAction).toHaveBeenCalledWith(
            expect.objectContaining({ uid: 'owner', state: doneState, spec: ACTIONS.done })
        )
        expect(result.state.undone).toEqual({ by: { uid: 'owner', name: 'Karsten' }, at: NOW })
        expect((await stateOf(db)).undone).toEqual(result.state.undone)

        const again = await press({ db, deps, componentId: 'done', values: { undo: true } })
        expect(again.alreadyAnswered).toBe(true)
        expect(deps.undoHostAction).toHaveBeenCalledTimes(1)
    })

    test('nothing to undo without an applied action that offered it', async () => {
        const db = createFakeFirestore(seed({ uiState: { card_1: { ...doneState, undo: undefined } } }))
        await expect(codeOf(press({ db, componentId: 'done', values: { undo: true } }))).resolves.toBe(
            'failed-precondition'
        )
    })
})

describe('tool cards', () => {
    test('a card in toolCards is answered by its own surface id', async () => {
        const toolCard = {
            ...storedUi(cardComponents, 'tool_1', ACTIONS),
            source: { tool: 'get_tasks', toolCallId: 'call0' },
        }
        const db = createFakeFirestore(seed({ toolCards: [toolCard] }))
        const result = await press({ db, componentId: 'pick', surfaceId: 'tool_1', values: { value: 'p1' } })
        expect(result.reply.text).toBe('Alldone')
        const stored = (await db.doc(COMMENT_PATH).get()).data().uiState
        expect(Object.keys(stored)).toEqual(['tool_1'])
    })
})
