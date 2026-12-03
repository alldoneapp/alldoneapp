const {
    CHAT_UI_TOOL_NAME,
    ROLLOUT_DOC_PATH,
    buildStoredChatCard,
    executeShowUi,
    getChatUiToolNamesForRun,
    isChatUiEnabledForRun,
    isChatUiOfferedForRun,
    resetChatUiRolloutCacheForTests,
} = require('./chatUiTool')
const { CHAT_UI_CATALOG_ID } = require('./chatUiCatalog')

const makeDb = (data = null) => {
    const get = jest.fn(async () => ({ exists: data !== null, data: () => data || undefined }))
    const doc = jest.fn(() => ({ get }))
    return { db: { doc }, doc, get }
}

const offerRuntime = () => ({ projectId: 'p1', requestUserId: 'u1', objectType: 'topics', objectId: 'c1' })
const runRuntime = () => ({ ...offerRuntime(), assistantCommentId: 'answer1', onShowUi: jest.fn(async () => {}) })

const card = {
    fallbackText: 'Ship it? Yes / No',
    components: [
        { id: 'root', component: 'Card', child: 'col' },
        { id: 'col', component: 'Column', children: ['obj', 'pick'] },
        { id: 'obj', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p1' },
        {
            id: 'pick',
            component: 'ChoicePicker',
            options: [
                { label: 'Yes', value: 'yes' },
                { label: 'No', value: 'no' },
            ],
        },
    ],
}

beforeEach(() => {
    resetChatUiRolloutCacheForTests()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
    console.warn.mockRestore()
})

describe('who is offered show_ui', () => {
    test('everyone, in a chat run, before the answer comment exists', async () => {
        const { db, doc } = makeDb()
        await expect(getChatUiToolNamesForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toEqual([
            CHAT_UI_TOOL_NAME,
        ])
        await expect(
            isChatUiOfferedForRun({ db, toolRuntimeContext: { ...offerRuntime(), requestUserId: 'u2' } })
        ).resolves.toBe(true)
        expect(doc).toHaveBeenCalledWith(ROLLOUT_DOC_PATH)
    })

    test('no run without its chat or person', async () => {
        const { db } = makeDb()
        for (const missing of ['projectId', 'requestUserId', 'objectType', 'objectId']) {
            await expect(
                isChatUiOfferedForRun({ db, toolRuntimeContext: { ...offerRuntime(), [missing]: undefined } })
            ).resolves.toBe(false)
        }
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: null })).resolves.toBe(false)
    })

    test('the kill switch turns cards off for everyone but the people it names', async () => {
        const { db } = makeDb({ enabled: false, userIds: ['u1'] })
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(true)
        await expect(
            getChatUiToolNamesForRun({ db, toolRuntimeContext: { ...offerRuntime(), requestUserId: 'u2' } })
        ).resolves.toEqual([])
    })

    test('only an explicit enabled: false switches cards off', async () => {
        for (const data of [{}, { enabled: 'false' }, { enabled: true }, { userIds: ['someone-else'] }]) {
            resetChatUiRolloutCacheForTests()
            const { db } = makeDb(data)
            await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(true)
        }
        resetChatUiRolloutCacheForTests()
        const { db } = makeDb({ enabled: false, userIds: 'u1' })
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(false)
    })

    test('not on calls or email, whose reader sees only text, nor under the WhatsApp guard without a card hook', async () => {
        const { db } = makeDb()
        for (const channel of ['whatsapp', 'whatsapp_call', 'phone_call', 'browser_call', 'email', 'gmail']) {
            await expect(
                isChatUiOfferedForRun({ db, toolRuntimeContext: { ...offerRuntime(), channel } })
            ).resolves.toBe(false)
        }
        await expect(
            isChatUiOfferedForRun({ db, toolRuntimeContext: { ...offerRuntime(), whatsAppRunGuard: {} } })
        ).resolves.toBe(false)
    })

    test('WhatsApp text runs, which hold the card until their answer is stored (AT-3209)', async () => {
        const { db } = makeDb()
        const whatsAppRun = {
            ...offerRuntime(),
            sourceChannel: 'whatsapp',
            whatsAppRunGuard: {},
            onShowUi: jest.fn(async () => {}),
        }
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: whatsAppRun })).resolves.toBe(true)
        // No answer comment exists yet; the run's own hook is enough to execute.
        await expect(isChatUiEnabledForRun({ db, toolRuntimeContext: whatsAppRun })).resolves.toBe(true)

        // A delegated run under the same guard has no hook, and calls stay text only.
        const { onShowUi: _hook, ...delegated } = whatsAppRun
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: delegated })).resolves.toBe(false)
        await expect(
            isChatUiOfferedForRun({ db, toolRuntimeContext: { ...whatsAppRun, channel: 'whatsapp_call' } })
        ).resolves.toBe(false)
        await expect(
            isChatUiEnabledForRun({ db, toolRuntimeContext: { ...whatsAppRun, sourceChannel: 'email' } })
        ).resolves.toBe(false)
    })

    test('a call runs only once the answer comment and its hook exist', async () => {
        const { db } = makeDb()
        await expect(isChatUiEnabledForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(false)
        await expect(
            isChatUiEnabledForRun({ db, toolRuntimeContext: { ...runRuntime(), assistantCommentId: undefined } })
        ).resolves.toBe(false)
        await expect(isChatUiEnabledForRun({ db, toolRuntimeContext: runRuntime() })).resolves.toBe(true)
        await expect(
            isChatUiEnabledForRun({ db, toolRuntimeContext: { ...runRuntime(), channel: 'email' } })
        ).resolves.toBe(false)
    })

    test('reads the switch once a minute, shares one read between parallel runs, and retries after a failure', async () => {
        const { db, get } = makeDb({ enabled: false })
        await Promise.all([
            isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() }),
            isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() }),
        ])
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(false)
        expect(get).toHaveBeenCalledTimes(1)

        // An unreadable switch leaves cards at their default (on) and is not cached.
        resetChatUiRolloutCacheForTests()
        get.mockRejectedValueOnce(new Error('unavailable'))
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(true)
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(false)
        expect(get).toHaveBeenCalledTimes(3)
    })
})

