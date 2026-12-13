import {
    getVmSessionBadgeState,
    getVmSessionDocId,
    VM_BADGE_STATE_FAILED,
    VM_BADGE_STATE_IN_PROGRESS,
    VM_BADGE_STATE_PAUSED,
    VM_SESSION_STATUS_BUSY,
    VM_SESSION_STATUS_IDLE_RUNNING,
    VM_SESSION_STATUS_INTERRUPTED,
    VM_SESSION_STATUS_PAUSED,
    VM_SESSION_STATUS_RUNNING,
} from './vmSessionStatus'

jest.mock('../firestore', () => ({ getDb: jest.fn() }))

describe('VM session status', () => {
    test('maps a busy session to an in-progress badge', () => {
        expect(getVmSessionBadgeState({ status: VM_SESSION_STATUS_BUSY })).toBe(VM_BADGE_STATE_IN_PROGRESS)
    })

    test.each([VM_SESSION_STATUS_IDLE_RUNNING, VM_SESSION_STATUS_PAUSED])(
        'maps resumable status %s to a paused badge',
        status => expect(getVmSessionBadgeState({ status })).toBe(VM_BADGE_STATE_PAUSED)
    )

    test.each([{ status: 'paused' }, { status: 'paused', objectType: 'tasks', lastRunStatus: 'completed' }])(
        'maps persisted paused session shape to a paused badge',
        session => {
            expect(getVmSessionBadgeState(session)).toBe(VM_BADGE_STATE_PAUSED)
        }
    )

    test.each([
        { status: 'failed' },
        { status: VM_SESSION_STATUS_IDLE_RUNNING, lastRunStatus: 'failed' },
        { status: VM_SESSION_STATUS_PAUSED, lastRunStatus: 'failed' },
        { status: VM_SESSION_STATUS_PAUSED, lastRunStatus: VM_SESSION_STATUS_INTERRUPTED },
    ])('maps a failed session to a failed badge', session => {
        expect(getVmSessionBadgeState(session)).toBe(VM_BADGE_STATE_FAILED)
    })

    test.each(['stopped', 'completed', 'cancelled', VM_SESSION_STATUS_RUNNING, 'unexpected', null, undefined])(
        'hides terminal, unknown, or missing status %s',
        status => expect(getVmSessionBadgeState(status && { status })).toBeNull()
    )

    test('busy takes precedence over stale failure metadata', () => {
        expect(getVmSessionBadgeState({ status: VM_SESSION_STATUS_BUSY, lastRunStatus: 'failed' })).toBe(
            VM_BADGE_STATE_IN_PROGRESS
        )
    })

    test('uses the same project and object session key as the VM runner', () => {
        expect(getVmSessionDocId('project-1', 'task-1')).toBe('project-1__task-1')
    })
})

describe('watchVmSessionStatus shared listeners', () => {
    const { getDb } = require('../firestore')
    const { watchVmSessionStatus, getActiveVmSessionWatcherCount } = require('./vmSessionStatus')
    let listeners

    beforeEach(() => {
        listeners = []
        getDb.mockReturnValue({
            doc: path => ({
                onSnapshot: (next, error) => {
                    const listener = { path, next, error, unsubscribe: jest.fn() }
                    listeners.push(listener)
                    return listener.unsubscribe
                },
            }),
        })
    })

    const snapshot = data => ({ exists: !!data, data: () => data })

    test('two subscribers of one session share a single Firestore listener', () => {
        const filterLine = jest.fn()
        const rowChip = jest.fn()
        const stopFilterLine = watchVmSessionStatus('p1', 't1', filterLine)
        const stopRowChip = watchVmSessionStatus('p1', 't1', rowChip)

        expect(listeners).toHaveLength(1)
        expect(listeners[0].path).toBe('vmSessions/p1__t1')
        listeners[0].next(snapshot({ status: 'busy' }))
        expect(filterLine).toHaveBeenLastCalledWith({ status: 'busy' })
        expect(rowChip).toHaveBeenLastCalledWith({ status: 'busy' })

        stopRowChip()
        expect(listeners[0].unsubscribe).not.toHaveBeenCalled()
        stopFilterLine()
        expect(listeners[0].unsubscribe).toHaveBeenCalledTimes(1)
        expect(getActiveVmSessionWatcherCount()).toBe(0)
    })

    test('a late subscriber gets the last snapshot at once, including a missing session', () => {
        const stopFirst = watchVmSessionStatus('p1', 't2', jest.fn())
        listeners[0].next(snapshot(null))
        const late = jest.fn()
        const stopLate = watchVmSessionStatus('p1', 't2', late)
        expect(late).toHaveBeenCalledWith(null)
        expect(listeners).toHaveLength(1)
        stopFirst()
        stopLate()
    })

    test('unsubscribing twice does not drop another subscriber', () => {
        const stay = jest.fn()
        const stopLeaving = watchVmSessionStatus('p1', 't3', jest.fn())
        const stopStaying = watchVmSessionStatus('p1', 't3', stay)
        stopLeaving()
        stopLeaving()
        expect(listeners[0].unsubscribe).not.toHaveBeenCalled()
        listeners[0].next(snapshot({ status: 'paused' }))
        expect(stay).toHaveBeenLastCalledWith({ status: 'paused' })
        stopStaying()
        expect(listeners[0].unsubscribe).toHaveBeenCalledTimes(1)
    })

    test('a failed listener reports no session and is replaced for the next subscriber', () => {
        const first = jest.fn()
        const stopFirst = watchVmSessionStatus('p1', 't4', first)
        listeners[0].error(new Error('permission-denied'))
        expect(first).toHaveBeenLastCalledWith(null)
        expect(getActiveVmSessionWatcherCount()).toBe(0)

        const second = jest.fn()
        const stopSecond = watchVmSessionStatus('p1', 't4', second)
        expect(listeners).toHaveLength(2)
        listeners[1].next(snapshot({ status: 'busy' }))
        expect(second).toHaveBeenLastCalledWith({ status: 'busy' })
        expect(first).toHaveBeenCalledTimes(1)

        stopFirst()
        expect(listeners[1].unsubscribe).not.toHaveBeenCalled()
        stopSecond()
        expect(listeners[1].unsubscribe).toHaveBeenCalledTimes(1)
    })

    test('different sessions keep separate listeners', () => {
        const stops = [watchVmSessionStatus('p1', 'a', jest.fn()), watchVmSessionStatus('p2', 'a', jest.fn())]
        expect(listeners.map(listener => listener.path)).toEqual(['vmSessions/p1__a', 'vmSessions/p2__a'])
        stops.forEach(stop => stop())
        expect(getActiveVmSessionWatcherCount()).toBe(0)
    })
})
