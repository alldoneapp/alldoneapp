const { debugLog, isDebugLogEnabled } = require('./debugLog')

describe('debugLog', () => {
    const saved = { flag: process.env.ALLDONE_DEBUG_LOGS, emulator: process.env.FUNCTIONS_EMULATOR }
    let logSpy

    beforeEach(() => {
        delete process.env.ALLDONE_DEBUG_LOGS
        delete process.env.FUNCTIONS_EMULATOR
        logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => {
        logSpy.mockRestore()
        if (saved.flag === undefined) delete process.env.ALLDONE_DEBUG_LOGS
        else process.env.ALLDONE_DEBUG_LOGS = saved.flag
        if (saved.emulator === undefined) delete process.env.FUNCTIONS_EMULATOR
        else process.env.FUNCTIONS_EMULATOR = saved.emulator
    })

    test('is off by default in a deployed function', () => {
        debugLog('recurringTasks', 'trace', { a: 1 })
        expect(isDebugLogEnabled('recurringTasks')).toBe(false)
        expect(logSpy).not.toHaveBeenCalled()
    })

    test('enables only the listed namespaces, case-insensitively', () => {
        process.env.ALLDONE_DEBUG_LOGS = ' markdownToYjs , Search '
        debugLog('markdownToYjs', 'line', 1)
        debugLog('search', 'indexed')
        debugLog('recurringTasks', 'not listed')
        expect(logSpy.mock.calls).toEqual([['line', 1], ['indexed']])
    })

    test('a wildcard enables every namespace', () => {
        for (const value of ['*', 'all', '1', 'true']) {
            process.env.ALLDONE_DEBUG_LOGS = value
            expect(isDebugLogEnabled('anything')).toBe(true)
        }
    })

    test('the emulator logs by default but honours an explicit off', () => {
        process.env.FUNCTIONS_EMULATOR = 'true'
        expect(isDebugLogEnabled('recurringTasks')).toBe(true)
        process.env.ALLDONE_DEBUG_LOGS = 'off'
        expect(isDebugLogEnabled('recurringTasks')).toBe(false)
    })

    test('reads the flag at call time, so a service env update needs no code change', () => {
        expect(isDebugLogEnabled('googleOAuth')).toBe(false)
        process.env.ALLDONE_DEBUG_LOGS = 'googleOAuth'
        expect(isDebugLogEnabled('googleOAuth')).toBe(true)
    })
})
