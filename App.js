import React, { useEffect } from 'react'
import { KeyboardAvoidingView } from 'react-native'
import { Provider } from 'react-redux'
import * as Sentry from '@sentry/react'
import * as Font from './utils/WebShims/Fonts'

import RobotoMedium from './assets/fonts/Roboto-Medium.ttf'
import RobotoRegular from './assets/fonts/Roboto-Regular.ttf'
import AllDone from './assets/fonts/alldone.ttf'
import './assets/css/GlobalStyles.css'

import store from './redux/store'
import ErrorBoundary from './utils/ErrorBoundary'
import AppContent from './AppContent'
import ConnectedVoiceCallProvider from './components/UIComponents/AssistantVoiceCallProvider'
import { getSentryVariables, initTimeProvider } from './utils/backends/firestore'
import HelperFunctions from './utils/HelperFunctions'
import { startDailyAppReload } from './utils/DailyAppReload'
import { startBootDiagnostics } from './utils/bootDiagnostics'
import { installBrowserPerformanceObservers, startNamedPerformanceTrace } from './utils/performance/performanceLogger'
import { installStorePerformanceObserver } from './utils/performance/storePerformanceObserver'
import { configureLastUnreadRedirect } from './components/ChatsView/lastUnreadRedirect'
import { startAppBootConnectionWait } from './utils/performance/userWaitConnection'
import { installGlobalFirestoreFatalRecovery } from './utils/firestoreFatalRecovery'
import { initializeResponsiveLayout } from './AppNavigator'
import { restoreAnnaLayout } from './utils/annaMode'
import { captureLandingAttribution } from './utils/growth/signupAttribution'

// Before any routing rewrites the address bar: the campaign labels of the landing URL are
// what a later signup in this tab records as its origin (growth scoreboard).
captureLandingAttribution()
restoreAnnaLayout()
// React Native Web reports the real viewport synchronously. Apply it before
// mounting AppContent so a phone never paints the cached task board with the
// Redux store's desktop layout defaults.
initializeResponsiveLayout()

startNamedPerformanceTrace('app_boot', 'app_boot', { source: 'cold_start' })
startAppBootConnectionWait()
installStorePerformanceObserver(store)
// Chats: clearing a project's last unread message opens its tasks (AT-3104).
configureLastUnreadRedirect(store)
installBrowserPerformanceObservers()
// A ca9/b815 Firestore assertion permanently poisons the SDK AsyncQueue. Install
// before the app mounts so the first unhandled queue rejection can replace the
// page instead of leaving every listener and write broken for the whole session.
installGlobalFirestoreFatalRecovery()

try {
    const sentryDsn = getSentryVariables().SENTRY_DSN
    if (sentryDsn && sentryDsn.length > 0) {
        Sentry.init({
            dsn: sentryDsn,
        })
    } else {
        console.warn('Sentry DSN is not configured, skipping Sentry initialization')
    }
} catch (error) {
    console.warn('Failed to initialize Sentry:', error)
}

initTimeProvider()

export default function App() {
    const loadFonts = () => {
        Font.loadAsync({
            'Roboto-Medium': { uri: RobotoMedium },
            'Roboto-Regular': { uri: RobotoRegular },
            AllDone: { uri: AllDone },
        })
    }

    useEffect(() => {
        loadFonts()
        HelperFunctions.setRootStyles()
    }, [])

    useEffect(() => startBootDiagnostics(), [])
    useEffect(() => startDailyAppReload(), [])

    return (
        <ErrorBoundary>
            <KeyboardAvoidingView behavior="height" style={{ flex: 1 }}>
                <Provider store={store}>
                    <ConnectedVoiceCallProvider>
                        <AppContent />
                    </ConnectedVoiceCallProvider>
                </Provider>
            </KeyboardAvoidingView>
        </ErrorBoundary>
    )
}
