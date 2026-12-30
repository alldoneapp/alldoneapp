import store from '../redux/store'
import navigateToHome from './navigateToHome'
import { getIosWidgetPlugin } from './CapacitorShell'
import { subscribePageVisible } from './appResume'
import { openAddTaskPopup } from '../components/UIComponents/FloatModals/RichCreateTaskModal/dictationTaskRecovery'
import {
    isAppShown,
    leaveChatForAppHome,
    composeAssistantMessage,
    openTaskInList,
} from '../components/Anna/annaHomeBridge'
import { getTaskData } from './backends/firestore'
import { updateFocusedTask } from './backends/Tasks/tasksFirestore'
import { ensureProjectDataLoaded, PROJECT_DATA_USERS } from './InitialLoad/projectDataLoader'

// PT-5866: a tap on the iOS Home Screen widget. The native side keeps the latest tap until it is
// consumed here, once (IosWidgetPlugin.swift), so it survives a cold start and the login.

// An older tap (the app was signed out, say) no longer says what the person wants now.
const MAX_LAUNCH_AGE_MS = 2 * 60 * 1000
const ID = /^[a-zA-Z0-9_-]+$/

let latestFocusRequest = 0

// As in the task pill (AnnaFocusTask): the tapped task is the one to work on now.
async function makeFocusTask({ taskId, projectId }) {
    const request = ++latestFocusRequest
    const focusedId = () => store.getState().loggedUser.inFocusTaskId
    const previousId = focusedId()
    if (previousId === taskId) return
    // The widget only knows the ids, and updateFocusedTask does nothing until the project's users are loaded.
    const [task] = await Promise.all([
        getTaskData(projectId, taskId),
        ensureProjectDataLoaded(projectId, PROJECT_DATA_USERS),
    ])
    // The widget's list can be older than the task, and the person may have chosen another one meanwhile.
    if (!task || task.done || task.inDone || request !== latestFocusRequest || focusedId() !== previousId) return
    await updateFocusedTask(store.getState().loggedUser.uid, projectId, task, null, null)
}

export function followIosWidgetLaunch(launch) {
    if (!launch?.target || !(launch.ageMs < MAX_LAUNCH_AGE_MS)) return
    if (launch.target === 'voice' || launch.target === 'chat') {
        composeAssistantMessage(launch.target === 'voice' ? 'record' : 'write')
        return
    }
    if (launch.target === 'task') {
        if (!ID.test(launch.projectId) || !ID.test(launch.taskId)) return
        const target = { taskId: launch.taskId, projectId: launch.projectId }
        openTaskInList(target)
        makeFocusTask(target).catch(error => console.error('The task could not be set as the focus task', error))
        return
    }
    if (launch.target !== 'today' && launch.target !== 'addTask') return
    if (!isAppShown()) leaveChatForAppHome()
    if (launch.target === 'addTask') {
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
