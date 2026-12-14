import { createNewDayProjectLoader, NEW_DAY_STATISTICS_RETRY_DELAYS_MS } from './newDayProjectLoader'

const deferred = () => {
    let resolve, reject
    const promise = new Promise((yes, no) => {
        resolve = yes
        reject = no
    })
    return { promise, resolve, reject }
}
let options, reads, maintenance, loader
const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
}
beforeEach(() => {
    jest.useFakeTimers()
    reads = []
    maintenance = deferred()
    options = {
        read: jest.fn((success, failure) => {
            reads.push({ success, failure })
        }),
        reconcile: jest.fn(() => maintenance.promise),
        isCurrent: jest.fn(() => true),
        onStatistics: jest.fn(),
        onReadStart: jest.fn(),
        onReadError: jest.fn(),
        onDayRateState: jest.fn(),
        onMaintenanceError: jest.fn(),
        timeoutMs: 15000,
    }
    loader = createNewDayProjectLoader(options)
})
afterEach(() => {
    loader.dispose()
    jest.useRealTimers()
})

it('loads saved figures before maintenance settles and preserves them through its timeout and retries', async () => {
    loader.load()
    expect(reads).toHaveLength(1)
    reads[0].success({ doneTasks: 24, doneTime: 480 })
    await flush()
    expect(options.onStatistics).toHaveBeenCalledWith({ doneTasks: 24, doneTime: 480 })
    await jest.advanceTimersByTimeAsync(15000)
    expect(options.onReadError).not.toHaveBeenCalled()
    expect(options.onDayRateState).toHaveBeenLastCalledWith('delayed')
    expect(options.onMaintenanceError).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'deadline-exceeded' }),
        expect.objectContaining({ stage: 'day-rate-reconciliation' })
    )
    loader.load()
    loader.load()
    await flush()
    expect(options.reconcile).toHaveBeenCalledTimes(1)
    expect(reads).toHaveLength(1)
})

it('refreshes after even a late reconciliation and ignores a stale initial read', async () => {
    loader.load()
    await flush()
    await jest.advanceTimersByTimeAsync(15000)
    maintenance.resolve([])
    await flush()
    expect(reads).toHaveLength(2)
    reads[1].success({ doneTime: 480 })
    reads[0].success({ doneTime: 20 })
    expect(options.onStatistics.mock.calls).toEqual([[{ doneTime: 480 }]])
    expect(options.onDayRateState).toHaveBeenLastCalledWith('complete')
})

it('keeps saved figures if refresh fails, and retries the read without repeating completed maintenance', async () => {
    loader.load()
    reads[0].success({ doneTime: 20 })
    maintenance.resolve([])
    await flush()
    reads[1].failure({ code: 'UNAVAILABLE' })
    expect(options.onReadError).not.toHaveBeenCalled()
    expect(options.onMaintenanceError).toHaveBeenCalledWith(
        { code: 'UNAVAILABLE' },
        expect.objectContaining({ stage: 'statistics-refresh' })
    )
    loader.load()
    expect(reads).toHaveLength(3)
    reads[2].success({ doneTime: 480 })
    expect(options.reconcile).toHaveBeenCalledTimes(1)
    expect(options.onDayRateState).toHaveBeenLastCalledWith('complete')
})

it('retries failed maintenance once and continues displaying the saved summary', async () => {
    loader.load()
    reads[0].success({ doneTasks: 24 })
    maintenance.reject(new Error('Write failed'))
    await flush()
    expect(options.onDayRateState).toHaveBeenLastCalledWith('failed')
    const retry = deferred()
    options.reconcile.mockReturnValue(retry.promise)
    loader.load()
    loader.load()
    await flush()
    expect(options.reconcile).toHaveBeenCalledTimes(2)
    retry.resolve([])
    await flush()
    reads[1].success({ doneTasks: 24, doneTime: 480 })
    expect(options.onStatistics).toHaveBeenLastCalledWith({ doneTasks: 24, doneTime: 480 })
})

it('disposes maintenance and ignores late reads or writes when the popup closes', async () => {
    loader.load()
    await flush()
    const signal = options.reconcile.mock.calls[0][0]
    loader.dispose()
    expect(signal.aborted).toBe(true)
    maintenance.resolve([])
    reads[0].success({ doneTime: 480 })
    await flush()
    expect(options.onStatistics).not.toHaveBeenCalled()
    expect(reads).toHaveLength(1)
    expect(jest.getTimerCount()).toBe(0)
})

it('ignores callbacks for a different account or date even before disposal', async () => {
    loader.load()
    await flush()
    options.isCurrent.mockReturnValue(false)
    reads[0].failure(new Error('Old failure'))
    maintenance.resolve([])
    await flush()
    expect(options.onReadError).not.toHaveBeenCalled()
    expect(reads).toHaveLength(1)
})

it('does not invoke maintenance if disposed before it starts', async () => {
    loader.load()
    loader.dispose()
    await flush()
    expect(options.reconcile).not.toHaveBeenCalled()
})

