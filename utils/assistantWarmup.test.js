import {
    ASSISTANT_WARMUP_COOLDOWN_MS,
    registerAssistantWarmupRunner,
    resetAssistantWarmupForTests,
    warmAssistantChatBackend,
} from './assistantWarmup'

describe('warmAssistantChatBackend', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        resetAssistantWarmupForTests()
    })

    test('fires the registered warmup runner once within the cooldown window and skips duplicates', async () => {
        const runner = jest.fn().mockResolvedValue({ warmed: true })
        registerAssistantWarmupRunner(runner)

        const t0 = 1_000_000
        expect(warmAssistantChatBackend(t0)).toBe(true)
        expect(warmAssistantChatBackend(t0 + 10_000)).toBe(false)
        await Promise.resolve()

        expect(runner).toHaveBeenCalledTimes(1)

        expect(warmAssistantChatBackend(t0 + ASSISTANT_WARMUP_COOLDOWN_MS + 1)).toBe(true)
        await Promise.resolve()
        expect(runner).toHaveBeenCalledTimes(2)
    })

    test('skips warmup when no runner is registered', () => {
        expect(warmAssistantChatBackend(1_000_000)).toBe(false)
    })
})
