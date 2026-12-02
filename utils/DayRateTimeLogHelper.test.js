jest.mock('./backends/firestore', () => ({
    runHttpsCallableFunction: jest.fn(() => Promise.resolve({ status: 'complete', days: 0 })),
}))

import moment from 'moment'
import { runHttpsCallableFunction } from './backends/firestore'
import {
    catchUpDayRateDays,
    DAY_RATE_TIME_LOG_TYPE,
    isDayRateTimeLogTask,
    markDayRateDayWorked,
    normalizeDayRateTimeLogConfig,
    resetDayRateDays,
} from './DayRateTimeLogHelper'

// The day-rate rules and their writes live on the server (functions/shared/dayRateTimeLogCalculation.js,
// functions/Tasks/dayRate*.js). The app only names the project and, for a worked day, the date.
describe('DayRateTimeLogHelper', () => {
    beforeEach(() => runHttpsCallableFunction.mockClear())

    it('asks the server to catch up the ended days of a project', async () => {
        await expect(catchUpDayRateDays('project-1')).resolves.toEqual({ status: 'complete', days: 0 })
        expect(runHttpsCallableFunction).toHaveBeenCalledWith(
            'reconcileDayRateDaysSecondGen',
            { projectId: 'project-1', action: 'catchUp' },
            { timeout: 9 * 60 * 1000 }
        )
    })

    it('asks for a reset from the project start', async () => {
        await resetDayRateDays('project-1')
        expect(runHttpsCallableFunction).toHaveBeenCalledWith(
            'reconcileDayRateDaysSecondGen',
            { projectId: 'project-1', action: 'reset' },
            { timeout: 9 * 60 * 1000 }
        )
    })

    it('sends a worked day as the local calendar date the user picked, without a user id', async () => {
        await markDayRateDayWorked('project-1', moment('2026-12-01 23:30', 'YYYY-MM-DD HH:mm').valueOf())
        expect(runHttpsCallableFunction).toHaveBeenCalledWith(
            'reconcileDayRateDaysSecondGen',
            { projectId: 'project-1', action: 'markWorked', day: '2026-12-01' },
            undefined
        )
    })

    it('passes a server failure through to the caller', async () => {
        runHttpsCallableFunction.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'offline' }))
        await expect(catchUpDayRateDays('project-1')).rejects.toMatchObject({ code: 'offline' })
    })

    it('recognizes generated tasks and reads the shared configuration', () => {
        expect(isDayRateTimeLogTask({ genericData: { type: DAY_RATE_TIME_LOG_TYPE } })).toBe(true)
        expect(isDayRateTimeLogTask({ genericData: {} })).toBe(false)
        expect(normalizeDayRateTimeLogConfig({ enabled: true })).toEqual({
            enabled: true,
            targetMinutes: 480,
            triggerTasks: 5,
        })
    })
})
