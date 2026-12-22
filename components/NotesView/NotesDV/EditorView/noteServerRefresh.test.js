import { createNoteServerRefresh } from './noteServerRefresh'

const flush = () => jest.advanceTimersByTimeAsync(0)
let warn
beforeEach(() => {
    jest.useFakeTimers()
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
    warn.mockRestore()
    jest.useRealTimers()
})

it('downloads once more for requests that arrive while a download is running', async () => {
    const pending = []
    const load = jest.fn(() => new Promise(resolve => pending.push(resolve)))
    const apply = jest.fn()
    const refresh = createNoteServerRefresh({ load, apply })
    refresh.request()
    refresh.request()
    refresh.request()
    expect(load).toHaveBeenCalledTimes(1)
    pending[0]([1])
    await flush()
    expect(load).toHaveBeenCalledTimes(2)
    pending[1]([2])
    await flush()
    expect(load).toHaveBeenCalledTimes(2)
    expect(apply.mock.calls.map(([bytes]) => Array.from(bytes))).toEqual([[1], [2]])
})

it('retries a failed download with growing pauses until it succeeds', async () => {
    const load = jest.fn().mockRejectedValue(new Error('network'))
    const apply = jest.fn()
    const refresh = createNoteServerRefresh({ load, apply, retryDelayMs: 1000, maxRetryDelayMs: 2000 })
    refresh.request()
    await flush()
    await jest.advanceTimersByTimeAsync(1000)
    expect(load).toHaveBeenCalledTimes(2)
    await jest.advanceTimersByTimeAsync(1000)
    expect(load).toHaveBeenCalledTimes(2)
    load.mockResolvedValue([1])
    await jest.advanceTimersByTimeAsync(1000)
    expect(load).toHaveBeenCalledTimes(3)
    expect(apply).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(60000)
    expect(load).toHaveBeenCalledTimes(3)
})

it('waits for resume while offline, and resume alone never downloads', async () => {
    let offline = true
    const load = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([1])
    const apply = jest.fn()
    const refresh = createNoteServerRefresh({ load, apply, isOffline: () => offline })
    refresh.resume()
    expect(load).not.toHaveBeenCalled()
    refresh.request()
    await jest.advanceTimersByTimeAsync(120000)
    expect(load).toHaveBeenCalledTimes(1)
    offline = false
    refresh.resume()
    await flush()
    expect(apply).toHaveBeenCalledTimes(1)
})

it('applies and retries nothing after dispose', async () => {
    let resolve
    const apply = jest.fn()
    const load = jest.fn(() => new Promise(done => (resolve = done)))
    const refresh = createNoteServerRefresh({ load, apply })
    refresh.request()
    refresh.dispose()
    resolve([1])
    await flush()
    expect(apply).not.toHaveBeenCalled()

    const failing = jest.fn().mockRejectedValue(new Error('network'))
    const second = createNoteServerRefresh({ load: failing, apply })
    second.request()
    await flush()
    second.dispose()
    await jest.advanceTimersByTimeAsync(120000)
    expect(failing).toHaveBeenCalledTimes(1)
})
