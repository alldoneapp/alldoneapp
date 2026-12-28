import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
let testRoot
let testContainer
const screen = {
    getByLabelText: label => document.querySelector(`[aria-label="${label}"]`),
    getByText: text =>
        [...document.querySelectorAll('button, span, strong')].find(node => node.textContent.trim() === text),
}
const fireEvent = {
    change: (element, event) => {
        element.value = event.target.value
    },
    click: element => act(() => element.click()),
}
const render = element => {
    testContainer = document.createElement('div')
    document.body.appendChild(testContainer)
    testRoot = createRoot(testContainer)
    act(() => testRoot.render(element))
    return { rerender: next => act(() => testRoot.render(next)) }
}
afterEach(() => {
    act(() => testRoot?.unmount())
    testContainer?.remove()
})
import AnnaShell from './AnnaShell'
import useAnnaConversation from './useAnnaConversation'
import URLTrigger from '../../URLSystem/URLTrigger'
import { resolveAnnaActivityPath } from './annaActivityNavigation'
import { markAnnaArtifactUpdatesRead } from './annaActivityReadState'
import NavigationService from '../../utils/NavigationService'
import { restoreAnnaLayout, setAnnaMode, setAnnaLayout } from '../../utils/annaMode'
import AnnaBrowserTakeoverContext from './AnnaBrowserTakeoverContext'
import AnnaWorkspaceNavigationContext from './AnnaWorkspaceNavigationContext'
import LoggedUserSidebarHeader from '../SidebarMenu/LoggedUserSidebar/LoggedUserSidebarHeader'
import ProjectItem from '../SidebarMenu/ProjectFolding/ProjectItem/ProjectItem'
import AssistantModeButton from './AssistantModeButton'
import HomeButton from '../TopBar/HomeButton'
import { setUserHomeMode } from '../../utils/backends/Users/usersFirestore'
import { AnnaAppShownContext, AnnaPhoneLayoutContext, AnnaStripSlotContext } from './AnnaTopStripContext'
import { scrollToTaskWhenShown } from './annaFocusTaskScroll'
import { getIconGlyph } from '../Icon'
jest.mock('../SidebarMenu/Themes', () => ({
    Themes: {
        modern: {
            CustomSideMenu: {
                Header: {},
                AllProjects: {},
                ProjectList: { ProjectItem: { container: () => ({}), containerActive: () => ({}) } },
            },
        },
    },
}))
jest.mock('../SidebarMenu/ProjectFolding/ProjectItem/ProjectItemIcon', () => () => null)
jest.mock('../SidebarMenu/ProjectFolding/ProjectItem/ProjectItemName', () => ({ projectName }) => (
    <span>{projectName}</span>
))
jest.mock('../SidebarMenu/ProjectFolding/ProjectItem/ProjectRightArea', () => () => null)
jest.mock('../SidebarMenu/ProjectFolding/ProjectSectionList', () => () => null)
jest.mock('../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    ALL_PROJECTS_INDEX: -1,
    checkIfSelectedProject: index => index >= 0,
}))
jest.mock('../../utils/HelperFunctions', () => ({ dismissAllPopups: jest.fn() }))
jest.mock('../ModalsManager/modalsManager', () => ({ exitsOpenModals: () => false }))
jest.mock('../../utils/backends/Users/usersFirestore', () => ({
    updateShowAllProjectsByTime: jest.fn(),
    setUserHomeMode: jest.fn(),
}))
jest.mock('../../redux/store', () => ({
    __esModule: true,
    default: {
        getState: () => ({
            loggedUser: mockUser,
            smallScreenNavigation: mockMobileNavigation,
            route: 'Root',
            ...mockWorkspaceState,
        }),
    },
}))

// AT-3036: what the Alldone workspace shows (redux), for the workspace sync.
let mockWorkspaceState = {}
let mockCallStatus = 'idle'
const mockSet = jest.fn().mockResolvedValue(undefined)
const mockSnapshots = {}
let mockBrowserProps
let mockConversationProps
const mockScrollToLatest = jest.fn()
let mockTransactionState
let mockTakeoverProps
let mockTakeoverMounts = 0
let mockVmJobs = []
let mockVmError = false
// The selected VM card (a thread since AT-2916) and the run that card last showed.
let mockSelectedRunId
let mockSelectedCardRunId
const mockRetryVms = jest.fn()
jest.mock('./useAnnaVmJobs', () => ({
    __esModule: true,
    default: (userId, { selectedId, selectedRunId }) => {
        mockSelectedRunId = selectedId
        mockSelectedCardRunId = selectedRunId
        return { jobs: mockVmJobs, error: mockVmError, retry: mockRetryVms }
    },
    vmJobPath: job => `/projects/${job.projectId}/tasks/${job.objectId}/chat`,
    isActiveVmJob: job => job.status === 'pending',
}))
jest.mock('./AnnaVmWorkspace', () => ({
    __esModule: true,
    default: ({ job, active }) => (
        <div data-active={active}>
            Live VM {job.title}
            <textarea aria-label={`Feedback for ${job.title}`} />
        </div>
    ),
}))
const mockReleaseBrowser = jest.fn()
const mockRunTransaction = jest.fn()
jest.mock('./AnnaBrowserWorkspace', () => {
    const React = require('react')
    return React.forwardRef((props, ref) => {
        mockBrowserProps = props
        React.useImperativeHandle(ref, () => ({ releaseControl: mockReleaseBrowser }))
        return null
    })
})
jest.mock('./AnnaWorkspaceHighlight', () => () => null)
// AT-3244: the task's comment popup, as AnnaShell opens it; its own behaviour has its own suite.
jest.mock('../UIComponents/FloatModals/RichCommentModal/TaskChatPopup', () => ({
    __esModule: true,
    default: function MockTaskChatPopup({ projectId, objectType, objectId, onClose, onOpenChat }) {
        // AT-3317: a chat card's object link inside the popup opens through this (ChatUiOpenLink).
        const opener = require('react').useContext(
            require('../ChatsView/ChatDV/EditorView/ChatUi/ChatUiOpenLink').ChatUiOpenerContext
        )
        return (
            <div
                data-testid="task-chat-popup"
                data-project-id={projectId}
                data-object-type={objectType}
                data-task-id={objectType === 'tasks' ? objectId : undefined}
                data-object-id={objectId}
            >
                <button type="button" data-testid="task-chat-popup-close" onClick={onClose} />
                <button
                    type="button"
                    data-testid="task-chat-popup-open-chat"
                    onClick={() =>
                        onOpenChat(
                            `/projects/${projectId}/${objectType === 'topics' ? 'chats' : 'tasks'}/${objectId}/chat`
                        )
                    }
                />
                <button
                    type="button"
                    data-testid="task-chat-popup-card"
                    onClick={event => {
                        mockCardOpenerResult = opener ? opener(event.currentTarget.getAttribute('data-path')) : null
                    }}
                    data-path="/projects/p1/tasks/t2/properties"
                />
            </div>
        )
    },
}))
let mockCardOpenerResult = null
// AT-3373: the artifact popup, as AnnaShell opens it; its own behaviour has its own suite.
jest.mock('../ArtifactsView/ArtifactPopup', () => ({
    __esModule: true,
    default: ({ projectId, artifactId, onClose, onOpenChat }) => (
        <div data-testid="artifact-popup" data-target={`${projectId}/${artifactId}`}>
            <button type="button" data-testid="artifact-popup-close" onClick={onClose} />
            <button
                type="button"
                data-testid="artifact-popup-open-chat"
                onClick={() => onOpenChat(`/projects/${projectId}/artifacts/${artifactId}/chat`)}
            />
        </div>
    ),
}))
// The desktop strip reuses Alldone's top bar controls; their store wiring is not under test here.
jest.mock('../TopBar/GoldArea', () => () => null)
let mockPhoneBarPresses = 0
// Alldone's phone bar, which AnnaShell shows above the chat on phones: its Home button, and a button
// standing in for chats and updates, and search, which opens over the assistant (AT-3368).
jest.mock('../TopBar/TopBarMobile/TopBarMobile', () => {
    const MockHomeButton = require('../TopBar/HomeButton')
    return ({ showMenu = true }) => (
        <div data-testid="shell-top-bar-mobile" data-menu={String(showMenu)}>
            <MockHomeButton />
            <button type="button" aria-label="Phone bar updates" onClick={() => mockPhoneBarPresses++} />
            <button
                type="button"
                aria-label="Phone bar search"
                data-global-search-button="true"
                onClick={() => mockPhoneBarPresses++}
            />
        </div>
    )
})
// A button, so the tests that click the shell's first link still find their own.
jest.mock('./AnnaFocusTask', () => ({ onOpen }) => (
    <button type="button" data-testid="anna-focus-task" onClick={() => onOpen({ taskId: 't1', projectId: 'p1' })} />
))
const mockCancelFocusScroll = jest.fn()
jest.mock('./annaFocusTaskScroll', () => ({ scrollToTaskWhenShown: jest.fn(() => mockCancelFocusScroll) }))
let mockStatisticProps = null
jest.mock('../TopBar/TopBarStatisticArea', () => props => {
    mockStatisticProps = props
    return null
})
// Stands in for chats and updates, whose click opens something the app owns, and for search, which
// opens over the assistant (AT-3368).
let mockStripActionLayout = null
jest.mock('../TopBar/NotificationArea', () => () => (
    <>
        <button
            type="button"
            data-testid="strip-search"
            data-global-search-button="true"
            onClick={() => {
                mockStripActionLayout = new URLSearchParams(global.location.search).get('assistant')
            }}
        />
        <button
            type="button"
            data-testid="strip-updates"
            onClick={() => {
                mockStripActionLayout = new URLSearchParams(global.location.search).get('assistant')
            }}
        />
    </>
))
jest.mock('../TopBar/ConnectionStatusChip', () => () => null)
// The strip's buttons in the iPhone Duo's status-bar column (AnnaTopStrip); no column in these tests.
jest.mock('../TopBar/TopBarMobile/MobileNotificationArea', () => () => null)
// The top bars' Home button (AT-3356), wired to the shell as the real one is (AnnaHomeContext).
jest.mock('../TopBar/HomeButton', () => () => {
    const home = require('react').useContext(require('./AnnaHomeContext').default)
    return (
        <button
            type="button"
            data-home-button="true"
            data-opens={home.opensAssistant ? 'assistant' : 'app'}
            onClick={() => home.goHome()}
        />
    )
})
jest.mock('../ChatsView/ChatDV/EditorView/BrowserTakeoverPanel', () => props => {
    mockTakeoverProps = props
    const React = require('react')
    React.useEffect(() => {
        mockTakeoverMounts++
    }, [])
    return <input aria-label="Private login input" />
})
const mockUpdate = jest.fn().mockResolvedValue(undefined)
// Pinned to the simple sidebar (since AT-3281 only the internal shared-link mode reaches it; every
// account gets "Anna on top"): most of these tests are about the plain strip. The "Anna on top" block
// sets its own mode.
const mockUser = {
    uid: 'u1',
    gold: 100,
    displayName: 'Test user',
    sidebarExpanded: true,
    sidebarNavigationMode: 'sharedLinkSimple',
}
const mockDispatch = jest.fn()
let mockMobileNavigation = false
let mockAssistant
let mockSidebarNumbers
let mockDefaultAssistant
let mockUnmounts = 0
// AT-3119: the order of shell renders (the hook call) and chat mounts, when a test records it.
let mockRenderLog = null
let mockProjectsMap = {}
let mockExtraAssistants = {}
jest.mock('react-redux', () => ({
    shallowEqual: (a, b) => a === b,
    useDispatch: () => mockDispatch,
    useSelector: selector =>
        selector({
            loggedUser: mockUser,
            currentUser: mockUser,
            selectedProjectIndex: -1,
            defaultAssistant: mockDefaultAssistant,
            projectAssistants: { p1: [mockAssistant], ...mockExtraAssistants },
            loggedUserProjectsMap: mockProjectsMap,
            sidebarNumbers: mockSidebarNumbers,
            smallScreenNavigation: mockMobileNavigation,
            ...mockWorkspaceState,
        }),
}))
jest.mock('./useAnnaConversation', () => ({ __esModule: true, default: jest.fn() }))
// AT-3055: the real switcher, recording the props of each instance by variant. Since the composer
// lost its project chip, the assistant picker at the top left is the only one Anna renders.
let mockSwitcherProps = {}
jest.mock('./AnnaProjectSwitcher', () => {
    const actual = jest.requireActual('./AnnaProjectSwitcher')
    const Switcher = actual.default
    return {
        ...actual,
        __esModule: true,
        default: props => {
            mockSwitcherProps[props.variant || 'project'] = props
            return <Switcher {...props} />
        },
    }
})
jest.mock('./AnnaConversation', () => {
    const React = require('react')
    return {
        __esModule: true,
        default: React.forwardRef((props, ref) => {
            mockConversationProps = props
            mockRenderLog?.push('conversation')
            mockAppPane = React.useContext(require('./AnnaAppPaneContext').default)
            const input = React.useRef(null)
            React.useImperativeHandle(ref, () => ({
                scrollToLatest: mockScrollToLatest,
                focusInput: () => input.current?.focus(),
            }))
            React.useEffect(
                () => () => {
                    mockUnmounts++
                },
                []
            )
            return (
                <>
                    <textarea ref={input} aria-label="Persistent conversation" />
                    {props.assistantPicker && <div className="anna-composer-assistant">{props.assistantPicker}</div>}
                </>
            )
        }),
    }
})
// The app views (MCP Apps, e.g. Judy) in the right pane: the frame is a stub that exposes the close
// request a view's own "show in chat" button sends; which app a view belongs to is the real rule.
const mockAppFrames = {}
let mockAppPane
jest.mock('../ChatsView/ChatDV/EditorView/McpAppViews', () => ({
    McpAppFrame: props => {
        mockAppFrames[props.view.viewId] = props
        return <div data-testid={`app-frame-${props.view.viewId}`} />
    },
    mcpAppKey: jest.requireActual('../ChatsView/ChatDV/EditorView/McpAppViews').mcpAppKey,
}))
// Embedded web apps (pre-configured iframe tasks) handed over from their window (AT-2951).
const mockEmbeddedFrames = {}
jest.mock('../UIComponents/FloatModals/IframeModal/EmbeddedAppFrame', () => props => {
    mockEmbeddedFrames[props.url] = props
    return <div data-testid={`embedded-frame-${props.url}`} />
})
jest.mock('../AdminPanel/Assistants/assistantsHelper', () => ({ getAssistant: () => mockAssistant }))
jest.mock('../UIComponents/AssistantVoiceCallProvider', () => ({
    useVoiceCall: () => ({ status: mockCallStatus, voiceSeconds: 0 }),
}))
jest.mock('../../utils/backends/firestore', () => ({
    getDb: () => ({
        runTransaction: fn => mockRunTransaction(fn),
        doc: path => ({
            update: mockUpdate,
            set: mockSet,
            onSnapshot: callback => {
                mockSnapshots[path] = callback
                return () => delete mockSnapshots[path]
            },
        }),
    }),
}))
jest.mock('../../utils/NavigationService', () => ({
    __esModule: true,
    default: { createNavigationProp: () => ({}), navigate: jest.fn() },
}))
jest.mock('../../URLSystem/URLTrigger', () => ({
    __esModule: true,
    default: {
        processUrl: jest.fn().mockResolvedValue(undefined),
        directProcessUrl: jest.fn().mockResolvedValue(undefined),
    },
}))
jest.mock('../../redux/actions', () => ({
    showGlobalSearchPopup: () => ({ type: 'SEARCH' }),
    hideWebSideBar: () => ({ type: 'HIDE_SIDEBAR' }),
    hideFloatPopup: () => ({ type: 'HIDE_FLOAT_POPUP' }),
    showFloatPopup: () => ({ type: 'SHOW_FLOAT_POPUP' }),
    setTopBarWidth: width => ({ type: 'TOP_BAR_WIDTH', width }),
    hideGlobalSearchPopup: () => ({ type: 'HIDE_SEARCH' }),
    setGlobalSearchResults: results => ({ type: 'SEARCH_RESULTS', results }),
    navigateToAllProjectsTasks: options => ({ type: 'ALL_PROJECTS_TASKS', options }),
    storeLoggedUser: user => ({ type: 'LOGGED_USER', user }),
    switchProject: index => ({ type: 'PROJECT', index }),
    updateFeedActiveTab: tab => ({ type: 'FEED_TAB', tab }),
    storeCurrentUser: user => ({ type: 'CURRENT_USER', user }),
    setSelectedTypeOfProject: projectType => ({ type: 'PROJECT_TYPE', projectType }),
    switchShortcutProject: index => ({ type: 'SHORTCUT_PROJECT', index }),
    setSearchText: text => ({ type: 'SEARCH_TEXT', text }),
    resetNotesAmounts: () => ({ type: 'RESET_NOTES_AMOUNTS' }),
    setSelectedSidebarTab: tab => ({ type: 'SIDEBAR_TAB', tab }),
    setTaskViewToggleIndex: index => ({ type: 'TASK_INDEX', index }),
    setTaskViewToggleSection: section => ({ type: 'TASK_SECTION', section }),
}))
// AT-3373: what it clears is pinned in annaActivityReadState.test.js.
jest.mock('./annaActivityReadState', () => ({ markAnnaArtifactUpdatesRead: jest.fn() }))
jest.mock('./annaActivityNavigation', () => ({
    resolveAnnaActivityPath: jest.fn(async path => ({ path })),
    getAnnaTargetErrorMessage: reason => `target:${reason}`,
}))
jest.mock('../../i18n/TranslationService', () => ({
    translate: (text, values = {}) => text.replace(/%{(\w+)}/g, (_, key) => values[key] ?? ''),
    useTranslator: () => {},
}))

const conversation = { id: 'anna_u1', projectId: 'p1', assistantId: 'a1' }
const state = { conversation, loading: false, error: '', retry: jest.fn() }
const scrollView = { current: { scrollTo: jest.fn() } }
const sidebarHeader = () => <LoggedUserSidebarHeader expanded navigation={NavigationService} scrollView={scrollView} />
const WorkspaceNavigationFixture = () => (
    <button aria-label="Show Alldone with chat" onClick={React.useContext(AnnaWorkspaceNavigationContext)} />
)
// Stands in for Alldone's own phone bar (TopBarContainer), which AnnaShell asks for in its phone layout.
const PhoneBarFixture = () =>
    React.useContext(AnnaPhoneLayoutContext) ? (
        <div data-testid="phone-bar">
            <HomeButton />
        </div>
    ) : null
const content = (id, withSidebar = false) => (
    <AnnaShell routeId={id}>
        <WorkspaceNavigationFixture />
        <PhoneBarFixture />
        <AssistantModeButton inline />
        {withSidebar && sidebarHeader()}
        <input aria-label="Real workspace editor" defaultValue="Unsaved note" />
    </AnnaShell>
)

// Desktop shows the screen picker (a menu), mobile the native select.
const screenPicker = () => document.querySelector('.anna-screen-picker')
const selectedSurface = () =>
    screenPicker() ? screenPicker().dataset.surface : document.querySelector('.anna-header-picker select').value
const choose = (selector, value) =>
    act(() => {
        selector.value = value
        selector.dispatchEvent(new Event('change', { bubbles: true }))
    })
const pickScreen = value => {
    fireEvent.click(screenPicker())
    fireEvent.click(document.querySelector(`.anna-screen-menu [data-surface="${value}"]`))
}
const screenOptionValues = () => {
    if (!screenPicker()) return [...document.querySelector('.anna-header-picker select').options].map(o => o.value)
    fireEvent.click(screenPicker())
    const values = [...document.querySelectorAll('.anna-screen-menu [data-surface]')].map(o => o.dataset.surface)
    fireEvent.click(screenPicker())
    return values
}
const selectedSurfaceLabel = () =>
    screenPicker()
        ? screenPicker().querySelector('.anna-screen-picker-label').textContent
        : document.querySelector('.anna-header-picker select').selectedOptions[0].textContent
const screenOptionLabel = value => {
    if (!screenPicker())
        return [...document.querySelector('.anna-header-picker select').options].find(o => o.value === value)
            ?.textContent
    fireEvent.click(screenPicker())
    const label = document.querySelector(`.anna-screen-menu [data-surface="${value}"] strong`)?.textContent
    fireEvent.click(screenPicker())
    return label
}
// The view on screen: Alldone alone, the assistant beside it (Both), or the assistant's card alone.
const shownView = () => {
    const { classList } = document.querySelector('.anna-shell')
    if (classList.contains('anna-fullscreen')) return 'alldone'
    return classList.contains('anna-one-card') ? 'chat' : 'split'
}
const phoneHeaderSelect = () => document.querySelector('.anna-header-picker select')
// Home (AT-3356): in the strip on desktop; on phones in the bar above the chat, or in Alldone's own
// bar while Alldone is in front.
const homeButton = () =>
    document.querySelector('.anna-strip [data-home-button]') ||
    document.querySelector('.anna-phone-bar [data-home-button]') ||
    document.querySelector('[data-testid="phone-bar"] [data-home-button]')
const tasksToday = () => document.querySelector('[data-testid="anna-tasks-today"]')
const withHomeMode = homeMode => {
    mockUser.homeMode = homeMode
}
afterEach(() => {
    delete mockUser.homeMode
})
const chooseSurface = value => {
    const target = value.startsWith('vm:') ? 'vms' : value
    if (screenPicker()) pickScreen(target)
    else choose(document.querySelector('.anna-header-picker select'), target)
    if (value.startsWith('vm:')) {
        const job = mockVmJobs.find(job => job.id === value.slice(3))
        act(() => screen.getByLabelText(job.title).focus())
    }
}
const showChat = () => {
    const select = document.querySelector('.anna-header-picker select')
    if (select) choose(select, 'chat')
    else {
        withHomeMode('assistant')
        fireEvent.click(homeButton())
    }
}
const showWorkspace = () => act(() => setAnnaLayout('split'))
const hideWorkspace = () => act(() => setAnnaLayout('chat'))
const showAlldoneWorkspace = () => fireEvent.click(screen.getByLabelText('Show Alldone with chat'))
const closeAssistant = () => {
    // Phones: Alldone in the header's picker.
    if (phoneHeaderSelect()) return choose(phoneHeaderSelect(), 'alldone')
    if (document.querySelector('[data-testid="phone-bar"]')) return act(() => setAnnaMode(false))
    // Desktop: Alldone in the screen picker from the chat alone; beside a screen the assistant line's
    // button, which leaves the chat and keeps the page.
    if (shownView() === 'chat') return pickScreen('alldone')
    showAlldoneWorkspace()
    const lineButton = document.querySelector('[data-testid="top-bar-assistant-mode"][aria-pressed="true"]')
    if (lineButton) fireEvent.click(lineButton)
    else act(() => setAnnaMode(false))
}

it.each(
    [false, true].flatMap(mobile =>
        [
            ['top bar', 'first open'],
            ['top bar', 'reopen'],
            ['top bar', 'workspace'],
        ]
            .filter(([, start]) => mobile || start !== 'workspace')
            .map(([entry, start]) => [mobile, entry, start])
    )
)('scrolls and focuses within the gesture (mobile: %s) from the %s on %s', (mobile, entry, start) => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({ matches: mobile, addEventListener: jest.fn(), removeEventListener: jest.fn() })
    try {
        if (start === 'first open') setAnnaMode(false)
        render(content(1, true))
        const workspace = screen.getByLabelText('Real workspace editor')
        workspace.value = 'Keep my note'
        if (start === 'reopen') closeAssistant()
        else if (start === 'workspace') showAlldoneWorkspace()
        const previousChat = screen.getByLabelText('Persistent conversation')
        if (previousChat) previousChat.value = 'Keep my chat draft'
        mockScrollToLatest.mockClear()
        const button = document.querySelector('[data-testid="top-bar-assistant-mode"]')
        // A touch screen focuses the conversation only (no keyboard over the chat, 2026-12-11).
        const focused = () =>
            mobile ? document.querySelector('.anna-conversation') : screen.getByLabelText('Persistent conversation')
        act(() => {
            button.click()
            // Assert before React flushes work at the end of act: focus must
            // happen inside the actual handler, while iOS allows the keyboard.
            const chat = screen.getByLabelText('Persistent conversation')
            expect(document.activeElement).toBe(focused())
            expect(chat.closest('section').hasAttribute('inert')).toBe(false)
            expect(mockScrollToLatest).toHaveBeenCalledTimes(1)
        })
        if (previousChat) {
            expect(screen.getByLabelText('Persistent conversation')).toBe(previousChat)
            expect(previousChat.value).toBe('Keep my chat draft')
        }
        expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
        expect(workspace.value).toBe('Keep my note')
        expect(mockUnmounts).toBe(0)
        expect(document.activeElement).toBe(focused())
    } finally {
        window.matchMedia = originalMatchMedia
    }
})

it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
])('handles an async conversation (mobile: %s) with chat focus retained: %s', (mobile, retainFocus) => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({ matches: mobile, addEventListener: jest.fn(), removeEventListener: jest.fn() })
    try {
        setAnnaMode(false)
        useAnnaConversation.mockReturnValue({ ...state, conversation: null, loading: true })
        const view = render(content(1))
        fireEvent.click(document.querySelector('[data-testid="top-bar-assistant-mode"]'))
        expect(document.activeElement).toBe(document.querySelector('.anna-conversation'))
        const workspace = screen.getByLabelText('Real workspace editor')
        if (!retainFocus) act(() => workspace.focus())
        useAnnaConversation.mockReturnValue(state)
        view.rerender(content(1))
        // A touch screen leaves the composer to a tap, so the conversation keeps the focus.
        const chatFocus = mobile
            ? document.querySelector('.anna-conversation')
            : screen.getByLabelText('Persistent conversation')
        expect(document.activeElement).toBe(retainFocus ? chatFocus : workspace)
        // Async scrolling belongs to the real conversation's activation lifecycle,
        // tested in AnnaConversation.test.js; focus remains guarded here.
    } finally {
        window.matchMedia = originalMatchMedia
    }
})

it('scrolls on every deactivate/reactivate cycle via the top bar', () => {
    setAnnaMode(false)
    render(content(1, true))
    for (let cycle = 0; cycle < 3; cycle++) {
        mockScrollToLatest.mockClear()
        fireEvent.click(document.querySelector('[data-testid="top-bar-assistant-mode"]'))
        expect(mockScrollToLatest).toHaveBeenCalledTimes(1)
        expect(document.activeElement).toBe(screen.getByLabelText('Persistent conversation'))
        closeAssistant()
    }
})

it('preserves editors and the selected surface while hiding the workspace, including background browser activity', () => {
    render(content(1))
    const workspace = screen.getByLabelText('Real workspace editor')
    const chat = screen.getByLabelText('Persistent conversation')
    chat.value = 'Keep my message'
    workspace.value = 'Keep my note'
    chooseSurface('browser')
    hideWorkspace()
    expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    expect(screen.getByLabelText('Alldone workspace').hasAttribute('inert')).toBe(true)
    expect(mockBrowserProps.active).toBe(false)
    startBrowserActivity('background', 'brun_new')
    expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    showWorkspace()
    expect(selectedSurface()).toBe('browser')
    expect(mockBrowserProps.active).toBe(true)
    expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
    expect(workspace.value).toBe('Keep my note')
    expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
    expect(chat.value).toBe('Keep my message')
    expect(mockUnmounts).toBe(0)
})