describe('automatic retries of a failed read (2026-12-14)', () => {
    const delays = [5000, 15000, 30000]
    let online
    beforeEach(() => {
        loader.dispose()
        online = true
        options = { ...options, reconcile: null, retryDelaysMs: delays, canRetry: () => online }
        loader = createNewDayProjectLoader(options)
    })
    const failRead = index => reads[index].failure({ code: 'unavailable' })

    it('uses a series of about ten minutes in the popup', () => {
        expect(NEW_DAY_STATISTICS_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0)).toBe(530000)
    })

    it('reads a failed project again on its own, quietly, until it answers', async () => {
        loader.load()
        failRead(0)
        expect(options.onReadError).toHaveBeenCalledTimes(1)
        expect(options.onReadStart).toHaveBeenCalledTimes(1)
        await jest.advanceTimersByTimeAsync(4999)
        expect(reads).toHaveLength(1)
        await jest.advanceTimersByTimeAsync(1)
        expect(reads).toHaveLength(2)
        // Quiet: the project stays on the failed list while the attempt runs.
        expect(options.onReadStart).toHaveBeenCalledTimes(1)
        failRead(1)
        await jest.advanceTimersByTimeAsync(15000)
        expect(reads).toHaveLength(3)
        reads[2].success({ doneTasks: 3 })
        expect(options.onStatistics).toHaveBeenCalledWith({ doneTasks: 3 })
        await jest.advanceTimersByTimeAsync(60000)
        expect(reads).toHaveLength(3)
    })

    it('reports a read that never answers and retries it as well', async () => {
        loader.load()
        await jest.advanceTimersByTimeAsync(15000)
        expect(options.onReadError).toHaveBeenCalledWith(
            expect.objectContaining({ code: 'deadline-exceeded' }),
            expect.objectContaining({ attempt: 1 })
        )
        await jest.advanceTimersByTimeAsync(5000)
        expect(reads).toHaveLength(2)
    })

    it('stops when the series is spent', async () => {
        loader.load()
        failRead(0)
        for (let i = 0; i < delays.length; i++) {
            await jest.advanceTimersByTimeAsync(delays[i])
            failRead(i + 1)
        }
        await jest.advanceTimersByTimeAsync(600000)
        expect(reads).toHaveLength(delays.length + 1)
    })

    it('waits without spending attempts while the device is offline', async () => {
        loader.load()
        failRead(0)
        online = false
        await jest.advanceTimersByTimeAsync(5000 * 4)
        expect(reads).toHaveLength(1)
        online = true
        await jest.advanceTimersByTimeAsync(5000)
        expect(reads).toHaveLength(2)
        failRead(1)
        await jest.advanceTimersByTimeAsync(15000)
        expect(reads).toHaveLength(3)
    })

    it('tries again at once when the page returns, but not while a read runs or right after one', async () => {
        loader.load()
        loader.retry()
        expect(reads).toHaveLength(1)
        failRead(0)
        loader.retry()
        expect(reads).toHaveLength(1)
        await jest.advanceTimersByTimeAsync(2000)
        loader.retry()
        expect(reads).toHaveLength(1)
        await jest.advanceTimersByTimeAsync(2999)
        expect(reads).toHaveLength(1)
        // The return replaced the pending timed attempt instead of adding a second read.
        jest.setSystemTime(Date.now() + 1)
        loader.retry()
        expect(reads).toHaveLength(2)
        expect(options.onReadStart).toHaveBeenCalledTimes(1)
        reads[1].success({ doneTasks: 1 })
        await jest.advanceTimersByTimeAsync(10000)
        loader.retry()
        expect(reads).toHaveLength(2)
    })

    it('starts a fresh series after an explicit load and cancels pending attempts on dispose', async () => {
        loader.load()
        failRead(0)
        await jest.advanceTimersByTimeAsync(5000)
        failRead(1)
        loader.load()
        expect(options.onReadStart).toHaveBeenCalledTimes(2)
        failRead(2)
        await jest.advanceTimersByTimeAsync(5000)
        expect(reads).toHaveLength(4)
        failRead(3)
        loader.dispose()
        await jest.advanceTimersByTimeAsync(600000)
        expect(reads).toHaveLength(4)
    })

    it('keeps retries server-verified after day-rate corrections', async () => {
        loader.dispose()
        maintenance = deferred()
        options = { ...options, reconcile: jest.fn(() => maintenance.promise) }
        loader = createNewDayProjectLoader(options)
        loader.load()
        failRead(0)
        maintenance.resolve()
        await flush()
        expect(options.read).toHaveBeenLastCalledWith(expect.any(Function), expect.any(Function), { refresh: true })
        failRead(1)
        await jest.advanceTimersByTimeAsync(5000)
        expect(reads).toHaveLength(3)
        expect(options.read).toHaveBeenLastCalledWith(expect.any(Function), expect.any(Function), { refresh: true })
    })
})
