/**
 * @jest-environment jsdom
 */
import watchIosWidgetLaunches, { followIosWidgetLaunch } from './iosWidgetLaunch'
import { installAppResumeListener } from './appResume'
import navigateToHome from './navigateToHome'
import {
    closeDictationTaskRecovery,
    getDictationTaskRecovery,
} from '../components/UIComponents/FloatModals/RichCreateTaskModal/dictationTaskRecovery'
import store from '../redux/store'
import { getTaskData } from './backends/firestore'
import { updateFocusedTask } from './backends/Tasks/tasksFirestore'
import { ensureProjectDataLoaded } from './InitialLoad/projectDataLoader'
import {
    isAppShown,
    leaveChatForAppHome,
    composeAssistantMessage,
    openTaskInList,
    registerAnnaHome,
} from '../components/Anna/annaHomeBridge'

jest.mock('../redux/store', () => ({ dispatch: jest.fn(), getState: jest.fn() }))
jest.mock('./navigateToHome', () => jest.fn())
jest.mock('./backends/firestore', () => ({ getTaskData: jest.fn() }))
jest.mock('./backends/Tasks/tasksFirestore', () => ({ updateFocusedTask: jest.fn(async () => {}) }))
jest.mock('./InitialLoad/projectDataLoader', () => ({
    ensureProjectDataLoaded: jest.fn(async () => {}),
    PROJECT_DATA_USERS: 'users',
}))
jest.mock('../components/Anna/annaHomeBridge', () => {
    const actual = jest.requireActual('../components/Anna/annaHomeBridge')
    return {
        ...actual,
        isAppShown: jest.fn(() => true),
        leaveChatForAppHome: jest.fn(),
        composeAssistantMessage: jest.fn(actual.composeAssistantMessage),
        openTaskInList: jest.fn(),
    }
})

let visibility = 'visible'
let loggedUser
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

beforeEach(() => {
    jest.clearAllMocks()
    visibility = 'visible'
    isAppShown.mockReturnValue(true)
    loggedUser = { uid: 'u1', inFocusTaskId: 'old' }
    store.getState.mockImplementation(() => ({ loggedUser }))
    getTaskData.mockImplementation(async (_projectId, id) => ({ id, name: 'Task' }))
})

describe('following a tap on the iOS widget', () => {
    const tapTask = taskId => followIosWidgetLaunch({ target: 'task', projectId: 'p1', taskId, ageMs: 100 })

    it('opens the list at a task and makes it the focus task, like the task pill', async () => {
        let usersLoaded
        ensureProjectDataLoaded.mockReturnValueOnce(new Promise(resolve => (usersLoaded = resolve)))
        tapTask('t-1')
        expect(openTaskInList).toHaveBeenCalledWith({ taskId: 't-1', projectId: 'p1' })
        await flush()
        // Without the project's users updateFocusedTask would silently do nothing.
        expect(ensureProjectDataLoaded).toHaveBeenCalledWith('p1', 'users')
        expect(updateFocusedTask).not.toHaveBeenCalled()
        usersLoaded()
        await flush()
        expect(updateFocusedTask).toHaveBeenCalledTimes(1)
        expect(updateFocusedTask).toHaveBeenCalledWith('u1', 'p1', { id: 't-1', name: 'Task' }, null, null)
    })

    it.each([
        ['is the focus task already', () => (loggedUser.inFocusTaskId = 't-1')],
        ['was ticked off meanwhile', () => getTaskData.mockResolvedValue({ id: 't-1', done: true })],
        ['no longer exists', () => getTaskData.mockResolvedValue(null)],
    ])('only opens the list for a task that %s', async (_name, prepare) => {
        prepare()
        tapTask('t-1')
        await flush()
        expect(openTaskInList).toHaveBeenCalledTimes(1)
        expect(updateFocusedTask).not.toHaveBeenCalled()
    })

    it('keeps a focus task chosen while the tapped one was loading', async () => {
        tapTask('t-1')
        loggedUser = { ...loggedUser, inFocusTaskId: 'other' }
        await flush()
        expect(updateFocusedTask).not.toHaveBeenCalled()
    })

    it('follows only the latest of two quick taps', async () => {
        tapTask('t-1')
        tapTask('t-2')
        await flush()
        expect(updateFocusedTask).toHaveBeenCalledTimes(1)
        expect(updateFocusedTask.mock.calls[0][2].id).toBe('t-2')
    })

    it('opens the open tasks', () => {
        followIosWidgetLaunch({ target: 'today', ageMs: 100 })
        expect(navigateToHome).toHaveBeenCalledTimes(1)
        expect(leaveChatForAppHome).not.toHaveBeenCalled()
    })

    it('opens an empty add-task popup, in front of the assistant when only that is on screen', () => {
        isAppShown.mockReturnValue(false)
        followIosWidgetLaunch({ target: 'addTask', ageMs: 100 })
        expect(leaveChatForAppHome).toHaveBeenCalledTimes(1)
        expect(getDictationTaskRecovery()).toMatchObject({ automaticProject: true, task: undefined })
        expect(navigateToHome).not.toHaveBeenCalled()
        closeDictationTaskRecovery()
    })

    it.each([
        ['voice', 'record'],
        ['chat', 'write'],
    ])('opens the assistant for %s to %s a message', (target, action) => {
        followIosWidgetLaunch({ target, ageMs: 100 })
        expect(composeAssistantMessage).toHaveBeenCalledTimes(1)
        expect(composeAssistantMessage).toHaveBeenCalledWith(action)
    })

    it.each([
        ['none', {}],
        ['an old one', { target: 'voice', ageMs: 10 * 60 * 1000 }],
        ['an unknown one', { target: 'other', ageMs: 1 }],
        ['one with a broken id', { target: 'task', projectId: 'p1/../x', taskId: 't1', ageMs: 1 }],
    ])('ignores %s', (_name, launch) => {
        followIosWidgetLaunch(launch)
        expect(composeAssistantMessage).not.toHaveBeenCalled()
        expect(navigateToHome).not.toHaveBeenCalled()
        expect(openTaskInList).not.toHaveBeenCalled()
        expect(getTaskData).not.toHaveBeenCalled()
    })
})

