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
import URLTrigger from '../URLSystem/URLTrigger'
import {
    isAppShown,
    leaveChatForAppHome,
    composeAssistantMessage,
    registerAnnaHome,
} from '../components/Anna/annaHomeBridge'

jest.mock('../redux/store', () => ({ dispatch: jest.fn() }))
jest.mock('./NavigationService', () => ({}))
jest.mock('./navigateToHome', () => jest.fn())
jest.mock('../URLSystem/URLTrigger', () => ({ __esModule: true, default: { processUrl: jest.fn() } }))
jest.mock('../components/Anna/annaHomeBridge', () => {
    const actual = jest.requireActual('../components/Anna/annaHomeBridge')
    return {
        ...actual,
        isAppShown: jest.fn(() => true),
        leaveChatForAppHome: jest.fn(),
        composeAssistantMessage: jest.fn(actual.composeAssistantMessage),
    }
})

let visibility = 'visible'
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

beforeEach(() => {
    jest.clearAllMocks()
    visibility = 'visible'
    isAppShown.mockReturnValue(true)
})

describe('following a tap on the iOS widget', () => {
    it('opens a task, in front of the assistant when only that is on screen', () => {
        isAppShown.mockReturnValue(false)
        followIosWidgetLaunch({ target: 'task', projectId: 'p1', taskId: 't-1', ageMs: 100 })
        expect(leaveChatForAppHome).toHaveBeenCalledTimes(1)
        expect(URLTrigger.processUrl).toHaveBeenCalledWith({}, '/projects/p1/tasks/t-1/properties')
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
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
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
