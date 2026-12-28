import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { shallowEqual, useDispatch, useSelector } from 'react-redux'
import Icon from '../Icon'
import { colors, SIDEBAR_MENU_COLLAPSED_WIDTH, SIDEBAR_MENU_WIDTH } from '../styles/global'
import { isSectionsTopSidebarNavigation } from '../../utils/SidebarNavigationModes'
import { opensOnScreenKeyboard } from '../../utils/virtualKeyboard'
import { AnnaShellSidebarContext, AnnaShellSidebarRoomContext, AnnaSidebarModeContext } from './AnnaShellSidebarContext'
import useAnnaConversation from './useAnnaConversation'
import AnnaConversationSkeleton from './AnnaConversationSkeleton'
import useAnnaProjectSelection from './useAnnaProjectSelection'
import { ANNA_AUTOMATIC_PROJECT, getAnnaProjectChoices, isAnnaProjectSelectable } from './annaProjectSelection'
import { syncAnnaWorkspaceProject } from './annaWorkspaceProjectSync'
import AnnaProjectSwitcher, { canSwitchAnnaProject } from './AnnaProjectSwitcher'
import useProjectData from '../../hooks/useProjectData'
import { PROJECT_DATA_ASSISTANTS } from '../../utils/InitialLoad/projectDataLoader'
import AnnaConversation from './AnnaConversation'
import AnnaWorkspaceHighlight from './AnnaWorkspaceHighlight'
import AnnaWorkspaceReveal from './AnnaWorkspaceReveal'
import { findWorkspaceObject } from './annaWorkspaceRevealTargets'
import AnnaBrowserWorkspace from './AnnaBrowserWorkspace'
import useAnnaBrowserCompletion, { browserActivityKey } from './useAnnaBrowserCompletion'
import AnnaVmWorkspace from './AnnaVmWorkspace'
import useAnnaVmJobs, { isActiveVmJob } from './useAnnaVmJobs'
import AnnaTopStrip from './AnnaTopStrip'
import AnnaTopStripContext, {
    ANNA_PHONE_QUERY,
    AnnaAppShownContext,
    AnnaStripSlotContext,
    isAnnaPhoneWindow,
    AnnaPhoneBarContext,
    AnnaPhoneLayoutContext,
} from './AnnaTopStripContext'
import AnnaScreenPicker from './AnnaScreenPicker'
import AnnaFocusTask from './AnnaFocusTask'
import { scrollToTaskWhenShown } from './annaFocusTaskScroll'
import TopBarMobile from '../TopBar/TopBarMobile/TopBarMobile'
import { getDesktopTopBarMargins } from '../TopBar/topBarLayout'
import { getResponsiveLayoutState } from '../../utils/responsiveLayout'
import AnnaHomeContext from './AnnaHomeContext'
import AnnaBrowserTakeoverContext from './AnnaBrowserTakeoverContext'
import AnnaChatNavigationContext, {
    AnnaSidebarCloseContext,
    AnnaSidebarProjectContext,
} from './AnnaChatNavigationContext'
import AnnaWorkspaceNavigationContext from './AnnaWorkspaceNavigationContext'
import BrowserTakeoverPanel from '../ChatsView/ChatDV/EditorView/BrowserTakeoverPanel'
import { isAnnaNavigationPath, resolveAnnaLink } from './annaNavigation'
import { getAppLinkOrigin } from '../../utils/LinkingHelper'
import { getAnnaTargetErrorMessage, resolveAnnaActivityPath } from './annaActivityNavigation'
import { markAnnaArtifactUpdatesRead } from './annaActivityReadState'
import { getAnnaArtifactPopupTarget, getAnnaChatPopupTarget } from './annaReplyTarget'
import TaskChatPopup from '../UIComponents/FloatModals/RichCommentModal/TaskChatPopup'
import ArtifactPopup from '../ArtifactsView/ArtifactPopup'
import { ChatUiOpenerContext } from '../ChatsView/ChatDV/EditorView/ChatUi/ChatUiOpenLink'
import getAllProjectsOpenTasksAmount from '../../utils/Tasks/getAllProjectsOpenTasksAmount'
import { isAnnaWorkspacePath } from '../../functions/Assistant/annaWorkspaceContract'
import { getAssistantFromState } from '../AdminPanel/Assistants/assistantStateLookup'
import { useVoiceCall } from '../UIComponents/AssistantVoiceCallProvider'
import { getDb } from '../../utils/backends/firestore'
import { setAnnaWorkspaceContext } from '../../utils/annaWorkspaceContext'
import { getAppModelContext } from '../../utils/annaAppModelContext'
import { buildAnnaPaneContext } from './annaPaneContext'
import { applyLaunchLayout, setAnnaMode, setAnnaLayout, useAnnaLayout, withAnnaLayout } from '../../utils/annaMode'
import { whenSheetHistoryUnwound } from '../../utils/sheetHistoryLayers'
import { isGlobalSearchButtonEvent } from '../GlobalSearchAlgolia/globalSearchButton'
import { registerAnnaSearchResults } from './annaSearchResultBridge'
import { registerAnnaHome } from './annaHomeBridge'
import useAnnaSearchFocusReturn from './useAnnaSearchFocusReturn'
import { getHomeMode, HOME_MODE_ASSISTANT } from '../../utils/homeMode'
import { dismissAllPopups } from '../../utils/HelperFunctions'
import useAnnaChatWidth, { MIN_CHAT_WIDTH } from './useAnnaChatWidth'
import NavigationService from '../../utils/NavigationService'
import navigateToHome from '../../utils/navigateToHome'
import store from '../../redux/store'
import URLTrigger from '../../URLSystem/URLTrigger'
import { translate, useTranslator } from '../../i18n/TranslationService'
import { sanitizeCallPageContext } from '../../functions/WhatsApp/assistantCallPageContext'
import { useWorkspaceViewportOwner } from '../../hooks/useWorkspaceViewport'
import { subscribePageVisible } from '../../utils/appResume'
import './anna.css'
import { ANNA_THEME_VARIABLES } from './annaThemeVariables'
import AnnaAppPaneContext from './AnnaAppPaneContext'
import { McpAppFrame, mcpAppKey } from '../ChatsView/ChatDV/EditorView/McpAppViews'
import { showMcpAppInline } from '../ChatsView/ChatDV/EditorView/mcpAppPlacement'
import EmbeddedAppFrame from '../UIComponents/FloatModals/IframeModal/EmbeddedAppFrame'
import { openEmbeddedAppInNewTab } from '../UIComponents/FloatModals/IframeModal/embeddedAppLocation'
import { openToolHandoff } from '../UIComponents/FloatModals/IframeModal/embeddedToolHandoff'
import { openInEmbedWindow, registerAnnaAppPane } from './annaAppPaneBridge'
import { isEnterActivation } from './annaKeyboard'

// App views kept open in the right pane; the oldest closes when another opens. Two kinds: MCP Apps
// views (e.g. Judy) and embedded web apps from pre-configured iframe tasks (`kind: 'iframe'`, AT-2951).
const MAX_APP_VIEWS = 5
const appViewLabel = view => view.appName || view.serverLabel || view.toolName || 'App'

const NO_ASSISTANT = {}

function useMobilePane() {
    const [mobile, setMobile] = useState(isAnnaPhoneWindow)
    useEffect(() => {
        const media = window.matchMedia?.(ANNA_PHONE_QUERY)
        if (!media) return
        const update = () => setMobile(media.matches)
        media.addEventListener('change', update)
        return () => media.removeEventListener('change', update)
    }, [])
    return mobile
}

// A route that never settles must not hold every later click (AT-2906).
const NAVIGATION_SETTLE_MS = 5000
const settleWithin = (promise, ms) =>
    new Promise(resolve => {
        const timer = setTimeout(resolve, ms)
        Promise.resolve(promise)
            .catch(() => {})
            .then(() => {
                clearTimeout(timer)
                resolve()
            })
    })

// AT-3034: popover viewports for the header's assistant picker.
const rectViewport = rect =>
    rect && {
        x: rect.left,
        y: rect.top,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        active: true,
    }
const windowViewport = () =>
    rectViewport({
        left: 0,
        top: 0,
        right: window.innerWidth,
        bottom: window.innerHeight,
        width: window.innerWidth,
        height: window.innerHeight,
    })

// AT-3036 follow-up: focus the person (or another dialog) put into a field outside the chat, e.g.
// a task title in the workspace or an open modal, is theirs; a finished switch does not take it.
const isFocusHeldElsewhere = chatPane => {
    const element = document.activeElement
    if (!element || element === document.body || chatPane?.contains(element)) return false
    if (element.closest?.('[aria-modal="true"]')) return true
    return (
        element.isContentEditable ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) ||
        element.getAttribute?.('role') === 'textbox'
    )
}

