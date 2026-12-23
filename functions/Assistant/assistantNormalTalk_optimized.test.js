'use strict'

const mockTiktokenCtor = jest.fn(() => ({
    encode: jest.fn(text => Array.from(String(text || ''))),
}))

jest.mock('@dqbd/tiktoken/lite', () => ({
    Tiktoken: mockTiktokenCtor,
}))

jest.mock('@dqbd/tiktoken/encoders/cl100k_base.json', () => ({
    bpe_ranks: {},
    special_tokens: {},
    pat_str: '',
}))

const mockGetUserData = jest.fn()
jest.mock('../Users/usersFirestore', () => ({
    getUserData: (...args) => mockGetUserData(...args),
}))

const mockReadThreadAssistantModelOverride = jest.fn()
jest.mock('./threadAssistantModelStore', () => ({
    readThreadAssistantModelOverride: (...args) => mockReadThreadAssistantModelOverride(...args),
}))

const mockRunAutomaticThreadCompaction = jest.fn()
jest.mock('./automaticThreadCompaction', () => ({
    runAutomaticThreadCompaction: (...args) => mockRunAutomaticThreadCompaction(...args),
}))

const mockThrowIfAssistantRunCancelled = jest.fn()
jest.mock('./assistantRunIdempotency', () => ({
    throwIfAssistantRunCancelled: (...args) => mockThrowIfAssistantRunCancelled(...args),
    isAssistantRunCancelledError: error => error?.code === 'assistant_run_cancelled',
}))

const mockCreateInitialStatusMessage = jest.fn()
jest.mock('./assistantStatusHelper', () => ({
    createInitialStatusMessage: (...args) => mockCreateInitialStatusMessage(...args),
}))

const mockLoadAnnaContext = jest.fn()
jest.mock('./annaWorkspace', () => ({
    isAnnaChatId: (chatId, userId) =>
        typeof chatId === 'string' && chatId.startsWith('AnnaChat') && chatId.endsWith(userId),
    loadAnnaContext: (...args) => mockLoadAnnaContext(...args),
    annaInstructions: jest.fn(() => 'ANNA_INSTRUCTIONS'),
}))

const mockLoadChatDelegatedTasksContext = jest.fn()
jest.mock('./delegatedTasksContext', () => ({
    loadChatDelegatedTasksContext: (...args) => mockLoadChatDelegatedTasksContext(...args),
}))

const mockGetAssistantForChat = jest.fn()
const mockGetOptimizedContextMessages = jest.fn()
const mockInteractWithChatStream = jest.fn()
const mockStoreBotAnswerStream = jest.fn()
const mockReduceGoldWhenChatWithAI = jest.fn()
const mockGetDynamicToolSchemasWithCache = jest.fn()

jest.mock('./assistantHelper', () => ({
    getOptimizedContextMessages: (...args) => mockGetOptimizedContextMessages(...args),
    interactWithChatStream: (...args) => mockInteractWithChatStream(...args),
    storeBotAnswerStream: (...args) => mockStoreBotAnswerStream(...args),
    getAssistantForChat: (...args) => mockGetAssistantForChat(...args),
    reduceGoldWhenChatWithAI: (...args) => mockReduceGoldWhenChatWithAI(...args),
    getMaxTokensForModel: () => 1050000,
    COMPLETION_MAX_TOKENS: 4096,
    ENCODE_MESSAGE_GAP: 4,
    THREAD_CONTEXT_MESSAGE_LIMIT: 20,
    getMessageTextForTokenCounting: content => (typeof content === 'string' ? content : ''),
    filterAllowedToolsForRuntimeContext: tools => tools || [],
    getDynamicToolSchemasWithCache: (...args) => mockGetDynamicToolSchemasWithCache(...args),
}))

let mockCommentsDocs = []
const mockDocGet = jest.fn()
jest.mock('firebase-admin', () => ({
    firestore: () => ({
        doc: path => ({ path, get: () => mockDocGet(path) }),
        collection: () => ({
            orderBy: () => ({
                limit: () => ({
                    get: async () => ({ docs: mockCommentsDocs }),
                }),
            }),
        }),
    }),
}))

