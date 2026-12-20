/**
 * AT-3326 — the "A new day has begun" popup opens only after the server confirmed the day.
 *
 * On a cold start the account's `statisticsModalDate` first comes from this device's caches. After
 * the day was started on another computer those caches still say "yesterday", and the popup used
 * to flash up until the independent server read corrected it. Now the popup waits for a server
 * answer for this account and this local day that says the day has not been started. A cached
 * value, a read still running, an offline device and a failed read keep it closed, with nothing in
 * its place; a reconnect checks again.
 *
 * The real `NewDayPopupHost` (App, Assistant and Both modes, AT-3083) and the real
 * `EndDayStatisticsModal` run against the real redux store; only the network edges are mocked.
 */
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import moment from 'moment'
import { Provider } from 'react-redux'

jest.mock('lottie-react', () => () => null)
jest.mock('../../utils/backends/Users/newDayAcknowledgement', () => ({
    readNewDayAcknowledgement: jest.fn(),
}))
jest.mock('../../utils/backends/Users/reportNewDayStatisticsError', () => ({
    reportNewDayStatisticsError: jest.fn(() => Promise.resolve(true)),
}))
jest.mock('../../utils/appResume', () => ({ subscribePageVisible: jest.fn(() => () => {}) }))
jest.mock('../../utils/BackendBridge', () => ({
    getUserStatistics: jest.fn(),
    setProjectHappiness: jest.fn(() => Promise.resolve()),
    watchProjectHappinessByRange: jest.fn(),
    unwatch: jest.fn(),
}))
jest.mock('../../utils/Observers', () => ({ deleteCacheAndRefresh: jest.fn(() => Promise.resolve()) }))
jest.mock('../../utils/backends/Users/usersFirestore', () => ({
    setUserStatisticsModalDate: jest.fn(() => Promise.resolve()),
}))
jest.mock('../../utils/UserDataCache', () => ({ setCachedUserData: jest.fn() }))
jest.mock('../../utils/DayRateTimeLogHelper', () => ({
    normalizeDayRateTimeLogConfig: () => ({ enabled: false }),
    catchUpDayRateDays: jest.fn(() => Promise.resolve({ status: 'complete', days: 0 })),
}))

import NewDayPopupHost from '../../components/UIComponents/FloatModals/NewDayPopupHost'
import store from '../../redux/store'
import {
    setConnectionHealth,
    setConnectionState,
    setProjectsInitialData,
    setShowNewDayNotification,
    setSidebarNumbers,
    storeLoggedUser,
} from '../../redux/actions'
import Backend from '../../utils/BackendBridge'
import { readNewDayAcknowledgement } from '../../utils/backends/Users/newDayAcknowledgement'
import { setUserStatisticsModalDate } from '../../utils/backends/Users/usersFirestore'
import { reportNewDayStatisticsError } from '../../utils/backends/Users/reportNewDayStatisticsError'
import { setAnnaLayout } from '../../utils/annaMode'
import { setWorkspaceViewport } from '../../utils/workspaceViewport'
import { newDayRecoveryStore, createNewDayRecoveryStore } from '../../utils/newDayRecoveryStore'
import { dayReloadCoordinator, createDayReloadCoordinator } from '../../utils/dayReloadCoordinator'
import {
    beginOptimisticSession,
    confirmOptimisticSession,
    resetOptimisticSessionForTests,
} from '../../utils/optimisticSession'
import { NEW_DAY_STATUS_RETRY_DELAYS_MS } from '../../utils/newDayServerStatus'

const mockedDateNow = Date.now
const PROJECT = { id: 'p1', index: 0, name: 'Alldone Product', estimationType: 'points', sortIndexByUser: {} }
const pane = { top: 60, left: 520, width: 920, height: 840 }

// [mode, anna layout, pane visible]
const MODES = [
    ['App', 'alldone', true],
    ['Assistant', 'chat', false],
    ['Both', 'split', true],
]

const yesterday = () => moment().subtract(1, 'day').startOf('day').add(9, 'hours').valueOf()
const todayMorning = () => moment().startOf('day').add(7, 'hours').valueOf()

const signIn = (uid = 'user-1', statisticsModalDate = yesterday()) => {
    store.dispatch(
        storeLoggedUser({
            uid,
            isAnonymous: false,
            projectIds: ['p1'],
            realProjectIds: ['p1'],
            templateProjectIds: [],
            archivedProjectIds: [],
            guideProjectIds: [],
            emptyInboxDays: [],
            statisticsModalDate,
        })
    )
    store.dispatch(setProjectsInitialData([PROJECT], { p1: PROJECT }, {}, {}, {}, {}))
    store.dispatch(setSidebarNumbers({ loading: false }))
}