it('does not select a background browser while the user has hidden the Alldone workspace', () => {
    render(content(1))
    hideWorkspace()
    startBrowserActivity()
    showWorkspace()
    expect(selectedSurface()).toBe('alldone')
})

it.each(['browser', 'vm:vm1'])('returns to the same Alldone page when closing chat from %s', surface => {
    mockVmJobs = [{ id: 'vm1', projectId: 'p1', objectId: 't1', title: 'Launch report', status: 'running' }]
    render(content(1))
    const workspace = screen.getByLabelText('Real workspace editor')
    chooseSurface(surface)
    closeAssistant()
    expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
    expect(document.querySelector('.anna-workspace').getAttribute('aria-hidden')).toBe('false')
    act(() => setAnnaMode(true))
    expect(selectedSurface()).toBe('alldone')
    expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
    expect(URLTrigger.processUrl).not.toHaveBeenCalled()
})

it('defers assistant presentation in chat-only mode until the user opens it', async () => {
    const view = render(content(1))
    hideWorkspace()
    useAnnaConversation.mockReturnValue({
        ...state,
        conversation: {
            ...conversation,
            annaPresentation: {
                id: 'hidden-presentation',
                view: 'notes',
                path: '/projects/notes/all',
                title: 'Notes',
                createdAt: Date.now(),
            },
        },
    })
    view.rerender(content(1))
    expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    expect(document.querySelector('.anna-conversation .anna-pending')).toBeTruthy()
    await act(async () => screen.getByText('Open').click())
    expect(URLTrigger.processUrl).toHaveBeenCalledWith({}, '/projects/notes/all')
    expect(document.querySelector('.anna-chat-only')).toBeNull()
})

it('shows an empty VM workspace without a session dropdown', () => {
    render(content(1))
    chooseSurface('vms')
    expect(document.querySelector('.anna-vms').textContent).toContain('No VM sessions yet')
    expect(screenOptionValues()).toEqual(['alldone', 'browser', 'vms'])
    expect(document.querySelector('.anna-vms select')).toBeNull()
})

it('frames the workspace with the assistant accent only while a tool changes it (AT-2911, AT-2926)', async () => {
    render(content(1))
    const stage = document.querySelector('.anna-stage')
    const label = () => document.querySelector('.anna-working-label')
    expect(stage.classList.contains('anna-stage-working')).toBe(false)
    expect(label()).toBeNull()
    const report = (changingWorkspace, chatId = 'anna_u1') =>
        act(async () =>
            mockConversationProps.onWorkStateChange({
                projectId: 'p1',
                chatId,
                busy: true,
                changingWorkspace,
                completedRequests: [],
            })
        )
    // Busy without a workspace-changing tool call (thinking, streaming): default edge.
    await report(false)
    expect(stage.classList.contains('anna-stage-working')).toBe(false)
    expect(label()).toBeNull()
    await report(true)
    expect(stage.classList.contains('anna-stage-working')).toBe(true)
    expect(label().textContent).toBe('Carl Code Mentor is working here')
    await report(false)
    expect(stage.classList.contains('anna-stage-working')).toBe(false)
    expect(label()).toBeNull()
    // Another conversation's tool call never lights this workspace.
    await report(true, 'other')
    expect(label()).toBeNull()
    // Sending a message alone is not a tool call.
    await act(async () => mockConversationProps.onSendingChange(true))
    expect(stage.classList.contains('anna-stage-working')).toBe(false)
    expect(label()).toBeNull()
    // Hidden workspace: nothing to frame.
    await report(true)
    expect(label()).toBeTruthy()
    hideWorkspace()
    expect(label()).toBeNull()
})

it('saves keyboard resizing independently of pane visibility', () => {
    render(content(1))
    const divider = document.querySelector('.anna-divider')
    const initial = Number(divider.getAttribute('aria-valuenow'))
    act(() => divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    expect(Number(divider.getAttribute('aria-valuenow'))).toBe(initial + 20)
    expect(window.localStorage.getItem('anna-chat-width:u1')).toBe(String(initial + 20))
    hideWorkspace()
    showWorkspace()
    expect(Number(divider.getAttribute('aria-valuenow'))).toBe(initial + 20)
})

// AT-3310: on the iPhone Duo's inner display Both starts split at the fold (475.5px; jsdom's layout
// is the whole window, so the chat starts at 468.5px), and the divider drags from there: by touch,
// by keyboard, and two taps put it back on the fold.
describe('the divider at the iPhone Duo fold', () => {
    const originalHeight = window.innerHeight
    const originalMatchMedia = window.matchMedia
    const FOLD_WIDTH = 475.5 - 7
    beforeEach(() => {
        window.innerWidth = 951
        window.innerHeight = 669
        window.matchMedia = query => ({
            matches: query === '(pointer: coarse)',
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
            addListener: jest.fn(),
            removeListener: jest.fn(),
        })
        HTMLElement.prototype.setPointerCapture = jest.fn(function (id) {
            this.__capture = id
        })
        HTMLElement.prototype.hasPointerCapture = jest.fn(function (id) {
            return this.__capture === id
        })
        HTMLElement.prototype.releasePointerCapture = jest.fn(function () {
            this.__capture = undefined
        })
    })
    afterEach(() => {
        window.innerHeight = originalHeight
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
        delete HTMLElement.prototype.setPointerCapture
        delete HTMLElement.prototype.hasPointerCapture
        delete HTMLElement.prototype.releasePointerCapture
    })
    const divider = () => document.querySelector('.anna-divider')
    const pointer = (type, clientX) =>
        act(() => {
            const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 })
            Object.defineProperty(event, 'pointerId', { value: 7 })
            divider().dispatchEvent(event)
        })

    it('is a focusable, enabled separator starting on the fold', () => {
        setAnnaLayout('split')
        render(content(1))
        expect(document.querySelector('.anna-shell').classList.contains('anna-on-fold')).toBe(true)
        expect(divider().getAttribute('tabindex')).toBe('0')
        expect(divider().getAttribute('aria-disabled')).toBeNull()
        expect(Number(divider().getAttribute('aria-valuenow'))).toBe(FOLD_WIDTH)
        expect(Number(divider().getAttribute('aria-valuemax'))).toBe(951 - 14 - 320)
        expect(divider().dataset.atFold).toBe('true')
    })

    it('drags by touch from where the finger took it, and two taps return it to the fold', () => {
        setAnnaLayout('split')
        render(content(1))
        // The finger lands 10px right of the chat's edge, on the divider's touch area.
        pointer('pointerdown', FOLD_WIDTH + 10)
        expect(divider().classList.contains('anna-divider-dragging')).toBe(true)
        pointer('pointermove', FOLD_WIDTH + 10 - 60)
        expect(Number(divider().getAttribute('aria-valuenow'))).toBe(FOLD_WIDTH - 60)
        pointer('pointerup', FOLD_WIDTH + 10 - 60)
        expect(divider().classList.contains('anna-divider-dragging')).toBe(false)
        expect(divider().dataset.atFold).toBe('false')
        expect(window.localStorage.getItem('anna-chat-fold-shift:u1')).toBe('-60')
        // The desktop's saved width is untouched.
        expect(window.localStorage.getItem('anna-chat-width:u1')).toBe('420')
        const at = FOLD_WIDTH - 60 + 7
        pointer('pointerdown', at)
        pointer('pointerup', at)
        pointer('pointerdown', at)
        pointer('pointerup', at)
        expect(Number(divider().getAttribute('aria-valuenow'))).toBe(FOLD_WIDTH)
        expect(window.localStorage.getItem('anna-chat-fold-shift:u1')).toBeNull()
    })

    it('moves by keyboard and snaps back near the fold', () => {
        setAnnaLayout('split')
        render(content(1))
        const key = name =>
            act(() => divider().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })))
        key('ArrowRight')
        expect(Number(divider().getAttribute('aria-valuenow'))).toBe(FOLD_WIDTH + 20)
        key('ArrowLeft')
        expect(divider().dataset.atFold).toBe('true')
        key('End')
        expect(Number(divider().getAttribute('aria-valuenow'))).toBe(951 - 14 - 320)
        key('Home')
        expect(Number(divider().getAttribute('aria-valuenow'))).toBe(340)
    })
})

it.each(['edit', 'zoom'])('cancels pending result navigation when the user chooses to %s', async action => {
    jest.useFakeTimers()
    const visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const change = {
        id: 'saved1',
        projectId: 'p1',
        objectId: 'task1',
        type: 'task',
        change: 'created',
        path: '/projects/p1/tasks/task1/properties',
        expiresAt: Date.now() + 120000,
    }
    useAnnaConversation.mockReturnValue({ ...state, conversation: { ...conversation, annaWorkspaceChanges: [change] } })
    try {
        render(content(1))
        await act(async () => {})
        if (action === 'edit') {
            act(() =>
                screen
                    .getByLabelText('Real workspace editor')
                    .dispatchEvent(new Event('pointerdown', { bubbles: true }))
            )
        } else act(() => setAnnaMode(false))
        for (let i = 0; i < 12; i++) await act(async () => jest.advanceTimersByTime(75))
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-reveal-ring')).toBeNull()
    } finally {
        visibility.mockRestore()
        jest.useRealTimers()
    }
})

it('still supports a legacy saved-object cue without a list route', async () => {
    jest.useFakeTimers()
    const visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const change = {
        id: 'saved1',
        projectId: 'p1',
        objectId: 'task1',
        type: 'task',
        change: 'updated',
        path: '/projects/p1/tasks/task1/properties',
        expiresAt: Date.now() + 120000,
    }
    useAnnaConversation.mockReturnValue({ ...state, conversation: { ...conversation, annaWorkspaceChanges: [change] } })
    try {
        render(content(1))
        await act(async () => {})
        for (let i = 0; i < 10; i++) await act(async () => jest.advanceTimersByTime(75))
        expect(URLTrigger.processUrl).toHaveBeenCalledWith({}, change.path)
        expect(document.querySelector('.anna-reveal-ring')).toBeNull()
    } finally {
        visibility.mockRestore()
        jest.useRealTimers()
    }
})

it.each(['mounted', 'delayed', 'missing', 'interrupted'])(
    'keeps a created task in its list when the row is %s',
    async outcome => {
        jest.useFakeTimers()
        const visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
        const change = {
            id: 'saved1',
            projectId: 'p1',
            objectId: 'task1',
            type: 'task',
            change: 'created',
            path: '/projects/p1/tasks/task1/properties',
            listPath: '/projects/p1/user/assistant1/tasks/open',
            expiresAt: Date.now() + 120000,
        }
        useAnnaConversation.mockReturnValue({
            ...state,
            conversation: { ...conversation, annaWorkspaceChanges: [change] },
        })
        try {
            render(content(1))
            await act(async () => {})
            for (let i = 0; i < 10; i++) await act(async () => jest.advanceTimersByTime(75))
            expect(URLTrigger.processUrl.mock.calls.map(call => call[1])).toEqual([change.listPath])
            if (outcome === 'mounted') {
                // A fresh list subscription delivers its row after navigation.
                const row = document.createElement('div')
                Object.assign(row.dataset, { annaObjectType: 'task', annaObjectId: 'task1', annaProjectId: 'p1' })
                row.getBoundingClientRect = () => ({ width: 200, height: 40 })
                document.querySelector('.anna-workspace-content').append(row)
            } else if (outcome === 'interrupted') {
                act(() =>
                    screen
                        .getByLabelText('Real workspace editor')
                        .dispatchEvent(new Event('pointerdown', { bubbles: true }))
                )
            }
            for (let i = 0; i < 40; i++) await act(async () => jest.advanceTimersByTime(75))
            expect(URLTrigger.processUrl.mock.calls.map(call => call[1])).toEqual([change.listPath])
            if (outcome === 'delayed') {
                const row = document.createElement('div')
                Object.assign(row.dataset, { annaObjectType: 'task', annaObjectId: 'task1', annaProjectId: 'p1' })
                row.getBoundingClientRect = () => ({ width: 200, height: 40 })
                document.querySelector('.anna-workspace-content').append(row)
                for (let i = 0; i < 10; i++) await act(async () => jest.advanceTimersByTime(75))
                expect(URLTrigger.processUrl.mock.calls.map(call => call[1])).toEqual([change.listPath])
            }
        } finally {
            visibility.mockRestore()
            jest.useRealTimers()
        }
    }
)

it.each(['home', 'browser'])(
    'finishes a reveal at %s, retaining assistant mode, the chat draft and manual surface selection',
    async destination => {
        jest.useFakeTimers()
        const visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
        const geometry = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
            // The shell's layout keeps a desktop width, or the chat and Alldone no longer fit side by side.
            if (this.classList.contains('anna-layout')) {
                return { left: 0, top: 56, right: 1440, bottom: 900, width: 1440, height: 844 }
            }
            return { left: 400, top: 100, right: 1000, bottom: 500, width: 600, height: 400 }
        })
        const change = {
            id: 'saved1',
            projectId: 'p1',
            objectId: 'task1',
            type: 'task',
            change: 'created',
            path: '/projects/p1/tasks/task1/properties',
            expiresAt: Date.now() + 120000,
            triggerMessageId: 'request1',
        }
        useAnnaConversation.mockReturnValue({
            ...state,
            conversation: { ...conversation, annaWorkspaceChanges: [change] },
        })
        try {
            render(
                <AnnaShell routeId={1}>
                    <div data-anna-object-type="task" data-anna-project-id="p1" data-anna-object-id="task1">
                        Saved task
                    </div>
                </AnnaShell>
            )
            await act(async () => {
                mockConversationProps.onSendingChange(true)
                mockConversationProps.onWorkStateChange({
                    projectId: 'p1',
                    chatId: 'anna_u1',
                    busy: false,
                    completedRequests: ['request1'],
                })
            })
            screen.getByLabelText('Persistent conversation').value = 'Unsent next message'
            for (let i = 0; i < 80; i++) await act(async () => jest.advanceTimersByTime(50))
            expect(URLTrigger.processUrl).not.toHaveBeenCalled()
            if (destination === 'browser') chooseSurface('browser')
            await act(async () => mockConversationProps.onSendingChange(false))
            if (destination === 'home') expect(URLTrigger.processUrl).toHaveBeenCalledWith({}, '/projects/tasks/open')
            else expect(URLTrigger.processUrl).not.toHaveBeenCalled()
            expect(document.querySelector('.anna-zoom-active')).toBeTruthy()
            expect(screen.getByLabelText('Persistent conversation').value).toBe('Unsent next message')
        } finally {
            visibility.mockRestore()
            geometry.mockRestore()
            jest.useRealTimers()
        }
    }
)

const JSDOM_WINDOW_WIDTH = window.innerWidth
afterEach(() => {
    window.innerWidth = JSDOM_WINDOW_WIDTH
})

beforeEach(() => {
    // Wide enough for the chat beside Alldone at a desktop's usual size (useAnnaChatWidth's splitFits).
    window.innerWidth = 1440
    mockWorkspaceState = {}
    mockMobileNavigation = false
    mockSidebarNumbers = {}
    global.IS_REACT_ACT_ENVIRONMENT = true
    window.localStorage.clear()
    setAnnaMode(true)
    mockAssistant = { uid: 'a1', displayName: 'Carl Code Mentor' }
    mockDefaultAssistant = { uid: 'anna', displayName: 'Anna Alldone' }
    mockProjectsMap = {}
    mockExtraAssistants = {}
    mockUnmounts = 0
    mockRenderLog = null
    mockBrowserProps = null
    mockConversationProps = null
    mockSwitcherProps = {}
    mockTransactionState = {}
    mockTakeoverProps = null
    mockTakeoverMounts = 0
    mockVmJobs = []
    mockVmError = false
    jest.clearAllMocks()
    mockReleaseBrowser.mockResolvedValue(undefined)
    mockRunTransaction.mockImplementation(fn =>
        fn({ get: async () => ({ data: () => mockTransactionState }), set: mockSet })
    )
    useAnnaConversation.mockReturnValue(state)
})

const startBrowserActivity = (commentId = 'answer1', runId = 'brun_1') => {
    act(() =>
        mockSnapshots['users/u1/private/annaBrowser']({
            exists: true,
            data: () => ({
                runId,
                updatedAt: Date.now(),
                activity: { projectId: 'p1', objectId: 'anna_u1', objectType: 'topics', commentId },
            }),
        })
    )
    return status =>
        act(() =>
            mockSnapshots[`chatComments/p1/topics/anna_u1/comments/${commentId}`]({
                exists: true,
                data: () => ({ assistantRun: { status }, isLoading: status === 'running' }),
            })
        )
}

it('returns to the same Alldone view only when the browsing request finishes, including a reused browser', () => {
    const visible = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    try {
        render(content(1))
        const input = screen.getByLabelText('Real workspace editor')
        input.value = 'Unsent edit'
        const update = startBrowserActivity()
        update('running')
        expect(String(selectedSurface() === 'browser')).toBe('true')
        update('awaiting_user')
        expect(String(selectedSurface() === 'browser')).toBe('true')
        update('completed')
        expect(String(selectedSurface() === 'alldone')).toBe('true')
        expect(screen.getByLabelText('Real workspace editor')).toBe(input)
        expect(input.value).toBe('Unsent edit')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        const second = startBrowserActivity('answer2')
        expect(String(selectedSurface() === 'browser')).toBe('true')
        second('completed')
        expect(String(selectedSurface() === 'alldone')).toBe('true')
    } finally {
        visible.mockRestore()
    }
})

it.each(['manual', 'control', 'gesture', 'vm'])('preserves the user’s %s choice when browsing finishes', choice => {
    const visible = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    try {
        mockVmJobs = [{ id: 'vm1', projectId: 'p1', objectId: 't1', title: 'Launch report', status: 'initiated' }]
        render(content(1))
        const update = startBrowserActivity()
        update('running')
        if (choice === 'control') act(() => mockBrowserProps.onControlChange(true))
        else if (choice === 'gesture')
            act(() =>
                document
                    .querySelector('.anna-browser-surface')
                    .dispatchEvent(new Event('pointerdown', { bubbles: true }))
            )
        else chooseSurface(choice === 'manual' ? 'browser' : 'vm:vm1')
        update('completed')
        expect(String(selectedSurface() === 'alldone')).toBe('false')
        if (choice === 'control') {
            act(() => mockBrowserProps.onSessionEnded('brun_1'))
            expect(String(selectedSurface() === 'browser')).toBe('true')
        }
    } finally {
        visible.mockRestore()
    }
})

it('ignores completion from a superseded browser and returns when the current session ends', () => {
    const visible = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    try {
        render(content(1))
        startBrowserActivity()
        const late = mockSnapshots['chatComments/p1/topics/anna_u1/comments/answer1']
        startBrowserActivity('answer2', 'brun_2')
        act(() => late({ data: () => ({ assistantRun: { status: 'completed' } }) }))
        act(() => mockBrowserProps.onSessionEnded('brun_1'))
        expect(String(selectedSurface() === 'browser')).toBe('true')
        act(() => mockBrowserProps.onSessionEnded('brun_2'))
        expect(String(selectedSurface() === 'alldone')).toBe('true')
    } finally {
        visible.mockRestore()
    }
})

it('places the screen picker on the right stage bar in split mode and keeps the focus task and screen picker in the header in chat-only mode', () => {
    render(content(1))
    expect(document.querySelector('.anna-header')).toBeNull()
    expect(screenPicker().closest('.anna-stage-bar')).toBeTruthy()
    // AT-3042's fullscreen and close controls and AT-3045's select belong to the phone header; on
    // desktop the strip and the screen picker do their work.
    expect(screen.getByLabelText('Close assistant chat')).toBeNull()
    expect(document.querySelector('.anna-header-expand')).toBeNull()
    expect(document.querySelector('.anna-header-picker')).toBeNull()
    expect(document.querySelector('.anna-header-tasks')).toBeNull()
    // Beside Alldone the focus task is on screen already; the chat alone shows it left-aligned.
    expect(document.querySelector('[data-testid="anna-focus-task"]')).toBeNull()
    hideWorkspace()
    // Two columns in chat-only header: the focus task takes all freed left space, the controls stay pinned right.
    expect([...document.querySelector('.anna-header').children].map(cell => cell.className)).toEqual([
        'anna-header-left',
        'anna-header-right',
    ])
    expect(document.querySelector('.anna-header-left [data-testid="anna-switch-to-app"]')).toBeNull()
    expect(document.querySelector('.anna-header-left [data-testid="anna-focus-task"]')).toBeTruthy()
    expect(screenPicker().closest('.anna-header-right')).toBeTruthy()
    showWorkspace()
    expect(document.querySelector('[data-testid="anna-focus-task"]')).toBeNull()
    expect(document.querySelector('.anna-shell > .anna-strip')).toBeTruthy()
    expect(shownView()).toBe('split')

    hideWorkspace()
    expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    expect(shownView()).toBe('chat')
    expect(shownView()).not.toBe('split')
    expect(screenPicker()).toBeTruthy()
    showWorkspace()
    expect(document.querySelector('.anna-chat-only')).toBeNull()
    expect(shownView()).toBe('split')
})