const { askToOpenAIBot, getEncoder } = require('./assistantNormalTalk_optimized')

describe('assistantNormalTalk_optimized Phase 1 latency optimizations', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockCommentsDocs = [{ id: 'm1', data: () => ({ commentText: 'Hallo', created: 1 }) }]
        mockThrowIfAssistantRunCancelled.mockResolvedValue(undefined)
        mockLoadAnnaContext.mockResolvedValue(null)
        mockLoadChatDelegatedTasksContext.mockResolvedValue('')
        mockGetDynamicToolSchemasWithCache.mockResolvedValue({
            delegationToolSchemas: [],
            externalToolSchemas: [],
            mcpToolSchemas: [],
            mcpApps: [],
        })
        mockGetAssistantForChat.mockResolvedValue({
            uid: 'asst-1',
            displayName: 'Anna',
            model: 'MODEL_GPT6_LUNA',
            temperature: 'TEMPERATURE_NORMAL',
            instructions: 'Help.',
            allowedTools: ['create_task', 'external_tools'],
        })
        mockGetOptimizedContextMessages.mockResolvedValue([
            ['system', 'Base'],
            ['user', 'Hallo'],
        ])
        mockInteractWithChatStream.mockResolvedValue({})
        mockStoreBotAnswerStream.mockResolvedValue('Hi!')
        mockReduceGoldWhenChatWithAI.mockResolvedValue(undefined)
        mockRunAutomaticThreadCompaction.mockResolvedValue({ compacted: false, hard: false, reason: 'below_threshold' })
    })

    test('does not initialize Tiktoken at module require time', () => {
        expect(mockTiktokenCtor).not.toHaveBeenCalled()
    })

    test('reuses preloaded docs, skips hard compaction on short threads, and prefetches dynamic tool schemas', async () => {
        await askToOpenAIBot(
            'user-1',
            'm1',
            'proj-1',
            'topics',
            'chat-1',
            ['user-1'],
            [0],
            'de-DE',
            'asst-1',
            ['user-1'],
            Date.now(),
            'lock-1',
            {
                preloadedUser: { gold: 500, timezone: 60 },
                preloadedProject: { name: 'Privat', userIds: ['user-1'] },
                preloadedChat: { title: 'New Chat', isPublicFor: [0], assistantModelOverride: 'MODEL_GPT6_SOL' },
                preloadedObjectData: { title: 'New Chat', isPublicFor: [0], assistantModelOverride: 'MODEL_GPT6_SOL' },
                skipInitialCancellationCheck: true,
            }
        )

        expect(mockGetUserData).not.toHaveBeenCalled()
        expect(mockReadThreadAssistantModelOverride).not.toHaveBeenCalled()
        expect(mockDocGet).not.toHaveBeenCalled()
        expect(mockGetDynamicToolSchemasWithCache).toHaveBeenCalledTimes(1)
        // Hard compaction before LLM is skipped because thread has only 1 comment (< 19);
        // only post-response compaction (hardOnly: false) runs.
        expect(mockRunAutomaticThreadCompaction).toHaveBeenCalledTimes(1)
        expect(mockRunAutomaticThreadCompaction).toHaveBeenCalledWith(expect.objectContaining({ hardOnly: false }))
        // interactWithChatStream received the thread model pin read from preloadedObjectData and preloadedAssistant.
        expect(mockInteractWithChatStream).toHaveBeenCalledWith(
            expect.any(Array),
            'MODEL_GPT6_SOL',
            'TEMPERATURE_NORMAL',
            ['create_task', 'external_tools'],
            expect.objectContaining({ preloadedAssistant: expect.objectContaining({ uid: 'asst-1' }) })
        )
        // Tiktoken was initialized lazily only once (during Step 6 gold settlement).
        expect(mockTiktokenCtor).toHaveBeenCalledTimes(1)
        expect(getEncoder()).toBeDefined()
    })

    test('still enforces the hard compaction gate when 19 or more comments exist', async () => {
        mockCommentsDocs = Array.from({ length: 19 }, (_, idx) => ({
            id: `m${idx}`,
            data: () => ({ commentText: `msg ${idx}`, created: idx + 1 }),
        }))
        mockRunAutomaticThreadCompaction.mockResolvedValueOnce({
            compacted: false,
            hard: true,
            reason: 'stale',
        })

        await expect(
            askToOpenAIBot(
                'user-1',
                'm18',
                'proj-1',
                'topics',
                'chat-1',
                ['user-1'],
                [0],
                'de-DE',
                'asst-1',
                ['user-1'],
                Date.now(),
                'lock-1',
                {
                    preloadedUser: { gold: 500, timezone: 60 },
                    preloadedProject: { name: 'Privat', userIds: ['user-1'] },
                    preloadedChat: { title: 'Long Chat', isPublicFor: [0] },
                    skipInitialCancellationCheck: true,
                }
            )
        ).rejects.toThrow('Hard thread compaction did not complete: stale')

        expect(mockRunAutomaticThreadCompaction).toHaveBeenCalledWith(expect.objectContaining({ hardOnly: true }))
        expect(mockInteractWithChatStream).not.toHaveBeenCalled()
    })

    describe('a run that fails before its answer comment exists', () => {
        const run = (options = {}) =>
            askToOpenAIBot(
                'user-1',
                'm1',
                'proj-1',
                'tasks',
                'task-1',
                ['user-1', 'user-2'],
                [0],
                'en-US',
                'asst-1',
                ['user-1'],
                Date.now(),
                'lock-1',
                {
                    preloadedUser: { gold: 500 },
                    preloadedObjectData: {},
                    skipInitialCancellationCheck: true,
                    ...options,
                }
            )
        const tooLarge = () =>
            Object.assign(new Error('blocked before dispatch'), { code: 'OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT' })

        beforeEach(() => {
            mockCreateInitialStatusMessage.mockResolvedValue('notice-1')
            mockDocGet.mockResolvedValue({ exists: true, data: () => ({ language: 'de' }) })
        })

        test('says in the thread, in the user language, that the request was too large', async () => {
            mockInteractWithChatStream.mockRejectedValue(tooLarge())
            await expect(run()).rejects.toMatchObject({ code: 'OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT' })
            expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
            expect(mockCreateInitialStatusMessage).toHaveBeenCalledWith(
                'proj-1',
                'tasks',
                'task-1',
                'asst-1',
                expect.stringContaining('Die Anfrage war zu groß'),
                ['user-1'],
                [0],
                ['user-1']
            )
        })

        test('never shows the raw error of any other failure', async () => {
            mockInteractWithChatStream.mockRejectedValue(new Error('secret provider detail'))
            await expect(run()).rejects.toThrow('secret provider detail')
            const text = mockCreateInitialStatusMessage.mock.calls[0][4]
            expect(text).toContain('technischen Fehlers')
            expect(text).not.toContain('secret provider detail')
        })

        test('stays silent for a cancelled run, an automatic reply and a comment that settles itself', async () => {
            mockInteractWithChatStream.mockRejectedValueOnce(
                Object.assign(new Error('cancelled'), { code: 'assistant_run_cancelled' })
            )
            await expect(run()).rejects.toThrow('cancelled')
            mockInteractWithChatStream.mockRejectedValueOnce(tooLarge())
            await expect(run({ automaticCommentReply: true })).rejects.toThrow()
            mockStoreBotAnswerStream.mockRejectedValueOnce(new Error('stream broke'))
            await expect(run()).rejects.toThrow('stream broke')
            expect(mockCreateInitialStatusMessage).not.toHaveBeenCalled()
        })

        test('keeps the original error when the notice cannot be written', async () => {
            mockInteractWithChatStream.mockRejectedValue(tooLarge())
            mockCreateInitialStatusMessage.mockRejectedValue(new Error('firestore down'))
            await expect(run()).rejects.toMatchObject({ code: 'OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT' })
        })
    })
})