/** A server read the test answers itself, in order. */
const deferredReads = () => {
    const pending = []
    readNewDayAcknowledgement.mockImplementation(
        userId =>
            new Promise((resolve, reject) => {
                pending.push({ userId, resolve, reject })
            })
    )
    return pending
}

const flush = () =>
    act(async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve()
    })

const popup = () => screen.queryByTestId('newDayPopup')
// Lifecycle events go through the diagnostics journal to the (mocked) reporter.
const popupOpenEvents = () =>
    reportNewDayStatisticsError.mock.calls.filter(([, entry]) => entry?.stage === 'popup-open')

const renderHost = async () => {
    render(
        <Provider store={store}>
            <NewDayPopupHost />
        </Provider>
    )
    await flush()
}

const goOnline = async () => {
    await act(async () => {
        store.dispatch(setConnectionState('online'))
    })
    await flush()
}

beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    Date.now = mockedDateNow
    resetOptimisticSessionForTests()
    Object.assign(newDayRecoveryStore, createNewDayRecoveryStore())
    Object.assign(dayReloadCoordinator, createDayReloadCoordinator())
    Backend.getUserStatistics.mockImplementation((projectId, userId, date, callback) =>
        callback(projectId, { doneTasks: 5, donePoints: 3, xp: 20, gold: 1 })
    )
    readNewDayAcknowledgement.mockImplementation(() =>
        Promise.resolve({ statisticsModalDate: store.getState().loggedUser.statisticsModalDate })
    )
    act(() => {
        store.dispatch(setShowNewDayNotification(false))
        store.dispatch(setConnectionState(''))
        store.dispatch(setConnectionHealth('live'))
        signIn()
    })
})

afterEach(() => {
    cleanup()
    jest.useRealTimers()
    Date.now = mockedDateNow
    setWorkspaceViewport(null)
    setAnnaLayout('alldone')
    resetOptimisticSessionForTests()
})

describe.each(MODES)('%s mode', (_mode, layout, paneVisible) => {
    beforeEach(() => {
        setAnnaLayout(layout)
        setWorkspaceViewport(pane, paneVisible)
    })

    it('cold start with a stale cache after the day was started on another computer: never shows the popup', async () => {
        const reads = deferredReads()
        await renderHost()

        // The cache says yesterday, the server has not answered yet.
        expect(reads).toHaveLength(1)
        expect(popup()).toBeNull()
        expect(Backend.getUserStatistics).not.toHaveBeenCalled()

        const startedElsewhere = todayMorning()
        await act(async () =>
            reads[0].resolve({ statisticsModalDate: startedElsewhere, previousStatisticsModalDate: yesterday() })
        )
        await flush()

        expect(popup()).toBeNull()
        expect(store.getState().loggedUser.statisticsModalDate).toBe(startedElsewhere)
        expect(Backend.getUserStatistics).not.toHaveBeenCalled()
        expect(popupOpenEvents()).toHaveLength(0)
        expect(setUserStatisticsModalDate).not.toHaveBeenCalled()
    })

    it('regular start of a new day: opens once the server confirms it, and "Start new day" closes it', async () => {
        const reads = deferredReads()
        await renderHost()
        expect(popup()).toBeNull()

        await act(async () => reads[0].resolve({ statisticsModalDate: yesterday() }))
        await flush()

        expect(popup()).not.toBeNull()
        expect(screen.getAllByTestId('newDayPopup')).toHaveLength(1)
        expect(screen.getByText('Tasks done:')).toBeTruthy()
        expect(popupOpenEvents()).toHaveLength(1)

        fireEvent.click(screen.getByTestId('startNewDayButton'))
        await flush()
        expect(popup()).toBeNull()
        expect(setUserStatisticsModalDate).toHaveBeenCalledTimes(1)
    })

    it('offline at launch: stays closed without a substitute, and checks again on reconnect', async () => {
        act(() => store.dispatch(setConnectionState('offline')))
        await renderHost()

        expect(readNewDayAcknowledgement).not.toHaveBeenCalled()
        expect(popup()).toBeNull()
        expect(document.body.textContent).not.toMatch(/offline|connection|Verbindung/i)

        await goOnline()

        expect(readNewDayAcknowledgement).toHaveBeenCalledTimes(1)
        expect(popup()).not.toBeNull()
    })

    it('reconnect after the day was started elsewhere while this device was offline: stays closed', async () => {
        act(() => store.dispatch(setConnectionState('offline')))
        await renderHost()
        readNewDayAcknowledgement.mockResolvedValue({ statisticsModalDate: todayMorning() })

        await goOnline()

        expect(readNewDayAcknowledgement).toHaveBeenCalledTimes(1)
        expect(popup()).toBeNull()
    })

    it('failed server read: stays closed without an error message and opens after a quiet retry', async () => {
        jest.useFakeTimers()
        readNewDayAcknowledgement.mockRejectedValue(Object.assign(new Error('Failed to fetch'), { name: 'TypeError' }))
        await renderHost()

        expect(readNewDayAcknowledgement).toHaveBeenCalledTimes(1)
        expect(popup()).toBeNull()
        expect(document.body.textContent).toBe('')

        readNewDayAcknowledgement.mockResolvedValue({ statisticsModalDate: yesterday() })
        await act(async () => {
            await jest.advanceTimersByTimeAsync(NEW_DAY_STATUS_RETRY_DELAYS_MS[0])
        })
        await flush()

        expect(readNewDayAcknowledgement).toHaveBeenCalledTimes(2)
        expect(popup()).not.toBeNull()
    })
})

