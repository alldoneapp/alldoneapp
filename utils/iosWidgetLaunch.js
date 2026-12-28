import store from '../redux/store'
import NavigationService from './NavigationService'
import navigateToHome from './navigateToHome'
import { getIosWidgetPlugin } from './CapacitorShell'
import { subscribePageVisible } from './appResume'
import { openAddTaskPopup } from '../components/UIComponents/FloatModals/RichCreateTaskModal/dictationTaskRecovery'
import { isAppShown, leaveChatForAppHome, composeAssistantMessage } from '../components/Anna/annaHomeBridge'

// PT-5866: a tap on the iOS Home Screen widget. The native side keeps the latest tap until it is
// consumed here, once (IosWidgetPlugin.swift), so it survives a cold start and the login.

// An older tap (the app was signed out, say) no longer says what the person wants now.
const MAX_LAUNCH_AGE_MS = 2 * 60 * 1000
const ID = /^[a-zA-Z0-9_-]+$/

export function followIosWidgetLaunch(launch) {
    if (!launch?.target || !(launch.ageMs < MAX_LAUNCH_AGE_MS)) return
    if (launch.target === 'voice' || launch.target === 'chat') {
        composeAssistantMessage(launch.target === 'voice' ? 'record' : 'write')
        return
    }
    const isTask = launch.target === 'task' && ID.test(launch.projectId) && ID.test(launch.taskId)
    if (!isTask && launch.target !== 'today' && launch.target !== 'addTask') return
    if (!isAppShown()) leaveChatForAppHome()
    if (isTask) {
        // Required lazily: the URL triggers pull in most of the app.
        const URLTrigger = require('../URLSystem/URLTrigger').default
        URLTrigger.processUrl(NavigationService, `/projects/${launch.projectId}/tasks/${launch.taskId}/properties`)
    } else if (launch.target === 'addTask') {
        openAddTaskPopup()
    } else {
        navigateToHome(store.dispatch)
    }
}

/** Follows widget taps until the returned function is called. Does nothing outside the iOS app. */
export default function watchIosWidgetLaunches(plugin = getIosWidgetPlugin()) {
    if (!plugin) return undefined
    let stopped = false
    const consume = async () => {
        // iOS refuses the microphone to a page that is not on screen yet; its return comes back here.
        if (stopped || document.visibilityState !== 'visible') return
        try {
            const launch = await plugin.consumeLaunch()
            if (!stopped) followIosWidgetLaunch(launch)
        } catch (error) {
            console.warn('Could not read the iOS widget tap', error)
        }
    }
    const listener = plugin.addListener('launch', consume)
    const stopWatchingPage = subscribePageVisible(consume)
    consume()
    return () => {
        stopped = true
        stopWatchingPage()
        // Capacitor returns the handle directly or as a promise, depending on the bridge.
        Promise.resolve(listener)
            .then(handle => handle?.remove?.())
            .catch(() => {})
    }
}
