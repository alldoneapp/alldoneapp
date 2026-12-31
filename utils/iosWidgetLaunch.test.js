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
import { pickDifferentFocusTask, pickNewFocusTask, updateFocusedTask } from './backends/Tasks/tasksFirestore'
import {
    isAppShown,
    leaveChatForAppHome,
    composeAssistantMessage,
    openTaskInList,
    registerAnnaHome,
} from '../components/Anna/annaHomeBridge'

jest.mock('../redux/store', () => ({ dispatch: jest.fn(), getState: jest.fn() }))
jest.mock('./navigateToHome', () => jest.fn())
jest.mock('./backends/Tasks/tasksFirestore', () => ({
    updateFocusedTask: jest.fn(async () => {}),
    pickNewFocusTask: jest.fn(async () => true),
    pickDifferentFocusTask: jest.fn(async () => 'picked'),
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
})

describe('following a tap on the iOS widget', () => {
    // AT-3440
    it.each([
        ['another task is the focus task', 'old'],
        ['it is the focus task itself', 't-1'],
        ['there is no focus task', ''],
    ])('opens the list at a task and leaves the focus task alone when %s', async (_name, inFocusTaskId) => {
        loggedUser.inFocusTaskId = inFocusTaskId
        followIosWidgetLaunch({ target: 'task', projectId: 'p1', taskId: 't-1', ageMs: 100 })
        await flush()
        expect(openTaskInList.mock.calls).toEqual([[{ taskId: 't-1', projectId: 'p1' }]])
        for (const write of [updateFocusedTask, pickNewFocusTask, pickDifferentFocusTask])
            expect(write).not.toHaveBeenCalled()
        expect(store.dispatch).not.toHaveBeenCalled()
        expect(loggedUser.inFocusTaskId).toBe(inFocusTaskId)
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
        ['voice', 'record', {}],
        ['chat', 'write', {}],
        // The red number (AT-3451).
        ['chat', 'unread', { unreadOnly: true }],
    ])('opens the assistant for %s with %s', (target, action, extra) => {
        followIosWidgetLaunch({ target, ageMs: 100, ...extra })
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