describe('stale and unconfirmed answers', () => {
    it('a missing account document does not count as "not started"', async () => {
        readNewDayAcknowledgement.mockResolvedValue(null)
        await renderHost()
        expect(popup()).toBeNull()
    })

    it('an answer for the previous account never opens the popup for the next one', async () => {
        const reads = deferredReads()
        await renderHost()
        expect(reads.map(read => read.userId)).toEqual(['user-1'])

        await act(async () => signIn('user-2'))
        await flush()
        expect(reads.map(read => read.userId)).toEqual(['user-1', 'user-2'])

        // user-1's day is not started; that says nothing about user-2.
        await act(async () => reads[0].resolve({ statisticsModalDate: yesterday() }))
        await flush()
        expect(popup()).toBeNull()

        await act(async () => reads[1].resolve({ statisticsModalDate: yesterday() }))
        await flush()
        expect(popup()).not.toBeNull()
    })

    it('an answer that arrives after local midnight is replaced by a read for the new day', async () => {
        const lateEvening = moment('2019-04-22T23:59:59.000').valueOf()
        Date.now = () => lateEvening
        act(() => signIn('user-1', moment('2019-04-21T09:00:00').valueOf()))
        const reads = deferredReads()
        await renderHost()
        expect(reads).toHaveLength(1)

        Date.now = () => lateEvening + 2000
        await act(async () => reads[0].resolve({ statisticsModalDate: moment('2019-04-21T09:00:00').valueOf() }))
        await flush()

        expect(popup()).toBeNull()
        expect(reads).toHaveLength(2)

        await act(async () => reads[1].resolve({ statisticsModalDate: moment('2019-04-21T09:00:00').valueOf() }))
        await flush()
        expect(popup()).not.toBeNull()
    })

    it('a confirmation from the previous day stops counting at midnight until the server answers again', async () => {
        jest.useFakeTimers()
        const lateEvening = moment('2019-04-22T23:59:58.000').valueOf()
        Date.now = () => lateEvening
        act(() => signIn('user-1', moment('2019-04-21T09:00:00').valueOf()))
        await renderHost()
        expect(popup()).not.toBeNull()

        const reads = deferredReads()
        Date.now = () => lateEvening + 4000
        await act(async () => {
            await jest.advanceTimersByTimeAsync(4000)
        })
        await flush()

        expect(reads).toHaveLength(1)
        expect(popup()).toBeNull()

        await act(async () => reads[0].resolve({ statisticsModalDate: moment('2019-04-21T09:00:00').valueOf() }))
        await flush()
        expect(popup()).not.toBeNull()
    })

    it('waits for Firebase Auth to confirm an optimistic boot before asking the server', async () => {
        beginOptimisticSession('user-1')
        await renderHost()
        expect(readNewDayAcknowledgement).not.toHaveBeenCalled()
        expect(popup()).toBeNull()

        await act(async () => confirmOptimisticSession())
        await flush()

        expect(readNewDayAcknowledgement).toHaveBeenCalledTimes(1)
        expect(popup()).not.toBeNull()
    })

    it('reads once at start, not once per connection signal', async () => {
        await renderHost()
        expect(readNewDayAcknowledgement).toHaveBeenCalledTimes(1)
    })
})
