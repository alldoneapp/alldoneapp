import {
    RAMBLER_WARMUP_COOLDOWN_MS,
    RAMBLER_WARMUP_MIN_GAP_MS,
    registerRamblerWarmupRunner,
    resetRamblerWarmupForTests,
    warmRambleBackend,
} from './ramblerWarmup'

describe('ramblerWarmup', () => {
    beforeEach(() => {
        resetRamblerWarmupForTests()
    })

    test('fires once per project within the cooldown window and re-warms after expiry', async () => {
        const runner = jest.fn(async () => ({ warmed: true }))
        registerRamblerWarmupRunner(runner)

        const t0 = 1_000_000
        expect(warmRambleBackend('project-1', t0)).toBe(true)
        expect(warmRambleBackend('project-1', t0 + 10_000)).toBe(false)
        expect(warmRambleBackend('project-1', t0 + RAMBLER_WARMUP_COOLDOWN_MS - 1)).toBe(false)
        expect(warmRambleBackend('project-1', t0 + RAMBLER_WARMUP_COOLDOWN_MS)).toBe(true)

        await Promise.resolve()
        expect(runner).toHaveBeenCalledTimes(2)
        expect(runner).toHaveBeenCalledWith('project-1')
    })

    test('allows warming a different project once the short global gap passes', async () => {
        const runner = jest.fn(async () => ({ warmed: true }))
        registerRamblerWarmupRunner(runner)

        const t0 = 2_000_000
        expect(warmRambleBackend('project-1', t0)).toBe(true)
        // Too soon globally.
        expect(warmRambleBackend('project-2', t0 + RAMBLER_WARMUP_MIN_GAP_MS - 1)).toBe(false)
        // Past the short global gap, another project can prime its own context immediately.
        expect(warmRambleBackend('project-2', t0 + RAMBLER_WARMUP_MIN_GAP_MS)).toBe(true)

        await Promise.resolve()
        expect(runner).toHaveBeenNthCalledWith(1, 'project-1')
        expect(runner).toHaveBeenNthCalledWith(2, 'project-2')
    })

    test('skips when no runner is registered or browser is offline', () => {
        expect(warmRambleBackend('project-1', 1_000_000)).toBe(false)

        const runner = jest.fn(async () => {})
        registerRamblerWarmupRunner(runner)

        const originalOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine')
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
        try {
            expect(warmRambleBackend('project-1', 1_000_000)).toBe(false)
            expect(runner).not.toHaveBeenCalled()
        } finally {
            if (originalOnLine) Object.defineProperty(navigator, 'onLine', originalOnLine)
            else delete navigator.onLine
        }
    })
})
