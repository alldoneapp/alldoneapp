/**
 * AT-3384 browser harness: Reload on the green update card of the iOS shell.
 *
 * REAL: the Firebase SDK with its IndexedDB cache (`initFirebase`, single-tab as in the shell),
 * redux store, `NotificationModalOptional`, `deleteCacheAndRefresh` -> `appReloader.reload` ->
 * `applyQueuedShellUpdate`, `ShellUpdateNotice`, `ErrorBoundary` + `ErrorBoundaryPage`, and
 * `InitLoadView`, whose deferred startup listeners mount 2.5s after the first tasks are published.
 *
 * FAKE: the native updater plugin (its `set()` loads `/?updated=1`), the account, the task board
 * behind the card, and the time `terminate()` takes (`busy`), which on a phone depends on what is
 * waiting in the SDK queue. run.js blocks every request that leaves localhost.
 *
 * Query: `busy` = ms Firestore needs to stop, `updated=1` = the page after the switch.
 */
import 'setimmediate'
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider, useSelector } from 'react-redux'
import firebase from 'firebase/compat/app'
import 'firebase/compat/auth'
import 'firebase/compat/firestore'

const params = new URLSearchParams(window.location.search)

window.switches = 0
window.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    Plugins: {
        CapacitorUpdater: {
            notifyAppReady: () => Promise.resolve(),
            getNextBundle: () => Promise.resolve({ id: 'queued', version: 'next' }),
            set: () => {
                window.switches += 1
                window.location.href = '/?updated=1'
                return Promise.resolve()
            },
        },
    },
}

// Before initFirebase, which then keeps this app instead of the empty placeholder configuration.
firebase.initializeApp({ apiKey: 'synthetic', projectId: 'demo-at3384', appId: 'synthetic' })

const store = require('../../redux/store').default
const actions = require('../../redux/actions')
const { initFirebase, getDb } = require('../../utils/backends/firestore')
const { initializeResponsiveLayout } = require('../../AppNavigator')
const ErrorBoundary = require('../../utils/ErrorBoundary').default
const InitLoadView = require('../../components/InitLoadView/InitLoadView').default
const WorkspaceOverlayLayer = require('../../components/UIComponents/WorkspaceOverlayLayer').default
const NotificationModalOptional = require('../../components/UIComponents/FloatModals/NotificationModalOptional').default
const ShellUpdateNotice = require('../../components/UIComponents/FloatModals/ShellUpdateNotice').default

new FontFace('alldone', 'url(' + require('../../assets/fonts/alldone.ttf') + ')')
    .load()
    .then(font => document.fonts.add(font))

initializeResponsiveLayout()
initFirebase(() => {})

const USER = 'synthetic-user'
Object.defineProperty(firebase.auth(), 'currentUser', {
    get: () => ({ uid: USER, getIdToken: () => Promise.reject(new Error('no network in this test')) }),
})

const db = getDb()
const terminate = db.terminate.bind(db)
db.terminate = async () => {
    window.terminateCalls = (window.terminateCalls || 0) + 1
    await terminate()
    await new Promise(resolve => setTimeout(resolve, Number(params.get('busy') || 0)))
}

const project = { id: 'p1', name: 'Demo', userIds: [USER], active: true }
store.dispatch([
    actions.storeLoggedUser({ ...store.getState().loggedUser, uid: USER, projectIds: ['p1'], isAnonymous: false }),
    actions.storeCurrentUser({ ...store.getState().loggedUser, uid: USER }),
    actions.setProjectsInitialData([project], { p1: project }, { p1: [] }, { p1: [] }, { p1: [] }, { p1: [] }),
    actions.setNewVersion({ major: 3, minor: 1204, patch: 0 }),
    actions.setShowOptionalVersionNotification(!params.get('updated')),
])
// What the task board reports once its first queries answered.
window.publishTasks = () =>
    store.dispatch([
        actions.updateInitialLoadingEndOpenTasks(`p1${USER}`, true),
        actions.updateInitialLoadingEndObservedTasks(`p1${USER}`, true),
    ])

const Breakable = () => {
    const [broken, setBroken] = useState(false)
    window.breakApp = () => setBroken(true)
    return broken ? undefined.name : null
}

const Overlays = () => {
    const showCard = useSelector(state => state.showOptionalVersionNotification)
    return (
        <>
            <WorkspaceOverlayLayer visibleWhenWorkspaceHidden>
                {showCard && <NotificationModalOptional />}
            </WorkspaceOverlayLayer>
            <WorkspaceOverlayLayer fullWindow>
                <ShellUpdateNotice />
            </WorkspaceOverlayLayer>
        </>
    )
}

createRoot(document.getElementById('root')).render(
    <ErrorBoundary>
        <Provider store={store}>
            <div className="board" data-testid={params.get('updated') ? 'new-version' : 'old-version'}>
                <h1>{params.get('updated') ? 'Heute (neue Version)' : 'Heute'}</h1>
                {['Angebot durchsehen', 'Release prüfen', 'Rückruf Vermieter', 'Wochenplan'].map(task => (
                    <p key={task}>{task}</p>
                ))}
            </div>
            <InitLoadView />
            <Breakable />
            <Overlays />
        </Provider>
    </ErrorBoundary>
)
