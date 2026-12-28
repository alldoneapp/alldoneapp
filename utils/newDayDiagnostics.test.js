jest.mock('firebase/compat/app', () => ({
    __esModule: true,
    default: { auth: () => ({ currentUser: { uid: 'u1' } }) },
}))
jest.mock('./backends/Users/reportNewDayStatisticsError', () => ({ reportNewDayStatisticsError: jest.fn() }))
import {
    recordNewDayEvent,
    recordNewDayStatisticsError,
    flushNewDayDiagnostics,
    STATISTICS_ERROR_RECORD_INTERVAL_MS,
} from './newDayDiagnostics'
import { reportNewDayStatisticsError } from './backends/Users/reportNewDayStatisticsError'

beforeEach(() => {
    localStorage.clear()
    reportNewDayStatisticsError.mockReset().mockResolvedValue(false)
})
const settle = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
}

it('keeps the original reload time and reason for replay after navigation, without comment content', async () => {
    recordNewDayEvent('reload', { reason: 'daily-lifecycle', comment: 'private text', rating: 4 })
    await settle()
    const [, event] = reportNewDayStatisticsError.mock.calls[0]
    expect(event).toMatchObject({
        source: 'new-day-lifecycle',
        userId: 'u1',
        reason: 'daily-lifecycle',
        stage: 'reload',
        eventTime: expect.any(Number),
    })
    expect(JSON.stringify(event)).not.toContain('private text')
    reportNewDayStatisticsError.mockResolvedValue(true)
    await flushNewDayDiagnostics('u1')
    expect(reportNewDayStatisticsError.mock.calls[1][1]).toEqual(event)
    expect(localStorage.getItem('alldone.newDayDiagnostics.v1')).toBe('[]')
})

// AT-3384: an error while the iOS shell switches bundles can only be reported from here.
it('sends the message and stack of an error that happened during the update switch', async () => {
    recordNewDayEvent('shell-update-crash', { errorCode: 'TypeError', errorMessage: 'broken', errorStackTrace: 'at x' })
    await settle()
    expect(reportNewDayStatisticsError.mock.calls[0][0]).toMatchObject({
        code: 'TypeError',
        message: 'broken',
        stack: 'at x',
    })
})

it('does not send an old account journal from a newly signed-in account', async () => {
    recordNewDayEvent('confirmation-local', { userId: 'u1', acknowledgedDate: 100 })
    await settle()
    reportNewDayStatisticsError.mockClear()
    await flushNewDayDiagnostics('u2')
    expect(reportNewDayStatisticsError).not.toHaveBeenCalled()
})

it('contains reporter failures and retains the event', async () => {
    reportNewDayStatisticsError.mockRejectedValue(new Error('transport failed'))
    recordNewDayEvent('reload', { reason: 'firestore-fatal_assertion' })
    await settle()
    await expect(flushNewDayDiagnostics('u1')).resolves.toBeUndefined()
    expect(JSON.parse(localStorage.getItem('alldone.newDayDiagnostics.v1'))).toHaveLength(1)
})

describe('statistics failures (2026-12-14)', () => {
    const context = {
        userId: 'u1',
        projectId: 'p1',
        statisticsDate: '13122026',
        stage: 'statistics-read',
        attempt: 1,
        elapsedMs: 5200,
        connectionHealth: 'live',
        connectionState: 'online',
    }
    const failure = Object.assign(new Error('Failed to fetch'), {
        name: 'TypeError',
        cacheError: { code: 'unavailable', message: 'Not in the cache' },
    })
    const journal = () => JSON.parse(localStorage.getItem('alldone.newDayDiagnostics.v1') || '[]')
    const calls = () => reportNewDayStatisticsError.mock.calls.filter(([, entry]) => entry.projectId)

    it('keeps a failure that could not be sent and sends it later with its original time', async () => {
        const failedAt = Date.now()
        recordNewDayStatisticsError(failure, context)
        await settle()
        expect(journal()).toHaveLength(1)
        const [error, entry] = calls()[0]
        expect(error).toEqual({
            code: 'TypeError',
            message: 'Failed to fetch',
            stack: expect.stringContaining('Failed to fetch'),
            cacheError: { code: 'unavailable', message: 'Not in the cache' },
        })
        expect(entry).toMatchObject({ ...context, source: 'new-day-statistics', errorCode: 'TypeError' })
        expect(entry.eventTime).toBeGreaterThanOrEqual(failedAt)

        reportNewDayStatisticsError.mockResolvedValue(true)
        await flushNewDayDiagnostics('u1')
        expect(calls()[1][1]).toEqual(entry)
        expect(journal()).toEqual([])
    })

    it('records a repeating failure once per interval, even across a reload', async () => {
        recordNewDayStatisticsError(failure, context)
        recordNewDayStatisticsError(failure, { ...context, attempt: 2 })
        await settle()
        expect(journal()).toHaveLength(1)
        recordNewDayStatisticsError({ code: 'deadline-exceeded' }, context)
        recordNewDayStatisticsError(failure, { ...context, projectId: 'p2' })
        expect(journal()).toHaveLength(3)

        jest.useFakeTimers({ now: Date.now() + STATISTICS_ERROR_RECORD_INTERVAL_MS })
        try {
            recordNewDayStatisticsError(failure, context)
            expect(journal()).toHaveLength(4)
        } finally {
            jest.useRealTimers()
        }
    })

    it('records nothing without an account', () => {
        recordNewDayStatisticsError(failure, { ...context, userId: '' })
        expect(journal()).toEqual([])
        expect(reportNewDayStatisticsError).not.toHaveBeenCalled()
    })
})