// Always mounted around the same route subtree, including in fullscreen Alldone. A layout switch
// must never destroy a note editor, an unsent message, a selection, or the workspace scroll state.
// `sidebar`: Alldone's sidebar (CustomSideMenu), drawn here left of the chat in the "Sections on top"
// sidebar mode (AT-3121); the screens draw it themselves everywhere else.
export default function AnnaShell({ children, routeId, sidebar = null }) {
    useTranslator()
    const layoutMode = useAnnaLayout()
    const active = layoutMode !== 'alldone'
    const chatOnly = layoutMode === 'chat'
    const autoFollow = useRef(false)
    autoFollow.current = active && !chatOnly
    const user = useSelector(state => state.loggedUser)
    const dispatch = useDispatch()
    // AT-3356: the person's mode decides the first view of a normal app start (not of an opened link).
    // Only the "Home opens" setting changes it: whatever opens or leaves the chat here just switches
    // the view, so Home always leads back to the mode that was set.
    useLayoutEffect(() => {
        applyLaunchLayout(user.isAnonymous ? null : getHomeMode(user) === HOME_MODE_ASSISTANT)
    }, [])
    const openTasksAmount = useSelector(state =>
        getAllProjectsOpenTasksAmount(
            state.sidebarNumbers,
            state.loggedUser.uid,
            state.loggedUser.archivedProjectIds,
            state.loggedUser.templateProjectIds
        )
    )
    const call = useVoiceCall()
    const [visited, setVisited] = useState(active)
    const [textBusy, setTextBusy] = useState(false)
    const [workState, setWorkState] = useState(null)
    // AT-2903: the chat continues in the selected project, with that project's assistant.
    const projectSelection = useAnnaProjectSelection(user)
    const [projectNotice, setProjectNotice] = useState('')
    const onProjectUnavailable = useCallback(
        (projectId, message) => {
            projectSelection.select(null)
            setProjectNotice(
                message
                    ? `${message} ${translate('Continuing in your default project.')}`
                    : translate('The project chat could not be opened. Continuing in your default project.')
            )
        },
        [projectSelection.select]
    )
    const {
        conversation,
        loading,
        error,
        retry,
        threads,
        otherThreads,
        resolveConversation,
        loadEarlier,
        nextBefore,
        offline,
        activeProjectId,
        switching,
    } = useAnnaConversation(user.uid, {
        enabled: active,
        user,
        hold: textBusy || call.status !== 'idle',
        projectId: projectSelection.projectId,
        onProjectUnavailable,
    })
    useProjectData(activeProjectId, PROJECT_DATA_ASSISTANTS)
    const projectsMap = useSelector(state => state.loggedUserProjectsMap)
    const projectAssistants = useSelector(state => state.projectAssistants)
    const globalAssistants = useSelector(state => state.globalAssistants, shallowEqual)
    const defaultAssistant = useSelector(state => state.defaultAssistant) || NO_ASSISTANT
    const projectChoices = useMemo(
        () =>
            getAnnaProjectChoices({
                user,
                projectsMap: projectsMap || {},
                projectAssistants: projectAssistants || {},
                globalAssistants: globalAssistants || [],
                defaultAssistant,
            }),
        [
            user.uid,
            user.defaultProjectId,
            user.projectIds,
            user.archivedProjectIds,
            user.templateProjectIds,
            user.guideProjectIds,
            projectsMap,
            projectAssistants,
            globalAssistants,
            defaultAssistant,
        ]
    )
    const activeChoice = projectChoices.find(choice => choice.id === activeProjectId)
    const resolvedAssistant = useSelector(state =>
        conversation?.assistantId
            ? getAssistantFromState(state, conversation.assistantId) ||
              (state.defaultAssistant?.uid === conversation.assistantId ? state.defaultAssistant : null)
            : state.defaultAssistant
    )
    // While the selected project's chat resolves, preview the assistant that will answer there.
    const assistant = (switching ? activeChoice?.assistant : resolvedAssistant) || resolvedAssistant || NO_ASSISTANT
    const assistantName = assistant.displayName?.trim() || translate('Assistant')
    // The header and the sidebar's button name whoever answers next: the current default assistant in the
    // default project, the selected project's assistant everywhere else. Until that project's chat is
    // loaded (it loads only in assistant mode), the project's own assistant stands in for it.
    const projectChatLoaded = !!conversation && !switching
    const headerAssistant =
        !activeProjectId || activeProjectId === user.defaultProjectId
            ? defaultAssistant
            : (projectChatLoaded ? resolvedAssistant : null) || activeChoice?.assistant || defaultAssistant
    const headerAssistantName = headerAssistant.displayName?.trim() || translate('Assistant')
    // AT-2914: a project picked in the switcher is shown in the chat history (locally only).
    const [projectSwitch, setProjectSwitch] = useState(null)
    const projectSwitchSequence = useRef(0)
    const chatPane = useRef(null)
    // AT-3036 follow-up: a project picked in the chat sidebar waits here (its target project) to
    // focus the composer once that project's chat is on screen. Any other selection drops it.
    const chatSwitchFocus = useRef(null)
    // AT-3080: the sync is one-way. A project the person opens in the Alldone workspace never
    // changes the chat's project or its assistant, in any view (decided with the product owner,
    // replacing the AT-3036 follow-up that moved the chat after the workspace).
    const selectProject = useCallback(
        (projectId, { syncWorkspace = true } = {}) => {
            setProjectNotice('')
            chatSwitchFocus.current = null
            // "Automatic" (AT-3024) continues the default project's chat.
            const targetId = projectId && projectId !== ANNA_AUTOMATIC_PROJECT ? projectId : user.defaultProjectId
            const currentId = activeProjectId || conversation?.projectId || user.defaultProjectId
            if (targetId && targetId !== currentId) {
                projectSwitchSequence.current += 1
                setProjectSwitch({
                    id: projectSwitchSequence.current,
                    projectId: targetId,
                    name:
                        projectChoices.find(choice => choice.id === targetId)?.name ||
                        projectsMap?.[targetId]?.name ||
                        '',
                    created: Date.now(),
                })
            }
            projectSelection.select(projectId)
            // AT-3036: a choice made in the chat moves the Alldone workspace to the same project,
            // synchronously, so the latest of several quick picks is the one that stays.
            if (syncWorkspace) {
                syncAnnaWorkspaceProject(projectId, {
                    getState: store.getState,
                    dispatch,
                    navigate: route => NavigationService.navigate(route),
                })
            }
        },
        [
            dispatch,
            projectSelection.select,
            user.defaultProjectId,
            activeProjectId,
            conversation?.projectId,
            projectChoices,
            projectsMap,
        ]
    )
    const [mobilePane, setMobilePane] = useState('chat')
    const [surface, setSurface] = useState('alldone')
    const surfaceRef = useRef(surface)
    surfaceRef.current = surface
    const selectedVmId = surface.startsWith('vm:') ? surface.slice(3) : null
    // MCP Apps views (e.g. Judy) the chat opened here, newest last; each stays mounted, so it keeps its state.
    const [appViews, setAppViews] = useState([])
    const selectedAppViewId = surface.startsWith('app:') ? surface.slice(4) : null
    const selectedAppView = appViews.find(view => view.viewId === selectedAppViewId) || null
    // The page each embedded web app last reported (EMBED_LOCATION, AT-2954), by view id.
    const appLocations = useRef({})
    const appCaptures = useRef({})
    const [pendingAppHandoffs, setPendingAppHandoffs] = useState(() => new Set())
    // The app on screen in the pane, handed back to its embed window when assistant mode is left.
    const appOnExit = useRef(null)
    const vmSurface = surface === 'vms' || !!selectedVmId
    // An app view on the right is something the person is working in, like a VM: the assistant's own
    // navigation (a saved object's reveal, show_workspace, following its browser) must not replace it.
    const appSurface = !!selectedAppView
    const lastVmId = useRef(null)
    if (selectedVmId) lastVmId.current = selectedVmId
    // A card is a thread (AT-2916); remembering the run it showed keeps that run's result on screen
    // after it settles, even when its task is done and the thread therefore leaves the list.
    const selectedVmRun = useRef({ id: null, runId: null })
    const {
        jobs: vmJobs,
        error: vmError,
        retry: retryVms,
    } = useAnnaVmJobs(user.uid, {
        enabled: active,
        selectedId: selectedVmId,
        selectedRunId: selectedVmRun.current.id === selectedVmId ? selectedVmRun.current.runId : null,
    })
    const selectedVm = vmJobs.find(job => job.id === selectedVmId)
    if (selectedVm?.runId) selectedVmRun.current = { id: selectedVmId, runId: selectedVm.runId }
    // Latest pane inputs for the context publisher below (AT-2955).
    const paneInputs = useRef({})
    paneInputs.current = { selectedVm, selectedAppView, vmCount: vmJobs.length }
    const vmPointerDown = useRef(false)
    const [browserControl, setBrowserControl] = useState(false)
    const [browser, setBrowser] = useState(null)
    const browserCompleted = useAnnaBrowserCompletion(browser)
    const followedBrowser = useRef(null)
    const [browserTakeover, setBrowserTakeover] = useState(null)
    const takeoverRef = useRef(null)
    const [resumeRequest, setResumeRequest] = useState(null)
    const browserWorkspace = useRef(null)
    const [pending, setPending] = useState(null)
    const [workspacePage, setWorkspacePage] = useState(null)
    const [browserPage, setBrowserPage] = useState(null)
    const [navigationError, setNavigationError] = useState('')
    const workspaceContent = useRef(null)
    const layout = useRef(null)
    const chatConversation = useRef(null)
    const workspaceStage = useRef(null)
    const focusAfterSwitch = useRef(active ? 'chat' : null)
    const awaitingChatInputFocus = useRef(false)
    const previousMode = useRef(layoutMode)
    const {
        width: chatWidth,
        maximum: maxChatWidth,
        resize: setChatWidth,
        splitFits,
        windowWidth,
        onFold,
        atFold,
        resetToFold,
        foldOffset,
    } = useAnnaChatWidth(user.uid, layout)
    // AT-3310: a drag remembers where in the divider the finger took it, so a touch on the wider touch
    // area does not jump the divider under the finger. Two taps on the divider at the iPhone Duo's fold
    // put it back on the fold (dblclick is unreliable on iOS with touch-action: none).
    const dividerDrag = useRef(null)
    const dividerTap = useRef(0)
    const [dividerDragging, setDividerDragging] = useState(false)
    const presentationSeen = useRef(new Set())
    const browserSeen = useRef(null)
    const heldBrowser = useRef(false)
    const browserRef = useRef(null)
    const nextBrowserRef = useRef(null)
    const requestGeneration = useRef(0)
    // AT-3244: the task (AT-3252: or chat topic) whose comment popup is open over the conversation
    // (reply in place): `{ projectId, objectType, objectId, key }`.
    const [taskChatPopup, setTaskChatPopup] = useState(null)
    // AT-3373: the artifact whose popup is open over the conversation (phones only), or null.
    const [artifactPopup, setArtifactPopup] = useState(null)
    const navigationTail = useRef(Promise.resolve())
    const revealGeneration = useRef(0)
    const mobile = useMobilePane()
    // A desktop window too narrow for Alldone beside the chat (with its collapsed sidebar) shows one
    // or the other, like a phone does: `mobilePane` says which. The strip then offers App and the
    // assistant only. Widening it again brings back a Both that was on screen before, never a new one
    // (`bothShown` below).
    const narrow = !mobile && !splitFits
    // Read by `present` after its navigation, which may finish after a resize.
    const narrowRef = useRef(narrow)
    narrowRef.current = narrow
    // One card on desktop: a narrow window, and Anna only, where a screen picked in the chat's row
    // shows in that card below the row instead of opening Both.
    const oneCard = narrow || (chatOnly && !mobile)
    const singlePane = mobile || oneCard
    const splitSideBySide = active && !chatOnly && !singlePane
    // iPhone Duo (2026-12-11): the two cards split at the screen's fold (useAnnaChatWidth), and the
    // strip keeps its home button off the hinge (anna.css, .anna-on-fold). AT-3310: the divider drags
    // from there by touch; it starts on the fold and snaps back onto it.
    const splitOnFold = onFold && active && !singlePane
    // What is in front of a single pane: the chat or the screen (`mobilePane`); null beside each other.
    // A phone's chat only layout always shows the chat.
    const frontPane = !active ? null : chatOnly && mobile ? 'chat' : singlePane ? mobilePane : null
    const visibleWorkspace = active && frontPane !== 'chat'
    // Desktop shows AnnaTopStrip in every view, and Alldone below it never repeats its own bar. In plain
    // Alldone, a screen with a top bar slot (AnnaStripSlot: RootView and the detail views) shows the
    // strip there, right of the sidebar, which then runs up to the top; others keep it above everything.
    const showTopStrip = !mobile
    // AT-3121, the "Sections on top" sidebar: on a wide desktop window Anna's card at its top opens
    // the chat. With the chat open the shell draws
    // the one sidebar left of the chat (sidebar | chat | Alldone) and the screens leave theirs out;
    // the strip then stays over Alldone instead of spanning the window. Every other mode, a phone and
    // a narrow window (Alldone's own phone layout) keep the layout as it was.
    const sectionsTop = useSelector(state => isSectionsTopSidebarNavigation(state.loggedUser.sidebarNavigationMode))
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    // The desktop layout classes: the chat alone (chat only, or a narrow window with the chat in
    // front), the screen alone (a narrow window with the screen in front), both, or plain Alldone.
    // Phones lay out their single pane through `anna-mobile-*`.
    const chatAlone = active && (oneCard ? mobilePane === 'chat' : chatOnly)
    const screenAlone = active && oneCard && mobilePane !== 'chat'
    // Beside Anna alone the shell's sidebar shows as the person left it (AnnaShellSidebarRoomContext):
    // Alldone's compact rule measures its pane, which is hidden then.
    const sidebarShownExpanded = useSelector(
        state => !!state.loggedUser.sidebarExpanded && (!state.sidebarCompact || chatAlone)
    )
    // Alldone's side margins right of its sidebar (TopBar, the content cards), which Anna alone keeps
    // beside the shell's sidebar (anna.css): those of plain Alldone in this window. The store's
    // `isMiddleScreen` follows Alldone's own pane, which Anna alone narrows to her card.
    const contentMargin = getDesktopTopBarMargins({
        isMiddleScreen: getResponsiveLayoutState({ width: windowWidth, underStrip: true }).isMiddleScreen,
        sidebarExpanded: true,
    }).marginRight
    const sidebarCardSwitches = sectionsTop && !mobile && !smallScreenNavigation && !user.isAnonymous
    // Assistant mode (both chat-only and split "Both") does not show the navigation sidebar.
    // Alldone inside the workspace keeps its own sidebar suppressed (`shellOwnsSidebar`) so the
    // workspace never draws a sidebar in split mode or remounts it when toggling chat <-> split.
    const shellOwnsSidebar = sidebarCardSwitches && active && !!sidebar
    const shellSidebar = false
    // A click on the strip that leaves the chat (leaveChatFromStrip) keeps the strip where it is until
    // the click is over: moving it into the slot remounts it, and the browser re-renders between the
    // click's capture and bubble phases, so chats or updates would never get their click.
    const [stripHeld, setStripHeld] = useState(false)
    const stripInApp = !active && showTopStrip && !stripHeld
    // AT-3121: with the shell's sidebar the strip spans everything right of it whenever the chat is
    // open (above both in Both). While Alldone is on screen its actions act there and the chat stays;
    // with Anna alone (or another screen in front) they leave the chat like everywhere else.
    const alldoneShown = !active || (visibleWorkspace && surface === 'alldone')
    const [stripSlotClaims, setStripSlotClaims] = useState(0)
    const claimStripSlot = useCallback(() => {
        setStripSlotClaims(claims => claims + 1)
        return () => setStripSlotClaims(claims => claims - 1)
    }, [])
    // Below the strip, Alldone is a pane of the window in plain Alldone too, so modals, popovers and
    // inline fixed overlays size and place themselves within it, as they do beside the chat.
    useWorkspaceViewportOwner(
        workspaceContent,
        active || showTopStrip,
        active ? visibleWorkspace && surface === 'alldone' : true
    )
    const focusChatInput = useCallback(() => {
        chatPane.current?.focus({ preventScroll: true })
        // On a touch screen the composer's keyboard would cover the conversation that just opened
        // (iPhone Duo, 2026-12-11): the chat takes focus, and the person taps the composer to type.
        if (opensOnScreenKeyboard()) {
            awaitingChatInputFocus.current = false
            return
        }
        awaitingChatInputFocus.current = !chatConversation.current
        chatConversation.current?.focusInput()
    }, [])
    // AT-3036 follow-up: after a project switch picked in the chat sidebar (composer chip, assistant
    // picker at the top left), the composer takes focus once the new
    // project's chat is loaded and on screen, so the person can type right away; the draft stays.
    // Desktop only (decided with the product owner): on a phone the keyboard would cover the chat
    // that just opened. A switch from an assistant line never focuses here, the
    // latest pick wins, and any press while the chat loads (in the workspace, the chat, a menu)
    // drops the pending focus, so it never takes over from what the person did meanwhile.
    const chatInputFocusAllowed = useRef(false)
    chatInputFocusAllowed.current = active && !mobile
    const focusChatInputAfterSwitch = useCallback(() => {
        if (!chatInputFocusAllowed.current || isFocusHeldElsewhere(chatPane.current)) return
        focusChatInput()
    }, [focusChatInput])
    const selectProjectFromChat = useCallback(
        projectId => {
            const targetId = projectId && projectId !== ANNA_AUTOMATIC_PROJECT ? projectId : user.defaultProjectId
            // e.g. "Automatic" -> the default project picked explicitly: the chat stays as it is.
            const alreadyShown = !switching && !!conversation && conversation.projectId === targetId
            selectProject(projectId)
            if (!conversation || !chatInputFocusAllowed.current) return
            if (alreadyShown) focusChatInputAfterSwitch()
            else chatSwitchFocus.current = { projectId: targetId }
        },
        [selectProject, focusChatInputAfterSwitch, user.defaultProjectId, switching, conversation]
    )
    // Called by the conversation once a switch has ended and its messages are rendered. A switch
    // only ends in the latest selected project, so a different project here means it was refused.
    const chatSwitchSettled = useCallback(
        projectId => {
            const pending = chatSwitchFocus.current
            chatSwitchFocus.current = null
            if (pending?.projectId === projectId) focusChatInputAfterSwitch()
        },
        [focusChatInputAfterSwitch]
    )
    useEffect(() => {
        const drop = () => {
            chatSwitchFocus.current = null
        }
        // Capture phase: runs before the press's own handler, so a pick made by this very press
        // (a menu option, a jump, Enter in the menu's search) is armed after the drop.
        document.addEventListener('pointerdown', drop, true)
        document.addEventListener('keydown', drop, true)
        return () => {
            document.removeEventListener('pointerdown', drop, true)
            document.removeEventListener('keydown', drop, true)
        }
    }, [])
    // A screen comes forward: beside the chat (Both), or in front of it on a single pane. Anna only on
    // desktop keeps its one card, so the screen shows there below the chat's row.
    const keepsOneCard = chatOnly && !mobile
    const bringScreenForward = useCallback(() => {
        if (!keepsOneCard) setAnnaLayout('split')
        setMobilePane('workspace')
    }, [keepsOneCard])
    const selectSurface = nextSurface => {
        if (singlePane && nextSurface === 'alldone') {
            // Choosing Alldone over the app must not bring the app back as a window.
            appOnExit.current = null
            closeChat()
            return
        }
        requestGeneration.current++
        if (singlePane) focusAfterSwitch.current = 'workspace'
        const vm = vmJobs.find(job => job.id === lastVmId.current) || vmJobs[0]
        setSurface(nextSurface === 'vms' && vm ? `vm:${vm.id}` : nextSurface)
        bringScreenForward()
    }
    const selectVm = runId => {
        if (runId === selectedVmId) return
        requestGeneration.current++
        setSurface(`vm:${runId}`)
    }
    // `auto`: opened because the answer arrived, not by a tap. On a phone that must not pull the user
    // out of the chat they are reading; the card under the answer opens the pane.
    const openAppView = useCallback(
        (view, { auto = false } = {}) => {
            if (!view?.viewId) return
            setAppViews(current => {
                if (current.some(item => item.viewId === view.viewId)) return current
                // One pane per app: a newer view of the same app (another judy_show) replaces the older.
                const key = mcpAppKey(view)
                return [...current.filter(item => mcpAppKey(item) !== key), view].slice(-MAX_APP_VIEWS)
            })
            requestGeneration.current++
            setSurface(`app:${view.viewId}`)
            if (auto && singlePane) return
            if (!active && !mobile) {
                // "Open in assistant mode" in an embed window: the assistant alone with the app in
                // front in its one card. Both opens only from the chat or its button.
                focusAfterSwitch.current = 'workspace'
                previousLayout.current = 'chat'
                setAnnaLayout('chat')
                setMobilePane('workspace')
                return
            }
            if (singlePane) focusAfterSwitch.current = 'workspace'
            bringScreenForward()
        },
        [active, mobile, singlePane, bringScreenForward]
    )
    // The view's own "show in chat" button: close the pane and show Alldone again. The view stays
    // mounted, so its card reopens it as it was.
    const closeAppView = useCallback(viewId => {
        if (surfaceRef.current !== `app:${viewId}`) return
        requestGeneration.current++
        setSurface('alldone')
    }, [])
    const removeTransferredAppView = viewId => {
        delete appLocations.current[viewId]
        closeAppView(viewId)
        setAppViews(current => current.filter(item => item.viewId !== viewId))
    }
    // AT-3209: a view that asks to go back to the chat and can show inline leaves the pane and shows
    // under its answer (McpAppViews); the pane's copy goes, so it never runs twice.
    const showAppViewInline = viewId => {
        removeTransferredAppView(viewId)
        showMcpAppInline(viewId, { stayInline: true })
    }
    // The views mounted here (shown or not): their answer shows a card, never a second frame.
    const hostedViewIds = useMemo(() => new Set(appViews.map(view => view.viewId)), [appViews])
    const appPane = useMemo(
        () => ({ open: openAppView, selectedViewId: selectedAppViewId, hostedViewIds }),
        [openAppView, selectedAppViewId, hostedViewIds]
    )
    // The app-wide embed windows (IframeModal, McpAppModal) live outside this tree: they open their
    // app here through the bridge, both from their header's assistant-mode button and whenever an app
    // is opened while assistant mode is on (AT-2951).
    useLayoutEffect(() => registerAnnaAppPane(openAppView, active), [openAppView, active])
    // And back: leaving assistant mode (closing the chat, the top bar or sidebar toggle, browser Back)
    // while an app is the pane's selection opens that app in its embed window again, also from
    // chat-only mode where the pane is merely hidden (product decision). With Alldone selected, or an
    // app only listed in the picker, nothing comes back. The pane's copy is closed so the app never
    // runs twice. Runs after the registration above, so the windows already see assistant mode as
    // off and keep the app.
    const paneAppView = active ? selectedAppView : null
    useLayoutEffect(() => {
        if (active) {
            appOnExit.current = paneAppView
            return
        }
        const view = appOnExit.current
        appOnExit.current = null
        if (!view || !openInEmbedWindow(view)) return
        delete appLocations.current[view.viewId]
        setAppViews(current => current.filter(item => item.viewId !== view.viewId))
    }, [active, paneAppView])
    // The header button next to the X while an embedded web app is on screen (AT-2954): its current
    // page opens in a new browser tab and the pane's copy is closed, so the app never runs twice.
    // A blocked pop-up keeps the app where it is and says so.
    const openSelectedAppInNewTab = () => {
        const view = selectedAppView
        if (view?.kind !== 'iframe') return
        const { viewId } = view
        if (pendingAppHandoffs.has(viewId)) return
        const capture = appCaptures.current[viewId]
        const currentUrl = appLocations.current[viewId] || view.url
        const result = openToolHandoff({
            url: currentUrl,
            title: appViewLabel(view),
            userId: user.uid,
            capture,
            onComplete: success => {
                setPendingAppHandoffs(current => {
                    const next = new Set(current)
                    next.delete(viewId)
                    return next
                })
                if (appCaptures.current[viewId] !== capture) return
                if (success) removeTransferredAppView(viewId)
                else setNavigationError(translate('embedded_tool_handoff_failed'))
            },
        })
        if (result === 'pending') {
            setPendingAppHandoffs(current => new Set(current).add(viewId))
            setNavigationError('')
        } else if (result === 'unsupported' && openEmbeddedAppInNewTab(currentUrl)) {
            setNavigationError('')
            removeTransferredAppView(viewId)
        } else {
            setNavigationError(translate('embedded_app_popup_blocked'))
        }
    }
    const closeChat = useCallback(() => {
        focusAfterSwitch.current = 'workspace'
        requestGeneration.current++
        followedBrowser.current = null
        setSurface('alldone')
        setMobilePane('chat')
        setAnnaMode(false)
    }, [])
    const leaveChatForTasks = useCallback(() => {
        // Home means the task list, so an app open in the pane does not come back as a window.
        appOnExit.current = null
        closeChat()
    }, [closeChat])
    // Home in the app always lands on the open task list, never on whatever
    // page the workspace happened to show last (AT-2920). The X keeps that page.
    const goHome = useCallback(() => {
        leaveChatForTasks()
        navigateToHome(dispatch)
    }, [leaveChatForTasks, dispatch])
    // The strip's statistics, chats and updates belong to the app: a click on them in assistant mode
    // leaves the chat first, like App, but keeps the focus where their own action puts it (a popup),
    // so no focus move is queued here. Search is not the app's (AT-3368): it opens over the assistant.
    const leaveChatForApp = useCallback(() => {
        appOnExit.current = null
        requestGeneration.current++
        followedBrowser.current = null
        setSurface('alldone')
        setMobilePane('chat')
        setAnnaMode(false)
    }, [])
    // Desktop: the strip leaves the chat before the control acts, so what it opens (chats, updates,
    // the profile) opens in plain Alldone, and holds the strip in place until the click has
    // reached the control (`stripHeld`); then the strip moves into Alldone's top bar slot.
    const leaveChatFromStrip = useCallback(
        event => {
            if (isGlobalSearchButtonEvent(event)) return
            setStripHeld(true)
            leaveChatForApp()
            setTimeout(() => setStripHeld(false), 0)
        },
        [leaveChatForApp]
    )
    // The phone bar above the chat is Alldone's own: everything but Home and search acts in the app.
    // It leaves the chat only after the control's own handler: leaving at once would swap this bar for
    // Alldone's before the click reaches the control, so chats or updates would never open.
    const leaveChatFromPhoneBar = event => {
        if (isGlobalSearchButtonEvent(event)) return
        if (!event.target.closest?.('[data-home-button]')) setTimeout(leaveChatForApp, 0)
    }
    // The focus task in the chat header: like App from the chat, it leaves for the open task list
    // (AT-2920), and then scrolls the list to the task once its row is there.
    const focusTaskScroll = useRef(null)
    useEffect(() => () => focusTaskScroll.current?.(), [])
    const showFocusTask = useCallback(
        target => {
            goHome()
            focusTaskScroll.current?.()
            focusTaskScroll.current = scrollToTaskWhenShown(workspaceContent.current, target)
        },
        [goHome]
    )
    // Opens the assistant, alone or beside Alldone (Both). Entered from plain Alldone it opens the
    // chat focused, like the assistant button. In a window too narrow for both, the assistant brings
    // the chat to the front and keeps the layout, so Both comes back when the window widens.
    const selectLayout = next => {
        if (next === 'chat' && active && frontPane === 'workspace') return backToChat()
        // Phones enter the assistant like its line in the task list does: the chat in front, typing.
        if (next === 'chat' && !active && mobile) return openChat()
        if (next === layoutMode) return
        requestGeneration.current++
        followedBrowser.current = null
        if (!active) {
            flushSync(() => {
                setVisited(true)
                setMobilePane('chat')
                setAnnaLayout(next)
            })
            focusAfterSwitch.current = null
            focusChatInput()
            chatConversation.current?.scrollToLatest()
            return
        }
        setAnnaLayout(next)
        setMobilePane(next === 'chat' ? 'chat' : 'workspace')
    }
    const backToChat = () => {
        focusAfterSwitch.current = 'chat'
        setMobilePane('chat')
    }
    // AT-3034: the assistant line's entry button hands over its project, so the sidebar continues
    // with the assistant the line showed: that project's chat, or "Automatic" (the default
    // project's chat) for the default project and the "All projects" line. The composer's own
    // switcher rules apply: no switch during a call or offline, and only to a selectable project.
    // An explicit pick of the default project already continues the default chat, so it stays.
    const followLineProject = useCallback(
        options => {
            if (!options || !Object.prototype.hasOwnProperty.call(options, 'projectId')) return
            if (call.status !== 'idle' || offline) return
            const requested = options.projectId
            const automatic = !requested || requested === user.defaultProjectId
            if (automatic) {
                if (!projectSelection.isDefault) selectProject(ANNA_AUTOMATIC_PROJECT, { syncWorkspace: false })
            } else if (requested !== projectSelection.choiceId && isAnnaProjectSelectable(user, requested)) {
                // The line already shows its project in the workspace (AT-3036: no loop back).
                selectProject(requested, { syncWorkspace: false })
            }
        },
        [call.status, offline, user, projectSelection.isDefault, projectSelection.choiceId, selectProject]
    )
    // Through a ref, so the context value (and every entry button) stays stable across user updates.
    const followLineProjectRef = useRef(followLineProject)
    followLineProjectRef.current = followLineProject
    const openChat = useCallback(
        options => {
            followLineProjectRef.current(options)
            requestGeneration.current++
            // Reveal and mount the editor within the gesture, including on desktop.
            // Mobile browsers need this synchronous focus to open the keyboard.
            flushSync(() => {
                setVisited(true)
                setMobilePane('chat')
                // The assistant alone. A phone has no Both: there 'split' only means that a screen may
                // come in front of the chat, and `bothShown` keeps it from becoming Both on unfolding.
                setAnnaLayout(options?.layout || (mobile ? 'split' : 'chat'))
            })
            focusAfterSwitch.current = null
            focusChatInput()
            chatConversation.current?.scrollToLatest()
        },
        [focusChatInput, mobile]
    )
    const showAlldoneNavigation = useCallback(() => {
        if (!active) return
        requestGeneration.current++
        followedBrowser.current = null
        if (visibleWorkspace && surface === 'alldone') workspaceStage.current?.focus({ preventScroll: true })
        else focusAfterSwitch.current = 'workspace'
        setSurface('alldone')
        setMobilePane('workspace')
        // From the chat (its "View Premium") Alldone opens beside it. With a screen of the one card in
        // front the press came from Alldone's own sidebar there, which never opens Both.
        if (!visibleWorkspace) setAnnaLayout('split')
    }, [active, visibleWorkspace, surface])
    // Anna only starts with the chat in front, however it was entered (Home, the sidebar, a link, Back).
    const previousLayout = useRef(layoutMode)
    useLayoutEffect(() => {
        if (layoutMode === 'chat' && previousLayout.current !== 'chat') setMobilePane('chat')
        previousLayout.current = layoutMode
    }, [layoutMode])
    // Both only ever opens by a click. The layout can be 'split' without Both having been on screen: on
    // a phone or in a window too narrow for it. When the room appears (the iPhone Duo unfolds, the
    // window widens), that stays the assistant alone with the same pane in front. A Both the person had
    // open before the window shrank comes back. After the effect above, whose record it corrects.
    const roomForBoth = !mobile && !narrow
    const bothShown = useRef(false)
    const hadRoomForBoth = useRef(roomForBoth)
    useLayoutEffect(() => {
        const widened = roomForBoth && !hadRoomForBoth.current
        hadRoomForBoth.current = roomForBoth
        if (layoutMode !== 'split') bothShown.current = false
        else if (widened && !bothShown.current) {
            previousLayout.current = 'chat'
            setAnnaLayout('chat')
        } else if (roomForBoth) bothShown.current = true
    }, [layoutMode, roomForBoth])
    // Shrinking the window from both to one shows the chat; the picker and App reach the rest.
    const showedBoth = useRef(!singlePane)
    useEffect(() => {
        if (narrow && showedBoth.current) setMobilePane('chat')
        showedBoth.current = !singlePane
    }, [narrow, singlePane])
    useEffect(() => {
        const target = focusAfterSwitch.current || (previousMode.current === 'alldone' && active ? 'chat' : null)
        previousMode.current = layoutMode
        focusAfterSwitch.current = null
        if (target === 'chat' && active) focusChatInput()
        else if (target === 'workspace') {
            awaitingChatInputFocus.current = false
            workspaceStage.current?.focus({ preventScroll: true })
        }
    }, [layoutMode, mobilePane, surface, active, focusChatInput])
    useEffect(() => {
        if (!active) {
            awaitingChatInputFocus.current = false
            return
        }
        if (!awaitingChatInputFocus.current || !chatConversation.current) return
        awaitingChatInputFocus.current = false
        // Loading must not take focus back after the user starts editing elsewhere.
        if (chatPane.current?.contains(document.activeElement)) {
            chatConversation.current.focusInput()
        }
    }, [active, visited, conversation])
    useEffect(() => {
        if (!active) {
            chatSwitchFocus.current = null
            requestGeneration.current++
            followedBrowser.current = null
            setSurface('alldone')
            setMobilePane('chat')
        }
    }, [active])
    useEffect(() => {
        if (surface === 'vms' && vmJobs.length) setSurface(`vm:${vmJobs[0].id}`)
    }, [surface, vmJobs])
    const surfaceLabel = selectedVmId
        ? selectedVm
            ? `VM · ${selectedVm.title}`
            : 'VM'
        : surface === 'vms'
          ? translate('VMs')
          : surface === 'browser'
            ? translate('Browser')
            : selectedAppView
              ? appViewLabel(selectedAppView)
              : 'Alldone'
    const returnFromBrowser = useCallback(runId => {
        const followed = followedBrowser.current
        if (
            !followed ||
            !autoFollow.current ||
            runId !== browserRef.current?.runId ||
            followed.key !== browserActivityKey(browserRef.current) ||
            followed.generation !== requestGeneration.current ||
            surfaceRef.current !== 'browser' ||
            heldBrowser.current ||
            takeoverRef.current ||
            document.hidden
        )
            return
        followedBrowser.current = null
        setSurface('alldone')
    }, [])
    useEffect(() => {
        if (!active || !browserCompleted) return
        const finish = () => returnFromBrowser(browser?.runId)
        finish()
        return subscribePageVisible(finish)
    }, [active, browserCompleted, browser?.runId, browserControl, browserTakeover, returnFromBrowser])

    const openBrowserTakeover = useCallback((approval, callbacks) => {
        if (takeoverRef.current && takeoverRef.current.approval.approvalId !== approval.approvalId) return
        requestGeneration.current++
        setAnnaMode(true)
        setSurface('browser')
        setMobilePane('workspace')
        if (!takeoverRef.current) {
            takeoverRef.current = { approval, ...callbacks }
            setBrowserTakeover(takeoverRef.current)
        }
    }, [])
    const closeBrowserTakeover = cancelled => {
        const current = takeoverRef.current
        takeoverRef.current = null
        setBrowserTakeover(null)
        if (cancelled) current?.onCancelled?.()
        else current?.onFinished?.()
    }

    useEffect(() => {
        if (active) setVisited(true)
    }, [active])
    useEffect(() => {
        if (!visited || !user.uid) return
        const stopBrowser = getDb()
            .doc(`users/${user.uid}/private/annaBrowser`)
            .onSnapshot(
                snapshot => {
                    const next = snapshot.exists ? snapshot.data() : null
                    nextBrowserRef.current = next
                    if (heldBrowser.current && browserRef.current?.runId !== next?.runId) return
                    browserRef.current = next
                    setBrowser(next)
                    const key = browserActivityKey(next)
                    if (key && browserSeen.current !== key) {
                        browserSeen.current = key
                        if (
                            autoFollow.current &&
                            surfaceRef.current !== 'vms' &&
                            !surfaceRef.current.startsWith('vm:') &&
                            !surfaceRef.current.startsWith('app:') &&
                            Date.now() - Number(next.updatedAt || 0) < 120000
                        ) {
                            followedBrowser.current = { key, generation: requestGeneration.current }
                            setSurface('browser')
                        }
                    }
                },
                () => {}
            )
        return () => {
            stopBrowser()
        }
    }, [visited, user.uid])

    const resumeWork = useCallback(
        (context, surfaceName = 'browser') => {
            if (!context) return
            // The ongoing voice conversation can continue using the released surface. Do not
            // enqueue a second text execution after that call has already handled the hand-back.
            if (call.status !== 'idle') return
            const daily =
                ['topics', 'chats'].includes(context.objectType) &&
                (context.objectId === `anna_${user.uid}` || context.objectId?.startsWith('AnnaChat'))
            const text = translate('I have returned browser control to you. Please continue my current request.')
            setResumeRequest({
                id: `${context.at}-${surfaceName}`,
                surface: surfaceName,
                text:
                    text +
                    (!daily && context.objectType === 'tasks' && !context.objectId?.startsWith('direct__')
                        ? `\nhttps://my.alldone.app/projects/${context.projectId}/tasks/${context.objectId}/chat`
                        : ''),
                thread: daily
                    ? { projectId: context.projectId, id: context.objectId, assistantId: context.assistantId }
                    : null,
            })
        },
        [user.uid, call.status]
    )
    const resumeForMessage = useCallback(async () => {
        setNavigationError('')
        // A new message or voice call returns the shared browser automatically.
        // That request is the continuation; do not post another chat message.
        setResumeRequest(null)
        // Chat remains usable, but only the login controller may hand back its session.
        if (takeoverRef.current) return
        if (heldBrowser.current && !browserWorkspace.current) throw new Error(translate('The browser is unavailable.'))
        await browserWorkspace.current?.releaseControl()
    }, [])
    const acknowledge = useCallback(
        (presentation, status) => {
            if (!conversation || (presentation.manual && conversation.annaPresentation?.id !== presentation.id)) return
            getDb()
                .doc(`chatObjects/${conversation.projectId}/chats/${conversation.id}`)
                .update({ annaPresentationStatus: { id: presentation.id, status, at: Date.now() } })
                .catch(() => {})
        },
        [conversation?.projectId, conversation?.id, conversation?.annaPresentation?.id]
    )
    // `appPath` (AT-3368): the path was built by the app itself (a search result), not named by a chat
    // or a tool, so every route is allowed and it opens as search always opened it. A second argument
    // on purpose: `presentation` can be a stored document.
    const present = useCallback(
        async (presentation, { appPath = false } = {}) => {
            const generation = ++requestGeneration.current
            setNavigationError('')
            if (presentation.view === 'anna') {
                setMobilePane('chat')
                acknowledge(presentation, 'presented')
                return
            }
            if (
                !appPath &&
                !(presentation.manual
                    ? isAnnaNavigationPath(presentation.path)
                    : isAnnaWorkspacePath(presentation.path))
            ) {
                setNavigationError(translate('This workspace link is not supported.'))
                acknowledge(presentation, 'failed')
                return
            }
            try {
                let path = presentation.path
                let resolvedType = ''
                if (presentation.resolveTarget) {
                    // Activity rows check their target first, so a deleted object or a project the
                    // user cannot open is reported here instead of the router silently landing on
                    // "All projects" (AT-2906). A later click supersedes this one.
                    const resolved = await resolveAnnaActivityPath(path)
                    if (generation !== requestGeneration.current) return
                    if (resolved.error) {
                        setNavigationError(getAnnaTargetErrorMessage(resolved.error))
                        acknowledge(presentation, 'failed')
                        return
                    }
                    path = resolved.path
                    resolvedType = resolved.objectType || ''
                }
                // AT-3244: a task chat the user is asked to answer in (an activity card about its
                // messages, or the task link of a notice that waits for an answer) opens its comment
                // popup over the current view instead of the task: no navigation, no layout change.
                // AT-3252: so does every activity card about a chat topic (e.g. the Daily Briefing).
                const popupTarget =
                    presentation.manual &&
                    getAnnaChatPopupTarget(path, { ...presentation.replyIn, objectType: resolvedType })
                if (popupTarget) {
                    setTaskChatPopup({ ...popupTarget, key: presentation.id })
                    acknowledge(presentation, 'opened')
                    return
                }
                // AT-3373: on a phone the artifact's screen would replace the chat, so its card opens it
                // in a popup over the chat. Elsewhere it opens beside the chat, as always.
                const artifactTarget =
                    presentation.manual &&
                    getAnnaArtifactPopupTarget(path, { ...presentation.replyIn, phone: isAnnaPhoneWindow() })
                if (artifactTarget) {
                    setArtifactPopup({ ...artifactTarget, key: presentation.id })
                    acknowledge(presentation, 'opened')
                    // Not awaited: the popup never depends on the write. When it fails (offline), the
                    // card stays unread and keeps its own "Mark as read" button.
                    markAnnaArtifactUpdatesRead(artifactTarget).catch(error =>
                        console.error('[Anna] Could not mark the opened artifact as read', {
                            code: error?.code,
                            message: error?.message,
                        })
                    )
                    return
                }
                // The routes resolve their target asynchronously (they read the object first), so
                // two quick clicks could otherwise finish in the wrong order and leave the first
                // one open. Wait for the previous navigation (bounded), then only the latest runs.
                const previous = navigationTail.current
                let settle
                navigationTail.current = new Promise(resolve => {
                    settle = resolve
                })
                try {
                    await settleWithin(previous, NAVIGATION_SETTLE_MS)
                    if (generation !== requestGeneration.current) return
                    if (appPath) await URLTrigger.directProcessUrl(NavigationService, path)
                    else await URLTrigger.processUrl(NavigationService.createNavigationProp(), path)
                } finally {
                    settle()
                }
                if (generation !== requestGeneration.current) return
                setSurface('alldone')
                if (presentation.manual && narrowRef.current) {
                    // A desktop window too narrow for Both: the clicked card opens in the App view, as
                    // a link in Alldone does, not in the chat's card below the chat's row.
                    leaveChatForApp()
                } else if (presentation.manual) {
                    setAnnaLayout('split')
                    setMobilePane('workspace')
                }
                setPending(null)
                acknowledge(presentation, !presentation.manual && !visibleWorkspace ? 'opened_hidden' : 'opened')
            } catch (_) {
                if (generation !== requestGeneration.current) return
                setNavigationError(translate('This item could not be opened. Please try again.'))
                acknowledge(presentation, 'failed')
            }
        },
        [acknowledge, visibleWorkspace, leaveChatForApp]
    )

    // AT-3368: global search opens over the assistant and closes back to it. A picked result opens like
    // a link in the chat: beside it (Both), or in front where there is no room for both.
    const skipSearchFocusReturn = useAnnaSearchFocusReturn({ active, chatPane, focusChatInput })
    const presentRef = useRef(present)
    presentRef.current = present
    useLayoutEffect(() => {
        if (!active) return undefined
        return registerAnnaSearchResults({
            open: async path => {
                skipSearchFocusReturn()
                // On a phone the search sheet gives its history entry back first.
                await whenSheetHistoryUnwound()
                presentRef.current({ path, id: `search-${Date.now()}`, view: 'link', manual: true }, { appPath: true })
            },
            reloadUrl: path => withAnnaLayout(path, roomForBoth ? 'split' : 'alldone'),
        })
    }, [active, roomForBoth, skipSearchFocusReturn])

    useEffect(() => {
        const presentation = conversation?.annaPresentation
        if (!presentation?.id || presentationSeen.current.has(presentation.id)) return
        presentationSeen.current.add(presentation.id)
        const fresh = Date.now() - Number(presentation.createdAt || 0) < 120000
        if (!fresh && conversation?.annaPresentationStatus?.id === presentation.id) return
        if (!active || chatOnly || browserControl || browserTakeover || vmSurface || appSurface) {
            setPending(presentation)
            acknowledge(presentation, 'deferred')
        } else present(presentation)
    }, [
        conversation?.annaPresentation?.id,
        active,
        chatOnly,
        browserControl,
        browserTakeover,
        vmSurface,
        appSurface,
        present,
        acknowledge,
    ])

    useEffect(() => {
        if (!conversation) return
        let stopped = false,
            publishing = false,
            previous = ''
        const tick = async () => {
            if (stopped || publishing || document.hidden) return
            const page = sanitizeCallPageContext({ path: window.location.pathname, title: document.title })
            setWorkspacePage(previous =>
                previous?.path === page?.path && previous?.title === page?.title ? previous : page
            )
            // AT-2955: what the pane really shows (an app, a VM, the VM overview, the browser, or an
            // Alldone page), including what an embedded app reported about itself. Read through a ref
            // so a VM's status or an app's report reaches the next tick without restarting this loop.
            const inputs = paneInputs.current
            const context = buildAnnaPaneContext({
                active,
                visibleWorkspace,
                surface,
                page,
                selectedVm: inputs.selectedVm,
                selectedAppView: inputs.selectedAppView,
                appState: inputs.selectedAppView ? getAppModelContext(inputs.selectedAppView.viewId) : null,
                vmCount: inputs.vmCount,
            })
            setAnnaWorkspaceContext(context)
            const key = JSON.stringify(context)
            if (key === previous) return
            publishing = true
            try {
                await getDb()
                    .doc(`chatObjects/${conversation.projectId}/chats/${conversation.id}`)
                    .update({ annaPageContext: context })
                if (!stopped) previous = key
            } catch (_) {
                /* Retry fresh context only. */
            } finally {
                publishing = false
            }
        }
        tick()
        const timer = setInterval(tick, 1000)
        return () => {
            stopped = true
            clearInterval(timer)
            setAnnaWorkspaceContext(null)
        }
    }, [
        active,
        visibleWorkspace,
        surface,
        selectedVm?.id,
        selectedVm?.title,
        selectedAppView?.viewId,
        conversation?.projectId,
        conversation?.id,
    ])

    const openWorkspaceChange = useCallback(async (change, isCancelled) => {
        const generation = requestGeneration.current
        const assertAvailable = () => {
            if (
                !isAnnaWorkspacePath(change.path) ||
                heldBrowser.current ||
                takeoverRef.current ||
                surfaceRef.current.startsWith('vm:') ||
                surfaceRef.current.startsWith('app:') ||
                generation !== requestGeneration.current ||
                isCancelled()
            )
                throw new Error('Workspace is unavailable')
        }
        const waitForTarget = async ms => {
            const deadline = Date.now() + ms
            while (true) {
                assertAvailable()
                if (findWorkspaceObject(workspaceContent.current, change)) return true
                if (Date.now() >= deadline) return false
                await new Promise(resolve => setTimeout(resolve, 75))
            }
        }
        assertAvailable()
        revealGeneration.current = generation
        setSurface('alldone')
        // Keep the current view when its live listener can reveal the saved row.
        if (await waitForTarget(600)) return
        // Otherwise try its actual project/assignee list before opening details.
        // The list may need a fresh Firestore subscription before its row mounts.
        if (isAnnaWorkspacePath(change.listPath)) {
            try {
                await URLTrigger.processUrl(NavigationService.createNavigationProp(), change.listPath)
            } catch (_) {
                // Other saved changes may still use their verified detail link.
            }
            if (await waitForTarget(2500)) return
        }
        // A new task is confirmed in its list. Slow listeners or hidden rows
        // must not turn that confirmation into an unsolicited detail view.
        if (change.type === 'task' && change.change === 'created') return
        assertAvailable()
        await URLTrigger.processUrl(NavigationService.createNavigationProp(), change.path)
    }, [])

    const returnWorkspaceHome = useCallback(async () => {
        if (
            heldBrowser.current ||
            takeoverRef.current ||
            document.hidden ||
            revealGeneration.current !== requestGeneration.current
        )
            return
        await URLTrigger.processUrl(NavigationService.createNavigationProp(), '/projects/tasks/open')
    }, [])
    const currentWorkState = {
        busy:
            textBusy ||
            call.status !== 'idle' ||
            workState?.projectId !== conversation?.projectId ||
            workState?.chatId !== conversation?.id ||
            workState?.busy !== false,
        completedRequests: workState?.completedRequests || [],
    }
    // Lights the workspace frame while the assistant is changing the workspace from this
    // conversation (AT-2911), and only then: a tool call that creates or updates an Alldone
    // object, never a send in flight, thinking or a streamed answer (AT-2926).
    const assistantWorking =
        visibleWorkspace &&
        !mobile &&
        workState?.projectId === conversation?.projectId &&
        workState?.chatId === conversation?.id &&
        workState?.changingWorkspace === true

    const interceptLink = event => {
        if (
            !active ||
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        )
            return
        const anchor = event.target.closest?.('a[href]')
        // The focus task in the header opens in the app itself (AnnaFocusTask), not on the screen.
        if (anchor?.hasAttribute('data-anna-open-in-app')) return
        // AT-3316: inside the iOS shell a task chip links to the hosting URL (LinkTag.getLinkTagHref).
        const path = anchor && resolveAnnaLink(anchor.href, window.location.origin, getAppLinkOrigin())
        if (!path) return
        event.preventDefault()
        event.stopPropagation()
        const activityCard = anchor.hasAttribute('data-anna-activity-link')
        // AT-3372: in Both, a "Workflow changed" card opens its task beside the chat, on the Chat tab.
        const bothPath = (activityCard && splitSideBySide && anchor.getAttribute('data-anna-activity-both-path')) || ''
        // AT-3244: the structured reply target of the message the link sits in (never its wording).
        const replyPath = anchor.closest?.('[data-anna-reply-path]')?.getAttribute('data-anna-reply-path') || ''
        // AT-3252: the object type the card shows (its type badge), for a topic whose chat object
        // could not be read when the card is opened (offline).
        const cardType = activityCard
            ? anchor.querySelector?.('[data-anna-activity-type]')?.getAttribute('data-anna-activity-type') || ''
            : ''
        // The task itself is wanted there, so that click never becomes the comment popup (AT-3244).
        const replyIn = bothPath ? {} : { activityCard, replyPath, cardType }
        present({
            path: bothPath || path,
            id: `link-${Date.now()}`,
            view: 'link',
            manual: true,
            // A popup's task is checked first like an activity card's, so a deleted task or a lost
            // project says so instead of opening an empty popup.
            resolveTarget: activityCard || (!!replyPath && replyPath === path),
            replyIn,
        })
    }
    // "Open chat" inside the reply popup opens the task chat the way Anna's links do (beside the
    // conversation, or the App view when Both does not fit). So do the comments of an artifact popup.
    const openTaskChatFromPopup = useCallback(
        path => {
            setTaskChatPopup(null)
            setArtifactPopup(null)
            present({ path, id: `link-${Date.now()}`, view: 'link', manual: true })
        },
        [present]
    )
    const closeTaskChatPopup = useCallback(() => setTaskChatPopup(null), [])
    const closeArtifactPopup = useCallback(() => setArtifactPopup(null), [])
    // AT-3317: the popup sits outside the shell's click capture, so a chat card's object (a task, a
    // note, an in-app Link) inside it would navigate the app hidden behind Anna. It opens like the
    // popup's "Open chat" instead: the popup goes, the object opens as Anna's links do.
    const openChatUiPathFromPopup = useCallback(
        path => {
            setTaskChatPopup(null)
            setArtifactPopup(null)
            if (!isAnnaNavigationPath(path)) return false
            present({ path, id: `link-${Date.now()}`, view: 'link', manual: true })
            return true
        },
        [present]
    )
    const photo = headerAssistant.photoURL50 || headerAssistant.photoURL300 || headerAssistant.photoURL
    const currentBrowserPage = browserPage?.runId === browser?.runId ? browserPage : browser
    // What the user looks at, for the assistant; in Anna only, a screen picked in its card counts too.
    const chatPageContext =
        !active || (chatOnly && !visibleWorkspace)
            ? null
            : surface === 'browser'
              ? {
                    surface,
                    path: currentBrowserPage?.url || '',
                    title: currentBrowserPage?.title || translate('Browser'),
                }
              : selectedVm || selectedAppView || vmSurface
                ? // AT-2955: name the app or VM on screen, never the hidden Alldone page behind it.
                  buildAnnaPaneContext({
                      active,
                      visibleWorkspace: true,
                      surface,
                      page: workspacePage,
                      selectedVm,
                      selectedAppView,
                      vmCount: vmJobs.length,
                  })
                : workspacePage && { ...workspacePage, surface }

    // What the screen pickers offer (desktop menu, mobile select); each entry says what it would show.
    const browserHost = (() => {
        try {
            return currentBrowserPage?.url ? new URL(currentBrowserPage.url).hostname : ''
        } catch (_) {
            return ''
        }
    })()
    const shownVm = selectedVm || vmJobs.find(job => job.id === lastVmId.current) || vmJobs[0]
    const screenOptions = [
        { value: 'alldone', label: 'Alldone', icon: 'logo', detail: workspacePage?.title || '' },
        {
            value: 'browser',
            label: translate('Browser'),
            icon: 'globe',
            detail: currentBrowserPage?.title || browserHost,
        },
        {
            value: 'vms',
            label: vmJobs.length ? `${translate('VMs')} (${vmJobs.length})` : translate('VMs'),
            icon: 'terminal',
            detail: shownVm?.title || '',
            live: vmJobs.some(isActiveVmJob),
        },
        ...appViews.map(view => ({ value: `app:${view.viewId}`, label: appViewLabel(view), icon: 'box' })),
    ]
    // The chat alone (Anna only on desktop, or one card at a time in a narrow window or on a phone):
    // there the picker switches between the chat ("Chat", a chat bubble rather than the assistant's
    // photo, which the row shows already) and its screens, and Alldone leaves for the app (AT-3356:
    // no switch in the top bar any more; on a phone this is the way there). Beside the screen (Both)
    // it chooses what that screen shows.
    const pickerOptions = singlePane
        ? [
              { value: 'chat', label: translate('Chat'), icon: 'message-circle', buttonIcon: 'message-circle' },
              ...screenOptions,
          ]
        : screenOptions
    const pickerValue = singlePane && !visibleWorkspace ? 'chat' : vmSurface ? 'vms' : surface
    // AT-3366: where Both is available (a wide window), Chat and Both head the same menu as a group of
    // their own, in Anna alone and in Both, so either is one pick away from the other.
    const viewOptions =
        sidebarCardSwitches && active && !narrow
            ? [
                  { value: 'chat', label: translate('Chat'), icon: 'message-circle' },
                  { value: 'split', label: translate('Both'), icon: 'columns' },
              ]
            : undefined
    const pickerView = splitSideBySide ? 'split' : frontPane === 'chat' ? 'chat' : null
    const pickInMenu = next => {
        if (next === 'split') return selectLayout('split')
        if (next !== 'chat') return selectSurface(next)
        if (!splitSideBySide) return backToChat()
        // From Both, Chat closes the screen like its X, and puts the focus in the chat like Chat does
        // everywhere else in this menu.
        focusAfterSwitch.current = 'chat'
        selectLayout('chat')
    }
    // What is in front: the chat, Alldone (plain, or alone on a single pane),
    // both, or another screen (null).
    const shownLayout =
        frontPane === 'chat' ? 'chat' : frontPane ? (surface === 'alldone' ? 'alldone' : null) : layoutMode

    const pendingNotice = pending && (
        <div className="anna-pending" role="status">
            <span>
                {translate('%{assistantName} would like to show you:', { assistantName })} {pending.title}
            </span>
            <button onClick={() => present({ ...pending, manual: true })}>{translate('Open')}</button>
            <button
                aria-label={translate('Dismiss')}
                onClick={() => {
                    acknowledge(pending, 'dismissed')
                    setPending(null)
                }}
            >
                ×
            </button>
        </div>
    )

    const assistantPickerProjectId = projectSelection.isAutomatic
        ? ANNA_AUTOMATIC_PROJECT
        : activeProjectId || projectSelection.projectId
    const assistantNamePicks = canSwitchAnnaProject(projectChoices, assistantPickerProjectId)
    const composerAvatar = (
        <span className="anna-small-avatar anna-composer-assistant-avatar">
            {photo ? <img src={photo} alt="" /> : headerAssistantName.charAt(0)}
        </span>
    )
    const composerAssistantPicker = (
        <>
            <AnnaProjectSwitcher
                variant="assistant"
                showName
                position={['top', 'bottom']}
                name={headerAssistantName}
                avatar={composerAvatar}
                choices={projectChoices}
                activeProjectId={assistantPickerProjectId}
                onSelect={selectProjectFromChat}
                disabled={offline || call.status !== 'idle'}
                busy={switching}
                getViewport={() =>
                    mobile ? windowViewport() : rectViewport(chatPane.current?.getBoundingClientRect?.())
                }
            />
            {!assistantNamePicks && (
                <span
                    className="anna-composer-assistant-static"
                    title={headerAssistantName}
                    aria-label={translate('Assistant: %{assistantName}', { assistantName: headerAssistantName })}
                >
                    {composerAvatar}
                    <strong className="anna-brand">{headerAssistantName}</strong>
                </span>
            )}
        </>
    )
    const pickerShown =
        pickerOptions.find(option => option.value === pickerValue) ||
        screenOptions.find(option => option.value === pickerValue)
    const pickerShownLabel = pickerShown?.label || (vmSurface ? translate('VMs') : surfaceLabel)
    const header = (
        <header className={`anna-header anna-header-sidebar${mobile ? ' anna-header-phone' : ''}`}>
            {/* The user's focus task (or button to pick one), left-aligned across the freed header width;
                not in Both, where Alldone beside the chat already shows it. The cell stays even when
                empty so the screen picker remains pinned at the right end. */}
            <div className="anna-header-left">
                {!(active && !chatOnly && !singlePane) && (
                    // Narrow phones show the icon in place of the label (anna.css).
                    <button
                        type="button"
                        className="anna-tasks-today"
                        data-testid="anna-tasks-today"
                        aria-label={translate('%{count} open tasks today', { count: openTasksAmount })}
                        title={translate('%{count} open tasks today', { count: openTasksAmount })}
                        onClick={goHome}
                    >
                        <span aria-hidden="true" className="anna-tasks-today-icon">
                            <Icon name="check-square" size={16} color="currentColor" />
                        </span>
                        <span className="anna-tasks-today-label">{translate('Tasks today')}</span>
                        <span
                            className={`anna-tasks-today-count${openTasksAmount === 0 ? ' anna-tasks-today-count-empty' : ''}`}
                        >
                            {openTasksAmount}
                        </span>
                    </button>
                )}
                {!(active && !chatOnly && !singlePane) && <AnnaFocusTask onOpen={showFocusTask} />}
            </div>
            <div className="anna-header-right">
                {!mobile && (
                    <AnnaScreenPicker
                        options={pickerOptions}
                        value={pickerValue}
                        views={viewOptions}
                        view={pickerView}
                        label={pickerValue === 'chat' ? translate('Chat') : vmSurface ? translate('VMs') : surfaceLabel}
                        onSelect={pickInMenu}
                        getViewport={() => rectViewport(chatPane.current?.getBoundingClientRect?.())}
                    />
                )}
                {visibleWorkspace && selectedAppView?.kind === 'iframe' && (
                    <button
                        type="button"
                        className="anna-pane-toggle anna-header-open-tab"
                        aria-label={translate('Open app in new tab')}
                        title={translate('Open app in new tab')}
                        data-testid="anna-app-open-in-new-tab"
                        onClick={openSelectedAppInNewTab}
                    >
                        <Icon name="new-window" size={18} color="currentColor" />
                    </button>
                )}
                {mobile && (
                    // The phone's screen picker, at the far right (AT-3045): the assistant and its
                    // screens, and Alldone, which leaves the chat for the app (AT-3356).
                    // AT-3056: it shows the chosen view's icon; the native select lies over it,
                    // transparent, so a tap still opens the system list with every label.
                    // AT-3056 follow-up: laid out like the assistant picker on the left: a round mark (the
                    // view's icon where the left has the avatar) and the same 16px down-chevron.
                    <label className="anna-header-picker" title={pickerShownLabel}>
                        <span aria-hidden="true" className="anna-header-picker-icon">
                            <Icon name={pickerShown?.icon || 'monitor'} size={18} color="currentColor" />
                        </span>
                        <select
                            aria-label={translate('Workspace')}
                            value={pickerValue}
                            onChange={event => {
                                if (event.target.value === 'chat') backToChat()
                                else selectSurface(event.target.value)
                            }}
                        >
                            {!pickerOptions.some(option => option.value === pickerValue) && (
                                <option value={pickerValue} disabled hidden>
                                    {vmSurface ? translate('VMs') : surfaceLabel}
                                </option>
                            )}
                            {pickerOptions.map(option => (
                                <option key={option.value} value={option.value}>
                                    {option.label}
                                </option>
                            ))}
                        </select>
                        <span aria-hidden="true" className="anna-header-picker-chevron anna-assistant-picker-chevron">
                            <Icon name="chevron-down" size={16} color="currentColor" />
                        </span>
                    </label>
                )}
            </div>
        </header>
    )
    // AT-3121: the Anna button at the top of the "Anna on top" sidebar. It opens the chat alone (Both
    // only from its button or the chat), and with the chat already open it goes back to it: the
    // composer, the latest messages. A project, All projects or a section picked in the sidebar while
    // Anna is alone leaves the chat for Alldone (`onLeaveChat`, which keeps the page); beside Alldone
    // the chat stays.
    // Through refs, so the context value only changes with what the sidebar shows.
    const sidebarAnnaActions = useRef(null)
    sidebarAnnaActions.current = {
        open: () => {
            if (!active) return selectLayout('chat')
            if (frontPane === 'workspace') backToChat()
            focusChatInput()
            chatConversation.current?.scrollToLatest()
        },
        leave: () => {
            if (active) closeChat()
        },
    }
    const openChatFromSidebar = useCallback(() => sidebarAnnaActions.current.open(), [])
    const leaveChatFromSidebar = useCallback(() => sidebarAnnaActions.current.leave(), [])
    const sidebarMode = useMemo(
        () => ({
            name: headerAssistantName,
            photo,
            chatShown: active,
            onOpenChat: openChatFromSidebar,
            onLeaveChat: leaveChatFromSidebar,
        }),
        [headerAssistantName, photo, active, openChatFromSidebar, leaveChatFromSidebar]
    )
    const openChatFromLogo = () => {
        if (layoutMode !== 'chat') {
            requestGeneration.current++
            followedBrowser.current = null
            setAnnaLayout('chat')
        }
        if (frontPane === 'workspace') backToChat()
        else setMobilePane('chat')
        focusChatInput()
        chatConversation.current?.scrollToLatest()
    }
    // AT-3356: the Home button of the top bars, on every layout. It opens the home of the person's
    // saved mode: the assistant's chat alone, at its latest messages, or the open tasks. It never
    // changes the mode.
    const opensAssistant = getHomeMode(user) === HOME_MODE_ASSISTANT
    const openAssistantHome = () => {
        dismissAllPopups(true, true, true)
        if (active) openChatFromLogo()
        else selectLayout('chat')
    }
    const homeAction = useRef(null)
    homeAction.current = () => (opensAssistant ? openAssistantHome() : goHome())
    const home = useMemo(() => ({ opensAssistant, goHome: () => homeAction.current() }), [opensAssistant])
    // AT-3380: clearing the last unread messages of the Chats list leads to the same home, from
    // outside this tree. In the app mode it opens its own task list (AT-3108), so it only leaves the chat.
    const appShown = !active || (visibleWorkspace && surface === 'alldone')
    const homeBridge = useRef(null)
    homeBridge.current = {
        isAppShown: () => appShown,
        openAssistant: openAssistantHome,
        leaveChat: () => {
            if (active) leaveChatForTasks()
        },
    }
    useLayoutEffect(
        () =>
            registerAnnaHome({
                isAppShown: () => homeBridge.current.isAppShown(),
                openAssistant: () => homeBridge.current.openAssistant(),
                leaveChat: () => homeBridge.current.leaveChat(),
            }),
        []
    )
    // Above everything the strip spans the window; in Alldone's top bar slot it sits right of the
    // sidebar, whose logo is beside it.
    const stripAboveEverything = showTopStrip && !(stripInApp && stripSlotClaims > 0)
    const topStrip = (
        <AnnaTopStrip
            // The shell's sidebar, left of the strip, already starts with the logo.
            showLogo={stripAboveEverything && !shellSidebar}
            onLogoClick={active ? openChatFromLogo : undefined}
            showTasksStatistics={sidebarCardSwitches ? false : splitFits}
            // AT-3121: with Alldone beside the chat its actions act there, and the chat stays.
            onLeaveChat={active && !(shellOwnsSidebar && alldoneShown) ? leaveChatFromStrip : undefined}
        />
    )

    // Phones show Alldone's own bar above the chat while Alldone is not in front (AnnaPhoneBarContext).
    const phoneBarShown = mobile && active && !(visibleWorkspace && surface === 'alldone')
    const content = (
        <div
            className={`anna-shell anna-zoom-shell ${!active ? 'anna-fullscreen' : chatAlone ? 'anna-zoom-active anna-chat-only' : screenAlone ? 'anna-zoom-active anna-screen-only' : 'anna-zoom-active'} anna-mobile-${chatOnly ? 'chat' : mobilePane}${assistantWorking ? ' anna-workspace-busy' : ''}${showTopStrip ? ' anna-has-strip' : ''}${oneCard ? ' anna-one-card' : ''}${shellSidebar ? ' anna-shell-owns-sidebar' : ''}${shellOwnsSidebar ? ' anna-workspace-no-sidebar' : ''}${splitOnFold ? ' anna-on-fold' : ''}`}
            style={{
                '--anna-chat-width': `${chatWidth}px`,
                ...(splitOnFold ? { '--anna-fold-offset': `${foldOffset}px` } : {}),
                '--anna-shell-sidebar-width': `${sidebarShownExpanded ? SIDEBAR_MENU_WIDTH : SIDEBAR_MENU_COLLAPSED_WIDTH}px`,
                '--anna-shell-content-margin': `${contentMargin}px`,
                ...ANNA_THEME_VARIABLES,
            }}
            onClickCapture={interceptLink}
        >
            {/* Phones show Alldone's own bar on top in every view, with the Home button, and the
                chat header as the second line. With Alldone in front, Alldone's bar is already there. */}
            {phoneBarShown && (
                <>
                    <div className="anna-phone-bar" onClickCapture={leaveChatFromPhoneBar}>
                        <AnnaPhoneBarContext.Provider value="shell">
                            {/* AT-3356: no app sidebar in assistant mode, like on desktop, so no menu button. */}
                            <TopBarMobile showMenu={false} />
                        </AnnaPhoneBarContext.Provider>
                    </div>
                    {header}
                </>
            )}
            {stripAboveEverything && topStrip}
            {shellSidebar && (
                <div className="anna-shell-sidebar" data-testid="anna-shell-sidebar">
                    <AnnaShellSidebarRoomContext.Provider value={chatAlone}>
                        {sidebar}
                    </AnnaShellSidebarRoomContext.Provider>
                </div>
            )}
            <main className="anna-layout" ref={layout}>
                {oneCard && active && header}
                <section
                    className="anna-conversation"
                    ref={chatPane}
                    tabIndex={-1}
                    aria-label={translate('Conversation with %{assistantName}', { assistantName })}
                    aria-hidden={!active || frontPane === 'workspace'}
                    inert={!active || frontPane === 'workspace' ? '' : undefined}
                >
                    {/* AT-3308: in Both the chat card has no header; a small X floats at its top right
                        and leaves Both for Alldone alone in one click. Alldone beside the chat stays
                        mounted, so its page, scroll and open details carry over as they are
                        (`closeChat`). The right pane's own X is unchanged. */}
                    {splitSideBySide && sidebarCardSwitches && (
                        <button
                            type="button"
                            className="anna-chat-float-close"
                            aria-label={translate('Close chat')}
                            title={translate('Close chat')}
                            data-testid="anna-chat-close"
                            onClick={closeChat}
                            onKeyDown={event => {
                                // The composer cancels every Enter on the document (annaKeyboard.js).
                                if (!isEnterActivation(event)) return
                                event.preventDefault()
                                closeChat()
                            }}
                        >
                            <Icon name="x" size={16} color="currentColor" />
                        </button>
                    )}
                    {active && !visibleWorkspace && pendingNotice}
                    {active && !visibleWorkspace && navigationError && (
                        <div className="anna-error" role="alert">
                            {navigationError}
                        </div>
                    )}
                    {/* AT-3119: `visited` is set in an effect, after the first paint in assistant mode;
                        `active` covers that frame, which used to show an empty chat card. */}
                    {(visited || active) && (
                        <>
                            {/* AT-3119: no saved chat on this device yet: the chat's shape, not a blank card. */}
                            {loading && !conversation && <AnnaConversationSkeleton />}
                            {projectNotice && (
                                <div className="anna-error" role="alert">
                                    {projectNotice}
                                    <button onClick={() => setProjectNotice('')}>{translate('Dismiss')}</button>
                                </div>
                            )}
                            {error && (
                                <div className="anna-error" role="alert">
                                    {error}
                                    <button onClick={retry}>{translate('Try again')}</button>
                                </div>
                            )}
                            {offline && !conversation && (
                                <div className="anna-empty" role="status">
                                    {translate('This conversation is not available offline yet.')}
                                </div>
                            )}
                            {conversation && (
                                <AnnaAppPaneContext.Provider value={appPane}>
                                    <AnnaConversation
                                        ref={chatConversation}
                                        key={`${user.uid}/${user.defaultProjectId}`}
                                        conversation={conversation}
                                        assistant={assistant}
                                        user={user}
                                        call={call}
                                        threads={threads}
                                        otherThreads={otherThreads}
                                        onOpenProject={selectProjectFromChat}
                                        onSwitchSettled={chatSwitchSettled}
                                        resolveConversation={resolveConversation}
                                        loadEarlier={loadEarlier}
                                        hasEarlier={nextBefore != null}
                                        offline={offline}
                                        resumeRequest={browserControl ? null : resumeRequest}
                                        onResumeHandled={id =>
                                            setResumeRequest(current => (current?.id === id ? null : current))
                                        }
                                        visible={active && frontPane !== 'workspace'}
                                        active={active}
                                        onExpand={() => setMobilePane('chat')}
                                        onSendingChange={setTextBusy}
                                        onWorkStateChange={setWorkState}
                                        onBeforeSend={resumeForMessage}
                                        pageContext={chatPageContext}
                                        switching={switching}
                                        switchingProjectName={
                                            switching
                                                ? activeChoice?.name || projectsMap?.[activeProjectId]?.name || ''
                                                : ''
                                        }
                                        projectSwitch={projectSwitch}
                                        // AT-3079: navigation dividers only while Both is in front.
                                        showNavigationNotices={shownLayout === 'split'}
                                        assistantPicker={composerAssistantPicker}
                                    />
                                </AnnaAppPaneContext.Provider>
                            )}
                        </>
                    )}
                </section>
                <div
                    className={`anna-divider${dividerDragging ? ' anna-divider-dragging' : ''}`}
                    role="separator"
                    aria-label={translate('Conversation width')}
                    aria-orientation="vertical"
                    aria-valuemin={MIN_CHAT_WIDTH}
                    aria-valuemax={maxChatWidth}
                    aria-valuenow={chatWidth}
                    aria-valuetext={`${Math.round(chatWidth)}px`}
                    tabIndex={active && !chatOnly && !singlePane ? 0 : -1}
                    data-at-fold={splitOnFold ? String(atFold) : undefined}
                    onPointerDown={event => {
                        if (event.button > 0) return
                        // No text selection from the drag: in WebKit the next drag otherwise started
                        // a native drag of that selection and the divider stopped following.
                        event.preventDefault()
                        const bounds = layout.current.getBoundingClientRect()
                        dividerDrag.current = { grab: event.clientX - bounds.left - chatWidth, x: event.clientX }
                        event.currentTarget.setPointerCapture(event.pointerId)
                        setDividerDragging(true)
                    }}
                    onPointerMove={event => {
                        if (dividerDrag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
                            const bounds = layout.current.getBoundingClientRect()
                            setChatWidth(event.clientX - bounds.left - dividerDrag.current.grab)
                        }
                    }}
                    onPointerUp={event => {
                        const drag = dividerDrag.current
                        if (event.currentTarget.hasPointerCapture(event.pointerId))
                            event.currentTarget.releasePointerCapture(event.pointerId)
                        dividerDrag.current = null
                        setDividerDragging(false)
                        if (!splitOnFold || !drag || Math.abs(event.clientX - drag.x) > 8) {
                            dividerTap.current = 0
                            return
                        }
                        const now = Date.now()
                        if (now - dividerTap.current < 350) {
                            dividerTap.current = 0
                            resetToFold()
                        } else dividerTap.current = now
                    }}
                    onPointerCancel={() => {
                        dividerDrag.current = null
                        setDividerDragging(false)
                    }}
                    onLostPointerCapture={() => {
                        dividerDrag.current = null
                        setDividerDragging(false)
                    }}
                    onKeyDown={event => {
                        if (['Home', 'End'].includes(event.key)) {
                            event.preventDefault()
                            setChatWidth(event.key === 'Home' ? MIN_CHAT_WIDTH : maxChatWidth)
                        }
                        if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
                            event.preventDefault()
                            setChatWidth(chatWidth + (event.key === 'ArrowLeft' ? -20 : 20))
                        }
                    }}
                />
                <section
                    className={`anna-stage ${assistantWorking ? 'anna-stage-working' : ''}`}
                    ref={workspaceStage}
                    tabIndex={-1}
                    aria-label={translate('Alldone workspace')}
                    aria-hidden={active && !visibleWorkspace}
                    inert={active && !visibleWorkspace ? '' : undefined}
                >
                    {assistantWorking && (
                        <div className="anna-working-label" role="status">
                            <span className="anna-working-dot" aria-hidden="true" />
                            {translate('%{assistantName} is working here', { assistantName })}
                        </div>
                    )}
                    {/* In Both, the right stage has a clean header bar with the screen picker (Alldone /
                        VM / Browser / apps) centered and the close button pinned right, so the left chat
                        card uses the full height. */}
                    {splitSideBySide && (
                        <div className="anna-stage-bar">
                            <div className="anna-stage-bar-spacer" aria-hidden="true" />
                            <div className="anna-stage-bar-center">
                                <AnnaScreenPicker
                                    options={pickerOptions}
                                    value={pickerValue}
                                    views={viewOptions}
                                    view={pickerView}
                                    label={
                                        pickerValue === 'chat'
                                            ? translate('Chat')
                                            : vmSurface
                                              ? translate('VMs')
                                              : surfaceLabel
                                    }
                                    align="center"
                                    onSelect={pickInMenu}
                                    getViewport={() => rectViewport(workspaceStage.current?.getBoundingClientRect?.())}
                                />
                            </div>
                            <div className="anna-stage-bar-actions">
                                {visibleWorkspace && selectedAppView?.kind === 'iframe' && (
                                    <button
                                        type="button"
                                        className="anna-pane-toggle anna-header-open-tab"
                                        aria-label={translate('Open app in new tab')}
                                        title={translate('Open app in new tab')}
                                        data-testid="anna-app-open-in-new-tab"
                                        onClick={openSelectedAppInNewTab}
                                    >
                                        <Icon name="new-window" size={16} color="currentColor" />
                                    </button>
                                )}
                                {sidebarCardSwitches && (
                                    <button
                                        type="button"
                                        className="anna-stage-close"
                                        aria-label={translate('Close %{screen}', { screen: pickerShownLabel })}
                                        title={translate('Close %{screen}', { screen: pickerShownLabel })}
                                        data-testid="anna-screen-close"
                                        onClick={() => selectLayout('chat')}
                                    >
                                        <Icon name="x" size={16} color="currentColor" />
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                    {visibleWorkspace && pendingNotice}
                    {visibleWorkspace && navigationError && (
                        <div className="anna-error" role="alert">
                            {navigationError}
                        </div>
                    )}
                    <div
                        className={`anna-workspace ${active && surface !== 'alldone' ? 'anna-surface-hidden' : ''}`}
                        aria-hidden={active && surface !== 'alldone'}
                        inert={active && surface !== 'alldone' ? '' : undefined}
                    >
                        <div className="anna-workspace-content" ref={workspaceContent}>
                            {/* Always this provider, so the route subtree keeps its place. */}
                            <AnnaShellSidebarContext.Provider value={shellOwnsSidebar}>
                                {children}
                            </AnnaShellSidebarContext.Provider>
                            {visited && (
                                <AnnaWorkspaceReveal
                                    rootRef={workspaceContent}
                                    conversation={conversation}
                                    assistantName={assistantName}
                                    available={
                                        visibleWorkspace &&
                                        !browserControl &&
                                        !browserTakeover &&
                                        !vmSurface &&
                                        !appSurface
                                    }
                                    onOpen={openWorkspaceChange}
                                    onComplete={returnWorkspaceHome}
                                    workState={currentWorkState}
                                />
                            )}
                            {visited && (
                                <AnnaWorkspaceHighlight
                                    assistantName={assistantName}
                                    rootRef={workspaceContent}
                                    active={visibleWorkspace && surface === 'alldone'}
                                    conversation={conversation}
                                    routeId={routeId}
                                />
                            )}
                        </div>
                    </div>
                    <div
                        className={`anna-vms ${!active || !vmSurface ? 'anna-surface-hidden' : ''}`}
                        aria-hidden={!active || !vmSurface}
                        inert={!active || !vmSurface ? '' : undefined}
                        onPointerDownCapture={() => {
                            vmPointerDown.current = true
                        }}
                        onPointerUpCapture={() => {
                            vmPointerDown.current = false
                        }}
                        onPointerCancelCapture={() => {
                            vmPointerDown.current = false
                        }}
                        onPointerLeave={() => {
                            vmPointerDown.current = false
                        }}
                    >
                        {vmError && (
                            <div className="anna-error" role="alert">
                                {translate('vm_workspace_unavailable')}
                                <button onClick={retryVms}>{translate('vm_workspace_retry')}</button>
                            </div>
                        )}
                        {vmJobs.map(job => (
                            <section
                                key={job.id}
                                className={`anna-vm-surface ${selectedVmId === job.id ? 'anna-vm-selected' : ''}`}
                                aria-label={job.title}
                                aria-current={selectedVmId === job.id ? 'true' : undefined}
                                tabIndex={0}
                                onFocusCapture={() => {
                                    // Selecting another run may remove a completed panel above it.
                                    // Keep pointer targets in place until their click has finished.
                                    if (!vmPointerDown.current) selectVm(job.id)
                                }}
                                onClickCapture={() => selectVm(job.id)}
                            >
                                <AnnaVmWorkspace job={job} active={visibleWorkspace && vmSurface} />
                            </section>
                        ))}
                        {vmSurface && (!vmJobs.length || (selectedVmId && !selectedVm)) && (
                            <div className={vmJobs.length ? 'anna-error' : 'anna-empty'} role="status">
                                {translate(selectedVmId ? 'vm_workspace_unavailable' : 'No VM sessions yet')}
                            </div>
                        )}
                    </div>
                    {appViews.length > 0 && (
                        <div
                            className={`anna-apps ${!active || !selectedAppView ? 'anna-surface-hidden' : ''}`}
                            aria-hidden={!active || !selectedAppView}
                            inert={!active || !selectedAppView ? '' : undefined}
                        >
                            {appViews.map(view => (
                                <div
                                    key={view.viewId}
                                    className={`anna-app-surface ${view.viewId === selectedAppViewId ? '' : 'anna-surface-hidden'}`}
                                >
                                    {view.kind === 'iframe' ? (
                                        <EmbeddedAppFrame
                                            url={view.url}
                                            contextId={view.viewId}
                                            title={appViewLabel(view)}
                                            suspended={pendingAppHandoffs.has(view.viewId)}
                                            onNavigateAway={() => closeAppView(view.viewId)}
                                            onHandoffReady={handler => {
                                                if (handler) appCaptures.current[view.viewId] = handler
                                                else delete appCaptures.current[view.viewId]
                                            }}
                                            onLocationChange={location => {
                                                appLocations.current[view.viewId] = location
                                            }}
                                        />
                                    ) : (
                                        <McpAppFrame
                                            view={view}
                                            language={user.language}
                                            onClose={() => closeAppView(view.viewId)}
                                            onShowInline={() => showAppViewInline(view.viewId)}
                                        />
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                    {visited && (
                        <div
                            className={`anna-browser-surface ${!active || surface !== 'browser' ? 'anna-surface-hidden' : ''}`}
                            aria-hidden={!active || surface !== 'browser'}
                            inert={!active || surface !== 'browser' ? '' : undefined}
                            onPointerDownCapture={() => {
                                followedBrowser.current = null
                            }}
                            onKeyDownCapture={() => {
                                followedBrowser.current = null
                            }}
                        >
                            {browserTakeover && (
                                <div className="anna-browser-takeover">
                                    <BrowserTakeoverPanel
                                        key={browserTakeover.approval.approvalId}
                                        approval={browserTakeover.approval}
                                        workspace
                                        onFinished={() => closeBrowserTakeover(false)}
                                        onCancelled={() => closeBrowserTakeover(true)}
                                    />
                                </div>
                            )}
                            <div hidden={!!browserTakeover} inert={browserTakeover ? '' : undefined}>
                                <AnnaBrowserWorkspace
                                    ref={browserWorkspace}
                                    onPageChange={setBrowserPage}
                                    assistantName={assistantName}
                                    browser={browser}
                                    active={visibleWorkspace && surface === 'browser' && !browserTakeover}
                                    onControlChange={held => {
                                        heldBrowser.current = held
                                        if (held) followedBrowser.current = null
                                        setBrowserControl(held)
                                        if (!held && nextBrowserRef.current?.runId !== browserRef.current?.runId) {
                                            browserRef.current = nextBrowserRef.current
                                            setBrowser(nextBrowserRef.current)
                                        }
                                    }}
                                    onResume={resumeWork}
                                    onSessionEnded={returnFromBrowser}
                                />
                            </div>
                        </div>
                    )}
                </section>
            </main>
        </div>
    )
    return (
        <AnnaHomeContext.Provider value={home}>
            <AnnaBrowserTakeoverContext.Provider
                value={{ open: openBrowserTakeover, approvalId: browserTakeover?.approval.approvalId }}
            >
                <AnnaChatNavigationContext.Provider value={openChat}>
                    <AnnaSidebarCloseContext.Provider value={active && !chatOnly && !mobile ? closeChat : null}>
                        <AnnaSidebarProjectContext.Provider value={projectSelection.projectId}>
                            <AnnaWorkspaceNavigationContext.Provider value={showAlldoneNavigation}>
                                <AnnaTopStripContext.Provider value={showTopStrip}>
                                    <AnnaStripSlotContext.Provider
                                        value={stripInApp ? { strip: topStrip, claim: claimStripSlot } : null}
                                    >
                                        <AnnaPhoneLayoutContext.Provider value={mobile}>
                                            <AnnaAppShownContext.Provider value={appShown}>
                                                <AnnaSidebarModeContext.Provider value={sidebarMode}>
                                                    <AnnaPhoneBarContext.Provider
                                                        value={phoneBarShown ? 'behind' : null}
                                                    >
                                                        {content}
                                                        {/* AT-3244: outside the shell's click capture, so a
                                                    click inside the popup is the popup's own. */}
                                                        {taskChatPopup && (
                                                            <ChatUiOpenerContext.Provider
                                                                value={openChatUiPathFromPopup}
                                                            >
                                                                <TaskChatPopup
                                                                    key={taskChatPopup.key}
                                                                    projectId={taskChatPopup.projectId}
                                                                    objectType={taskChatPopup.objectType}
                                                                    objectId={taskChatPopup.objectId}
                                                                    onClose={closeTaskChatPopup}
                                                                    onOpenChat={openTaskChatFromPopup}
                                                                />
                                                            </ChatUiOpenerContext.Provider>
                                                        )}
                                                        {artifactPopup && (
                                                            <ChatUiOpenerContext.Provider
                                                                value={openChatUiPathFromPopup}
                                                            >
                                                                <ArtifactPopup
                                                                    key={artifactPopup.key}
                                                                    projectId={artifactPopup.projectId}
                                                                    artifactId={artifactPopup.artifactId}
                                                                    onClose={closeArtifactPopup}
                                                                    onOpenChat={openTaskChatFromPopup}
                                                                />
                                                            </ChatUiOpenerContext.Provider>
                                                        )}
                                                    </AnnaPhoneBarContext.Provider>
                                                </AnnaSidebarModeContext.Provider>
                                            </AnnaAppShownContext.Provider>
                                        </AnnaPhoneLayoutContext.Provider>
                                    </AnnaStripSlotContext.Provider>
                                </AnnaTopStripContext.Provider>
                            </AnnaWorkspaceNavigationContext.Provider>
                        </AnnaSidebarProjectContext.Provider>
                    </AnnaSidebarCloseContext.Provider>
                </AnnaChatNavigationContext.Provider>
            </AnnaBrowserTakeoverContext.Provider>
        </AnnaHomeContext.Provider>
    )
}