it('gives the phone Alldone’s bar with Home on top and the chat header as second line', () => {
    const originalMatchMedia = window.matchMedia
    mockMobileNavigation = true
    window.matchMedia = () => ({
        matches: mockMobileNavigation,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    })
    try {
        mockSidebarNumbers = { p1: { u1: 4 } }
        render(content(1))
        const header = document.querySelector('.anna-header')
        // First line: Alldone's phone bar with the Home button; second line: the chat header.
        expect(document.querySelector('.anna-phone-bar').nextElementSibling).toBe(header)
        expect(homeButton().closest('.anna-phone-bar')).toBeTruthy()
        expect([...header.children].map(cell => cell.className)).toEqual(['anna-header-left', 'anna-header-right'])
        // The open tasks and the focus task take the left column.
        expect(header.classList.contains('anna-header-phone')).toBe(true)
        expect(header.querySelector('.anna-header-left .anna-brand')).toBeNull()
        expect(header.querySelector('.anna-header-left [data-testid="anna-focus-task"]')).toBeTruthy()
        expect(document.querySelector('.anna-shell').classList.contains('anna-mobile-chat')).toBe(true)
        // No close control: Alldone in the picker leaves the chat (AT-3356).
        expect(screen.getByLabelText('Close assistant chat')).toBeNull()
        expect(document.querySelector('.anna-header-tasks')).toBeNull()
        // The picker at the far right: the assistant, Alldone and the screens, with a downward chevron.
        const right = header.querySelector('.anna-header-right')
        const picker = right.querySelector('.anna-header-picker')
        expect(right.lastElementChild).toBe(picker)
        expect(screenOptionValues()).toEqual(['chat', 'alldone', 'browser', 'vms'])
        expect(selectedSurface()).toBe('chat')
        expect(selectedSurfaceLabel()).toBe('Chat')
        // Icon glyphs: chevron-right is U+E932, chevron-down U+E930.
        expect(picker.querySelector('.anna-header-picker-chevron').getAttribute('aria-hidden')).toBe('true')
        expect(picker.querySelector('.anna-header-picker-chevron').textContent).toBe('\ue930')
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

// AT-3056: the phone's second line gives the focus task the room. The assistant shows only as its
// avatar (the labels keep the full name; with another assistant to pick, the avatar opens the picker)
// and the screen picker by the chosen view's icon over a transparent native select; desktop keeps
// the name, its picker and the screen menu.
describe('the compact phone chat header (AT-3056)', () => {
    const withPhone = (phone, run) => {
        const originalMatchMedia = window.matchMedia
        window.matchMedia = () => ({ matches: phone, addEventListener: jest.fn(), removeEventListener: jest.fn() })
        try {
            run()
        } finally {
            if (originalMatchMedia) window.matchMedia = originalMatchMedia
            else delete window.matchMedia
        }
    }
    const pickerIcon = () => document.querySelector('.anna-header-picker-icon')
    const select = () => document.querySelector('.anna-header-picker select')
    const left = () => document.querySelector('.anna-header-left')
    // Two assistants to choose from: "Automatic" (Anna) and Alldone Product's own (Alldone CTO).
    const withSecondAssistant = run => {
        Object.assign(mockUser, { defaultProjectId: 'p1', projectIds: ['p1', 'p2'] })
        mockProjectsMap = {
            p1: { id: 'p1', name: 'Home', userIds: ['u1'] },
            p2: { id: 'p2', name: 'Alldone Product', userIds: ['u1'], assistantId: 'cto' },
        }
        mockExtraAssistants = { p2: [{ uid: 'cto', displayName: 'Alldone CTO' }] }
        try {
            run()
        } finally {
            delete mockUser.defaultProjectId
            delete mockUser.projectIds
        }
    }

    it('shows the left-aligned focus task in the header and opens the assistant picker from the composer', () => {
        withPhone(true, () =>
            withSecondAssistant(() => {
                setAnnaMode(true)
                render(content(1))
                expect(document.querySelector('.anna-header').classList.contains('anna-header-phone')).toBe(true)
                // Left side of phone header holds the focus task directly (no Switch to app button).
                expect(left().querySelector('[data-testid="anna-switch-to-app"]')).toBeNull()
                expect(left().querySelector('[data-testid="anna-focus-task"]')).toBeTruthy()
                // The assistant picker lives in the composer left of "+", opening upwards.
                const picker = document.querySelector('.anna-composer-assistant .anna-assistant-picker-composer')
                expect(picker).toBeTruthy()
                expect(picker.querySelector('.anna-small-avatar').textContent).toBe('A')
                expect(picker.querySelector('.anna-brand').textContent).toBe('Anna Alldone')
                const chevron = picker.querySelector('.anna-assistant-picker-chevron')
                expect(chevron.getAttribute('aria-hidden')).toBe('true')
                expect(chevron.textContent).toBe(getIconGlyph('chevron-down'))
                expect(picker.getAttribute('aria-label')).toBe('Assistant: Anna Alldone')
                expect(picker.title).toBe('Assistant: Anna Alldone – Choose assistant for this chat')
                expect(picker.getAttribute('aria-haspopup')).toBe('dialog')
                expect(mockSwitcherProps.assistant.position).toEqual(['top', 'bottom'])
                // A tap opens the assistant picker, and a pick switches the chat.
                fireEvent.click(picker)
                expect(picker.getAttribute('aria-expanded')).toBe('true')
                const rows = [...document.querySelectorAll('.anna-project-option')]
                expect(rows.map(row => row.querySelector('strong').textContent)).toEqual([
                    'Anna Alldone',
                    'Alldone CTO',
                ])
                fireEvent.click(rows[1])
                expect(useAnnaConversation.mock.calls.at(-1)[1].projectId).toBe('p2')
            })
        )
    })

    it('keeps the composer assistant picker visible but unavailable during a call', () => {
        withPhone(true, () =>
            withSecondAssistant(() => {
                mockCallStatus = 'connected'
                try {
                    render(content(1))
                    const picker = document.querySelector('.anna-composer-assistant .anna-assistant-picker-composer')
                    expect(picker.disabled).toBe(true)
                    expect(picker.querySelector('.anna-small-avatar')).toBeTruthy()
                    expect(picker.title).toBe('Finish the call and stay online to change the assistant')
                } finally {
                    mockCallStatus = 'idle'
                }
            })
        )
    })

    it('shows the static assistant identity in the composer when there is nothing else to pick', () => {
        withPhone(true, () => {
            mockDefaultAssistant = { uid: 'anna', displayName: 'Maximiliane Alexandra von Hohenzollern' }
            render(content(1))
            expect(left().querySelector('[data-testid="anna-focus-task"]')).toBeTruthy()
            const identity = document.querySelector('.anna-composer-assistant .anna-composer-assistant-static')
            expect(identity.title).toBe('Maximiliane Alexandra von Hohenzollern')
            expect(identity.querySelector('.anna-brand').textContent).toBe('Maximiliane Alexandra von Hohenzollern')
            expect(document.querySelector('.anna-assistant-picker')).toBeNull()
        })
    })

    it('shows the chosen view as an icon and keeps every choice in the native select', () => {
        withPhone(true, () => {
            render(content(1))
            const picker = document.querySelector('.anna-header-picker')
            expect(picker.closest('.anna-header-right').lastElementChild).toBe(picker)
            expect(select().getAttribute('aria-label')).toBe('Workspace')
            expect(pickerIcon().getAttribute('aria-hidden')).toBe('true')
            expect(pickerIcon().textContent).toBe(getIconGlyph('message-circle'))
            expect(picker.title).toBe('Chat')
            // No visible text beside the icons: the labels live in the select's options.
            expect([...picker.children].filter(node => node.tagName === 'SPAN').map(node => node.textContent)).toEqual([
                getIconGlyph('message-circle'),
                getIconGlyph('chevron-down'),
            ])
            // AT-3056 follow-up: the same chevron as the assistant picker on the left (class and size).
            const chevron = picker.querySelector('.anna-header-picker-chevron')
            expect(chevron.classList.contains('anna-assistant-picker-chevron')).toBe(true)
            expect(chevron.querySelector('[style]').style.fontSize).toBe('16px')
            expect([...select().options].map(option => option.textContent)).toEqual([
                'Chat',
                'Alldone',
                'Browser',
                'VMs',
            ])

            choose(select(), 'browser')
            expect(select().value).toBe('browser')
            expect(pickerIcon().textContent).toBe(getIconGlyph('globe'))
            expect(document.querySelector('.anna-header-picker').title).toBe('Browser')

            choose(select(), 'vms')
            expect(pickerIcon().textContent).toBe(getIconGlyph('terminal'))

            choose(select(), 'chat')
            expect(select().value).toBe('chat')
            expect(document.querySelector('.anna-mobile-chat')).toBeTruthy()
            expect(pickerIcon().textContent).toBe(getIconGlyph('message-circle'))
        })
    })

    it('keeps the desktop header free of the assistant picker and puts it in the composer', () => {
        withPhone(false, () =>
            withSecondAssistant(() => {
                setAnnaLayout('chat')
                render(content(1))
                const header = document.querySelector('.anna-header')
                expect(header.classList.contains('anna-header-phone')).toBe(false)
                expect(left().querySelector('.anna-assistant-picker')).toBeNull()
                const picker = document.querySelector('.anna-composer-assistant .anna-assistant-picker-composer')
                expect(picker.querySelector('.anna-brand').textContent).toBe('Anna Alldone')
                expect(picker.querySelector('.anna-assistant-picker-chevron')).toBeTruthy()
                expect(document.querySelector('.anna-header-picker')).toBeNull()
                expect(screenPicker()).toBeTruthy()
            })
        )
    })

    it('keeps the desktop assistant name in the composer when there is nothing else to pick', () => {
        withPhone(false, () => {
            render(content(1))
            expect(document.querySelector('.anna-composer-assistant .anna-brand').textContent).toBe('Anna Alldone')
        })
    })
})

it('leaves the chat on a phone once the top bar’s own controls have acted, but not for Home', async () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
    try {
        withHomeMode('assistant')
        render(content(1))
        fireEvent.click(homeButton())
        await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
        expect(document.querySelector('.anna-zoom-active.anna-mobile-chat')).toBeTruthy()
        mockPhoneBarPresses = 0
        fireEvent.click(screen.getByLabelText('Phone bar updates'))
        // The control acted while its bar was still there (the menu opens the sidebar this way) ...
        expect(mockPhoneBarPresses).toBe(1)
        // ... and only then the chat gives way to the app.
        await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(window.location.search).not.toContain('assistant')
        expect(document.querySelector('.anna-phone-bar')).toBeNull()
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it('shows Alldone in front on a phone under its own bar, whose Home brings the chat back', () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
    try {
        withHomeMode('assistant')
        render(content(1))
        const chat = screen.getByLabelText('Persistent conversation')
        chat.value = 'Keep my draft'
        showAlldoneWorkspace()
        expect(document.querySelector('.anna-mobile-workspace')).toBeTruthy()
        // One bar: Alldone's own, which carries Home, instead of the shell's bar and chat header.
        expect(document.querySelector('.anna-header')).toBeNull()
        expect(document.querySelector('.anna-phone-bar')).toBeNull()
        expect(homeButton().closest('[data-testid="phone-bar"]')).toBeTruthy()
        fireEvent.click(homeButton())
        expect(document.querySelector('.anna-mobile-chat')).toBeTruthy()
        expect(document.querySelector('.anna-header')).toBeTruthy()
        expect(window.location.search).toContain('assistant=chat')
        expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
        expect(chat.value).toBe('Keep my draft')
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

// iPhone Duo, 2026-12-11: on a touch screen the composer's keyboard would cover the conversation
// that just opened, so entering focuses the conversation and leaves the composer to a tap.
// The queries are what the iOS shell answered on the iPhone Duo simulator: touch first, with a fine
// pointer and hover reported as available too.
it('leaves the composer unfocused when entering on a touch screen, at every width', () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = query => ({
        matches: ['(pointer: coarse)', '(hover: none)', '(any-pointer: fine)', '(any-hover: hover)'].includes(query),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    })
    try {
        setAnnaMode(false)
        render(content(1))
        fireEvent.click(document.querySelector('[data-testid="top-bar-assistant-mode"]'))
        expect(document.querySelector('.anna-zoom-active')).toBeTruthy()
        expect(document.activeElement).toBe(document.querySelector('.anna-conversation'))
        expect(document.activeElement).not.toBe(screen.getByLabelText('Persistent conversation'))
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

// Since 2026-12-11 a phone no longer types right away: the keyboard covered the chat it opened
// (`opensOnScreenKeyboard`), so the conversation takes the focus and the composer waits for a tap.
it('enters the assistant on a phone from Home with the chat in front, like the assistant line', () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
    try {
        setAnnaMode(false)
        withHomeMode('assistant')
        render(content(1))
        expect(shownView()).toBe('alldone')
        fireEvent.click(homeButton())
        expect(document.querySelector('.anna-zoom-active.anna-mobile-chat')).toBeTruthy()
        expect(window.location.search).toContain('assistant=1')
        expect(document.activeElement).toBe(document.querySelector('.anna-conversation'))
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it.each([
    ['desktop', 'split'],
    ['desktop', 'chat-only'],
    ['mobile', 'chat'],
    ['mobile', 'browser'],
])('closes Anna on %s from %s without losing drafts or the current page', (device, start) => {
    const originalMatchMedia = window.matchMedia
    mockMobileNavigation = device === 'mobile'
    window.matchMedia = () => ({
        matches: mockMobileNavigation,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    })
    try {
        window.history.replaceState({}, '', '/projects/p1/notes/n1?assistant=1&filter=open#draft')
        render(content(1))
        const editor = screen.getByLabelText('Real workspace editor')
        const chat = screen.getByLabelText('Persistent conversation')
        editor.value = 'Keep my workspace draft'
        chat.value = 'Keep my unsent message'
        if (start === 'chat-only') act(() => setAnnaLayout('chat'))
        else if (start === 'browser') chooseSurface('browser')

        closeAssistant()

        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(window.location.pathname).toBe('/projects/p1/notes/n1')
        expect(window.location.search).toBe('?filter=open')
        expect(window.location.hash).toBe('#draft')
        expect(screen.getByLabelText('Real workspace editor')).toBe(editor)
        expect(editor.value).toBe('Keep my workspace draft')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()

        act(() => setAnnaMode(true))
        expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
        expect(chat.value).toBe('Keep my unsent message')
        expect(mockUnmounts).toBe(0)
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it('shows surface selection without manual Alldone control switches', () => {
    render(content(1))
    expect(screenPicker().textContent).toContain('Alldone')
    fireEvent.click(screenPicker())
    const menu = document.querySelector('.anna-screen-menu')
    expect(menu.textContent).toContain('Alldone')
    expect(menu.textContent).toContain('Browser')
    expect(menu.textContent).not.toContain('Take control')
    expect(menu.textContent).not.toContain('Let Carl Code Mentor continue')
    fireEvent.click(screenPicker())
    expect(screenPicker().getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.anna-shell > .anna-header')).toBeNull()
    expect(document.querySelector('.anna-conversation > .anna-header')).toBeNull()
    expect(document.querySelector('.anna-stage > .anna-stage-bar')).toBeTruthy()
    expect(document.querySelector('.anna-stage > .anna-stage-bar').textContent).not.toContain('Looking at:')
})

it('opens running VMs without remounting the chat or workspace and keeps focus on the selected VM', async () => {
    mockVmJobs = [{ id: 'vm1', projectId: 'p1', objectId: 't1', title: 'Launch report', status: 'initiated' }]
    render(content(1))
    const input = screen.getByLabelText('Real workspace editor')
    input.value = 'Keep my edit'
    chooseSurface('vm:vm1')
    expect(document.querySelector('.anna-vm-surface').textContent).toContain('Live VM Launch report')
    expect(document.querySelector('.anna-workspace').getAttribute('aria-hidden')).toBe('true')
    act(() =>
        mockSnapshots['users/u1/private/annaBrowser']({
            exists: true,
            data: () => ({ runId: 'browser1', updatedAt: Date.now() }),
        })
    )
    expect(String(selectedSurface() === 'vms')).toBe('true')
    chooseSurface('alldone')
    expect(screen.getByLabelText('Real workspace editor')).toBe(input)
    expect(input.value).toBe('Keep my edit')
    expect(mockUnmounts).toBe(0)
})

it.each(['desktop', 'mobile'])('shows every VM panel and preserves selection and drafts on %s', device => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({
        matches: device === 'mobile',
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    })
    mockVmJobs = [
        { id: 'vm1', projectId: 'p1', objectId: 't1', title: 'Launch report', status: 'initiated' },
        { id: 'vm2', projectId: 'p1', objectId: 't2', title: 'Review plan', status: 'awaiting_user' },
    ]
    try {
        const view = render(content(1))
        chooseSurface('vms')
        const panels = [...document.querySelectorAll('.anna-vm-surface')]
        expect(panels).toHaveLength(2)
        expect(panels.map(panel => panel.getAttribute('aria-label'))).toEqual(['Launch report', 'Review plan'])
        expect(document.querySelector('.anna-vms select')).toBeNull()
        expect(panels.every(panel => !panel.classList.contains('anna-surface-hidden'))).toBe(true)
        expect(panels.every(panel => panel.querySelector('[data-active]').dataset.active === 'true')).toBe(true)
        expect(mockSelectedRunId).toBe('vm1')
        const feedback = screen.getByLabelText('Feedback for Review plan')
        feedback.value = 'Keep my feedback'
        act(() => feedback.focus())
        expect(mockSelectedRunId).toBe('vm2')
        expect(document.activeElement).toBe(feedback)
        expect(mockConversationProps.pageContext).toMatchObject({ surface: 'vm', title: 'Review plan' })
        expect(panels[1].getAttribute('aria-current')).toBe('true')
        act(() => panels[0].dispatchEvent(new Event('pointerdown', { bubbles: true })))
        act(() => panels[0].focus())
        expect(mockSelectedRunId).toBe('vm2')
        act(() => panels[0].dispatchEvent(new Event('pointerup', { bubbles: true })))
        fireEvent.click(panels[0])
        expect(mockSelectedRunId).toBe('vm1')
        act(() => feedback.focus())
        mockVmJobs = mockVmJobs.map(job => (job.id === 'vm2' ? { ...job, status: 'completed' } : job))
        view.rerender(content(1))
        expect(mockSelectedRunId).toBe('vm2')
        expect(screen.getByLabelText('Review plan')).toBe(panels[1])
        chooseSurface('browser')
        expect(panels.every(panel => panel.querySelector('[data-active]').dataset.active === 'false')).toBe(true)
        chooseSurface('vms')
        expect(mockSelectedRunId).toBe('vm2')
        expect(screen.getByLabelText('Feedback for Review plan')).toBe(feedback)
        expect(feedback.value).toBe('Keep my feedback')
        expect(mockUnmounts).toBe(0)
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it('asks discovery to keep the run the selected VM card showed, so its result survives settling (AT-2916)', () => {
    mockVmJobs = [
        { id: 'p1__t1', runId: 'run-a', projectId: 'p1', objectId: 't1', title: 'Launch report', status: 'initiated' },
        { id: 'p1__t2', runId: 'run-b', projectId: 'p1', objectId: 't2', title: 'Review plan', status: 'paused' },
    ]
    const view = render(content(1))
    chooseSurface('vm:p1__t2')
    view.rerender(content(1))
    expect(mockSelectedRunId).toBe('p1__t2')
    expect(mockSelectedCardRunId).toBe('run-b')
    // The run settled and its task was closed: the card stays, by the run it showed.
    mockVmJobs = [mockVmJobs[0]]
    view.rerender(content(1))
    expect(mockSelectedCardRunId).toBe('run-b')
    chooseSurface('vm:p1__t1')
    view.rerender(content(1))
    expect(mockSelectedCardRunId).toBe('run-a')
})

it('keeps other VM panels available if the selected session disappears, and allows retrying discovery', () => {
    mockVmJobs = [
        { id: 'vm1', projectId: 'p1', objectId: 't1', title: 'Launch report', status: 'initiated' },
        { id: 'vm2', projectId: 'p1', objectId: 't2', title: 'Review plan', status: 'awaiting_user' },
    ]
    const view = render(content(1))
    chooseSurface('vm:vm2')
    mockVmJobs = [mockVmJobs[0]]
    view.rerender(content(1))
    expect(document.querySelector('.anna-vms [role="status"]').textContent).toBe('vm_workspace_unavailable')
    expect(screen.getByLabelText('Launch report').querySelector('[data-active]').dataset.active).toBe('true')
    mockVmError = true
    view.rerender(content(1))
    expect(document.querySelector('.anna-vms [role="alert"]')).toBeTruthy()
    fireEvent.click(screen.getByText('vm_workspace_retry'))
    expect(mockRetryVms).toHaveBeenCalledTimes(1)
    act(() => screen.getByLabelText('Launch report').focus())
    expect(mockSelectedRunId).toBe('vm1')
    expect(document.querySelector('.anna-vms [role="status"]')).toBeNull()
})

it.each(['desktop', 'mobile'])(
    'keeps interactive login in the browser pane on %s across chat navigation',
    async device => {
        const originalMatchMedia = window.matchMedia
        window.matchMedia = () => ({
            matches: device === 'mobile',
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })
        const onFinished = jest.fn()
        const approval = { approvalId: 'login1', runId: 'brun_1', category: 'login' }
        function Request() {
            const workspace = React.useContext(AnnaBrowserTakeoverContext)
            return <button onClick={() => workspace.open(approval, { onFinished })}>Start login</button>
        }
        try {
            const view = render(
                <AnnaShell routeId={1}>
                    <Request />
                </AnnaShell>
            )
            const finishBrowsing = startBrowserActivity()
            await act(async () => screen.getByText('Start login').click())
            const login = screen.getByLabelText('Private login input')
            expect(login.closest('.anna-browser-surface')).toBeTruthy()
            expect(login.closest('.anna-conversation')).toBeNull()
            expect(screen.getByLabelText('Alldone workspace').getAttribute('aria-hidden')).toBe('false')
            expect(mockBrowserProps.active).toBe(false)
            login.value = 'Unsent private input'
            finishBrowsing('completed')
            if (device === 'mobile') expect(selectedSurface()).toBe('browser')
            else expect(String(selectedSurface() === 'browser')).toBe('true')
            // The original request card can unmount; only the shell owns the controller.
            view.rerender(
                <AnnaShell routeId={2}>
                    <p>Another Alldone page</p>
                </AnnaShell>
            )
            await act(async () => mockConversationProps.onBeforeSend())
            expect(mockReleaseBrowser).not.toHaveBeenCalled()
            expect(screen.getByLabelText('Private login input')).toBe(login)
            expect(login.value).toBe('Unsent private input')
            expect(mockTakeoverMounts).toBe(1)
            await act(async () => mockTakeoverProps.onFinished())
            expect(onFinished).toHaveBeenCalledTimes(1)
            expect(screen.getByLabelText('Private login input')).toBeNull()
            expect(mockBrowserProps.active).toBe(true)
        } finally {
            if (originalMatchMedia) window.matchMedia = originalMatchMedia
            else delete window.matchMedia
        }
    }
)

it('passes page changes to the conversation instead of the header', async () => {
    jest.useFakeTimers()
    const originalTitle = document.title
    try {
        document.title = 'Alldone.app - Tasks'
        render(content(1))
        await act(async () => {})
        expect(mockConversationProps.pageContext).toMatchObject({ surface: 'alldone', title: 'Alldone.app - Tasks' })
        document.title = 'Alldone.app - Notes'
        await act(async () => jest.advanceTimersByTime(1000))
        expect(mockConversationProps.pageContext.title).toBe('Alldone.app - Notes')
        chooseSurface('browser')
        await act(async () =>
            mockBrowserProps.onPageChange({ title: 'Opened website', url: 'https://example.com/page' })
        )
        expect(mockConversationProps.pageContext).toMatchObject({
            surface: 'browser',
            title: 'Opened website',
            path: 'https://example.com/page',
        })
        expect(document.querySelector('.anna-stage-bar').textContent).not.toContain('Opened website')
    } finally {
        document.title = originalTitle
        jest.useRealTimers()
    }
})

it('releases the browser for a new message without an Alldone control transaction or duplicate continuation', async () => {
    render(content(1))
    await act(async () =>
        screen.getByLabelText('Real workspace editor').dispatchEvent(new Event('pointerdown', { bubbles: true }))
    )
    act(() => mockBrowserProps.onControlChange(true))
    await act(async () => mockConversationProps.onBeforeSend())
    expect(mockRunTransaction).not.toHaveBeenCalled()
    expect(mockSet).not.toHaveBeenCalled()
    expect(mockReleaseBrowser).toHaveBeenCalledTimes(1)
    expect(mockConversationProps.resumeRequest).toBeNull()
    expect(screen.getByText('Take control')).toBeUndefined()
})

it('ignores persisted Alldone control and does not need a hand-back write to send', async () => {
    mockTransactionState = { control: 'user', blocked: { objectId: 'paused-task' } }
    mockRunTransaction.mockRejectedValue(new Error('Workspace state unavailable'))
    render(content(1))
    await act(async () => mockConversationProps.onBeforeSend())
    expect(mockSnapshots['users/u1/private/annaWorkspace']).toBeUndefined()
    expect(mockRunTransaction).not.toHaveBeenCalled()
    expect(mockReleaseBrowser).toHaveBeenCalledTimes(1)
})

it('still respects a failed browser hand-back', async () => {
    render(content(1))
    act(() => mockBrowserProps.onControlChange(true))
    mockReleaseBrowser.mockRejectedValueOnce(new Error('Browser unavailable'))
    await act(async () => {
        await expect(mockConversationProps.onBeforeSend()).rejects.toThrow('Browser unavailable')
    })
    expect(mockReleaseBrowser).toHaveBeenCalledTimes(1)
    expect(mockRunTransaction).not.toHaveBeenCalled()
})

it('keeps the conversation mounted across workspace navigation with its topic and voice state', async () => {
    const view = render(content(1))
    fireEvent.change(screen.getByLabelText('Persistent conversation'), { target: { value: 'Unsent message' } })
    view.rerender(content(2))
    expect(screen.getByLabelText('Persistent conversation').value).toBe('Unsent message')
    expect(mockUnmounts).toBe(0)
    expect(mockConversationProps.conversation).toMatchObject({ id: 'anna_u1', projectId: 'p1' })
    expect(mockConversationProps.call.status).toBe('idle')
    await act(async () => {})
})

it('preserves both editors when zooming out and back without remounting the workspace', async () => {
    const view = render(content(1))
    const workspace = screen.getByLabelText('Real workspace editor')
    const chat = screen.getByLabelText('Persistent conversation')
    workspace.value = 'Work in progress'
    chat.value = 'Unsent message'
    closeAssistant()
    expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
    act(() => setAnnaMode(true))
    expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
    expect(workspace.value).toBe('Work in progress')
    expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
    expect(chat.value).toBe('Unsent message')
    expect(mockUnmounts).toBe(0)
    await act(async () => {})
})

it('holds assistant navigation during browser control until Open is clicked', async () => {
    const view = render(content(1))
    view.rerender(content(2))
    act(() => mockBrowserProps.onControlChange(true))
    useAnnaConversation.mockReturnValue({
        ...state,
        conversation: {
            ...conversation,
            annaPresentation: { id: 'request1', view: 'notes', path: '/projects/notes/all', title: 'Notes' },
        },
    })
    view.rerender(content(2))
    expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    expect(document.querySelector('.anna-pending')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByText('Open', { exact: true })))
    expect(URLTrigger.processUrl).toHaveBeenCalledWith({}, '/projects/notes/all')
    expect(mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
            annaPresentationStatus: expect.objectContaining({ id: 'request1', status: 'opened' }),
        })
    )
})

it.each([false, true])('navigates from the sidebar logo without touching the chat when chat is %s', active => {
    render(content(1, true))
    if (!active) closeAssistant()
    // The sidebar's logo; the strip shows its own where it spans the window.
    const logo = [...document.querySelectorAll('[aria-label="Alldone.app"]')].find(node => !node.closest('.anna-strip'))
    // The sidebar header has no assistant toggle any more: the button below it opens the assistant.
    expect(logo.parentElement.querySelector('[aria-expanded]')).toBeNull()
    expect(logo.parentElement.textContent).not.toContain('Anna Alldone')

    mockDispatch.mockClear()
    NavigationService.navigate.mockClear()
    scrollView.current.scrollTo.mockClear()
    fireEvent.click(logo)

    expect(!!document.querySelector('.anna-zoom-active')).toBe(active)
    expect(scrollView.current.scrollTo).toHaveBeenCalledWith({ x: 0, y: 0, animated: true })
    expect(NavigationService.navigate).toHaveBeenCalledWith('Root')
    expect(mockDispatch).toHaveBeenCalledWith([
        { type: 'SEARCH_TEXT', text: '' },
        { type: 'SEARCH_RESULTS', results: null },
        { type: 'HIDE_SEARCH' },
        { type: 'RESET_NOTES_AMOUNTS' },
        { type: 'ALL_PROJECTS_TASKS', options: undefined },
    ])
})

it.each([
    ['desktop', 'fullscreen'],
    ['desktop', 'alldone'],
    ['desktop', 'chat-only'],
    ['mobile', 'workspace'],
    ['mobile', 'chat'],
    ['mobile', 'chat-only'],
])('shows the selected sidebar project while keeping the chat open on %s from %s', (device, start) => {
    const originalMatchMedia = window.matchMedia
    mockMobileNavigation = device === 'mobile'
    window.matchMedia = () => ({
        matches: mockMobileNavigation,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    })
    try {
        render(
            <AnnaShell routeId="project-navigation">
                <WorkspaceNavigationFixture />
                {sidebarHeader()}
                <ProjectItem
                    itemIndex={0}
                    projectData={{ id: 'p2', index: 1, name: 'Familie', color: '#39CCCC' }}
                    projectType="active"
                />
            </AnnaShell>
        )
        const chat = screen.getByLabelText('Persistent conversation')
        chat.value = 'Keep my chat draft'
        if (start === 'fullscreen') closeAssistant()
        else if (start === 'workspace') showAlldoneWorkspace()
        else if (start === 'chat-only') act(() => setAnnaLayout('chat'))

        fireEvent.click(screen.getByText('Familie'))
        expect(!!document.querySelector('.anna-zoom-active')).toBe(start !== 'fullscreen')
        expect(screen.getByLabelText('Alldone workspace').getAttribute('aria-hidden')).toBe('false')
        // A phone shows Alldone under its own bar, instead of the chat header.
        if (device === 'desktop' && start !== 'fullscreen') expect(selectedSurface()).toBe('alldone')
        else if (device === 'mobile') {
            expect(document.querySelector('.anna-header')).toBeNull()
            expect(document.querySelector('.anna-phone-bar')).toBeNull()
        }
        expect(mockDispatch).toHaveBeenLastCalledWith(expect.arrayContaining([{ type: 'PROJECT', index: 1 }]))
        if (device === 'mobile') {
            expect(document.querySelector('.anna-mobile-workspace')).toBeTruthy()
            expect(mockDispatch).toHaveBeenLastCalledWith(expect.arrayContaining([{ type: 'HIDE_SIDEBAR' }]))
        }
        expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
        expect(chat.value).toBe('Keep my chat draft')
        expect(mockUnmounts).toBe(0)
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it.each(['chat', 'browser', 'vms', 'vm:vm1'])(
    'returns from mobile %s to the same Alldone page with retained drafts',
    surface => {
        const originalMatchMedia = window.matchMedia
        window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
        if (surface === 'vm:vm1')
            mockVmJobs = [{ id: 'vm1', projectId: 'p1', objectId: 't1', title: 'Launch report', status: 'running' }]
        try {
            window.history.replaceState({}, '', '/projects/p1/tasks/t1/chat?assistant=1&filter=open#draft')
            render(content(1))
            const editor = screen.getByLabelText('Real workspace editor')
            editor.value = 'My unsaved workspace edit'
            const chat = screen.getByLabelText('Persistent conversation')
            chat.value = 'My unsent chat message'
            if (surface !== 'chat') chooseSurface(surface)
            expect(document.querySelectorAll('.anna-header')).toHaveLength(1)
            expect(document.querySelector('.anna-header').closest('.anna-conversation')).toBeNull()
            expect(document.querySelector('.anna-workspace-switcher')).toBeNull()
            expect(document.querySelector('.anna-header-expand')).toBeNull()
            chooseSurface('alldone')
            expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
            expect(document.querySelector('.anna-header')).toBeNull()
            expect(window.location.pathname).toBe('/projects/p1/tasks/t1/chat')
            expect(window.location.search).toBe('?filter=open')
            expect(window.location.hash).toBe('#draft')
            expect(URLTrigger.processUrl).not.toHaveBeenCalled()
            expect(document.activeElement).toBe(screen.getByLabelText('Alldone workspace'))
            expect(screen.getByLabelText('Real workspace editor')).toBe(editor)
            expect(editor.value).toBe('My unsaved workspace edit')
            act(() => setAnnaMode(true))
            expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
            expect(chat.value).toBe('My unsent chat message')
            expect(mockUnmounts).toBe(0)
        } finally {
            if (originalMatchMedia) window.matchMedia = originalMatchMedia
            else delete window.matchMedia
        }
    }
)

it('keeps the desktop split layout when selecting Alldone from another surface', () => {
    render(content(1))
    chooseSurface('browser')
    chooseSurface('alldone')
    expect(document.querySelector('.anna-zoom-active')).toBeTruthy()
    expect(document.querySelector('.anna-conversation > .anna-header')).toBeNull()
    expect(screenPicker().closest('.anna-stage-bar')).toBeTruthy()
    expect(window.location.search).toContain('assistant=1')
    expect(screen.getByLabelText('Conversation with Carl Code Mentor').getAttribute('aria-hidden')).toBe('false')
    expect(selectedSurface()).toBe('alldone')
})

it('switches mobile browser, VM and chat through the top dropdown without losing drafts', () => {
    const originalMatchMedia = window.matchMedia
    const visible = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
    mockVmJobs = [
        { id: 'vm1', projectId: 'p1', objectId: 't1', title: 'Launch report', status: 'running' },
        { id: 'vm2', projectId: 'p1', objectId: 't2', title: 'Review plan', status: 'awaiting_user' },
    ]
    try {
        render(content(1))
        // The picker is in the chat header, which gives way to Alldone's own bar while Alldone is in front.
        const selector = () => document.querySelector('.anna-header-picker select')
        const chat = screen.getByLabelText('Persistent conversation')
        chat.value = 'My unsent chat message'
        showAlldoneWorkspace()
        const finishBrowser = startBrowserActivity()
        expect(selector().value).toBe('browser')
        finishBrowser('completed')
        expect(selector()).toBeNull()
        expect(document.querySelector('.anna-shell').classList.contains('anna-mobile-workspace')).toBe(true)
        expect(document.querySelector('.anna-fullscreen')).toBeNull()
        const finishNext = startBrowserActivity('answer2', 'brun_2')
        chooseSurface('vm:vm2')
        finishNext('completed')
        expect(selector().value).toBe('vms')
        expect(screen.getByLabelText('Review plan').getAttribute('aria-current')).toBe('true')
        expect(
            [...document.querySelectorAll('.anna-vm-surface [data-active]')].every(
                node => node.dataset.active === 'true'
            )
        ).toBe(true)
        showChat()
        // Back on a touch screen: the conversation takes the focus, the composer waits for a tap.
        expect(document.activeElement).toBe(document.querySelector('.anna-conversation'))
        expect(chat.closest('section').getAttribute('aria-hidden')).toBe('false')
        expect(screen.getByLabelText('Alldone workspace').hasAttribute('inert')).toBe(true)
        chooseSurface('vms')
        expect(screen.getByLabelText('Review plan').getAttribute('aria-current')).toBe('true')
        chooseSurface('browser')
        expect(selector().value).toBe('browser')
        expect(document.activeElement).toBe(screen.getByLabelText('Alldone workspace'))
        expect(chat.closest('section').hasAttribute('inert')).toBe(true)
        // The chat in place of "Back to chat" and of Alldone, which App shows.
        expect([...selector().options].map(option => option.textContent)).toEqual([
            'Chat',
            'Alldone',
            'Browser',
            'VMs (2)',
        ])
        expect(document.querySelectorAll('.anna-header')).toHaveLength(1)
        expect(document.querySelector('.anna-workspace-switcher')).toBeNull()
        showChat()
        expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
        expect(chat.value).toBe('My unsent chat message')
        expect(mockUnmounts).toBe(0)
    } finally {
        visible.mockRestore()
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it('resumes a returned browser while the user is editing Alldone', async () => {
    render(content(1))
    await act(async () =>
        screen.getByLabelText('Real workspace editor').dispatchEvent(new Event('pointerdown', { bubbles: true }))
    )
    act(() => {
        mockBrowserProps.onControlChange(true)
        mockBrowserProps.onResume(
            { projectId: 'p1', objectId: 'anna_u1', objectType: 'topics', assistantId: 'a1', at: 123 },
            'browser'
        )
    })
    expect(mockConversationProps.resumeRequest).toBeNull()
    act(() => mockBrowserProps.onControlChange(false))
    expect(mockConversationProps.resumeRequest).toMatchObject({
        surface: 'browser',
        text: 'I have returned browser control to you. Please continue my current request.',
    })
    expect(screen.getByText('Let Carl Code Mentor continue')).toBeUndefined()
})

it.each(['pointerdown', 'keydown', 'wheel'])(
    'keeps assistant presentations and chat available after workspace %s',
    async eventName => {
        const view = render(content(1))
        const input = screen.getByLabelText('Real workspace editor')
        input.value = 'My unsaved edit'
        await act(async () => input.dispatchEvent(new Event(eventName, { bubbles: true })))
        useAnnaConversation.mockReturnValue({
            ...state,
            conversation: {
                ...conversation,
                annaPresentation: {
                    id: 'new-task',
                    view: 'task',
                    path: '/projects/p1/tasks/t1/properties',
                    createdAt: Date.now(),
                },
            },
        })
        view.rerender(content(1))
        await act(async () => {})
        expect(URLTrigger.processUrl).toHaveBeenCalledWith({}, '/projects/p1/tasks/t1/properties')
        await act(async () => mockConversationProps.onBeforeSend())
        expect(mockSet).not.toHaveBeenCalled()
        expect(mockRunTransaction).not.toHaveBeenCalled()
        expect(input.value).toBe('My unsaved edit')
        expect(mockConversationProps.resumeRequest).toBeNull()
    }
)

it('does not pause the assistant for passive viewing or pointer movement', async () => {
    render(content(1))
    await act(async () =>
        screen.getByLabelText('Real workspace editor').dispatchEvent(new Event('pointermove', { bubbles: true }))
    )
    expect(mockRunTransaction).not.toHaveBeenCalled()
})

it('does not create a conversation until the user first opens the assistant view', async () => {
    setAnnaMode(false)
    render(content(1))
    expect(useAnnaConversation.mock.calls.at(-1)[1].enabled).toBe(false)
    expect(screen.getByLabelText('Persistent conversation')).toBeNull()
    act(() => setAnnaMode(true))
    expect(useAnnaConversation.mock.calls.at(-1)[1].enabled).toBe(true)
    expect(screen.getByLabelText('Persistent conversation')).toBeTruthy()
    await act(async () => {})
})

it.each([
    ['desktop', 'split'],
    ['desktop', 'chat'],
    ['desktop', 'alldone'],
    ['mobile', 'split'],
    ['mobile', 'chat'],
    ['mobile', 'alldone'],
])('restores the selected %s %s layout before mounting a new app instance', async (device, layout) => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({
        matches: device === 'mobile',
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    })
    try {
        // The app mode starts in Alldone, the assistant mode (also when none is set) in the chat (AT-3356).
        if (layout === 'alldone') withHomeMode('app')
        render(content(1))
        if (layout === 'chat') {
            if (device === 'desktop') hideWorkspace()
            // Chat-only links can also be opened on mobile, which shows one pane at a time.
            else act(() => setAnnaLayout('chat'))
        }
        if (layout === 'alldone') closeAssistant()
        expect(window.localStorage.getItem('anna-mobile-layout:v1')).toBe(layout)

        act(() => testRoot.unmount())
        testRoot = null
        testContainer.remove()
        // The installed PWA starts from its manifest URL, without a layout query.
        window.history.replaceState(null, '', '/?utm_source=web_app_manifest')
        restoreAnnaLayout()
        mockConversationProps = null
        render(content(1))
        await act(async () => {})

        expect(document.querySelector('.anna-fullscreen') !== null).toBe(layout === 'alldone')
        // Both is never opened by a start: the assistant comes back alone.
        expect(document.querySelector('.anna-chat-only') !== null).toBe(layout !== 'alldone')
        expect(useAnnaConversation.mock.calls.at(-1)[1].enabled).toBe(layout !== 'alldone')
        expect(mockConversationProps?.visible ?? false).toBe(layout !== 'alldone')
        expect(screen.getByLabelText('Alldone workspace').getAttribute('aria-hidden')).toBe(
            String(layout !== 'alldone')
        )
        expect(window.localStorage.getItem('anna-mobile-layout:v1')).toBe(layout === 'split' ? 'chat' : layout)
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it('keeps conversation attribution tied to its assistant when the project default is different', async () => {
    const view = render(content(1))
    expect(mockConversationProps.assistant.displayName).toBe('Carl Code Mentor')
    expect(screen.getByLabelText('Conversation with Carl Code Mentor')).toBeTruthy()
    expect(screen.getByText('Anna Alldone')).toBeTruthy()

    mockAssistant = { ...mockAssistant, displayName: 'Mira' }
    view.rerender(content(1))
    expect(mockConversationProps.assistant.displayName).toBe('Mira')
    expect(screen.getByLabelText('Conversation with Mira')).toBeTruthy()
    expect(screen.getByText('Anna Alldone')).toBeTruthy()
    await act(async () => {})
})

it('updates the composer assistant name and photo from the current default-project assistant despite an older conversation', () => {
    const view = render(content(1))
    expect(document.querySelector('.anna-composer-assistant .anna-brand').textContent).toBe('Anna Alldone')
    expect(document.querySelector('.anna-assistant-picker')).toBeNull()
    mockDefaultAssistant = { uid: 'mira', displayName: 'Mira', photoURL50: 'mira.png' }
    view.rerender(content(1))
    expect(document.querySelector('.anna-composer-assistant .anna-brand').textContent).toBe('Mira')
    expect(document.querySelector('.anna-composer-assistant .anna-small-avatar img').getAttribute('src')).toBe(
        'mira.png'
    )
    expect(mockConversationProps.assistant.uid).toBe('a1')
    mockDefaultAssistant = { ...mockDefaultAssistant, displayName: 'Mira Coach', photoURL50: 'mira-new.png' }
    view.rerender(content(1))
    expect(document.querySelector('.anna-composer-assistant .anna-brand').textContent).toBe('Mira Coach')
    expect(document.querySelector('.anna-composer-assistant .anna-small-avatar img').getAttribute('src')).toBe(
        'mira-new.png'
    )
})

it('opens assistant mode from the app header avatar and keeps the workspace editor mounted', () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
    try {
        render(
            <AnnaShell routeId="avatar-entry">
                <AssistantModeButton />
                <input aria-label="Workspace draft" defaultValue="Unsaved note" />
            </AnnaShell>
        )
        const draft = screen.getByLabelText('Workspace draft')
        closeAssistant()
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        fireEvent.click(screen.getByLabelText('Anna Alldone: Open assistant chat'))
        expect(document.querySelector('.anna-zoom-active.anna-mobile-chat')).toBeTruthy()
        expect(mockConversationProps.visible).toBe(true)
        expect(screen.getByLabelText('Workspace draft')).toBe(draft)
        expect(draft.value).toBe('Unsaved note')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(mockUnmounts).toBe(0)
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it.each(['chat', 'workspace', 'closed'])(
    'waits for the first conversation input without stealing focus from %s',
    destination => {
        setAnnaMode(false)
        useAnnaConversation.mockReturnValue({ ...state, conversation: null, loading: true })
        const view = render(content(1))
        fireEvent.click(screen.getByLabelText('Anna Alldone: Open assistant chat'))
        expect(document.activeElement).toBe(document.querySelector('.anna-conversation'))

        if (destination === 'workspace') act(() => screen.getByLabelText('Real workspace editor').focus())
        else if (destination === 'closed') closeAssistant()

        useAnnaConversation.mockReturnValue(state)
        view.rerender(content(1))

        const target =
            destination === 'chat'
                ? 'Persistent conversation'
                : destination === 'workspace'
                  ? 'Real workspace editor'
                  : 'Alldone workspace'
        expect(document.activeElement).toBe(screen.getByLabelText(target))
    }
)

it('shows the live task total before the focus task in assistant mode', () => {
    mockSidebarNumbers = { p1: { u1: 20 }, p2: { u1: 7, someoneElse: 90 } }
    const view = render(content(1))
    act(() => setAnnaLayout('chat'))
    expect(tasksToday().closest('.anna-header-left')).toBeTruthy()
    expect(tasksToday().getAttribute('title')).toBe('27 open tasks today')
    const focusTask = () => document.querySelector('.anna-header-left [data-testid="anna-focus-task"]')
    expect(tasksToday().querySelector('.anna-tasks-today-label').textContent).toBe('Tasks today')
    expect(tasksToday().querySelector('.anna-tasks-today-count').textContent).toBe('27')
    expect(focusTask().compareDocumentPosition(tasksToday()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    mockSidebarNumbers = { p1: { u1: 0 } }
    view.rerender(content(1))
    expect(tasksToday().querySelector('.anna-tasks-today-count').textContent).toBe('0')
    expect(tasksToday().getAttribute('title')).toBe('0 open tasks today')
})

// AT-3356: a phone shows the same count beside the focus task, and no way into the app's sidebar.
it('shows the open tasks but no sidebar menu above the chat on a phone', () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
    try {
        mockSidebarNumbers = { p1: { u1: 27 } }
        render(content(1))
        expect(document.querySelector('.anna-phone-bar [data-menu]').dataset.menu).toBe('false')
        expect(tasksToday().closest('.anna-header-phone .anna-header-left')).toBeTruthy()
        expect(tasksToday().querySelector('.anna-tasks-today-count').textContent).toBe('27')
        // Narrow phones hide the label, so the name comes from here.
        expect(tasksToday().getAttribute('aria-label')).toBe('27 open tasks today')
        const focusTask = document.querySelector('.anna-header-left [data-testid="anna-focus-task"]')
        expect(focusTask.previousElementSibling).toBe(tasksToday())
        fireEvent.click(tasksToday())
        expect(shownView()).toBe('alldone')
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

it('hides the duplicated task count in the desktop sidebar and closes it from Alldone', () => {
    render(content(1))
    const workspace = screen.getByLabelText('Real workspace editor')
    workspace.value = 'Keep my edit'
    expect(document.querySelector('.anna-header-tasks')).toBeNull()
    expect(document.querySelector('.anna-conversation > .anna-header')).toBeNull()
    expect(screenPicker().closest('.anna-stage-bar')).toBeTruthy()
    expect(screen.getByLabelText('Anna Alldone: Close assistant chat')).toBeTruthy()
    closeAssistant()
    expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
    expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
    expect(workspace.value).toBe('Keep my edit')
    // Reopened, the assistant is alone: Both opens only from its button or the chat.
    fireEvent.click(screen.getByLabelText('Anna Alldone: Open assistant chat'))
    expect(document.querySelector('.anna-zoom-active.anna-chat-only')).toBeTruthy()
    expect(document.querySelector('.anna-header-tasks')).toBeNull()
    expect(mockUnmounts).toBe(0)
})

it.each(['desktop', 'mobile'])('opens the app view from the header controls on %s', device => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = () => ({
        matches: device === 'mobile',
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    })
    try {
        render(content(1))
        chooseSurface('browser')
        const workspace = screen.getByLabelText('Real workspace editor')
        const chat = screen.getByLabelText('Persistent conversation')
        workspace.value = 'Keep my note'
        const path = window.location.href
        closeAssistant()
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(screen.getByLabelText('Alldone workspace').getAttribute('aria-hidden')).toBe('false')
        expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
        expect(workspace.value).toBe('Keep my note')
        expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
        const workspaceUrl = new URL(path)
        workspaceUrl.searchParams.delete('assistant')
        expect(window.location.href).toBe(workspaceUrl.href)
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(mockUnmounts).toBe(0)
    } finally {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    }
})

const HOME_NAVIGATION = [
    { type: 'PROJECT', index: -1 },
    { type: 'SIDEBAR_TAB', tab: 'ROOT_TASKS' },
    { type: 'ALL_PROJECTS_TASKS', options: { taskViewToggleSection: 'Open', taskViewToggleIndex: 0 } },
]

it.each(['chat-only', 'mobile'])(
    'opens the open task list from Home in the app mode with the chat in front (%s, AT-2920)',
    layout => {
        const originalMatchMedia = window.matchMedia
        window.matchMedia = () => ({
            matches: layout === 'mobile',
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })
        try {
            withHomeMode('app')
            if (layout === 'chat-only') setAnnaLayout('chat')
            render(content(1))
            const workspace = screen.getByLabelText('Real workspace editor')
            workspace.value = 'Keep my note'
            mockDispatch.mockClear()
            NavigationService.navigate.mockClear()
            fireEvent.click(homeButton())
            expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
            expect(mockDispatch).toHaveBeenCalledWith(HOME_NAVIGATION)
            expect(NavigationService.navigate).toHaveBeenCalledWith('Root')
            // Leaving the assistant must not cost the workspace its editors.
            expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
            expect(workspace.value).toBe('Keep my note')
            expect(mockUnmounts).toBe(0)
        } finally {
            if (originalMatchMedia) window.matchMedia = originalMatchMedia
            else delete window.matchMedia
        }
    }
)

describe('the strip in plain Alldone (desktop)', () => {
    it('opens the assistant alone and focused from Home in the assistant mode', () => {
        withHomeMode('assistant')
        setAnnaMode(false)
        render(content(1))
        expect(document.querySelector('.anna-fullscreen.anna-has-strip > .anna-strip')).toBeTruthy()
        expect(shownView()).toBe('alldone')
        const workspace = screen.getByLabelText('Real workspace editor')
        workspace.value = 'Keep my note'

        fireEvent.click(homeButton())

        expect(document.querySelector('.anna-zoom-active')).toBeTruthy()
        expect(shownView()).toBe('chat')
        expect(document.activeElement).toBe(screen.getByLabelText('Persistent conversation'))
        expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
        expect(workspace.value).toBe('Keep my note')
        expect(mockUnmounts).toBe(0)
    })

    it('opens the open task list from Home in the app mode', () => {
        withHomeMode('app')
        setAnnaMode(false)
        render(content(1))
        mockDispatch.mockClear()
        NavigationService.navigate.mockClear()
        fireEvent.click(homeButton())
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(mockDispatch).toHaveBeenCalledWith(HOME_NAVIGATION)
        expect(NavigationService.navigate).toHaveBeenCalledWith('Root')
    })

    it('reports its width for the statistics it now carries', () => {
        setAnnaMode(false)
        mockDispatch.mockClear()
        render(content(1))
        expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'TOP_BAR_WIDTH' }))
    })

    // Below the strip Alldone keeps its desktop sidebar, collapsed where needed (responsiveLayout.js).
    it.each(['alldone', 'split', 'chat'])('carries no sidebar menu (%s)', layout => {
        setAnnaLayout(layout)
        render(content(1))
        expect(document.querySelector('.anna-shell > .anna-strip')).toBeTruthy()
        expect(document.querySelector('.anna-strip button[aria-label="Open sidebar"]')).toBeNull()
        // Home is the only control in the middle, on every layout (AT-3356).
        expect(document.querySelectorAll('.anna-strip-home button')).toHaveLength(1)
        expect(document.querySelector('[data-anna-layout]')).toBeNull()
        expect(mockStatisticProps).toEqual({ compact: false, showTasksStatistics: true })
    })
})

// Too narrow for Alldone (with its collapsed sidebar) beside the chat, the desktop shows one or the
// other, and the split layout waits for a wider window.
// jsdom lays nothing out, so the window's width stands in for the chat's room (useAnnaChatWidth).
// 737px is that room in a 1000px window beside the expanded sidebar (263px): too narrow for Both since
// Alldone may take its phone layout beside the chat (2026-12-11), when a plain 1000px window fits.
const NARROW_FOR_BOTH = 737

describe('a desktop window too narrow for both', () => {
    const resizeTo = width =>
        act(() => {
            window.innerWidth = width
            window.dispatchEvent(new Event('resize'))
        })
    const shell = () => document.querySelector('.anna-shell').classList
    const chatPane = () => document.querySelector('.anna-conversation')
    const stage = () => document.querySelector('.anna-stage')

    beforeEach(() => {
        window.innerWidth = NARROW_FOR_BOTH
    })

    it('shows the chat alone, with Alldone and the screens in its picker', () => {
        setAnnaLayout('split')
        render(content(1))
        expect(shell().contains('anna-one-card')).toBe(true)
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(shownView()).toBe('chat')
        expect(stage().getAttribute('aria-hidden')).toBe('true')
        expect(chatPane().getAttribute('aria-hidden')).toBe('false')
        expect(window.location.search).toContain('assistant=1')
        expect(screenOptionValues()).toEqual(['chat', 'alldone', 'browser', 'vms'])
        expect(selectedSurface()).toBe('chat')
        expect(selectedSurfaceLabel()).toBe('Chat')
        expect(document.querySelector('.anna-header-left [data-testid="anna-focus-task"]')).toBeTruthy()
        // The done-task count would run into the Home button in the middle.
        expect(mockStatisticProps).toEqual({ compact: false, showTasksStatistics: false })
    })

    it('keeps the header row above a screen picked there; the picker or Home brings the chat back', () => {
        withHomeMode('assistant')
        setAnnaLayout('split')
        render(content(1))
        chooseSurface('browser')
        expect(shell().contains('anna-screen-only')).toBe(true)
        // The row sits on top of the card, outside the chat it hides.
        const header = document.querySelector('.anna-layout > .anna-header')
        expect(header).toBeTruthy()
        expect(chatPane().contains(header)).toBe(false)
        expect(stage().getAttribute('aria-hidden')).toBe('false')
        expect(chatPane().getAttribute('aria-hidden')).toBe('true')
        expect(selectedSurface()).toBe('browser')

        pickScreen('chat')
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(document.activeElement).toBe(screen.getByLabelText('Persistent conversation'))
        expect(selectedSurface()).toBe('chat')

        chooseSurface('vms')
        expect(shell().contains('anna-screen-only')).toBe(true)
        expect(document.querySelector('.anna-layout > .anna-header')).toBe(header)
        fireEvent.click(homeButton())
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(window.location.search).toContain('assistant=chat')
    })

    it('opens the open task list from Tasks today while the chat is in front', () => {
        setAnnaLayout('split')
        render(content(1))
        mockDispatch.mockClear()
        fireEvent.click(tasksToday())
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(mockDispatch).toHaveBeenCalledWith(HOME_NAVIGATION)
    })

    it('shows Alldone alone from the picker, keeping its page, while a screen is in front', () => {
        setAnnaLayout('split')
        render(content(1))
        chooseSurface('browser')
        mockDispatch.mockClear()
        NavigationService.navigate.mockClear()
        pickScreen('alldone')
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(shownView()).toBe('alldone')
        expect(mockDispatch).not.toHaveBeenCalledWith(HOME_NAVIGATION)
        expect(NavigationService.navigate).not.toHaveBeenCalledWith('Root')
    })

    it('brings the chat to the front when the window shrinks, and both back when it widens', () => {
        window.innerWidth = 1440
        setAnnaLayout('split')
        render(content(1))
        chooseSurface('browser')
        expect(shell().contains('anna-one-card')).toBe(false)
        expect(shownView()).toBe('split')

        resizeTo(NARROW_FOR_BOTH)
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(shownView()).toBe('chat')

        resizeTo(1440)
        expect(shell().contains('anna-chat-only')).toBe(false)
        expect(shell().contains('anna-screen-only')).toBe(false)
        expect(shownView()).toBe('split')
        expect(selectedSurface()).toBe('browser')
        expect(stage().getAttribute('aria-hidden')).toBe('false')
    })
})

it.each(['split', 'chat'])(
    'leaves the chat (%s) for the app before a strip action such as updates runs, without moving focus',
    layout => {
        setAnnaLayout(layout)
        render(content(1))
        mockStripActionLayout = 'unset'
        const updates = document.querySelector('.anna-strip-right [data-testid="strip-updates"]')
        act(() => updates.focus())
        fireEvent.click(updates)
        // The action already runs in plain Alldone, so a route it opens carries no assistant layout.
        expect(mockStripActionLayout).toBeNull()
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(shownView()).toBe('alldone')
        expect(document.activeElement).toBe(updates)
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    }
)

it('lets strip actions run as they are in plain Alldone', () => {
    setAnnaMode(false)
    render(content(1))
    mockStripActionLayout = 'unset'
    fireEvent.click(document.querySelector('[data-testid="strip-updates"]'))
    expect(mockStripActionLayout).toBeNull()
    expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
})

it('returns to chat mode and scrolls to the bottom when clicking the strip’s logo in assistant mode', () => {
    setAnnaLayout('split')
    render(content(1))
    NavigationService.navigate.mockClear()
    mockScrollToLatest.mockClear()
    fireEvent.click(document.querySelector('.anna-strip-logo'))
    expect(NavigationService.navigate).not.toHaveBeenCalled()
    expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    expect(shownView()).toBe('chat')
    expect(mockScrollToLatest).toHaveBeenCalledTimes(1)

    // From Browser inside chat mode, clicking the logo also returns to chat and scrolls to the bottom.
    chooseSurface('browser')
    mockScrollToLatest.mockClear()
    fireEvent.click(document.querySelector('.anna-strip-logo'))
    expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    expect(mockScrollToLatest).toHaveBeenCalledTimes(1)
})

it('puts the strip in Alldone’s top bar slot in plain Alldone, and above everything otherwise', () => {
    // Stands in for TopBarContainer on Alldone's root screen.
    const TopBarSlot = () => {
        const slot = React.useContext(AnnaStripSlotContext)
        React.useLayoutEffect(() => slot?.claim(), [slot?.claim])
        return slot ? <div data-testid="top-bar-slot">{slot.strip}</div> : null
    }
    const strip = () => document.querySelector('[data-testid="anna-top-strip"]')
    setAnnaMode(false)
    const view = render(
        <AnnaShell routeId={1}>
            <TopBarSlot />
        </AnnaShell>
    )
    expect(document.querySelectorAll('[data-testid="anna-top-strip"]')).toHaveLength(1)
    expect(strip().closest('[data-testid="top-bar-slot"]')).toBeTruthy()
    // Beside the sidebar, whose logo is right there, the strip has none of its own.
    expect(strip().querySelector('.anna-strip-logo')).toBeNull()

    // A screen without a top bar slot: the strip goes back above everything, with the logo.
    view.rerender(<AnnaShell routeId={2} />)
    expect(strip().parentElement.classList.contains('anna-shell')).toBe(true)
    expect(strip().querySelector('.anna-strip-logo')).toBeTruthy()

    // In assistant mode the strip spans the window above the chat and Alldone.
    view.rerender(
        <AnnaShell routeId={1}>
            <TopBarSlot />
        </AnnaShell>
    )
    expect(strip().closest('[data-testid="top-bar-slot"]')).toBeTruthy()
    act(() => setAnnaMode(true))
    expect(document.querySelectorAll('[data-testid="anna-top-strip"]')).toHaveLength(1)
    expect(strip().parentElement.classList.contains('anna-shell')).toBe(true)
    expect(strip().querySelector('.anna-strip-logo')).toBeTruthy()
})

// Leaving the chat moves the strip into Alldone's top bar slot, which remounts it; the browser
// re-renders between the click's capture and bubble phases, so the strip must stay put until the
// click has reached chats or updates, or they would only switch views.
it('keeps the strip in place for a strip click that leaves the chat, then moves it into the slot', async () => {
    const TopBarSlot = () => {
        const slot = React.useContext(AnnaStripSlotContext)
        React.useLayoutEffect(() => slot?.claim(), [slot?.claim])
        return slot ? <div data-testid="top-bar-slot">{slot.strip}</div> : null
    }
    const strip = () => document.querySelector('[data-testid="anna-top-strip"]')
    setAnnaLayout('chat')
    render(
        <AnnaShell routeId={1}>
            <TopBarSlot />
        </AnnaShell>
    )
    const before = strip()
    expect(before.closest('[data-testid="top-bar-slot"]')).toBeNull()
    mockStripActionLayout = 'unset'
    fireEvent.click(document.querySelector('.anna-strip-right [data-testid="strip-updates"]'))
    // The action runs in plain Alldone, on the very strip that was clicked.
    expect(mockStripActionLayout).toBeNull()
    expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
    expect(strip()).toBe(before)
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
    expect(strip().closest('[data-testid="top-bar-slot"]')).toBeTruthy()
    expect(document.querySelectorAll('[data-testid="anna-top-strip"]')).toHaveLength(1)
})

it('tells the top bar whether Alldone is on screen, so it marks Chats or Updates only then', () => {
    const AppShown = () => <output data-testid="app-shown">{String(React.useContext(AnnaAppShownContext))}</output>
    const appShown = () => document.querySelector('[data-testid="app-shown"]').textContent
    render(
        <AnnaShell routeId={1}>
            <AppShown />
        </AnnaShell>
    )
    expect(appShown()).toBe('true')
    act(() => setAnnaLayout('chat'))
    expect(appShown()).toBe('false')
    act(() => setAnnaLayout('split'))
    chooseSurface('browser')
    expect(appShown()).toBe('false')
    chooseSurface('alldone')
    expect(appShown()).toBe('true')
    act(() => setAnnaMode(false))
    expect(appShown()).toBe('true')
})

it('shows the focus task in the app’s open task list, leaving the chat like App', () => {
    setAnnaLayout('chat')
    render(content(1))
    mockDispatch.mockClear()
    NavigationService.navigate.mockClear()
    fireEvent.click(document.querySelector('.anna-header-left [data-testid="anna-focus-task"]'))
    expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
    expect(window.location.search).not.toContain('assistant')
    expect(shownView()).toBe('alldone')
    // The list, not the task's own page, scrolled to the task once its row is there.
    expect(mockDispatch).toHaveBeenCalledWith(HOME_NAVIGATION)
    expect(NavigationService.navigate).toHaveBeenCalledWith('Root')
    expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    expect(scrollToTaskWhenShown).toHaveBeenCalledWith(document.querySelector('.anna-workspace-content'), {
        taskId: 't1',
        projectId: 'p1',
    })
})

it('leaves a link marked to open in the app to its own handler', async () => {
    setAnnaLayout('split')
    const onClick = jest.fn(event => event.preventDefault())
    render(
        <AnnaShell>
            <a href="/projects/p1/tasks/t1/properties" data-anna-open-in-app="" onClick={onClick}>
                Focus
            </a>
        </AnnaShell>
    )
    await act(async () => testContainer.querySelector('a[data-anna-open-in-app]').click())
    expect(onClick).toHaveBeenCalled()
    expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    expect(document.querySelector('.anna-zoom-active')).toBeTruthy()
})

// Anna only on a wide window is one card too: a screen picked in the chat's row shows in that card
// below the row, and never opens Both.
describe('Anna only on a wide window', () => {
    const shell = () => document.querySelector('.anna-shell').classList

    it('shows a picked browser or VMs in its card and keeps Anna only', () => {
        setAnnaLayout('chat')
        render(content(1))
        expect(shell().contains('anna-one-card')).toBe(true)
        expect(screenOptionValues()).toEqual(['chat', 'alldone', 'browser', 'vms'])
        chooseSurface('browser')
        expect(window.location.search).toContain('assistant=chat')
        expect(shell().contains('anna-screen-only')).toBe(true)
        expect(screen.getByLabelText('Alldone workspace').getAttribute('aria-hidden')).toBe('false')
        expect(document.querySelector('.anna-conversation').getAttribute('aria-hidden')).toBe('true')
        expect(document.querySelector('.anna-layout > .anna-header')).toBeTruthy()
        expect(shownView()).not.toBe('split')
        chooseSurface('vms')
        expect(window.location.search).toContain('assistant=chat')
        expect(selectedSurface()).toBe('vms')

        // "Chat" in the row, or Home in the assistant mode, brings the chat back.
        pickScreen('chat')
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(document.activeElement).toBe(screen.getByLabelText('Persistent conversation'))
        chooseSurface('browser')
        withHomeMode('assistant')
        fireEvent.click(homeButton())
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(window.location.search).toContain('assistant=chat')
    })

    it('starts with the chat in front when entered with a screen beside the chat', () => {
        render(content(1))
        chooseSurface('browser')
        act(() => setAnnaLayout('chat'))
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(screen.getByLabelText('Alldone workspace').getAttribute('aria-hidden')).toBe('true')
        expect(selectedSurface()).toBe('chat')
    })
})

describe('Both only opens by a click', () => {
    const shell = () => document.querySelector('.anna-shell').classList
    const originalMatchMedia = window.matchMedia
    let phone
    let listeners
    const setPhone = matches =>
        act(() => {
            phone = matches
            listeners.forEach(listener => listener())
        })

    beforeEach(() => {
        phone = true
        listeners = new Set()
        window.matchMedia = () => ({
            get matches() {
                return phone
            },
            addEventListener: (_event, listener) => listeners.add(listener),
            removeEventListener: (_event, listener) => listeners.delete(listener),
        })
    })
    afterEach(() => {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
    })

    it('unfolds a phone to the assistant alone', () => {
        setAnnaMode(false)
        render(content(1))
        fireEvent.click(homeButton())
        expect(shell().contains('anna-mobile-chat')).toBe(true)
        setPhone(false)
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(window.location.search).toContain('assistant=chat')
        expect(mockUnmounts).toBe(0)
    })

    it('unfolds a phone to the screen that was in front, in one card', () => {
        setAnnaMode(false)
        render(content(1))
        fireEvent.click(homeButton())
        choose(phoneHeaderSelect(), 'browser')
        setPhone(false)
        expect(shell().contains('anna-screen-only')).toBe(true)
        expect(selectedSurface()).toBe('browser')
        expect(window.location.search).toContain('assistant=chat')
    })

    it('brings back a Both that was open before folding', () => {
        phone = false
        setAnnaLayout('split')
        render(content(1))
        expect(shownView()).toBe('split')
        setPhone(true)
        setPhone(false)
        expect(shownView()).toBe('split')
    })

    it('opens Both from the chat, but not from Alldone’s own sidebar in the one card', () => {
        phone = false
        setAnnaLayout('chat')
        render(content(1))
        const showAlldone = () => fireEvent.click(screen.getByLabelText('Show Alldone with chat'))
        chooseSurface('browser')
        showAlldone()
        expect(shell().contains('anna-screen-only')).toBe(true)
        expect(selectedSurface()).toBe('alldone')
        pickScreen('chat')
        showAlldone()
        expect(shownView()).toBe('split')
    })
})

describe('navigation dividers in the chat only in Both (AT-3079)', () => {
    const shown = () => mockConversationProps.showNavigationNotices

    it('shows them in Both, hides them in Anna only, and brings them back on a switch', () => {
        setAnnaLayout('split')
        render(content(1))
        expect(shownView()).toBe('split')
        expect(shown()).toBe(true)
        hideWorkspace()
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
        expect(shown()).toBe(false)
        // The page the user looks at is not what decides: the dividers are presentation only.
        showWorkspace()
        expect(shown()).toBe(true)
    })

    it('hides them when Anna only is the starting layout', () => {
        setAnnaLayout('chat')
        render(content(1))
        expect(shown()).toBe(false)
    })

    it('hides them in a desktop window too narrow for Both, where the chat stands alone', () => {
        window.innerWidth = NARROW_FOR_BOTH
        setAnnaLayout('split')
        render(content(1))
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
        expect(shown()).toBe(false)
    })

    it('hides them on a phone, which has no Both', () => {
        const originalMatchMedia = window.matchMedia
        mockMobileNavigation = true
        window.matchMedia = () => ({
            matches: mockMobileNavigation,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })
        try {
            render(content(1))
            expect(document.querySelector('.anna-mobile-chat')).toBeTruthy()
            expect(shown()).toBe(false)
        } finally {
            if (originalMatchMedia) window.matchMedia = originalMatchMedia
            else delete window.matchMedia
        }
    })
})

it('keeps the current Alldone page when the chat is left beside a visible screen (AT-2920)', () => {
    setAnnaLayout('split')
    render(content(1))
    mockDispatch.mockClear()
    NavigationService.navigate.mockClear()
    closeAssistant()
    expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
    expect(mockDispatch).not.toHaveBeenCalledWith(HOME_NAVIGATION)
    expect(NavigationService.navigate).not.toHaveBeenCalledWith('Root')
})

it.each(['updates', 'chats'])('opens linked %s activity from chat-only mode inside Alldone', async feature => {
    setAnnaLayout('chat')
    const path = `/projects/p1/user/u1/${feature}/followed`
    render(
        <AnnaShell>
            <a href={path}>Activity</a>
        </AnnaShell>
    )
    await act(async () => testContainer.querySelector('a').click())
    expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, path)
    expect(document.querySelector('.anna-chat-only')).toBeNull()
    expect(document.querySelector('.anna-shell').classList.contains('anna-mobile-workspace')).toBe(true)
})

describe('selected project (AT-2903)', () => {
    const cto = { uid: 'cto', displayName: 'Alldone CTO', photoURL50: 'cto.png' }
    beforeEach(() => {
        Object.assign(mockUser, { defaultProjectId: 'p1', projectIds: ['p1', 'p2'] })
        mockProjectsMap = {
            p1: { id: 'p1', name: 'Home', userIds: ['u1'] },
            p2: { id: 'p2', name: 'Alldone Product', userIds: ['u1', 'teammate'], assistantId: 'cto' },
        }
        mockExtraAssistants = { p2: [cto] }
    })
    afterEach(() => {
        delete mockUser.defaultProjectId
        delete mockUser.projectIds
    })
    const switcher = () => ({ props: mockSwitcherProps.assistant })

    it('offers the projects in the assistant picker and continues the chat in the chosen one', () => {
        const view = render(content(1))
        expect(useAnnaConversation).toHaveBeenLastCalledWith('u1', expect.objectContaining({ projectId: 'p1' }))
        // AT-3024: the chip starts on "Automatic", which continues the default project's chat.
        expect(switcher().props).toMatchObject({ activeProjectId: ':automatic', busy: undefined })
        expect(switcher().props.choices.map(choice => [choice.id, choice.assistant?.uid])).toEqual([
            [':automatic', 'anna'],
            ['p1', 'anna'],
            ['p2', 'cto'],
        ])
        act(() => switcher().props.onSelect('p2'))
        expect(useAnnaConversation).toHaveBeenLastCalledWith('u1', expect.objectContaining({ projectId: 'p2' }))
        // While the project chat resolves, the composer assistant picker previews the project's assistant.
        useAnnaConversation.mockReturnValue({ ...state, activeProjectId: 'p2', switching: true })
        view.rerender(content(1))
        expect(document.querySelector('.anna-composer-assistant .anna-brand').textContent).toBe('Alldone CTO')
        expect(document.querySelector('.anna-composer-assistant .anna-small-avatar img').getAttribute('src')).toBe(
            'cto.png'
        )
        expect(mockConversationProps).toMatchObject({ switching: true, assistant: cto })
        expect(switcher().props).toMatchObject({ activeProjectId: 'p2', busy: true })
    })

    it('hands the chosen project to the chat history, but not a re-selection of the current one (AT-2914)', () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(4242)
        const view = render(content(1))
        act(() => switcher().props.onSelect('p1'))
        expect(mockConversationProps.projectSwitch).toBeNull()
        act(() => switcher().props.onSelect('p2'))
        expect(mockConversationProps.projectSwitch).toEqual({
            id: 1,
            projectId: 'p2',
            name: 'Alldone Product',
            created: 4242,
        })
        useAnnaConversation.mockReturnValue({ ...state, activeProjectId: 'p2' })
        view.rerender(content(1))
        act(() => switcher().props.onSelect(null))
        expect(mockConversationProps.projectSwitch).toMatchObject({ id: 2, projectId: 'p1', name: 'Home' })
        now.mockRestore()
    })

    it('keeps the default chat when switching between Automatic and the default project (AT-3024)', () => {
        useAnnaConversation.mockReturnValue({ ...state, activeProjectId: 'p1' })
        render(content(1))
        expect(switcher().props.activeProjectId).toBe(':automatic')
        act(() => switcher().props.onSelect('p1'))
        expect(switcher().props.activeProjectId).toBe('p1')
        expect(mockConversationProps.projectSwitch).toBeNull()
        act(() => switcher().props.onSelect(':automatic'))
        expect(switcher().props.activeProjectId).toBe(':automatic')
        expect(useAnnaConversation).toHaveBeenLastCalledWith('u1', expect.objectContaining({ projectId: 'p1' }))
        expect(mockConversationProps.projectSwitch).toBeNull()
    })

    it('returns to the default project with a notice when the chosen project is refused', () => {
        render(content(1))
        act(() => switcher().props.onSelect('p2'))
        const { onProjectUnavailable } = useAnnaConversation.mock.calls.at(-1)[1]
        act(() => onProjectUnavailable('p2', 'You are no longer a member of this project.'))
        expect(useAnnaConversation).toHaveBeenLastCalledWith('u1', expect.objectContaining({ projectId: 'p1' }))
        expect(document.querySelector('.anna-error[role="alert"]').textContent).toContain(
            'You are no longer a member of this project. Continuing in your default project.'
        )
    })

    it('cannot switch project during a voice call', () => {
        const view = render(content(1))
        expect(switcher().props.disabled).toBe(false)
        mockCallStatus = 'connected'
        try {
            view.rerender(content(1))
            expect(switcher().props.disabled).toBe(true)
        } finally {
            mockCallStatus = 'idle'
        }
    })

    it('offers the assistant switch in the composer left of + and not in the header', () => {
        render(content(1))
        expect(mockConversationProps.renderProjectSwitcher).toBeUndefined()
        expect(Object.keys(mockSwitcherProps)).toEqual(['assistant'])
        expect(document.querySelector('.anna-header-left .anna-assistant-picker')).toBeNull()
        expect(document.querySelectorAll('.anna-composer-assistant .anna-assistant-picker')).toHaveLength(1)
        // Routing is unchanged: the chat keeps the project the picker resolves to.
        expect(mockConversationProps.conversation).toBeTruthy()
    })

    // AT-3034: assistant mode is entered from the assistant line, which hands over its project so
    // the sidebar continues with the assistant the line showed.
    const lineShell = projectId => (
        <AnnaShell routeId={1}>
            <AssistantModeButton
                inline
                testID="assistant-line-assistant-mode"
                projectId={projectId}
                assistantName="Line assistant"
            />
        </AnnaShell>
    )
    const lastProject = () => useAnnaConversation.mock.calls.at(-1)[1].projectId

    it("opens assistant mode on the assistant line's project (AT-3034)", () => {
        setAnnaMode(false)
        render(lineShell('p2'))
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        fireEvent.click(screen.getByLabelText('Line assistant: Open assistant chat'))
        expect(document.querySelector('.anna-zoom-active.anna-chat-only')).toBeTruthy()
        expect(lastProject()).toBe('p2')
        expect(switcher().props.activeProjectId).not.toBe(':automatic')
        // Beside Alldone (Both) the chat shows this line, so the same button closes it.
        act(() => setAnnaLayout('split'))
        fireEvent.click(screen.getByLabelText('Line assistant: Close assistant chat'))
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
    })

    it('moves an open sidebar back to "Automatic" from the All projects line (AT-3034)', () => {
        setAnnaMode(true)
        render(lineShell(null))
        act(() => switcher().props.onSelect('p2'))
        expect(lastProject()).toBe('p2')
        fireEvent.click(screen.getByLabelText('Line assistant: Open assistant chat'))
        expect(lastProject()).toBe('p1')
        expect(switcher().props.activeProjectId).toBe(':automatic')
        expect(document.querySelector('.anna-zoom-active')).toBeTruthy()
    })

    it('keeps an explicitly chosen default project when the All projects line opens it (AT-3034)', () => {
        setAnnaMode(true)
        render(lineShell(null))
        act(() => switcher().props.onSelect('p1'))
        // The sidebar already continues the default chat, so this line's button closes it ...
        fireEvent.click(screen.getByLabelText('Line assistant: Close assistant chat'))
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        // ... and reopening it keeps the explicit pick.
        fireEvent.click(screen.getByLabelText('Line assistant: Open assistant chat'))
        expect(lastProject()).toBe('p1')
        expect(switcher().props.activeProjectId).not.toBe(':automatic')
    })

    it('opens without switching when the line project cannot hold the chat (AT-3034)', () => {
        setAnnaMode(false)
        mockUser.archivedProjectIds = ['p2']
        try {
            render(lineShell('p2'))
            fireEvent.click(screen.getByLabelText('Line assistant: Open assistant chat'))
            expect(document.querySelector('.anna-zoom-active')).toBeTruthy()
            expect(lastProject()).toBe('p1')
        } finally {
            delete mockUser.archivedProjectIds
        }
    })

    it('lets the composer pick another assistant (AT-3034)', () => {
        setAnnaMode(true)
        render(content(1))
        const picker = document.querySelector('.anna-composer-assistant .anna-assistant-picker')
        expect(picker.getAttribute('aria-label')).toBe('Assistant: Anna Alldone')
        fireEvent.click(picker)
        const rows = [...document.querySelectorAll('.anna-project-option')]
        expect(rows.map(row => row.querySelector('.anna-project-option-text').textContent)).toEqual([
            'Anna AlldoneAutomatic project description',
            'Alldone CTOAlldone Product · Visible to project members',
        ])
        fireEvent.click(rows[1])
        expect(lastProject()).toBe('p2')
        expect(switcher().props.activeProjectId).not.toBe(':automatic')
    })

    it('opens the assistant picker from the avatar or name in one composer button', () => {
        setAnnaMode(true)
        render(content(1))
        const slot = document.querySelector('.anna-composer-assistant')
        const picker = slot.querySelector('.anna-assistant-picker')
        expect(slot.querySelectorAll('.anna-brand')).toHaveLength(1)
        expect(picker.querySelector('.anna-brand').textContent).toBe('Anna Alldone')
        expect(picker.querySelector('.anna-small-avatar')).toBeTruthy()
        expect(slot.querySelector('button button')).toBeNull()
        fireEvent.click(picker.querySelector('.anna-brand'))
        expect(picker.getAttribute('aria-expanded')).toBe('true')
        expect(document.querySelectorAll('.anna-project-option')).toHaveLength(2)
        fireEvent.click(picker.querySelector('.anna-brand'))
        expect(picker.getAttribute('aria-expanded')).toBe('false')
    })
})

// AT-3036: a project chosen in the chat moves the Alldone workspace on the right to that project.
describe('the workspace follows the chat’s project (AT-3036)', () => {
    const cto = { uid: 'cto', displayName: 'Alldone CTO', photoURL50: 'cto.png' }
    const projects = [
        { id: 'p1', index: 0, name: 'Home', userIds: ['u1'] },
        { id: 'p2', index: 1, name: 'Alldone Product', userIds: ['u1'], assistantId: 'cto' },
        { id: 'p3', index: 2, name: 'Steercom', userIds: ['u1'] },
    ]
    beforeEach(() => {
        Object.assign(mockUser, { defaultProjectId: 'p1', projectIds: ['p1', 'p2', 'p3'] })
        mockProjectsMap = Object.fromEntries(projects.map(project => [project.id, project]))
        mockExtraAssistants = { p2: [cto] }
        // The workspace shows the open tasks of "Home".
        mockWorkspaceState = {
            loggedUserProjects: projects,
            loggedUserProjectsMap: mockProjectsMap,
            selectedProjectIndex: 0,
            route: 'ROOT_NOTES',
            selectedSidebarTab: 'ROOT_NOTES',
        }
        mockDispatch.mockClear()
        NavigationService.navigate.mockClear()
    })
    afterEach(() => {
        delete mockUser.defaultProjectId
        delete mockUser.projectIds
    })
    const switcher = () => ({ props: mockSwitcherProps.assistant })
    const lastProject = () => useAnnaConversation.mock.calls.at(-1)[1].projectId
    const projectSwitches = () =>
        mockDispatch.mock.calls
            .map(([actions]) => (Array.isArray(actions) ? actions.find(action => action.type === 'PROJECT') : null))
            .filter(Boolean)
            .map(action => action.index)

    it('moves the workspace when the assistant picker’s list picks a project, keeping the view', () => {
        render(content(1))
        act(() => switcher().props.onSelect('p3'))
        expect(lastProject()).toBe('p3')
        expect(mockDispatch).toHaveBeenLastCalledWith([
            { type: 'PROJECT', index: 2 },
            { type: 'CURRENT_USER', user: mockUser },
            { type: 'PROJECT_TYPE', projectType: 'active' },
            { type: 'SIDEBAR_TAB', tab: 'ROOT_NOTES' },
        ])
        expect(NavigationService.navigate).not.toHaveBeenCalled()
    })

    it('moves the workspace when the assistant picker in the composer picks a project', () => {
        render(content(1))
        fireEvent.click(document.querySelector('.anna-composer-assistant .anna-assistant-picker'))
        const product = [...document.querySelectorAll('.anna-project-option')].find(row =>
            row.textContent.includes('Alldone Product')
        )
        fireEvent.click(product)
        expect(lastProject()).toBe('p2')
        expect(projectSwitches()).toEqual([1])
    })

    it('opens another project’s chat from a jump and moves the workspace with it', () => {
        const otherThreads = [{ projectId: 'p3', chatId: 'AnnaChat20261113u1', created: 1 }]
        useAnnaConversation.mockReturnValue({ ...state, otherThreads })
        render(content(1))
        expect(mockConversationProps.otherThreads).toBe(otherThreads)
        act(() => mockConversationProps.onOpenProject('p3'))
        expect(lastProject()).toBe('p3')
        expect(projectSwitches()).toEqual([2])
    })

    it('keeps only the last of several quick picks, in the chat and in the workspace', () => {
        render(content(1))
        act(() => {
            switcher().props.onSelect('p2')
            switcher().props.onSelect('p3')
        })
        act(() => switcher().props.onSelect('p2'))
        expect(lastProject()).toBe('p2')
        expect(projectSwitches().at(-1)).toBe(1)
    })

    it('does not move a workspace that already shows the project, nor All projects for "Automatic"', () => {
        render(content(1))
        // The desktop strip reports its width once on mount (TOP_BAR_WIDTH); only later dispatches count.
        mockDispatch.mockClear()
        act(() => switcher().props.onSelect('p1'))
        mockWorkspaceState.selectedProjectIndex = -1
        act(() => switcher().props.onSelect(':automatic'))
        expect(mockDispatch).not.toHaveBeenCalled()
    })

    it('does not move the workspace when assistant mode is entered from an assistant line (AT-3034)', () => {
        setAnnaMode(false)
        render(
            <AnnaShell routeId={1}>
                <AssistantModeButton inline projectId="p3" assistantName="Line assistant" />
            </AnnaShell>
        )
        fireEvent.click(screen.getByLabelText('Line assistant: Open assistant chat'))
        expect(lastProject()).toBe('p3')
        expect(projectSwitches()).toEqual([])
    })

    // AT-3080: the sync is one-way. The person opening a project in the workspace (right) never
    // changes the chat's project or the assistant on the left, in Both and in every other view
    // (decided with the product owner; replaces the AT-3036 follow-up that moved the chat).
    describe('one-way sync: a project opened in the workspace leaves the chat (AT-3080)', () => {
        const indexOf = { p1: 0, p2: 1, p3: 2, all: -1 }
        // What the store looks like after a navigation in the workspace (redux is mocked here).
        const workspaceShows = (view, project, route = 'ROOT_NOTES') => {
            mockWorkspaceState = { ...mockWorkspaceState, selectedProjectIndex: indexOf[project], route }
            view.rerender(content(1))
        }
        // The person's press in the workspace (the app sidebar, the header's project picker, a list).
        const press = target => act(() => target.dispatchEvent(new Event('pointerdown', { bubbles: true })))
        const pressWorkspace = () => press(screen.getByLabelText('Real workspace editor'))
        const composerAssistant = () =>
            document.querySelector('.anna-composer-assistant .anna-assistant-picker')?.getAttribute('aria-label')
        const lineAssistant = () =>
            document.querySelector('[data-testid="top-bar-assistant-mode"]')?.getAttribute('aria-label') || ''
        // The person switches project in the workspace: to a project with its own assistant, one
        // without, All projects, the default project, and an object's detail view.
        const navigateWorkspace = view => {
            for (const [project, route] of [
                ['p2', 'ROOT_NOTES'],
                ['p3', 'ROOT_TASKS'],
                ['all', 'ROOT_TASKS'],
                ['p1', 'ROOT_GOALS'],
                ['p2', 'TaskDetailedView'],
            ]) {
                pressWorkspace()
                workspaceShows(view, project, route)
                expect(lastProject()).toBe('p1')
            }
        }
        const expectChatUnchanged = () => {
            expect(lastProject()).toBe('p1')
            if (switcher().props) expect(switcher().props.activeProjectId).toBe(':automatic')
            // (The App view does not mount the conversation.)
            expect(mockConversationProps?.projectSwitch).toBeFalsy()
            expect(mockConversationProps?.switchingProjectName || '').toBe('')
            expect(lineAssistant()).toContain('Anna Alldone')
            // Nothing is sent back to the workspace either.
            expect(projectSwitches()).toEqual([])
        }

        it('keeps the chat and its assistant in Both when the person switches project on the right', () => {
            const view = render(content(1))
            expect(document.querySelector('.anna-shell').classList.contains('anna-one-card')).toBe(false)
            expect(shownView()).toBe('split')
            expect(composerAssistant()).toBe('Assistant: Anna Alldone')
            navigateWorkspace(view)
            expectChatUnchanged()
            expect(composerAssistant()).toBe('Assistant: Anna Alldone')
        })

        it('keeps the chat and its assistant in the App view too', () => {
            setAnnaMode(false)
            const view = render(content(1))
            expect(lineAssistant()).toContain('Anna Alldone')
            navigateWorkspace(view)
            expectChatUnchanged()
        })

        it('still moves the workspace when the assistant is switched on the left, without a loop', () => {
            const view = render(content(1))
            // The person browses another project on the right first: the chat stays.
            pressWorkspace()
            workspaceShows(view, 'p3')
            expect(lastProject()).toBe('p1')
            // Then picks the "Alldone Product" assistant in the composer: the workspace follows, once.
            fireEvent.click(document.querySelector('.anna-composer-assistant .anna-assistant-picker'))
            fireEvent.click(
                [...document.querySelectorAll('.anna-project-option')].find(row =>
                    row.textContent.includes('Alldone Product')
                )
            )
            expect(lastProject()).toBe('p2')
            expect(projectSwitches()).toEqual([1])
            useAnnaConversation.mockReturnValue({ ...state, activeProjectId: 'p2', switching: true })
            view.rerender(content(1))
            expect(composerAssistant()).toBe('Assistant: Alldone CTO')
            // The workspace arrives there; nothing bounces back or fires again.
            workspaceShows(view, 'p2')
            expect(lastProject()).toBe('p2')
            expect(projectSwitches()).toEqual([1])
            // A later switch on the right keeps the assistant the person picked on the left.
            pressWorkspace()
            workspaceShows(view, 'p3')
            pressWorkspace()
            workspaceShows(view, 'all', 'ROOT_TASKS')
            expect(lastProject()).toBe('p2')
            expect(projectSwitches()).toEqual([1])
            expect(composerAssistant()).toBe('Assistant: Alldone CTO')
        })

        it('keeps the latest of quick picks on the left while the workspace catches up', () => {
            const view = render(content(1))
            pressWorkspace()
            act(() => switcher().props.onSelect('p2'))
            act(() => switcher().props.onSelect('p3'))
            expect(projectSwitches()).toEqual([1, 2])
            // The workspace still passes through the first sync's project on its way.
            workspaceShows(view, 'p2')
            workspaceShows(view, 'p3')
            expect(lastProject()).toBe('p3')
            expect(projectSwitches()).toEqual([1, 2])
        })

        it('names the opening project for the chat’s loading state after a pick on the left', () => {
            const view = render(content(1))
            expect(mockConversationProps.switchingProjectName).toBe('')
            act(() => switcher().props.onSelect('p2'))
            useAnnaConversation.mockReturnValue({ ...state, activeProjectId: 'p2', switching: true })
            view.rerender(content(1))
            expect(mockConversationProps.switchingProjectName).toBe('Alldone Product')
            useAnnaConversation.mockReturnValue({ ...state, activeProjectId: 'p2', switching: false })
            view.rerender(content(1))
            expect(mockConversationProps.switchingProjectName).toBe('')
        })
    })

    // AT-3036 follow-up: a project picked in the chat sidebar focuses the composer once the new
    // project's chat is on screen (the conversation reports that through `onSwitchSettled`).
    describe('focuses the composer after a switch picked in the chat', () => {
        const chat = () => screen.getByLabelText('Persistent conversation')
        const workspaceEditor = () => screen.getByLabelText('Real workspace editor')
        const press = target => act(() => target.dispatchEvent(new Event('pointerdown', { bubbles: true })))
        const settle = projectId => act(() => mockConversationProps.onSwitchSettled(projectId))
        // The resolving state the conversation hook reports, then the new project's chat.
        const opening = (view, projectId) => {
            useAnnaConversation.mockReturnValue({ ...state, activeProjectId: projectId, switching: true })
            view.rerender(content(1))
        }
        const opened = (view, projectId) => {
            useAnnaConversation.mockReturnValue({
                ...state,
                conversation: { ...conversation, projectId },
                activeProjectId: projectId,
            })
            view.rerender(content(1))
        }
        const start = () => {
            const view = render(content(1))
            // Entering assistant mode focuses the chat; start from somewhere neutral.
            act(() => document.activeElement.blur())
            expect(document.activeElement).toBe(document.body)
            return view
        }

        it('waits for the switch to end, then focuses the composer and keeps the draft (project chip)', () => {
            const view = start()
            chat().value = 'Draft for Steercom'
            act(() => switcher().props.onSelect('p3'))
            expect(document.activeElement).toBe(document.body)
            opening(view, 'p3')
            expect(document.activeElement).toBe(document.body)
            opened(view, 'p3')
            settle('p3')
            expect(document.activeElement).toBe(chat())
            expect(chat().value).toBe('Draft for Steercom')
            expect(mockUnmounts).toBe(0)
        })

        it('focuses after a pick in the assistant picker in the composer', () => {
            const view = start()
            fireEvent.click(document.querySelector('.anna-composer-assistant .anna-assistant-picker'))
            const product = [...document.querySelectorAll('.anna-project-option')].find(row =>
                row.textContent.includes('Alldone Product')
            )
            press(product)
            fireEvent.click(product)
            expect(lastProject()).toBe('p2')
            opening(view, 'p2')
            expect(document.activeElement).not.toBe(chat())
            opened(view, 'p2')
            settle('p2')
            expect(document.activeElement).toBe(chat())
        })

        it('focuses after a jump to another project’s chat', () => {
            const otherThreads = [{ projectId: 'p3', chatId: 'AnnaChat20261113u1', created: 1 }]
            useAnnaConversation.mockReturnValue({ ...state, otherThreads })
            const view = start()
            act(() => mockConversationProps.onOpenProject('p3'))
            opened(view, 'p3')
            settle('p3')
            expect(document.activeElement).toBe(chat())
        })

        it('focuses right away when the pick keeps the chat on screen ("Automatic" to the default project)', () => {
            start()
            act(() => switcher().props.onSelect('p1'))
            expect(document.activeElement).toBe(chat())
        })

        it('lets only the latest of quick picks focus, and never a refused one', () => {
            const view = start()
            act(() => switcher().props.onSelect('p2'))
            opening(view, 'p2')
            act(() => switcher().props.onSelect('p3'))
            opening(view, 'p3')
            opened(view, 'p3')
            settle('p3')
            expect(document.activeElement).toBe(chat())
            // A refused switch ends back in the previous project: no focus, and nothing left pending.
            act(() => document.activeElement.blur())
            act(() => switcher().props.onSelect('p2'))
            opened(view, 'p3')
            settle('p3')
            expect(document.activeElement).toBe(document.body)
            settle('p2')
            expect(document.activeElement).toBe(document.body)
        })

        it('never focuses on load or for a switch nobody picked in the chat (background, restored choice)', () => {
            const view = start()
            // The chat resolves on its own (first load, a restored selection, a new day).
            opening(view, 'p3')
            opened(view, 'p3')
            settle('p3')
            expect(document.activeElement).toBe(document.body)
            // Unrelated renders after a finished, focused switch do not take focus back either.
            act(() => switcher().props.onSelect('p2'))
            opened(view, 'p2')
            settle('p2')
            expect(document.activeElement).toBe(chat())
            act(() => document.activeElement.blur())
            view.rerender(content(1))
            settle('p2')
            expect(document.activeElement).toBe(document.body)
        })

        it('never focuses for a project opened in the workspace, which leaves the chat (AT-3080)', () => {
            const view = start()
            press(workspaceEditor())
            act(() => workspaceEditor().blur())
            mockWorkspaceState = { ...mockWorkspaceState, selectedProjectIndex: 2 }
            view.rerender(content(1))
            expect(lastProject()).toBe('p1')
            settle('p1')
            expect(document.activeElement).toBe(document.body)
        })

        it('drops the focus when the person navigates the workspace while the chat loads', () => {
            const view = start()
            act(() => switcher().props.onSelect('p2'))
            opening(view, 'p2')
            // The person opens Steercom in the workspace meanwhile: the chat stays on its pick
            // (AT-3080), but the press means the person is busy there, so the composer stays put.
            press(workspaceEditor())
            act(() => workspaceEditor().blur())
            mockWorkspaceState = { ...mockWorkspaceState, selectedProjectIndex: 2 }
            view.rerender(content(1))
            expect(lastProject()).toBe('p2')
            opened(view, 'p2')
            settle('p2')
            expect(document.activeElement).toBe(document.body)
        })

        it('does not take focus from what the person did while the chat loaded', () => {
            const view = start()
            // A press anywhere (here the workspace, without a project change) ...
            act(() => switcher().props.onSelect('p3'))
            press(workspaceEditor())
            opened(view, 'p3')
            settle('p3')
            expect(document.activeElement).not.toBe(chat())
            // ... or a key press ...
            act(() => switcher().props.onSelect('p2'))
            act(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })))
            opened(view, 'p2')
            settle('p2')
            expect(document.activeElement).not.toBe(chat())
            // ... or a field outside the chat that got focus some other way.
            act(() => switcher().props.onSelect('p3'))
            act(() => workspaceEditor().focus())
            opened(view, 'p3')
            settle('p3')
            expect(document.activeElement).toBe(workspaceEditor())
        })

        it('does not focus once assistant mode is closed', () => {
            const view = start()
            act(() => switcher().props.onSelect('p3'))
            act(() => setAnnaMode(false))
            opened(view, 'p3')
            if (mockConversationProps.onSwitchSettled) settle('p3')
            expect(document.activeElement).not.toBe(chat())
        })

        it('does not focus on a phone, where the keyboard would cover the new chat', () => {
            const originalMatchMedia = window.matchMedia
            window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
            try {
                const view = start()
                act(() => switcher().props.onSelect('p3'))
                opened(view, 'p3')
                settle('p3')
                expect(document.activeElement).toBe(document.body)
                act(() => switcher().props.onSelect('p1'))
                expect(document.activeElement).toBe(document.body)
            } finally {
                window.matchMedia = originalMatchMedia
            }
        })
    })
})

describe('opening an activity row (AT-2906)', () => {
    const deferred = () => {
        let resolve
        const promise = new Promise(done => {
            resolve = done
        })
        return { promise, resolve }
    }
    const renderRows = paths => {
        setAnnaLayout('chat')
        render(
            <AnnaShell>
                {paths.map(path => (
                    <a key={path} href={path} data-anna-activity-link="">
                        {path}
                    </a>
                ))}
            </AnnaShell>
        )
        return [...testContainer.querySelectorAll('a')]
    }
    afterEach(() => {
        resolveAnnaActivityPath.mockReset().mockImplementation(async path => ({ path }))
        URLTrigger.processUrl.mockReset().mockResolvedValue(undefined)
    })

    it('opens the resolved object, not the path the row was saved with', async () => {
        resolveAnnaActivityPath.mockResolvedValueOnce({ path: '/projects/p1/goals/g1/chat' })
        const [row] = renderRows(['/projects/p1/chats/g1/chat'])
        await act(async () => row.click())
        expect(resolveAnnaActivityPath).toHaveBeenCalledWith('/projects/p1/chats/g1/chat')
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/goals/g1/chat')
        expect(document.querySelector('.anna-chat-only')).toBeNull()
    })

    it('says why a missing target cannot open and does not navigate anywhere', async () => {
        resolveAnnaActivityPath.mockResolvedValueOnce({ error: 'missing' })
        const [row] = renderRows(['/projects/p1/tasks/gone/properties'])
        await act(async () => row.click())
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-error[role="alert"]').textContent).toContain('target:missing')
        // The assistant stays where it was: no workspace switch on a failed click.
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    })

    it('ordinary links are not checked', async () => {
        setAnnaLayout('chat')
        render(
            <AnnaShell>
                <a href="/projects/p1/user/u1/updates/followed">Inbox</a>
            </AnnaShell>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(resolveAnnaActivityPath).not.toHaveBeenCalled()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/user/u1/updates/followed')
    })

    it('opens only the last of two quick clicks, even when the first resolves later', async () => {
        const first = deferred()
        resolveAnnaActivityPath.mockImplementationOnce(() => first.promise)
        const [a, b] = renderRows(['/projects/p1/tasks/a/properties', '/projects/p1/notes/b/editor'])
        await act(async () => a.click())
        await act(async () => b.click())
        await act(async () => first.resolve({ path: '/projects/p1/tasks/a/properties' }))
        expect(URLTrigger.processUrl.mock.calls.map(call => call[1])).toEqual(['/projects/p1/notes/b/editor'])
    })

    // 2026-11-16: in a desktop window too narrow for Both, a card opens the App view, as a link in
    // Alldone does, instead of the screen in the chat's card below the chat's row.
    it('opens the App view in a desktop window too narrow for both', async () => {
        window.innerWidth = NARROW_FOR_BOTH
        const [row] = renderRows(['/projects/p1/notes/n1/editor'])
        await act(async () => row.click())
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/notes/n1/editor')
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(document.querySelector('.anna-screen-only')).toBeNull()
        expect(shownView()).toBe('alldone')
    })

    it('waits for a navigation still in progress so the later click lands last', async () => {
        const firstRoute = deferred()
        URLTrigger.processUrl.mockImplementationOnce(() => firstRoute.promise)
        const [a, b] = renderRows(['/projects/p1/tasks/a/properties', '/projects/p1/notes/b/editor'])
        await act(async () => a.click())
        await act(async () => b.click())
        expect(URLTrigger.processUrl.mock.calls.map(call => call[1])).toEqual(['/projects/p1/tasks/a/properties'])
        await act(async () => firstRoute.resolve())
        expect(URLTrigger.processUrl.mock.calls.map(call => call[1])).toEqual([
            '/projects/p1/tasks/a/properties',
            '/projects/p1/notes/b/editor',
        ])
    })
})

// AT-3244: a notification that asks for an answer opens the task's comment popup in place.
describe('answering a task chat in its comment popup (AT-3244)', () => {
    const popup = () => document.querySelector('[data-testid="task-chat-popup"]')
    const renderShell = children => {
        setAnnaLayout('chat')
        render(<AnnaShell>{children}</AnnaShell>)
    }
    afterEach(() => {
        resolveAnnaActivityPath.mockReset().mockImplementation(async path => ({ path }))
        URLTrigger.processUrl.mockReset().mockResolvedValue(undefined)
    })

    it('opens the popup from an activity card about a task chat, without leaving Anna only', async () => {
        renderShell(
            <a href="/projects/p1/tasks/t1/chat" data-anna-activity-link="">
                Claude needs your input before continuing.
            </a>
        )
        await act(async () => testContainer.querySelector('a').click())

        expect(resolveAnnaActivityPath).toHaveBeenCalledWith('/projects/p1/tasks/t1/chat')
        expect(popup().getAttribute('data-project-id')).toBe('p1')
        expect(popup().getAttribute('data-task-id')).toBe('t1')
        // No navigation and no layout change: the conversation and its scroll stay as they were.
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
        expect(shownView()).toBe('chat')
    })

    it('resolves a card saved with its chat object first, then opens the task popup', async () => {
        resolveAnnaActivityPath.mockResolvedValueOnce({ path: '/projects/p1/tasks/t1/chat' })
        renderShell(
            <a href="/projects/p1/chats/t1/chat" data-anna-activity-link="">
                row
            </a>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(popup().getAttribute('data-task-id')).toBe('t1')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    })

    it('keeps opening the task details for a card about task changes only', async () => {
        renderShell(
            <a href="/projects/p1/tasks/t1/properties" data-anna-activity-link="">
                Task completed
            </a>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/tasks/t1/properties')
    })

    it('opens the popup from the task link of a notice that names it as its reply target', async () => {
        renderShell(
            <article data-anna-reply-path="/projects/p1/tasks/t1/chat">
                Antworte im Task-Chat: <a href="https://my.alldone.app/projects/p1/tasks/t1/chat">AT-3243</a>
            </article>
        )
        await act(async () => testContainer.querySelector('a').click())
        // The task is checked like a card's, so a deleted task says so instead of an empty popup.
        expect(resolveAnnaActivityPath).toHaveBeenCalledWith('/projects/p1/tasks/t1/chat')
        expect(popup().getAttribute('data-task-id')).toBe('t1')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    })

    // AT-3316: in the iOS shell (capacitor://localhost) the same link reached nothing on the iPhone Duo.
    it.each([
        ['an iOS shell link', 'capacitor://localhost/projects/p1/tasks/t1/chat'],
        ['a relative link', '/projects/p1/tasks/t1/chat'],
    ])('opens the popup from the reply target link as %s', async (_label, href) => {
        renderShell(
            <article data-anna-reply-path="/projects/p1/tasks/t1/chat">
                Antworte im Task-Chat: <a href={href}>AT-3314</a>
            </article>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(popup().getAttribute('data-task-id')).toBe('t1')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    })

    it('keeps an ordinary task link in a message as a link to the task', async () => {
        renderShell(
            <article>
                Follow AT-3243 here: <a href="https://my.alldone.app/projects/p1/tasks/t1/chat">AT-3243</a>
            </article>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeNull()
        expect(resolveAnnaActivityPath).not.toHaveBeenCalled()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/tasks/t1/chat')
    })

    it('opens only the named task: another task link in the same notice stays a link', async () => {
        renderShell(
            <article data-anna-reply-path="/projects/p1/tasks/t1/chat">
                <a href="/projects/p1/tasks/t2/properties">AT-3241</a>
            </article>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/tasks/t2/properties')
    })

    it('says why a deleted task cannot open and opens no popup', async () => {
        resolveAnnaActivityPath.mockResolvedValueOnce({ error: 'missing' })
        renderShell(
            <a href="/projects/p1/tasks/gone/chat" data-anna-activity-link="">
                row
            </a>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-error[role="alert"]').textContent).toContain('target:missing')
    })

    it('closes without navigating, and the conversation stays mounted in Anna only', async () => {
        const unmountsBefore = mockUnmounts
        renderShell(
            <a href="/projects/p1/tasks/t1/chat" data-anna-activity-link="">
                row
            </a>
        )
        await act(async () => testContainer.querySelector('a').click())
        await act(async () => document.querySelector('[data-testid="task-chat-popup-close"]').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
        expect(mockUnmounts).toBe(unmountsBefore)
    })

    it('"Open chat" in the popup opens the task chat the way Anna links do', async () => {
        renderShell(
            <a href="/projects/p1/tasks/t1/chat" data-anna-activity-link="">
                row
            </a>
        )
        await act(async () => testContainer.querySelector('a').click())
        await act(async () => document.querySelector('[data-testid="task-chat-popup-open-chat"]').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/tasks/t1/chat')
        expect(document.querySelector('.anna-chat-only')).toBeNull()
    })
})

// AT-3317: the popup sits outside the shell's click capture. A generated task card inside it opens its
// task the way Anna's links do (beside the chat, or the App view), never the app hidden behind Anna.
describe('a chat card inside the task chat popup (AT-3317)', () => {
    const popup = () => document.querySelector('[data-testid="task-chat-popup"]')
    const openPopup = async () => {
        setAnnaLayout('chat')
        render(
            <AnnaShell>
                <a href="/projects/p1/tasks/t1/chat" data-anna-activity-link="">
                    row
                </a>
            </AnnaShell>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeTruthy()
    }
    afterEach(() => {
        mockCardOpenerResult = null
        URLTrigger.processUrl.mockReset().mockResolvedValue(undefined)
    })

    it('closes the popup and opens the card’s task beside the chat, out of Anna only', async () => {
        await openPopup()
        const card = document.querySelector('[data-testid="task-chat-popup-card"]')
        await act(async () => card.click())
        expect(mockCardOpenerResult).toBe(true)
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/tasks/t2/properties')
        expect(document.querySelector('.anna-chat-only')).toBeNull()
    })

    it('leaves a path Anna does not open to the app’s router (and still closes the popup)', async () => {
        await openPopup()
        const card = document.querySelector('[data-testid="task-chat-popup-card"]')
        card.setAttribute('data-path', '/settings/profile')
        await act(async () => card.click())
        expect(mockCardOpenerResult).toBe(false)
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    })
})

// AT-3372: a "Workflow changed" card opens its task beside the chat, on the Chat tab, only in Both.
describe('opening a workflow card in Both (AT-3372)', () => {
    const PROPERTIES = '/projects/p1/tasks/t1/properties'
    const CHAT = '/projects/p1/tasks/t1/chat'
    const popup = () => document.querySelector('[data-testid="task-chat-popup"]')
    const clickCard = async (layout, props = { 'data-anna-activity-both-path': CHAT }) => {
        setAnnaLayout(layout)
        render(
            <AnnaShell>
                <a href={PROPERTIES} data-anna-activity-link="" {...props}>
                    Workflow changed
                </a>
            </AnnaShell>
        )
        await act(async () => testContainer.querySelector('a').click())
    }
    afterEach(() => {
        resolveAnnaActivityPath.mockReset().mockImplementation(async path => ({ path }))
        URLTrigger.processUrl.mockReset().mockResolvedValue(undefined)
    })

    it('opens the task on its Chat tab beside the chat, not in the comment popup', async () => {
        await clickCard('split')
        expect(resolveAnnaActivityPath).toHaveBeenCalledWith(CHAT)
        expect(URLTrigger.processUrl.mock.calls).toEqual([[{}, CHAT]])
        expect(popup()).toBeNull()
        expect(document.querySelector('.anna-chat-only')).toBeNull()
    })

    it('still says why a deleted task cannot open', async () => {
        resolveAnnaActivityPath.mockResolvedValueOnce({ error: 'missing' })
        await clickCard('split')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-error[role="alert"]').textContent).toContain('target:missing')
    })

    it.each([
        ['with the chat alone', 'chat', 1440],
        ['in a window too narrow for Both', 'split', NARROW_FOR_BOTH],
    ])('keeps the properties %s', async (_case, layout, width) => {
        window.innerWidth = width
        await clickCard(layout)
        expect(URLTrigger.processUrl.mock.calls).toEqual([[{}, PROPERTIES]])
    })

    it('keeps the properties in Both for a card about any other task change', async () => {
        await clickCard('split', {})
        expect(URLTrigger.processUrl.mock.calls).toEqual([[{}, PROPERTIES]])
    })
})

// AT-3252: every activity card about a chat topic (e.g. the Daily Briefing) opens the topic's comment
// popup in place, like the assistant line does, instead of the topic's detail view.
describe('opening a chat topic card in its comment popup (AT-3252)', () => {
    const popup = () => document.querySelector('[data-testid="task-chat-popup"]')
    const BRIEFING = '/projects/p1/chats/DailyBriefing_u1_2026-12-10/chat'
    const topicCard = (href = BRIEFING, type = 'topics') => (
        <a href={href} data-anna-activity-link="">
            <span className="anna-activity-type" data-anna-activity-type={type} />
            <span className="anna-activity-content">
                <span className="anna-activity-title">Daily Briefing (10. Dezember 2026)</span>
                <span className="anna-activity-actions">
                    <span className="anna-activity-action">Antwort</span>
                </span>
            </span>
        </a>
    )
    const renderShell = children => {
        setAnnaLayout('chat')
        render(<AnnaShell>{children}</AnnaShell>)
    }
    afterEach(() => {
        resolveAnnaActivityPath.mockReset().mockImplementation(async path => ({ path }))
        URLTrigger.processUrl.mockReset().mockResolvedValue(undefined)
    })

    it('opens the Daily Briefing card in the topic popup, without navigating or leaving Anna only', async () => {
        resolveAnnaActivityPath.mockImplementation(async path => ({ path, objectType: 'topics' }))
        renderShell(topicCard())
        await act(async () => testContainer.querySelector('.anna-activity-title').click())

        expect(resolveAnnaActivityPath).toHaveBeenCalledWith(BRIEFING)
        expect(popup().getAttribute('data-project-id')).toBe('p1')
        expect(popup().getAttribute('data-object-type')).toBe('topics')
        expect(popup().getAttribute('data-object-id')).toBe('DailyBriefing_u1_2026-12-10')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
    })

    it('opens the same popup from the "Antwort" label, which is part of the card link', async () => {
        resolveAnnaActivityPath.mockImplementation(async path => ({ path, objectType: 'topics' }))
        renderShell(topicCard())
        await act(async () => testContainer.querySelector('.anna-activity-action').click())
        expect(popup().getAttribute('data-object-id')).toBe('DailyBriefing_u1_2026-12-10')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    })

    it('opens any topic card in the popup, also one whose card did not know it was a topic', async () => {
        resolveAnnaActivityPath.mockImplementation(async path => ({ path, objectType: 'topics' }))
        renderShell(topicCard('/projects/p1/chats/c1/chat', 'chat'))
        await act(async () => testContainer.querySelector('a').click())
        expect(popup().getAttribute('data-object-type')).toBe('topics')
        expect(popup().getAttribute('data-object-id')).toBe('c1')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    })

    it('uses the type the card shows when the topic could not be read (offline)', async () => {
        renderShell(topicCard())
        await act(async () => testContainer.querySelector('a').click())
        expect(popup().getAttribute('data-object-id')).toBe('DailyBriefing_u1_2026-12-10')
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    })

    it('keeps navigating when neither the read nor the card says it is a topic', async () => {
        renderShell(topicCard('/projects/p1/chats/c1/chat', 'chat'))
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/chats/c1/chat')
    })

    it('keeps goal and note cards opening their object', async () => {
        resolveAnnaActivityPath.mockResolvedValueOnce({ path: '/projects/p1/goals/g1/chat' })
        renderShell(topicCard('/projects/p1/chats/g1/chat', 'goals'))
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/goals/g1/chat')
    })

    it('keeps a topic link inside a message as a link to the topic', async () => {
        renderShell(
            <article>
                <a href="https://my.alldone.app/projects/p1/chats/c1/chat">Thema</a>
            </article>
        )
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, '/projects/p1/chats/c1/chat')
    })

    it('says why a deleted topic cannot open and opens no popup', async () => {
        resolveAnnaActivityPath.mockResolvedValueOnce({ error: 'missing' })
        renderShell(topicCard())
        await act(async () => testContainer.querySelector('a').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-error[role="alert"]').textContent).toContain('target:missing')
    })

    it('"Open chat" in the topic popup opens the topic the way Anna links do', async () => {
        resolveAnnaActivityPath.mockImplementation(async path => ({ path, objectType: 'topics' }))
        renderShell(topicCard())
        await act(async () => testContainer.querySelector('a').click())
        resolveAnnaActivityPath.mockClear()
        await act(async () => document.querySelector('[data-testid="task-chat-popup-open-chat"]').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, BRIEFING)
        expect(document.querySelector('.anna-chat-only')).toBeNull()
    })
})

// AT-3373: on a phone an artifact's screen replaces the chat, so its activity card opens it in a popup.
describe('opening an artifact card over the chat on a phone (AT-3373)', () => {
    const ARTIFACT = '/projects/p1/artifacts/art1'
    const originalMatchMedia = window.matchMedia
    const popup = () => document.querySelector('[data-testid="artifact-popup"]')
    const chatShown = () => !document.querySelector('.anna-conversation').hasAttribute('inert')
    const renderShell = (phone, children) => {
        window.matchMedia = () => ({ matches: phone, addEventListener: jest.fn(), removeEventListener: jest.fn() })
        setAnnaLayout('chat')
        render(<AnnaShell>{children}</AnnaShell>)
    }
    const card = (href = ARTIFACT) => (
        <a href={href} data-anna-activity-link="">
            <span className="anna-activity-type" data-anna-activity-type="artifacts" />
            <span className="anna-activity-title">created artifact</span>
        </a>
    )
    const click = async () => act(async () => testContainer.querySelector('a').click())
    beforeEach(() => markAnnaArtifactUpdatesRead.mockReset().mockResolvedValue(undefined))
    afterEach(() => {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
        resolveAnnaActivityPath.mockReset().mockImplementation(async path => ({ path }))
        URLTrigger.processUrl.mockReset().mockResolvedValue(undefined)
    })

    it('marks the updates of exactly the opened artifact as read, once', async () => {
        renderShell(true, card())
        await click()
        expect(popup().getAttribute('data-target')).toBe('p1/art1')
        expect(markAnnaArtifactUpdatesRead.mock.calls).toEqual([[{ projectId: 'p1', artifactId: 'art1' }]])
        await act(async () => document.querySelector('[data-testid="artifact-popup-close"]').click())
        expect(markAnnaArtifactUpdatesRead).toHaveBeenCalledTimes(1)
    })

    it.each([
        ['fails', () => Promise.reject(Object.assign(new Error('no connection'), { code: 'offline' }))],
        ['never answers', () => new Promise(() => {})],
    ])('opens the popup and keeps chat and draft when saving the read state %s', async (_label, save) => {
        const logged = jest.spyOn(console, 'error').mockImplementation(() => {})
        markAnnaArtifactUpdatesRead.mockImplementation(save)
        const unmountsBefore = mockUnmounts
        renderShell(true, card())
        const chat = screen.getByLabelText('Persistent conversation')
        chat.value = 'Keep my chat draft'
        await click()
        expect(markAnnaArtifactUpdatesRead).toHaveBeenCalledTimes(1)
        expect(popup().getAttribute('data-target')).toBe('p1/art1')
        expect(document.querySelector('.anna-error[role="alert"]')).toBeNull()

        await act(async () => document.querySelector('[data-testid="artifact-popup-close"]').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(chatShown()).toBe(true)
        expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
        expect(chat.value).toBe('Keep my chat draft')
        expect(mockUnmounts).toBe(unmountsBefore)
        logged.mockRestore()
    })

    it('opens exactly that artifact without navigating, and closing leaves the same chat', async () => {
        const unmountsBefore = mockUnmounts
        renderShell(true, card())
        const chat = screen.getByLabelText('Persistent conversation')
        chat.value = 'Keep my chat draft'
        await click()
        expect(resolveAnnaActivityPath).toHaveBeenCalledWith(ARTIFACT)
        expect(popup().getAttribute('data-target')).toBe('p1/art1')
        expect(chatShown()).toBe(true)

        await act(async () => document.querySelector('[data-testid="artifact-popup-close"]').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(chatShown()).toBe(true)
        expect(screen.getByLabelText('Persistent conversation')).toBe(chat)
        expect(chat.value).toBe('Keep my chat draft')
        expect(mockUnmounts).toBe(unmountsBefore)
    })

    it('says why a deleted artifact cannot open and opens no popup', async () => {
        resolveAnnaActivityPath.mockResolvedValueOnce({ error: 'missing' })
        renderShell(true, card())
        await click()
        expect(popup()).toBeNull()
        expect(markAnnaArtifactUpdatesRead).not.toHaveBeenCalled()
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(document.querySelector('.anna-error[role="alert"]').textContent).toContain('target:missing')
    })

    it('opens the full artifact chat from its comments the way Anna links do', async () => {
        renderShell(true, card())
        await click()
        await act(async () => document.querySelector('[data-testid="artifact-popup-open-chat"]').click())
        expect(popup()).toBeNull()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, `${ARTIFACT}/chat`)
    })

    it.each([
        ['an artifact card on a desktop', false, card(), ARTIFACT],
        ['a card with a message in the artifact chat', true, card(`${ARTIFACT}/chat`), `${ARTIFACT}/chat`],
        ['an artifact link in a message', true, <a href={ARTIFACT}>Artifact</a>, ARTIFACT],
        ['a task card on a phone', true, card('/projects/p1/tasks/t1/properties'), '/projects/p1/tasks/t1/properties'],
    ])('keeps %s opening its screen', async (_label, phone, children, path) => {
        renderShell(phone, children)
        await click()
        expect(popup()).toBeNull()
        expect(markAnnaArtifactUpdatesRead).not.toHaveBeenCalled()
        expect(URLTrigger.processUrl).toHaveBeenLastCalledWith({}, path)
    })
})

describe('an app view (MCP Apps, e.g. Judy) in the right pane', () => {
    const judyView = (viewId, filter) => ({
        viewId,
        appName: 'Judy Job',
        serverId: 'alldone_team',
        resourceUri: 'ui://judy/app.html',
        toolName: 'judy_show',
        toolArguments: { view: 'matches', specialty: filter },
        createdAt: Date.now(),
    })
    const appOptions = () => screenOptionValues().filter(value => value.startsWith('app:'))

    it('closes the pane and shows Alldone again when the view asks to go back to the chat', () => {
        render(content(1))
        act(() => mockAppPane.open(judyView('v1', 'all'), { auto: true }))
        expect(selectedSurface()).toBe('app:v1')
        act(() => mockAppFrames.v1.onClose())
        expect(selectedSurface()).toBe('alldone')
        // The view stays mounted, so its card reopens it as it was.
        expect(document.querySelector('[data-testid="app-frame-v1"]')).toBeTruthy()
        expect(appOptions()).toEqual(['app:v1'])
    })

    it('ignores a close request from a view that is not the one shown', () => {
        render(content(1))
        act(() => mockAppPane.open(judyView('v1', 'all')))
        act(() => mockAppPane.open({ ...judyView('s1'), serverId: 'story', resourceUri: 'ui://story/app.html' }))
        act(() => mockAppFrames.v1.onClose())
        expect(selectedSurface()).toBe('app:s1')
    })

    it('AT-3209: a view that can show inline goes back under its answer and leaves the pane', () => {
        const placement = require('../ChatsView/ChatDV/EditorView/mcpAppPlacement')
        placement.resetMcpAppPlacement()
        render(content(1))
        act(() => mockAppPane.open(judyView('v1', 'all')))
        expect([...mockAppPane.hostedViewIds]).toEqual(['v1'])
        act(() => mockAppFrames.v1.onShowInline())
        expect(selectedSurface()).toBe('alldone')
        // Not kept in the pane: it must never run there and under the answer at once.
        expect(document.querySelector('[data-testid="app-frame-v1"]')).toBeNull()
        expect([...mockAppPane.hostedViewIds]).toEqual([])
        expect(placement.getMcpAppInlineViews().get('v1')).toEqual({ stayInline: true, auto: false })
    })

    it('keeps one pane per app: a newer view of the same app replaces the older one', () => {
        render(content(1))
        act(() => mockAppPane.open(judyView('v1', 'dermatology'), { auto: true }))
        act(() => mockAppPane.open(judyView('v2', 'all'), { auto: true }))
        expect(selectedSurface()).toBe('app:v2')
        expect(appOptions()).toEqual(['app:v2'])
        expect(document.querySelector('[data-testid="app-frame-v1"]')).toBeNull()
    })

    it("holds the assistant's own presentation while the app is open, as for a VM", async () => {
        const view = render(content(1))
        act(() => mockAppPane.open(judyView('v1', 'all'), { auto: true }))
        useAnnaConversation.mockReturnValue({
            ...state,
            conversation: {
                ...conversation,
                annaPresentation: {
                    id: 'tracking-task',
                    view: 'task',
                    path: '/projects/p1/tasks/t1/chat',
                    title: 'Track Judy work',
                    createdAt: Date.now(),
                },
            },
        })
        view.rerender(content(1))
        await act(async () => {})
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
        expect(selectedSurface()).toBe('app:v1')
        expect(document.querySelector('.anna-pending')).toBeTruthy()
    })

    it('reveals a saved task only once the app is closed', async () => {
        jest.useFakeTimers()
        const visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
        const change = {
            id: 'saved1',
            projectId: 'p1',
            objectId: 'task1',
            type: 'task',
            change: 'updated',
            path: '/projects/p1/tasks/task1/properties',
            expiresAt: Date.now() + 120000,
        }
        try {
            const view = render(content(1))
            act(() => mockAppPane.open(judyView('v1', 'all'), { auto: true }))
            useAnnaConversation.mockReturnValue({
                ...state,
                conversation: { ...conversation, annaWorkspaceChanges: [change] },
            })
            view.rerender(content(1))
            for (let i = 0; i < 10; i++) await act(async () => jest.advanceTimersByTime(75))
            expect(URLTrigger.processUrl).not.toHaveBeenCalled()
            expect(selectedSurface()).toBe('app:v1')
            act(() => mockAppFrames.v1.onClose())
            for (let i = 0; i < 10; i++) await act(async () => jest.advanceTimersByTime(75))
            expect(URLTrigger.processUrl).toHaveBeenCalledWith({}, change.path)
        } finally {
            visibility.mockRestore()
            jest.useRealTimers()
        }
    })
})

describe('an embedded app handed over from its window (AT-2951)', () => {
    const { getAnnaAppPaneState, iframeAppView, openInAnnaAppPane } = require('./annaAppPaneBridge')
    const url = 'https://alldone.team/story-builder?embed=true'
    const frame = () => document.querySelector(`[data-testid="embedded-frame-${url}"]`)

    it('tells the embed windows whether assistant mode is open', () => {
        expect(getAnnaAppPaneState()).toBe('none')
        setAnnaMode(false)
        render(content(1))
        expect(getAnnaAppPaneState()).toBe('available')
        act(() => setAnnaMode(true))
        expect(getAnnaAppPaneState()).toBe('active')
        act(() => testRoot.unmount())
        testRoot = null
        expect(getAnnaAppPaneState()).toBe('none')
    })

    it('switches to assistant mode with the app in front, without opening Both', () => {
        setAnnaMode(false)
        render(content(1))
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()

        let opened
        act(() => {
            opened = openInAnnaAppPane(iframeAppView(url, 'Story Builder'))
        })

        expect(opened).toBe(true)
        expect(document.querySelector('.anna-zoom-active.anna-screen-only')).toBeTruthy()
        expect(window.location.search).toContain('assistant=chat')
        expect(selectedSurface()).toBe(`app:iframe:${url}`)
        expect(frame()).toBeTruthy()
        expect(frame().closest('.anna-surface-hidden')).toBeNull()
        expect(mockEmbeddedFrames[url]).toEqual(expect.objectContaining({ url, title: 'Story Builder' }))
        expect(screenOptionLabel(`app:iframe:${url}`)).toBe('Story Builder')
        // The workspace keeps its state: switching never remounts the Alldone route.
        expect(mockUnmounts).toBe(0)
    })

    it('tells the assistant which app the pane shows, and what the app reported (AT-2955)', async () => {
        const { setAppModelContext, clearAppModelContext } = require('../../utils/annaAppModelContext')
        setAppModelContext(`iframe:${url}`, { text: 'Story: MCP, Juno & AI, scene 3 of 25' })
        try {
            render(content(1))
            mockUpdate.mockClear()
            await act(async () => {
                openInAnnaAppPane(iframeAppView(url, 'Story Builder'))
            })
            // The frame is wired to report into this view's slot.
            expect(mockEmbeddedFrames[url].contextId).toBe(`iframe:${url}`)
            // The chat's "Looking at" names the app, never the hidden Alldone page behind it.
            expect(mockConversationProps.pageContext).toMatchObject({ surface: 'app', title: 'Story Builder' })
            expect(mockUpdate).toHaveBeenCalledWith({
                annaPageContext: {
                    path: '/',
                    title: 'Story Builder',
                    surface: 'app',
                    app: {
                        kind: 'iframe',
                        name: 'Story Builder',
                        origin: 'https://alldone.team',
                        state: expect.objectContaining({ text: 'Story: MCP, Juno & AI, scene 3 of 25' }),
                    },
                },
            })
        } finally {
            clearAppModelContext(`iframe:${url}`)
        }
    })

    it('shows an app opened from chat-only mode in its one card', () => {
        render(content(1))
        act(() => setAnnaLayout('chat'))
        act(() => openInAnnaAppPane(iframeAppView(url, 'Story Builder')))
        expect(document.querySelector('.anna-screen-only')).toBeTruthy()
        expect(window.location.search).toContain('assistant=chat')
        expect(selectedSurface()).toBe(`app:iframe:${url}`)
    })

    it('reselects the pane when the same app is opened again', () => {
        render(content(1))
        act(() => openInAnnaAppPane(iframeAppView(url, 'Story Builder')))
        chooseSurface('alldone')
        act(() => openInAnnaAppPane(iframeAppView(url, 'Story Builder')))
        expect(selectedSurface()).toBe(`app:iframe:${url}`)
        expect(document.querySelectorAll(`[data-testid="embedded-frame-${url}"]`)).toHaveLength(1)
    })

    it('shows the Alldone workspace when the app opens an Alldone object', () => {
        render(content(1))
        act(() => openInAnnaAppPane(iframeAppView(url, 'Roadmap')))
        act(() => mockEmbeddedFrames[url].onNavigateAway())
        expect(selectedSurface()).toBe('alldone')
        expect(frame()).toBeTruthy()
    })
})

describe('opening the pane’s embedded app in a new tab (AT-2954)', () => {
    const { iframeAppView, openInAnnaAppPane } = require('./annaAppPaneBridge')
    const url = 'https://alldone.team/story-builder'
    const judy = { viewId: 'v1', appName: 'Judy Job', serverId: 'team', resourceUri: 'ui://judy/app.html' }
    const frame = () => document.querySelector(`[data-testid="embedded-frame-${url}"]`)
    const button = () => document.querySelector('[data-testid="anna-app-open-in-new-tab"]')
    let open

    beforeEach(() => {
        open = jest.spyOn(window, 'open').mockReturnValue({})
    })
    afterEach(() => open.mockRestore())

    it('sits on the right stage bar after the screen picker while an embedded app is on screen', () => {
        render(content(1))
        expect(button()).toBeNull()
        act(() => openInAnnaAppPane(iframeAppView(url, 'Story Builder')))

        expect(button()).toBeTruthy()
        expect(button().getAttribute('aria-label')).toBe('Open app in new tab')
        expect(button().getAttribute('title')).toBe('Open app in new tab')
        expect(button().closest('.anna-stage-bar-actions')).toBeTruthy()
        expect(button().closest('.anna-stage-bar')).toBeTruthy()
        expect(button().parentElement.lastElementChild).toBe(button())
        expect(button().compareDocumentPosition(screenPicker()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()

        chooseSurface('alldone')
        expect(button()).toBeNull()
    })

    it('is not offered for an MCP app view, which has no address', () => {
        render(content(1))
        act(() => openInAnnaAppPane(judy))
        expect(button()).toBeNull()
    })

    it('opens the page the app reported, closes the pane’s copy and shows Alldone', () => {
        render(content(1))
        act(() => openInAnnaAppPane(iframeAppView(url, 'Story Builder')))
        act(() => mockEmbeddedFrames[url].onLocationChange(`${url}/story-7?step=2`))

        fireEvent.click(button())

        expect(open).toHaveBeenCalledWith(`${url}/story-7?step=2`, '_blank')
        expect(selectedSurface()).toBe('alldone')
        expect(frame()).toBeNull()
        expect(screenOptionValues()).not.toContain(`app:iframe:${url}`)
    })

    it('opens the start URL when the app reported nothing, including after reopening it', () => {
        render(content(1))
        act(() => openInAnnaAppPane(iframeAppView(url, 'Story Builder')))
        act(() => mockEmbeddedFrames[url].onLocationChange(`${url}/old`))
        fireEvent.click(button())
        act(() => openInAnnaAppPane(iframeAppView(url, 'Story Builder')))
        fireEvent.click(button())
        expect(open).toHaveBeenLastCalledWith(url, '_blank')
    })

    it('keeps the app in the pane and explains a blocked pop-up', () => {
        open.mockReturnValue(null)
        render(content(1))
        act(() => openInAnnaAppPane(iframeAppView(url, 'Story Builder')))

        fireEvent.click(button())

        expect(selectedSurface()).toBe(`app:iframe:${url}`)
        expect(frame()).toBeTruthy()
        expect(document.querySelector('[role="alert"]').textContent).toContain('embedded_app_popup_blocked')
    })
})

describe('leaving assistant mode returns the app in the pane to its embed window (AT-2951)', () => {
    const { iframeAppView, openInAnnaAppPane, registerEmbedWindow } = require('./annaAppPaneBridge')
    const url = 'https://alldone.team/story-builder?embed=true'
    const storyBuilder = iframeAppView(url, 'Story Builder')
    const judy = { viewId: 'v1', appName: 'Judy Job', serverId: 'team', resourceUri: 'ui://judy/app.html' }
    const iframeFrame = () => document.querySelector(`[data-testid="embedded-frame-${url}"]`)
    let iframeWindow
    let mcpWindow
    let unregister

    beforeEach(() => {
        iframeWindow = jest.fn()
        mcpWindow = jest.fn()
        const offIframe = registerEmbedWindow('iframe', iframeWindow)
        const offMcp = registerEmbedWindow('mcp', mcpWindow)
        unregister = () => {
            offIframe()
            offMcp()
        }
    })
    afterEach(() => unregister())

    it('opens a tool page in its window again when the chat is closed', () => {
        render(content(1))
        act(() => openInAnnaAppPane(storyBuilder))
        expect(iframeFrame()).toBeTruthy()

        fireEvent.click(document.querySelector('[data-testid="top-bar-assistant-mode"]'))

        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(iframeWindow).toHaveBeenCalledTimes(1)
        expect(iframeWindow).toHaveBeenCalledWith(storyBuilder)
        expect(mcpWindow).not.toHaveBeenCalled()
        // The pane's copy is closed: the app never runs twice.
        expect(iframeFrame()).toBeNull()
        expect(mockUnmounts).toBe(0)
    })

    it('opens an MCP app in its window again when assistant mode is switched off elsewhere', () => {
        render(content(1))
        act(() => openInAnnaAppPane(judy))
        act(() => setAnnaMode(false))

        expect(mcpWindow).toHaveBeenCalledTimes(1)
        expect(mcpWindow).toHaveBeenCalledWith(judy)
        expect(iframeWindow).not.toHaveBeenCalled()
        expect(document.querySelector('[data-testid="app-frame-v1"]')).toBeNull()
    })

    it('hands back only once and not again when assistant mode is reopened and left', () => {
        render(content(1))
        act(() => openInAnnaAppPane(storyBuilder))
        act(() => setAnnaMode(false))
        act(() => setAnnaMode(true))
        act(() => setAnnaMode(false))
        expect(iframeWindow).toHaveBeenCalledTimes(1)
    })

    it('hands back the app on screen, not one hidden behind the picker', () => {
        render(content(1))
        act(() => openInAnnaAppPane(judy))
        act(() => openInAnnaAppPane(storyBuilder))
        fireEvent.click(document.querySelector('[data-testid="top-bar-assistant-mode"]'))
        expect(iframeWindow).toHaveBeenCalledWith(storyBuilder)
        expect(mcpWindow).not.toHaveBeenCalled()
        // The other app stays in the pane as before.
        expect(document.querySelector('[data-testid="app-frame-v1"]')).toBeTruthy()
    })

    it('returns nothing when Alldone is selected', () => {
        render(content(1))
        act(() => openInAnnaAppPane(storyBuilder))
        chooseSurface('alldone')
        fireEvent.click(document.querySelector('[data-testid="top-bar-assistant-mode"]'))
        expect(iframeWindow).not.toHaveBeenCalled()
        expect(iframeFrame()).toBeTruthy()
    })

    it('also returns the app selected in the hidden pane when leaving from chat-only mode', () => {
        render(content(1))
        act(() => openInAnnaAppPane(storyBuilder))
        act(() => setAnnaLayout('chat'))
        expect(document.querySelector('.anna-chat-only')).toBeTruthy()
        // Desktop chat-only has no X any more; browser Back or the sidebar toggle still leave from here.
        act(() => setAnnaMode(false))
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(iframeWindow).toHaveBeenCalledTimes(1)
        expect(iframeWindow).toHaveBeenCalledWith(storyBuilder)
        expect(iframeFrame()).toBeNull()
    })

    it('returns nothing from chat-only mode when Alldone was the pane selection', () => {
        render(content(1))
        act(() => openInAnnaAppPane(storyBuilder))
        chooseSurface('alldone')
        act(() => setAnnaLayout('chat'))
        act(() => setAnnaMode(false))
        expect(iframeWindow).not.toHaveBeenCalled()
    })

    it('returns nothing when Tasks today leaves chat-only mode for the task list', () => {
        render(content(1))
        act(() => openInAnnaAppPane(storyBuilder))
        act(() => setAnnaLayout('chat'))
        fireEvent.click(tasksToday())
        expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
        expect(iframeWindow).not.toHaveBeenCalled()
    })

    describe('on a phone', () => {
        const originalMatchMedia = window.matchMedia
        beforeEach(() => {
            window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
        })
        afterEach(() => {
            if (originalMatchMedia) window.matchMedia = originalMatchMedia
            else delete window.matchMedia
        })

        it('opens the app in its window again when a link leaves the chat beside it', () => {
            render(content(1))
            act(() => openInAnnaAppPane(storyBuilder))
            act(() => setAnnaMode(false))
            expect(iframeWindow).toHaveBeenCalledWith(storyBuilder)
        })

        it('returns nothing when Alldone in the picker leaves the chat in front for the task list', () => {
            render(content(1))
            act(() => openInAnnaAppPane(storyBuilder))
            showChat()
            chooseSurface('alldone')
            expect(document.querySelector('.anna-fullscreen')).toBeTruthy()
            expect(iframeWindow).not.toHaveBeenCalled()
        })
    })

    it('keeps the app in the pane when no embed window is mounted', () => {
        unregister()
        unregister = () => {}
        render(content(1))
        act(() => openInAnnaAppPane(storyBuilder))
        act(() => setAnnaMode(false))
        expect(iframeFrame()).toBeTruthy()
    })
})

describe('first entry into assistant mode (AT-3119)', () => {
    const skeleton = () => document.querySelector('[data-testid="anna-conversation-skeleton"]')
    const composerSkeleton = () => document.querySelector('.anna-composer-skeleton')
    const focusables = element =>
        element.querySelectorAll('button, input, textarea, select, a[href], [tabindex], [contenteditable]')

    it('mounts the chat in the same render that enters assistant mode from outside, so no frame is an empty card', () => {
        setAnnaMode(false)
        mockRenderLog = []
        useAnnaConversation.mockImplementation((uid, options) => {
            mockRenderLog.push(options.enabled ? 'active' : 'inactive')
            return state
        })
        render(content(1))
        expect(mockRenderLog).not.toContain('conversation')
        mockRenderLog.length = 0
        // Not through one of the shell's own controls (those flush `visited` themselves): assistant mode
        // switched on from outside, as a restored layout, a link or another tab does.
        act(() => setAnnaMode(true))
        const firstActive = mockRenderLog.indexOf('active')
        expect(firstActive).toBeGreaterThanOrEqual(0)
        expect(mockRenderLog[firstActive + 1]).toBe('conversation')
    })

    it('shows the chat skeleton with an inert composer while a cold chat loads, then the chat', () => {
        useAnnaConversation.mockReturnValue({ ...state, conversation: null, loading: true })
        const view = render(content(1))
        expect(skeleton()).not.toBeNull()
        expect(skeleton().querySelector('[role="status"]').textContent).toBe('Loading conversation…')
        expect(screen.getByLabelText('Persistent conversation')).toBeNull()
        // Nothing in the placeholder can take focus or a draft that the real composer would drop.
        expect(focusables(skeleton())).toHaveLength(0)
        expect(focusables(composerSkeleton())).toHaveLength(0)
        expect(composerSkeleton().getAttribute('aria-hidden')).toBe('true')
        expect(composerSkeleton().querySelector('.anna-composer-skeleton-text').textContent).toBe(
            'Loading conversation…'
        )
        useAnnaConversation.mockReturnValue(state)
        view.rerender(content(1))
        expect(skeleton()).toBeNull()
        expect(screen.getByLabelText('Persistent conversation')).toBeTruthy()
    })

    it('opens a saved chat at once, without the skeleton', () => {
        render(content(1))
        expect(skeleton()).toBeNull()
        expect(screen.getByLabelText('Persistent conversation')).toBeTruthy()
    })

    it('keeps the saved chat on screen while it refreshes in the background', () => {
        useAnnaConversation.mockReturnValue({ ...state, loading: true })
        render(content(1))
        expect(skeleton()).toBeNull()
        expect(screen.getByLabelText('Persistent conversation')).toBeTruthy()
    })

    it('explains an offline first entry instead of loading forever', () => {
        useAnnaConversation.mockReturnValue({ ...state, conversation: null, loading: false, offline: true })
        render(content(1))
        expect(skeleton()).toBeNull()
        expect(document.querySelector('.anna-conversation [role="status"]').textContent).toBe(
            'This conversation is not available offline yet.'
        )
    })

    it('replaces the skeleton with the error and retry when the first load fails', () => {
        useAnnaConversation.mockReturnValue({ ...state, conversation: null, loading: false, error: 'Load failed' })
        render(content(1))
        expect(skeleton()).toBeNull()
        expect(document.querySelector('.anna-conversation [role="alert"]').textContent).toContain('Load failed')
    })
})

// AT-3121, the "Anna on top" sidebar (stored as 'sectionsTop'): the Anna button at its top opens the
// chat as it was last shown, a project picked while Anna is alone leaves the chat for Alldone, and with
// the chat open on a wide desktop window the shell draws the one sidebar left of the chat, so it stays
// with the chat alone too.
describe('the "Anna on top" sidebar (AT-3121)', () => {
    const { AnnaShellSidebarContext, AnnaSidebarModeContext } = require('./AnnaShellSidebarContext')
    const SidebarProbe = () => {
        const shellDraws = React.useContext(AnnaShellSidebarContext)
        const anna = React.useContext(AnnaSidebarModeContext)
        return (
            <div
                aria-label="Sidebar probe"
                data-shell-draws={String(shellDraws)}
                data-chat-shown={String(anna?.chatShown)}
            >
                <button type="button" aria-label="Anna button" onClick={() => anna.onOpenChat()} />
                <button type="button" aria-label="Leave chat" onClick={() => anna.onLeaveChat()} />
            </div>
        )
    }
    const shellWithSidebar = () => (
        <AnnaShell routeId={1} sidebar={<div data-testid="shell-sidebar-content" />}>
            <SidebarProbe />
            <input aria-label="Real workspace editor" defaultValue="Unsaved note" />
        </AnnaShell>
    )
    const probe = () => screen.getByLabelText('Sidebar probe')
    const shell = () => document.querySelector('.anna-shell').classList

    beforeEach(() => {
        mockUser.sidebarNavigationMode = 'sectionsTop'
    })
    afterEach(() => {
        mockUser.sidebarNavigationMode = 'sharedLinkSimple'
    })

    it('hides the navigation sidebar in both split mode and assistant-only mode', () => {
        setAnnaLayout('split')
        const view = render(shellWithSidebar())

        expect(shell().contains('anna-shell-owns-sidebar')).toBe(false)
        expect(shell().contains('anna-workspace-no-sidebar')).toBe(true)
        expect(document.querySelector('[data-testid="anna-shell-sidebar"]')).toBeNull()
        // Alldone inside the workspace keeps its own sidebar suppressed so no second sidebar shows.
        expect(probe().dataset.shellDraws).toBe('true')
        // The top bar carries the Home button alone.
        expect(document.querySelectorAll('.anna-strip-home button')).toHaveLength(1)
        expect(document.querySelector('[data-anna-layout]')).toBeNull()

        // Assistant-only mode also hides the navigation sidebar.
        act(() => setAnnaLayout('chat'))
        view.rerender(shellWithSidebar())
        expect(shell().contains('anna-shell-owns-sidebar')).toBe(false)
        expect(shell().contains('anna-workspace-no-sidebar')).toBe(true)
        expect(document.querySelector('[data-testid="anna-shell-sidebar"]')).toBeNull()
        // Hidden Alldone keeps its own sidebar suppressed so switching chat <-> split never remounts it.
        expect(probe().dataset.shellDraws).toBe('true')
        expect(homeButton()).toBeTruthy()
    })

    it('leaves the sidebar to the screens in plain Alldone', () => {
        setAnnaMode(false)
        render(shellWithSidebar())

        expect(document.querySelector('[data-testid="anna-shell-sidebar"]')).toBeNull()
        expect(shell().contains('anna-shell-owns-sidebar')).toBe(false)
        expect(probe().dataset.shellDraws).toBe('false')
        expect(homeButton()).toBeTruthy()
    })

    it('opens Anna alone from the Anna button, also after Both, and leaves her for Alldone, keeping the workspace', () => {
        setAnnaMode(false)
        render(shellWithSidebar())
        const workspace = screen.getByLabelText('Real workspace editor')
        workspace.value = 'Keep my note'
        expect(probe().dataset.chatShown).toBe('false')

        fireEvent.click(screen.getByLabelText('Anna button'))
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(probe().dataset.chatShown).toBe('true')
        // Both in her dropdown brings Alldone beside her.
        pickScreen('split')
        expect(shell().contains('anna-chat-only')).toBe(false)

        // A project picked in the sidebar while Anna is alone leaves the chat (the sidebar decides when).
        fireEvent.click(screen.getByLabelText('Leave chat'))
        expect(shell().contains('anna-fullscreen')).toBe(true)
        // And Anna comes back alone: Both opens only from the dropdown or the chat.
        fireEvent.click(screen.getByLabelText('Anna button'))
        expect(shell().contains('anna-zoom-active')).toBe(true)
        expect(shell().contains('anna-chat-only')).toBe(true)

        expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
        expect(workspace.value).toBe('Keep my note')
        expect(mockUnmounts).toBe(0)
    })

    it('goes back to the open chat from the Anna button: the composer, the latest messages', () => {
        setAnnaLayout('split')
        render(shellWithSidebar())
        mockScrollToLatest.mockClear()
        screen.getByLabelText('Real workspace editor').focus()

        fireEvent.click(screen.getByLabelText('Anna button'))
        expect(shell().contains('anna-zoom-active')).toBe(true)
        expect(shell().contains('anna-chat-only')).toBe(false)
        expect(document.activeElement).toBe(screen.getByLabelText('Persistent conversation'))
        expect(mockScrollToLatest).toHaveBeenCalledTimes(1)
    })

    it('places the screen picker beside the right screen close X in Both, gives the chat full height without a header (a floating X only), and opens Both from Anna alone', () => {
        setAnnaLayout('split')
        render(shellWithSidebar())
        const chatClose = () => document.querySelector('[data-testid="anna-chat-close"]')
        // In a bar of its own above the screen, with the screen picker directly to the left of the X.
        const stageBar = () => document.querySelector('.anna-stage > .anna-stage-bar')
        const screenClose = () => stageBar()?.querySelector('[data-testid="anna-screen-close"]') ?? null
        expect(document.querySelector('.anna-conversation > .anna-header')).toBeNull()
        // AT-3308: the chat card's X floats over the conversation, not in a header row.
        expect(chatClose().parentElement.classList.contains('anna-conversation')).toBe(true)
        expect(chatClose().classList.contains('anna-chat-float-close')).toBe(true)
        expect(chatClose().getAttribute('aria-label')).toBe('Close chat')
        expect(screenClose().getAttribute('aria-label')).toBe('Close Alldone')
        expect(screenPicker().closest('.anna-stage-bar-center')).toBeTruthy()
        expect(screenPicker().closest('.anna-stage-bar')).toBe(stageBar())
        expect(screenClose().compareDocumentPosition(screenPicker()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()

        // The screen's X leaves Anna alone: a mode with a header holding Focus task and the screen picker.
        fireEvent.click(screenClose())
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(chatClose()).toBeNull()
        expect(screenClose()).toBeNull()
        // AT-3366: Both is in that picker, not a button beside it.
        const right = document.querySelector('.anna-header-right')
        expect([...right.querySelectorAll('button')]).toEqual([screenPicker()])

        pickScreen('split')
        expect(shell().contains('anna-zoom-active')).toBe(true)
        expect(shell().contains('anna-chat-only')).toBe(false)
        expect(document.querySelector('.anna-conversation > .anna-header')).toBeNull()
        expect(screenPicker().closest('.anna-stage-bar-center')).toBeTruthy()
        expect(screenPicker().closest('.anna-stage-bar')).toBe(stageBar())
    })

    // AT-3366: one dropdown for the assistant's view (Chat, Both) and what its screen shows.
    describe('Chat and Both in the dropdown (AT-3366)', () => {
        // The menu's lists, each as its values with the checked ones.
        const lists = () => {
            fireEvent.click(screenPicker())
            const result = [...document.querySelectorAll('.anna-screen-menu [role="listbox"]')].map(list => ({
                name: list.getAttribute('aria-label'),
                values: [...list.querySelectorAll('[data-surface]')].map(option => option.dataset.surface),
                checked: [...list.querySelectorAll('[aria-selected="true"] [data-surface]')].map(
                    option => option.dataset.surface
                ),
            }))
            fireEvent.click(screenPicker())
            return result
        }
        const views = checked => ({ name: 'Assistant view', values: ['chat', 'split'], checked })
        const screens = checked => ({ name: 'Show on screen', values: ['alldone', 'browser', 'vms'], checked })

        it('offers both views in both views, marks the active one, and names the button as before', () => {
            setAnnaLayout('chat')
            render(shellWithSidebar())
            expect(lists()).toEqual([views(['chat']), screens([])])
            expect(selectedSurfaceLabel()).toBe('Chat')
            expect(screenOptionLabel('split')).toBe('Both')

            pickScreen('split')
            expect(shownView()).toBe('split')
            expect(window.location.search).toContain('assistant=1')
            expect(lists()).toEqual([views(['split']), screens(['alldone'])])
            expect(selectedSurfaceLabel()).toBe('Alldone')
        })

        it('goes from Both to the chat, focused, and back to the same screen, unmounting nothing', () => {
            setAnnaLayout('split')
            render(shellWithSidebar())
            const workspace = screen.getByLabelText('Real workspace editor')
            workspace.value = 'Keep my note'
            pickScreen('browser')
            expect(shownView()).toBe('split')
            expect(lists()).toEqual([views(['split']), screens(['browser'])])

            pickScreen('chat')
            expect(shownView()).toBe('chat')
            expect(shell().contains('anna-chat-only')).toBe(true)
            expect(window.location.search).toContain('assistant=chat')
            expect(document.activeElement).toBe(screen.getByLabelText('Persistent conversation'))

            pickScreen('split')
            expect(shownView()).toBe('split')
            expect(selectedSurface()).toBe('browser')
            expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
            expect(workspace.value).toBe('Keep my note')
            expect(mockUnmounts).toBe(0)
        })

        it('keeps Both open when it is picked again', () => {
            setAnnaLayout('split')
            render(shellWithSidebar())
            pickScreen('browser')
            pickScreen('split')
            expect(shownView()).toBe('split')
            expect(selectedSurface()).toBe('browser')
        })

        it('marks the screen, not a view, while a screen covers the chat, and opens it beside the chat', () => {
            setAnnaLayout('chat')
            render(shellWithSidebar())
            pickScreen('browser')
            expect(shownView()).toBe('chat')
            expect(lists()).toEqual([views([]), screens(['browser'])])
            pickScreen('split')
            expect(shownView()).toBe('split')
            expect(selectedSurface()).toBe('browser')
        })

        it('offers no Both in a window too narrow for it', () => {
            window.innerWidth = NARROW_FOR_BOTH
            setAnnaLayout('chat')
            render(shellWithSidebar())
            expect(lists()).toEqual([
                { name: 'Show on screen', values: ['chat', 'alldone', 'browser', 'vms'], checked: ['chat'] },
            ])
        })
    })

    it("leaves Both for Alldone alone from the chat card's floating X in one click, keeping the screen beside it as it was (AT-3308)", () => {
        setAnnaLayout('split')
        render(shellWithSidebar())
        const workspace = screen.getByLabelText('Real workspace editor')
        workspace.value = 'Keep my note'
        const chatClose = document.querySelector('[data-testid="anna-chat-close"]')
        // A real button, reachable with the keyboard.
        expect(chatClose.tagName).toBe('BUTTON')
        expect(chatClose.getAttribute('type')).toBe('button')
        expect(chatClose.tabIndex).toBe(0)
        // The right pane's own X is still there and still leaves Anna alone (unchanged).
        expect(document.querySelector('.anna-stage-bar [data-testid="anna-screen-close"]')).toBeTruthy()

        chatClose.focus()
        // Enter acts on keydown, before the composer's document listener cancels it (annaKeyboard.js).
        act(() => {
            chatClose.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        })
        expect(shell().contains('anna-fullscreen')).toBe(true)
        expect(document.querySelector('[data-testid="anna-chat-close"]')).toBeNull()
        expect(document.querySelector('[data-testid="anna-screen-close"]')).toBeNull()
        // Alldone stays mounted with its state: same element, same text, nothing unmounted.
        expect(screen.getByLabelText('Real workspace editor')).toBe(workspace)
        expect(workspace.value).toBe('Keep my note')
        expect(mockUnmounts).toBe(0)
        expect(shownView()).toBe('alldone')
        expect(shownView()).not.toBe('chat')
    })

    // Stands in for TopBarContainer on Alldone's root screen.
    const TopBarSlot = () => {
        const slot = React.useContext(AnnaStripSlotContext)
        React.useLayoutEffect(() => slot?.claim(), [slot?.claim])
        return slot ? <div data-testid="top-bar-slot">{slot.strip}</div> : null
    }
    const shellWithSlot = () => (
        <AnnaShell routeId={1} sidebar={<div data-testid="shell-sidebar-content" />}>
            <TopBarSlot />
        </AnnaShell>
    )
    const strip = () => document.querySelector('[data-testid="anna-top-strip"]')

    it('keeps the strip above Anna alone without the sidebar (showing the logo), where its actions leave the chat', () => {
        setAnnaLayout('chat')
        render(shellWithSlot())

        expect(document.querySelectorAll('[data-testid="anna-top-strip"]')).toHaveLength(1)
        expect(strip().parentElement.classList.contains('anna-shell')).toBe(true)
        // Without the sidebar in assistant mode, the strip carries Alldone's logo on the left.
        expect(strip().querySelector('.anna-strip-logo')).toBeTruthy()

        mockStripActionLayout = 'unset'
        fireEvent.click(document.querySelector('.anna-strip-right [data-testid="strip-updates"]'))
        expect(mockStripActionLayout).toBeNull()
        expect(shell().contains('anna-fullscreen')).toBe(true)
    })

    it('spans the strip over both sides in Both (showing the logo without the sidebar), where its actions keep the chat', () => {
        setAnnaLayout('split')
        render(shellWithSlot())

        expect(document.querySelectorAll('[data-testid="anna-top-strip"]')).toHaveLength(1)
        expect(strip().parentElement.classList.contains('anna-shell')).toBe(true)
        expect(strip().querySelector('.anna-strip-logo')).toBeTruthy()
        fireEvent.click(document.querySelector('[data-testid="strip-updates"]'))
        expect(shell().contains('anna-zoom-active')).toBe(true)
    })

    it("puts the strip back in Alldone's top bar slot in plain Alldone", () => {
        setAnnaMode(false)
        render(shellWithSlot())
        expect(strip().closest('[data-testid="top-bar-slot"]')).toBeTruthy()
    })

    it('goes from Both to the assistant alone, or to the open tasks, from Home by the saved mode', () => {
        withHomeMode('assistant')
        setAnnaLayout('split')
        const view = render(shellWithSlot())
        mockDispatch.mockClear()
        mockScrollToLatest.mockClear()
        fireEvent.click(homeButton())
        expect(shell().contains('anna-chat-only')).toBe(true)
        expect(mockScrollToLatest).toHaveBeenCalledTimes(1)
        expect(mockDispatch).not.toHaveBeenCalledWith(HOME_NAVIGATION)

        pickScreen('split')
        expect(shell().contains('anna-chat-only')).toBe(false)
        withHomeMode('app')
        view.rerender(shellWithSlot())
        fireEvent.click(homeButton())
        expect(shell().contains('anna-fullscreen')).toBe(true)
        expect(mockDispatch).toHaveBeenCalledWith(HOME_NAVIGATION)
    })

    it.each([
        [1440, '104px'],
        [1000, '56px'],
    ])('gives Anna alone the side margins plain Alldone has in a %ipx window', (width, margin) => {
        window.innerWidth = width
        setAnnaLayout('chat')
        render(shellWithSlot())
        expect(document.querySelector('.anna-shell').style.getPropertyValue('--anna-shell-content-margin')).toBe(margin)
    })

    it("keeps the layout as it was on a narrow window with Alldone's phone navigation", () => {
        mockMobileNavigation = true
        setAnnaLayout('split')
        render(shellWithSidebar())

        expect(document.querySelector('[data-testid="anna-shell-sidebar"]')).toBeNull()
        expect(probe().dataset.shellDraws).toBe('false')
        expect(document.querySelector('[data-testid="anna-chat-close"]')).toBeNull()
    })

    it.each([
        ['sectionsTop', true],
        ['sharedLinkSimple', true],
        ['simple', true],
        ['advanced', true],
        [undefined, true],
    ])('on a phone (%s) shows Home in the bars: %s', (mode, shown) => {
        if (mode) mockUser.sidebarNavigationMode = mode
        else delete mockUser.sidebarNavigationMode
        const originalMatchMedia = window.matchMedia
        window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
        try {
            setAnnaLayout('split')
            render(content(1))
            // Alldone's phone bar (the fixture) and the phone bar above the chat (TopBarMobile).
            expect(!!document.querySelector('[data-testid="phone-bar"] [data-home-button]')).toBe(shown)
            expect(!!document.querySelector('[data-testid="shell-top-bar-mobile"] [data-home-button]')).toBe(shown)
        } finally {
            window.matchMedia = originalMatchMedia
        }
    })

    // AT-3281: an account with a retired pick still stored gets the "Sections on top" shell.
    it.each(['simple', 'advanced'])('treats a stored %s mode as Sections on top', mode => {
        mockUser.sidebarNavigationMode = mode
        setAnnaLayout('split')
        render(shellWithSidebar())

        expect(shell().contains('anna-workspace-no-sidebar')).toBe(true)
        expect(probe().dataset.shellDraws).toBe('true')
        expect(homeButton()).toBeTruthy()
    })

    it('changes nothing in the simple sidebar of shared links', () => {
        mockUser.sidebarNavigationMode = 'sharedLinkSimple'
        setAnnaLayout('split')
        render(shellWithSidebar())

        expect(document.querySelector('[data-testid="anna-shell-sidebar"]')).toBeNull()
        expect(probe().dataset.shellDraws).toBe('false')
        expect(homeButton()).toBeTruthy()
        expect(screenOptionValues()).toEqual(['alldone', 'browser', 'vms'])
        expect(document.querySelector('[data-testid="anna-chat-close"]')).toBeNull()
        expect(document.querySelector('[data-testid="anna-screen-close"]')).toBeNull()
    })
})

// AT-3356: each person has a home mode, `users/{uid}.homeMode`. Only an explicit switch saves it, Home
// opens what it says, and it decides the first view of a normal app start.
describe('the saved home mode (AT-3356)', () => {
    const savedModes = () => setUserHomeMode.mock.calls.map(([userId, mode]) => `${userId}:${mode}`)
    const line = () => document.querySelector('[data-testid="top-bar-assistant-mode"]')
    const SidebarProbe = () => {
        const anna = React.useContext(require('./AnnaShellSidebarContext').AnnaSidebarModeContext)
        return (
            <>
                <button type="button" aria-label="Sidebar assistant" onClick={() => anna.onOpenChat()} />
                <button type="button" aria-label="Sidebar project" onClick={() => anna.onLeaveChat()} />
            </>
        )
    }
    const sectionsShell = () => (
        <AnnaShell routeId={1} sidebar={<div />}>
            <SidebarProbe />
            <AssistantModeButton inline />
        </AnnaShell>
    )
    const onPhone = run => {
        const originalMatchMedia = window.matchMedia
        window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
        try {
            run()
        } finally {
            if (originalMatchMedia) window.matchMedia = originalMatchMedia
            else delete window.matchMedia
        }
    }

    beforeEach(() => {
        mockUser.sidebarNavigationMode = 'sectionsTop'
    })
    afterEach(() => {
        mockUser.sidebarNavigationMode = 'sharedLinkSimple'
    })

    // The reported bug: each of these used to save the view it opened, so Home never led anywhere else.
    it.each([
        ['the sidebar button', () => screen.getByLabelText('Sidebar assistant')],
        ['the assistant line', line],
    ])('opens the chat from %s without changing the app mode, and Home leads back to the app', (_name, button) => {
        withHomeMode('app')
        setAnnaMode(false)
        render(sectionsShell())
        fireEvent.click(button())
        expect(document.querySelector('.anna-zoom-active')).toBeTruthy()
        expect(homeButton().dataset.opens).toBe('app')
        fireEvent.click(homeButton())
        expect(shownView()).toBe('alldone')
        expect(savedModes()).toEqual([])
    })

    it.each([
        ['Tasks today', 'chat', () => fireEvent.click(tasksToday())],
        ['Alldone in the picker', 'chat', () => pickScreen('alldone')],
        [
            'the X on the chat',
            'split',
            () => fireEvent.click(document.querySelector('[data-testid="anna-chat-close"]')),
        ],
        ['the assistant line', 'split', () => fireEvent.click(line())],
    ])('leaves the chat from %s without changing the assistant mode, and Home leads back', (_name, layout, leave) => {
        withHomeMode('assistant')
        setAnnaLayout(layout)
        render(sectionsShell())
        leave()
        expect(shownView()).toBe('alldone')
        expect(homeButton().dataset.opens).toBe('assistant')
        fireEvent.click(homeButton())
        expect(shownView()).toBe('chat')
        expect(savedModes()).toEqual([])
    })

    it.each([['assistant'], [undefined]])('leads back from Alldone in the phone’s picker (mode %s)', mode =>
        onPhone(() => {
            if (mode) withHomeMode(mode)
            render(content(1))
            choose(phoneHeaderSelect(), 'alldone')
            expect(shownView()).toBe('alldone')
            expect(homeButton().closest('[data-testid="phone-bar"]')).toBeTruthy()
            fireEvent.click(homeButton())
            expect(document.querySelector('.anna-zoom-active.anna-mobile-chat')).toBeTruthy()
            expect(savedModes()).toEqual([])
        })
    )

    it.each([
        ['updates in the top bar', () => fireEvent.click(document.querySelector('[data-testid="strip-updates"]'))],
        ['a project in the sidebar', () => fireEvent.click(screen.getByLabelText('Sidebar project'))],
        ['the focus task', () => fireEvent.click(document.querySelector('[data-testid="anna-focus-task"]'))],
        ['browser Back', () => act(() => setAnnaMode(false))],
    ])('keeps the assistant mode when %s only passes through the app, and Home leads back', (_name, leave) => {
        withHomeMode('assistant')
        setAnnaLayout('chat')
        render(sectionsShell())
        leave()
        expect(shownView()).toBe('alldone')
        expect(homeButton().dataset.opens).toBe('assistant')
        fireEvent.click(homeButton())
        expect(shownView()).toBe('chat')
        expect(savedModes()).toEqual([])
    })

    it('is the assistant for an account without a mode, whatever is shown', () => {
        setAnnaLayout('chat')
        const view = render(sectionsShell())
        expect(homeButton().dataset.opens).toBe('assistant')
        act(() => setAnnaMode(false))
        view.rerender(sectionsShell())
        expect(homeButton().dataset.opens).toBe('assistant')
    })

    it.each([
        ['assistant', 'alldone', '/', 'chat'],
        ['app', 'chat', '/', 'alldone'],
        // Both only ever opens by a click.
        ['assistant', 'split', '/', 'chat'],
        [undefined, 'split', '/', 'chat'],
        ['app', 'split', '/', 'alldone'],
        // A new account comes in through sign-up, on a device without a layout.
        ['assistant', null, '/onboarding', 'chat'],
        // An opened link keeps its view.
        ['assistant', 'alldone', '/projects/p1/tasks/t1/properties', 'alldone'],
        // An account without a mode starts in the assistant.
        [undefined, 'chat', '/', 'chat'],
        [undefined, 'alldone', '/', 'chat'],
    ])('starts with mode %s and device layout %s at %s in %s', (mode, saved, path, shown) => {
        if (mode) withHomeMode(mode)
        window.localStorage.clear()
        if (saved) window.localStorage.setItem('anna-mobile-layout:v1', saved)
        window.history.replaceState({}, '', path)
        restoreAnnaLayout()
        render(sectionsShell())
        expect(shownView()).toBe(shown)
        expect(savedModes()).toEqual([])
    })
})

// AT-3380: what clearing the last unread messages of the Chats list does in the shell
// (ChatsView/lastUnreadRedirect.js decides when, by the same saved mode).
describe('the home for the last-unread redirect (AT-3380)', () => {
    const { isAppShown, leaveChatForAppHome, openAssistantHome } = require('./annaHomeBridge')

    it.each([['alldone'], ['split']])('opens the assistant alone from %s and saves no mode', layout => {
        withHomeMode('assistant')
        setAnnaLayout(layout)
        render(content(1))
        expect(isAppShown()).toBe(true)
        act(() => {
            expect(openAssistantHome()).toBe(true)
        })
        expect(shownView()).toBe('chat')
        expect(isAppShown()).toBe(false)
        expect(setUserHomeMode).not.toHaveBeenCalled()
    })

    it('leaves Both for Alldone alone without opening a task list itself', () => {
        withHomeMode('app')
        setAnnaLayout('split')
        render(content(1))
        mockDispatch.mockClear()
        act(() => leaveChatForAppHome())
        expect(shownView()).toBe('alldone')
        expect(mockDispatch).not.toHaveBeenCalled()
        act(() => leaveChatForAppHome())
        expect(shownView()).toBe('alldone')
    })

    it('goes away with the shell', () => {
        setAnnaLayout('chat')
        render(content(1))
        expect(isAppShown()).toBe(false)
        act(() => testRoot.unmount())
        expect(isAppShown()).toBe(true)
        expect(openAssistantHome()).toBe(false)
    })
})

describe('global search over the assistant (AT-3368)', () => {
    const { openSearchResultInAnna, getSearchResultReloadUrl } = require('./annaSearchResultBridge')
    const RESULT = '/projects/p1/wiki/pricing'
    const stripSearch = () => document.querySelector('.anna-strip-right [data-testid="strip-search"]')
    const composer = () => screen.getByLabelText('Persistent conversation')
    const pressDown = element => act(() => element.dispatchEvent(new Event('pointerdown', { bubbles: true })))
    const showSearch = (view, open) => {
        mockWorkspaceState = { ...mockWorkspaceState, showGlobalSearchPopup: open }
        view.rerender(content(1))
    }
    const settle = () => act(async () => new Promise(resolve => setTimeout(resolve, 20)))
    const withPhone = async run => {
        const originalMatchMedia = window.matchMedia
        window.matchMedia = () => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() })
        try {
            await run()
        } finally {
            if (originalMatchMedia) window.matchMedia = originalMatchMedia
            else delete window.matchMedia
        }
    }

    beforeEach(() => {
        URLTrigger.processUrl.mockClear()
        URLTrigger.directProcessUrl.mockClear()
    })

    it.each([
        ['chat', 'chat'],
        ['split', '1'],
    ])('keeps the view (%s), the address and the strip when search is pressed', async (layout, param) => {
        setAnnaLayout(layout)
        render(content(1))
        const strip = document.querySelector('[data-testid="anna-top-strip"]')
        const before = window.location.href
        mockStripActionLayout = 'unset'
        fireEvent.click(stripSearch())
        // Never through the app, not even while the click is handled.
        expect(mockStripActionLayout).toBe(param)
        await settle()
        expect(shownView()).toBe(layout)
        expect(window.location.href).toBe(before)
        expect(document.querySelector('[data-testid="anna-top-strip"]')).toBe(strip)
        expect(mockUnmounts).toBe(0)
    })

    it('keeps the chat on a phone when search is pressed', () =>
        withPhone(async () => {
            setAnnaLayout('chat')
            render(content(1))
            mockPhoneBarPresses = 0
            fireEvent.click(screen.getByLabelText('Phone bar search'))
            expect(mockPhoneBarPresses).toBe(1)
            await settle()
            expect(document.querySelector('.anna-zoom-active.anna-mobile-chat')).toBeTruthy()
            expect(window.location.search).toContain('assistant=chat')
        }))

    it('gives the composer its focus back when search closes, and only if it had it', () => {
        setAnnaLayout('chat')
        const view = render(content(1))
        act(() => composer().focus())
        pressDown(stripSearch())
        act(() => composer().blur())
        showSearch(view, true)
        expect(document.activeElement).not.toBe(composer())
        showSearch(view, false)
        expect(document.activeElement).toBe(composer())

        act(() => composer().blur())
        pressDown(stripSearch())
        showSearch(view, true)
        showSearch(view, false)
        expect(document.activeElement).not.toBe(composer())
    })

    it.each(['chat', 'split'])('opens a result beside the chat (from %s) and leaves the focus to it', async layout => {
        setAnnaLayout(layout)
        const view = render(content(1))
        act(() => composer().focus())
        pressDown(stripSearch())
        act(() => composer().blur())
        showSearch(view, true)
        // Also a route that links in the chat may not open: search built the path itself.
        expect(openSearchResultInAnna(RESULT)).toBe(true)
        showSearch(view, false)
        await settle()
        expect(URLTrigger.directProcessUrl).toHaveBeenCalledTimes(1)
        expect(URLTrigger.directProcessUrl.mock.calls[0][1]).toBe(RESULT)
        expect(shownView()).toBe('split')
        expect(window.location.search).toContain('assistant=1')
        expect(document.activeElement).not.toBe(composer())
    })

    it('brings a result to the front on a phone', () =>
        withPhone(async () => {
            setAnnaLayout('chat')
            render(content(1))
            expect(openSearchResultInAnna(RESULT)).toBe(true)
            await settle()
            expect(document.querySelector('.anna-mobile-workspace')).toBeTruthy()
        }))

    it('leaves results to the app in plain Alldone', () => {
        setAnnaMode(false)
        render(content(1))
        expect(openSearchResultInAnna(RESULT)).toBe(false)
        expect(getSearchResultReloadUrl(RESULT)).toBe(RESULT)
    })

    it('comes back in Both after the page load an archived result needs', () => {
        setAnnaLayout('chat')
        render(content(1))
        expect(new URL(getSearchResultReloadUrl(RESULT)).pathname).toBe(RESULT)
        expect(new URL(getSearchResultReloadUrl(RESULT)).searchParams.get('assistant')).toBe('1')
        // Asking for the address changes nothing yet.
        expect(shownView()).toBe('chat')
    })

    it('does not let a stored presentation skip the check of its path', async () => {
        setAnnaLayout('split')
        useAnnaConversation.mockReturnValue({
            ...state,
            conversation: {
                ...conversation,
                annaPresentation: { id: 'x1', path: RESULT, view: 'link', appPath: true, createdAt: Date.now() },
            },
        })
        render(content(1))
        await settle()
        expect(URLTrigger.directProcessUrl).not.toHaveBeenCalled()
        expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    })
})
