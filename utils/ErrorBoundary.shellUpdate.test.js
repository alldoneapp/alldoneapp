// AT-3384: Reload on the update card of the iOS shell sometimes showed the crash page. A startup
// listener mounted while Firestore was already shutting down for the switch, and the SDK's throw
// reached the error boundary. Real here: the boundary, the update screen, the crash page's
// position in it and `applyQueuedShellUpdate`. The client throws like the SDK after terminate().
import React, { useEffect } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'

let mockFinishTerminate
let mockTerminated = false
const mockTerminatedError = () =>
    Object.assign(new Error('The client has already been terminated.'), { code: 'failed-precondition' })
const mockDb = {
    terminate: () => {
        mockTerminated = true
        return new Promise(resolve => (mockFinishTerminate = resolve))
    },
    onSnapshot: () => {
        if (mockTerminated) throw mockTerminatedError()
        return () => {}
    },
}
jest.mock('./backends/firestore', () => ({ getDb: () => mockDb, globalWatcherUnsub: {} }))
jest.mock('./BackendBridge', () => ({ registerError: jest.fn() }))
jest.mock('./newDayDiagnostics', () => ({ recordNewDayEvent: jest.fn() }))
jest.mock('./firestoreFatalRecovery', () => ({ reportFatalFirestoreError: jest.fn(() => false) }))
jest.mock('../components/ErrorBoundaryPage/ErrorBoundaryPage', () => () => <div data-testid="crash-page" />)
jest.mock('../components/UIComponents/Spinner', () => () => null)
jest.mock('../i18n/TranslationService', () => ({ translate: key => key }))

import ErrorBoundary from './ErrorBoundary'
import Backend from './BackendBridge'
import { recordNewDayEvent } from './newDayDiagnostics'
import { abandonShellUpdateSwitch, applyQueuedShellUpdate } from './shellOtaUpdater'
import { SHELL_UPDATE_STUCK_MS } from '../components/ErrorBoundaryPage/ShellUpdateScreen'

const StartupListener = ({ onCleanup }) => {
    useEffect(() => mockDb.onSnapshot(), [])
    useEffect(() => onCleanup, [])
    return null
}
const Defect = () => {
    throw new TypeError('task is undefined')
}
const App = ({ children }) => (
    <ErrorBoundary>
        <div data-testid="app" />
        {children}
    </ErrorBoundary>
)

const createUpdater = () => ({
    getNextBundle: jest.fn(() => Promise.resolve({ id: 'b9' })),
    set: jest.fn(() => Promise.resolve()),
})
// The tap: runs until Firestore is shutting down.
const startSwitch = async updater => {
    let result
    await act(async () => {
        result = applyQueuedShellUpdate(updater)
        await Promise.resolve()
        await Promise.resolve()
    })
    expect(mockTerminated).toBe(true)
    return { result }
}

beforeEach(() => {
    jest.useFakeTimers()
    jest.clearAllMocks()
    mockTerminated = false
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
    cleanup()
    abandonShellUpdateSwitch()
    console.log.mockRestore()
    console.error.mockRestore()
    jest.useRealTimers()
})

describe('a listener that starts while the update switch is running', () => {
    it('keeps the update notice on screen and lets the switch finish', async () => {
        const view = render(<App />)
        const updater = createUpdater()
        const { result } = await startSwitch(updater)

        view.rerender(
            <App>
                <StartupListener />
            </App>
        )

        expect(screen.queryByTestId('crash-page')).toBeNull()
        expect(screen.getByTestId('shell-update-screen').textContent).toContain('Preparing update')

        await act(async () => mockFinishTerminate())
        await expect(result).resolves.toBe(true)
        expect(updater.set).toHaveBeenCalledWith({ id: 'b9' })
        expect(screen.queryByTestId('crash-page')).toBeNull()
    })

    it('records it once in the journal, not through the client that is gone', async () => {
        const view = render(<App />)
        await startSwitch(createUpdater())
        view.rerender(
            <App>
                <StartupListener />
                <StartupListener />
                <StartupListener />
            </App>
        )

        expect(Backend.registerError).not.toHaveBeenCalled()
        expect(recordNewDayEvent).toHaveBeenCalledTimes(1)
        expect(recordNewDayEvent).toHaveBeenCalledWith(
            'shell-update-teardown',
            expect.objectContaining({ errorCode: 'failed-precondition' })
        )
    })

    it('does not fall back to the crash page when a cleanup fails as the app unmounts', async () => {
        const failingCleanup = () => {
            throw new TypeError('unsubscribe is not a function')
        }
        const view = render(<App />)
        await startSwitch(createUpdater())
        view.rerender(
            <App>
                <StartupListener onCleanup={failingCleanup} />
            </App>
        )

        expect(screen.queryByTestId('crash-page')).toBeNull()
        expect(screen.getByTestId('shell-update-screen')).toBeTruthy()
    })

    it('shows the crash page after all when the page is never replaced, and Reload works again', async () => {
        const view = render(<App />)
        const updater = createUpdater()
        await startSwitch(updater)
        view.rerender(
            <App>
                <StartupListener />
            </App>
        )
        await act(async () => mockFinishTerminate())
        expect(updater.set).toHaveBeenCalledTimes(1)

        act(() => jest.advanceTimersByTime(SHELL_UPDATE_STUCK_MS - 1))
        expect(screen.queryByTestId('crash-page')).toBeNull()
        act(() => jest.advanceTimersByTime(1))
        expect(screen.getByTestId('crash-page')).toBeTruthy()

        const { result } = await startSwitch(updater)
        await act(async () => mockFinishTerminate())
        await expect(result).resolves.toBe(true)
        expect(updater.set).toHaveBeenCalledTimes(2)
    })
})

describe('real failures', () => {
    it('shows the crash page for a defect during the switch and records it in the journal', async () => {
        const view = render(<App />)
        await startSwitch(createUpdater())
        view.rerender(
            <App>
                <Defect />
            </App>
        )

        expect(screen.getByTestId('crash-page')).toBeTruthy()
        expect(Backend.registerError).not.toHaveBeenCalled()
        expect(recordNewDayEvent).toHaveBeenCalledWith(
            'shell-update-crash',
            expect.objectContaining({ errorCode: 'TypeError', errorMessage: 'task is undefined' })
        )
    })

    it('shows the crash page for a terminated client when no update is running', () => {
        mockTerminated = true
        render(
            <App>
                <StartupListener />
            </App>
        )

        expect(screen.getByTestId('crash-page')).toBeTruthy()
        expect(Backend.registerError).toHaveBeenCalledTimes(1)
        expect(recordNewDayEvent).not.toHaveBeenCalled()
    })
})