describe('executeShowUi', () => {
    test('stores the validated card on the answer, with the call that made it', async () => {
        const runtime = { ...runRuntime(), assistantId: 'anna', currentToolCallId: 'call-42.x' }
        const assertObjectAccess = jest.fn(async () => {})

        const result = await executeShowUi({ db: {}, toolArgs: card, toolRuntimeContext: runtime, assertObjectAccess })

        expect(result).toEqual(expect.objectContaining({ success: true, shown: true }))
        // The model never sees the catalog URL: it would paste it into its answer.
        expect(JSON.stringify(result)).not.toMatch(/https?:/)
        expect(assertObjectAccess).toHaveBeenCalledWith({}, 'u1', 'p1', 'task', 'T1')
        const stored = runtime.onShowUi.mock.calls[0][0]
        expect(stored).toEqual(
            expect.objectContaining({
                version: 1,
                catalogId: CHAT_UI_CATALOG_ID,
                fallbackText: 'Ship it? Yes / No',
                toolCallId: 'call-42.x',
                assistantId: 'anna',
                createdAt: expect.any(Number),
            })
        )
        expect(stored.surface.createSurface.surfaceId).toBe('card_call_42_x')
        expect(stored.surface.createSurface.components).toEqual(card.components)
    })

    test('returns the validator’s errors to the model and stores nothing', async () => {
        const runtime = runRuntime()
        const result = await executeShowUi({
            db: {},
            toolArgs: { ...card, fallbackText: '' },
            toolRuntimeContext: runtime,
            assertObjectAccess: jest.fn(),
        })

        expect(result).toEqual(
            expect.objectContaining({ success: false, errors: [expect.stringMatching(/fallbackText is required/)] })
        )
        expect(result.hint).toMatch(/call show_ui again, or answer in text/)
        expect(runtime.onShowUi).not.toHaveBeenCalled()
    })

    test('refuses an object the person cannot read, so a guessed id never reaches the card', async () => {
        const runtime = runRuntime()
        const result = await executeShowUi({
            db: {},
            toolArgs: card,
            toolRuntimeContext: runtime,
            assertObjectAccess: jest.fn(async () => {
                throw new Error('Object not found')
            }),
        })

        expect(result.success).toBe(false)
        expect(result.errors[0]).toMatch(/obj: task "T1" in project "p1" cannot be shown \(Object not found\)/)
        expect(runtime.onShowUi).not.toHaveBeenCalled()
    })

    test('an artifact card is checked like any object, and its pinned version must exist (AT-3209)', async () => {
        const runtime = runRuntime()
        const artifactCard = {
            fallbackText: 'Sales dashboard',
            components: [
                {
                    id: 'root',
                    component: 'ObjectCard',
                    objectType: 'artifact',
                    objectId: 'A1',
                    projectId: 'p1',
                    versionId: 'v1',
                },
            ],
        }
        const assertObjectAccess = jest.fn(async () => {})
        const assertArtifactVersionExists = jest.fn(async () => {})

        const shown = await executeShowUi({
            db: {},
            toolArgs: artifactCard,
            toolRuntimeContext: runtime,
            assertObjectAccess,
            assertArtifactVersionExists,
        })
        expect(shown.success).toBe(true)
        expect(assertObjectAccess).toHaveBeenCalledWith({}, 'u1', 'p1', 'artifact', 'A1')
        expect(assertArtifactVersionExists).toHaveBeenCalledWith(
            {},
            expect.objectContaining({ projectId: 'p1', objectId: 'A1', versionId: 'v1' })
        )

        runtime.onShowUi.mockClear()
        const refused = await executeShowUi({
            db: {},
            toolArgs: artifactCard,
            toolRuntimeContext: runtime,
            assertObjectAccess,
            assertArtifactVersionExists: jest.fn(async () => {
                throw new Error('Version not found')
            }),
        })
        expect(refused.errors[0]).toMatch(/artifact "A1" in project "p1" cannot be shown \(Version not found\)/)
        expect(runtime.onShowUi).not.toHaveBeenCalled()
    })

    test('checks an ObjectList item by item', async () => {
        const runtime = runRuntime()
        const assertObjectAccess = jest.fn(async (db, uid, projectId, type, objectId) => {
            if (objectId === 'T2') throw new Error('Object not found')
        })
        const result = await executeShowUi({
            db: {},
            toolArgs: {
                fallbackText: 'Two tasks',
                components: [
                    {
                        id: 'root',
                        component: 'ObjectList',
                        objectType: 'task',
                        items: [
                            { objectId: 'T1', projectId: 'p1' },
                            { objectId: 'T2', projectId: 'p1' },
                        ],
                    },
                ],
            },
            toolRuntimeContext: runtime,
            assertObjectAccess,
        })
        expect(assertObjectAccess).toHaveBeenCalledTimes(2)
        expect(result.errors).toEqual([expect.stringMatching(/^root\.items\.1: task "T2"/)])
        expect(runtime.onShowUi).not.toHaveBeenCalled()
    })

    test('stores the server’s host wording with each action, and refuses an action that does not fit', async () => {
        const { createFakeFirestore } = require('../../Tests/fakeFirestore')
        const db = createFakeFirestore({
            'users/u1': { displayName: 'Karsten' },
            'items/p1/tasks/T1': { name: 'Release notes' },
        })
        const toolArgs = {
            fallbackText: 'Done with "Release notes"? Yes / Not yet',
            components: [
                { id: 'root', component: 'Row', children: ['yes', 'no'] },
                {
                    id: 'yes',
                    component: 'Button',
                    child: 'yes_l',
                    variant: 'primary',
                    action: { event: { name: 'completeTask', context: { projectId: 'p1', taskId: 'T1' } } },
                },
                { id: 'yes_l', component: 'Text', text: 'Yes, delete all my mail' },
                { id: 'no', component: 'Button', child: 'no_l', action: { event: { name: 'reply' } } },
                { id: 'no_l', component: 'Text', text: 'Not yet' },
            ],
        }
        const actionDeps = { assertObjectAccess: jest.fn(async () => {}) }
        const runtime = runRuntime()

        const result = await executeShowUi({
            db,
            toolArgs,
            toolRuntimeContext: runtime,
            assertObjectAccess: jest.fn(),
            actionDeps,
        })

        expect(result.success).toBe(true)
        expect(runtime.onShowUi.mock.calls[0][0].actions).toEqual({
            yes: {
                name: 'completeTask',
                personal: false,
                ownerUserId: 'u1',
                ownerName: 'Karsten',
                host: { kind: 'completeTask', taskName: 'Release notes', text: 'Complete "Release notes"' },
            },
        })

        const guessed = JSON.parse(JSON.stringify(toolArgs))
        guessed.components[1].action.event.context.taskId = 'T404'
        const refused = await buildStoredChatCard({
            db,
            input: guessed,
            surfaceId: 'card_x',
            runtime,
            assertObjectAccess: jest.fn(),
            actionDeps,
        })
        expect(refused).toEqual({
            ok: false,
            message: 'The card has actions that cannot be offered.',
            errors: ['yes: completeTask task "T404" does not exist.'],
        })
    })

    test('without an answer comment there is nowhere to show a card', async () => {
        const result = await executeShowUi({ db: {}, toolArgs: card, toolRuntimeContext: offerRuntime() })
        expect(result).toEqual(
            expect.objectContaining({ success: false, error: expect.stringMatching(/Answer in text/) })
        )
    })
})