describe('watching for taps', () => {
    const createPlugin = () => {
        const handle = { remove: jest.fn() }
        const launches = []
        return {
            launches,
            handle,
            consumeLaunch: jest.fn(async () => launches.shift() || {}),
            addListener: jest.fn(() => handle),
        }
    }

    // AppNavigator installs it in the app.
    let stopResumeListener
    beforeAll(() => (stopResumeListener = installAppResumeListener()))
    afterAll(() => stopResumeListener())

    it('follows the tap that started the app and later ones, each once', async () => {
        const plugin = createPlugin()
        plugin.launches.push({ target: 'today', ageMs: 3000 })
        const stop = watchIosWidgetLaunches(plugin)
        await flush()
        expect(navigateToHome).toHaveBeenCalledTimes(1)
        plugin.launches.push({ target: 'voice', ageMs: 5 })
        plugin.addListener.mock.calls[0][1]()
        document.dispatchEvent(new Event('visibilitychange'))
        await flush()
        expect(composeAssistantMessage).toHaveBeenCalledTimes(1)
        stop()
        await flush()
        expect(plugin.handle.remove).toHaveBeenCalled()
    })

    it('leaves the tap where it is until the page is on screen', async () => {
        visibility = 'hidden'
        const plugin = createPlugin()
        plugin.launches.push({ target: 'voice', ageMs: 5 })
        const stop = watchIosWidgetLaunches(plugin)
        await flush()
        expect(plugin.consumeLaunch).not.toHaveBeenCalled()
        visibility = 'visible'
        document.dispatchEvent(new Event('visibilitychange'))
        await flush()
        expect(composeAssistantMessage).toHaveBeenCalledTimes(1)
        stop()
    })

    it('does nothing outside the iOS app', () => {
        expect(watchIosWidgetLaunches()).toBeUndefined()
    })
})

describe('a message asked for before the assistant is mounted', () => {
    afterEach(() => jest.restoreAllMocks())

    it('waits for it, once, but not for long', () => {
        const composeMessage = jest.fn()
        composeAssistantMessage('record')
        registerAnnaHome({ composeMessage })()
        registerAnnaHome({ composeMessage })()
        expect(composeMessage).toHaveBeenCalledTimes(1)
        expect(composeMessage).toHaveBeenCalledWith('record')

        composeAssistantMessage('record')
        const later = Date.now() + 60000
        jest.spyOn(Date, 'now').mockReturnValue(later)
        registerAnnaHome({ composeMessage })()
        expect(composeMessage).toHaveBeenCalledTimes(1)
    })
})
