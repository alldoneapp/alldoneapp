import React, { Component } from 'react'
import ErrorBoundaryPage from '../components/ErrorBoundaryPage/ErrorBoundaryPage'
import ShellUpdateScreen from '../components/ErrorBoundaryPage/ShellUpdateScreen'
import Backend from './BackendBridge'
import { reportFatalFirestoreError } from './firestoreFatalRecovery'
import { recordNewDayEvent } from './newDayDiagnostics'
import { isShellUpdateReplacingPage, isShellUpdateTeardownError } from './shellOtaUpdater'

class ErrorBoundary extends Component {
    constructor(props) {
        super(props)

        this.state = {
            hasError: false,
            interruptedByUpdate: false,
        }
    }

    static getDerivedStateFromError = error => {
        return isShellUpdateTeardownError(error) ? { interruptedByUpdate: true } : { hasError: true }
    }

    componentDidCatch = (error, info) => {
        console.log(error, info)
        // Firestore cannot record its own fatal AsyncQueue assertion: attempting
        // that write only throws b815 again. The global recovery handler reloads
        // the poisoned client and the original error remains available to Sentry.
        if (reportFatalFirestoreError(error)) return
        if (isShellUpdateReplacingPage()) this.recordDuringUpdate(error)
        else Backend.registerError(error)
    }

    // `registerError` writes through the Firestore client that is being shut down, so its report was
    // lost (AT-3384). The journal survives the switch and is sent without the SDK.
    recordDuringUpdate = error => {
        const teardown = isShellUpdateTeardownError(error)
        // Every listener that was about to start reports the same thing.
        if (teardown && this.teardownRecorded) return
        if (teardown) this.teardownRecorded = true
        recordNewDayEvent(teardown ? 'shell-update-teardown' : 'shell-update-crash', {
            errorCode: error?.code || error?.name,
            errorMessage: error?.message,
            errorStackTrace: error?.stack,
        })
    }

    showCrashPage = () => this.setState({ hasError: true, interruptedByUpdate: false })

    render() {
        const { hasError, interruptedByUpdate } = this.state
        const { children } = this.props

        // First, because React unmounts the whole app after the teardown error and a cleanup that
        // fails on the way must not bring the crash page back.
        if (interruptedByUpdate) return <ShellUpdateScreen onStuck={this.showCrashPage} />
        return hasError ? <ErrorBoundaryPage /> : children
    }
}

export default ErrorBoundary
