const {
    MAX_TOOL_CARDS,
    attachToolCard,
    createToolCardCollector,
    isToolCardEnabledForRun,
} = require('./chatUiToolCards')
const { resetChatUiRolloutCacheForTests } = require('./chatUiTool')
const { CHAT_UI_CATALOG_ID } = require('./chatUiCatalog')

const makeDb = (data = null) => ({
    doc: jest.fn(() => ({ get: jest.fn(async () => ({ exists: data !== null, data: () => data || undefined })) })),
})

const runRuntime = (extra = {}) => ({
    projectId: 'p1',
    requestUserId: 'u1',
    objectType: 'topics',
    objectId: 'c1',
    assistantId: 'anna',
    assistantCommentId: 'answer1',
    currentToolCallId: 'call_7',
    onToolCard: jest.fn(async () => true),
    ...extra,
})

const objectCard = {
    tool: 'create_artifact',
    fallbackText: 'Sales dashboard: https://my.alldone.app/projects/p1/artifacts/A1',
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

const surfaceOf = surfaceId => ({ surface: { createSurface: { surfaceId } } })

beforeEach(() => {
    resetChatUiRolloutCacheForTests()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
    console.warn.mockRestore()
})

describe('createToolCardCollector (the onToolCard hook storeChunks sets)', () => {
    test('writes the whole list in call order, and only toolCards, never ui', async () => {
        const writes = []
        const collect = createToolCardCollector(async update => writes.push(update))

        await expect(collect(surfaceOf('tool_a'))).resolves.toBe(true)
        await expect(collect(surfaceOf('tool_b'))).resolves.toBe(true)

        expect(writes).toEqual([
            { toolCards: [surfaceOf('tool_a')] },
            { toolCards: [surfaceOf('tool_a'), surfaceOf('tool_b')] },
        ])
    })

    test('a second card for the same call replaces the first in its place', async () => {
        const writes = []
        const collect = createToolCardCollector(async update => writes.push(update))
        await collect({ ...surfaceOf('tool_a'), n: 1 })
        await collect(surfaceOf('tool_b'))
        await collect({ ...surfaceOf('tool_a'), n: 2 })

        expect(writes[writes.length - 1].toolCards.map(card => card.n)).toEqual([2, undefined])
    })

    test(`keeps at most ${MAX_TOOL_CARDS} cards and refuses the next without writing`, async () => {
        const write = jest.fn(async () => {})
        const collect = createToolCardCollector(write)
        for (let index = 0; index < MAX_TOOL_CARDS; index += 1) {
            await expect(collect(surfaceOf(`tool_${index}`))).resolves.toBe(true)
        }
        await expect(collect(surfaceOf('tool_overflow'))).resolves.toBe(false)
        expect(write).toHaveBeenCalledTimes(MAX_TOOL_CARDS)
        // Replacing one of the eight still works.
        await expect(collect(surfaceOf('tool_3'))).resolves.toBe(true)
        expect(write.mock.calls[write.mock.calls.length - 1][0].toolCards).toHaveLength(MAX_TOOL_CARDS)
    })

    test('ignores a card without a surface', async () => {
        const write = jest.fn()
        await expect(createToolCardCollector(write)({})).resolves.toBe(false)
        expect(write).not.toHaveBeenCalled()
    })
})

describe('attachToolCard', () => {
    test('validates the card and hands it to the answer with its tool, call and assistant', async () => {
        const runtime = runRuntime()
        const result = await attachToolCard(runtime, objectCard, { db: makeDb() })

        expect(result).toEqual({ attached: true, surfaceId: 'tool_call_7' })
        const card = runtime.onToolCard.mock.calls[0][0]
        expect(card).toEqual({
            version: 1,
            catalogId: CHAT_UI_CATALOG_ID,
            fallbackText: objectCard.fallbackText,
            surface: {
                version: '1.0',
                createSurface: {
                    surfaceId: 'tool_call_7',
                    catalogId: CHAT_UI_CATALOG_ID,
                    components: objectCard.components,
                },
            },
            toolCallId: 'call_7',
            assistantId: 'anna',
            createdAt: expect.any(Number),
            source: { tool: 'create_artifact', toolCallId: 'call_7' },
        })
        expect(card).not.toHaveProperty('ui')
    })

    test('takes an explicit call id over the run’s current one', async () => {
        const runtime = runRuntime()
        await attachToolCard(runtime, { ...objectCard, toolCallId: 'call.other' }, { db: makeDb() })
        expect(runtime.onToolCard.mock.calls[0][0].source).toEqual({
            tool: 'create_artifact',
            toolCallId: 'call.other',
        })
        expect(runtime.onToolCard.mock.calls[0][0].surface.createSurface.surfaceId).toBe('tool_call_other')
    })

    test('without an answer comment, on WhatsApp, phone and email, and with the kill switch, nothing is attached', async () => {
        const cases = [
            runRuntime({ onToolCard: undefined }),
            runRuntime({ assistantCommentId: undefined }),
            runRuntime({ channel: 'whatsapp' }),
            runRuntime({ channel: 'phone_call' }),
            runRuntime({ channel: 'email' }),
            runRuntime({ whatsAppRunGuard: {} }),
            runRuntime({ objectId: undefined }),
        ]
        for (const runtime of cases) {
            await expect(attachToolCard(runtime, objectCard, { db: makeDb() })).resolves.toEqual({
                attached: false,
                reason: 'not_shown_here',
            })
            if (runtime.onToolCard) expect(runtime.onToolCard).not.toHaveBeenCalled()
        }

        resetChatUiRolloutCacheForTests()
        const off = makeDb({ enabled: false, userIds: ['someone-else'] })
        const runtime = runRuntime()
        await expect(attachToolCard(runtime, objectCard, { db: off })).resolves.toMatchObject({ attached: false })
        expect(runtime.onToolCard).not.toHaveBeenCalled()
        await expect(isToolCardEnabledForRun({ db: off, toolRuntimeContext: runRuntime() })).resolves.toBe(false)
    })

    test('refuses an invalid card with the validator’s errors, and a card without a tool', async () => {
        const runtime = runRuntime()
        const invalid = await attachToolCard(
            runtime,
            { ...objectCard, components: [{ ...objectCard.components[0], objectType: 'task' }] },
            { db: makeDb() }
        )
        expect(invalid).toEqual({
            attached: false,
            reason: 'invalid',
            errors: [expect.stringMatching(/only an artifact has versions/)],
        })
        await expect(attachToolCard(runtime, { ...objectCard, tool: '' }, { db: makeDb() })).resolves.toMatchObject({
            attached: false,
            reason: 'invalid',
        })
        expect(runtime.onToolCard).not.toHaveBeenCalled()
    })

    test('reports a full answer, and never throws when the write fails', async () => {
        await expect(
            attachToolCard(runRuntime({ onToolCard: jest.fn(async () => false) }), objectCard, { db: makeDb() })
        ).resolves.toEqual({ attached: false, reason: 'full' })
        await expect(
            attachToolCard(
                runRuntime({
                    onToolCard: jest.fn(async () => {
                        throw new Error('unavailable')
                    }),
                }),
                objectCard,
                { db: makeDb() }
            )
        ).resolves.toEqual({ attached: false, reason: 'error' })
        await expect(attachToolCard(undefined, objectCard, { db: makeDb() })).resolves.toMatchObject({
            attached: false,
        })
    })
})
