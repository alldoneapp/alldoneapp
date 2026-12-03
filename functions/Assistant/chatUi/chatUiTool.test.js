const {
    CHAT_UI_TOOL_NAME,
    ROLLOUT_DOC_PATH,
    executeShowUi,
    getChatUiToolNamesForRun,
    isChatUiEnabledForRun,
    isChatUiOfferedForRun,
    resetChatUiRolloutCacheForTests,
} = require('./chatUiTool')
const { CHAT_UI_CATALOG_ID } = require('./chatUiCatalog')

const makeDb = (data = { userIds: ['u1'] }) => {
    const get = jest.fn(async () => ({ data: () => data }))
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
    test('people on the rollout list, in a chat run, before the answer comment exists', async () => {
        const { db, doc } = makeDb()
        await expect(getChatUiToolNamesForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toEqual([
            CHAT_UI_TOOL_NAME,
        ])
        expect(doc).toHaveBeenCalledWith(ROLLOUT_DOC_PATH)
    })

    test('nobody else, and no run without its chat or person', async () => {
        const { db } = makeDb()
        await expect(
            getChatUiToolNamesForRun({ db, toolRuntimeContext: { ...offerRuntime(), requestUserId: 'u2' } })
        ).resolves.toEqual([])
        for (const missing of ['projectId', 'requestUserId', 'objectType', 'objectId']) {
            await expect(
                isChatUiOfferedForRun({ db, toolRuntimeContext: { ...offerRuntime(), [missing]: undefined } })
            ).resolves.toBe(false)
        }
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: null })).resolves.toBe(false)
    })

    test('not on WhatsApp, phone or email, whose reader sees only text', async () => {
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

    test('reads the list once a minute, shares one read between parallel runs, and retries after a failure', async () => {
        const { db, get } = makeDb()
        await Promise.all([
            isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() }),
            isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() }),
        ])
        await isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })
        expect(get).toHaveBeenCalledTimes(1)

        resetChatUiRolloutCacheForTests()
        get.mockRejectedValueOnce(new Error('unavailable'))
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(false)
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(true)
    })

    test('a malformed list lets nobody in', async () => {
        const { db } = makeDb({ userIds: 'u1' })
        await expect(isChatUiOfferedForRun({ db, toolRuntimeContext: offerRuntime() })).resolves.toBe(false)
    })
})

describe('executeShowUi', () => {
    test('stores the validated card on the answer, with the call that made it', async () => {
        const runtime = { ...runRuntime(), assistantId: 'anna', currentToolCallId: 'call-42.x' }
        const assertObjectAccess = jest.fn(async () => {})

        const result = await executeShowUi({ db: {}, toolArgs: card, toolRuntimeContext: runtime, assertObjectAccess })

        expect(result).toEqual(expect.objectContaining({ success: true, shown: true, catalogId: CHAT_UI_CATALOG_ID }))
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

    test('without an answer comment there is nowhere to show a card', async () => {
        const result = await executeShowUi({ db: {}, toolArgs: card, toolRuntimeContext: offerRuntime() })
        expect(result).toEqual(
            expect.objectContaining({ success: false, error: expect.stringMatching(/Answer in text/) })
        )
    })
})
