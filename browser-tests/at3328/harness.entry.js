/**
 * AT-3328 browser harness: the task chat tab takes the compact header while its text field is in use.
 *
 * Mounts the chat tab of the task detailed view the way `TaskDetailedView` composes it: the REAL
 * `Header` (full / compact through `isFullscreen`), the REAL `NavigationBar` (hidden in the compact
 * layout), the REAL workflow bar and the REAL `ChatBoard` with `expandOnInputFocus` — and through it
 * the real `ChatInput`, `CustomTextInput3` (Quill 2) and `MessageItem`s. The DV's `isFullscreen`
 * state lives here, exactly as in TaskDetailedView. Only data reads are replaced (setup.js); every
 * request that is not to the local harness server is aborted by run.js. All content is synthetic.
 *
 * Query: `?mobile` (phone layout flags), `&expand=0` (the DV does not opt in: the behaviour before
 * AT-3328, for comparison captures).
 */
import 'setimmediate'
import React, { useState } from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setLanguage } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'
import { colors, CONTENT_MARGIN } from '../../components/styles/global'
import {
    DV_TAB_TASK_BACKLINKS,
    DV_TAB_TASK_CHAT,
    DV_TAB_TASK_NOTE,
    DV_TAB_TASK_PROPERTIES,
    DV_TAB_TASK_UPDATES,
} from '../../utils/TabNavigationConstants'
import Header from '../../components/TaskDetailedView/Header/Header'
import NavigationBar from '../../components/NavigationBar/NavigationBar'
import TaskChatWorkflowControls from '../../components/TaskDetailedView/TaskChatWorkflowControls'
import ChatBoard from '../../components/ChatsView/ChatDV/ChatBoard'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import bold from '../../assets/fonts/Roboto-Bold.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const params = new URLSearchParams(window.location.search)
const mobile = params.has('mobile')
const expand = params.get('expand') !== '0'
setColorModePreference('light')
setLanguage('de')

const style = document.createElement('style')
style.textContent = [
    ['Roboto-Regular', regular],
    ['Roboto-Medium', medium],
    ['Roboto-Bold', bold],
    ['alldone', icons],
]
    .map(([family, url]) => `@font-face{font-family:${family};src:url('${url}')}`)
    .concat(['#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}'])
    .join('\n')
document.head.append(style)

const PROJECT_ID = 'proj-1'
const UID = 'user-1'
const user = {
    uid: UID,
    displayName: 'Demo User',
    email: 'demo@example.com',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: PROJECT_ID,
    activeProjects: [PROJECT_ID],
    inactiveProjects: [],
    projectIds: [PROJECT_ID],
    archivedProjectIds: [],
    templateProjectIds: [],
    guideProjectIds: [],
    isAnonymous: false,
    gold: 1234,
    noticeAboutTheBotBehavior: true,
    premium: { status: 'premium' },
    sidebarExpanded: !mobile,
}
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: {
        id: PROJECT_ID,
        name: 'Demo-Projekt',
        color: '#0c66ff',
        isShared: false,
        parentTemplateId: null,
        userIds: [UID],
        globalAssistantIds: [],
        assistantId: 'cto',
    },
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [{ uid: 'cto', displayName: 'Demo CTO', photoURL50: '', isAssistant: true }],
})
store.dispatch({ type: 'Set selected nav item', navItem: DV_TAB_TASK_CHAT })
store.dispatch({ type: 'Toggle small screen navigation', smallScreenNavigation: mobile })
store.dispatch({ type: 'Toggle small screen', smallScreen: mobile })
store.dispatch({ type: 'Toggle middle screen', isMiddleScreen: false })

const task = {
    id: 'task-1',
    name: 'Demo-App: Release vorbereiten',
    extendedName: 'Demo-App: Release vorbereiten',
    userId: UID,
    userIds: [UID],
    creatorId: UID,
    assistantId: 'cto',
    isPublicFor: [0, UID],
    estimations: {},
    humanReadableId: 'DEMO-42',
    recurrence: 'never',
    isAssistantEnabled: false,
}
const TABS = [DV_TAB_TASK_CHAT, DV_TAB_TASK_PROPERTIES, DV_TAB_TASK_NOTE, DV_TAB_TASK_BACKLINKS, DV_TAB_TASK_UPDATES]

// TaskDetailedView's chat tab, with its `isFullscreen` state and `hideNavigationBar` rule.
function TaskChatTab() {
    const [isFullscreen, setFullscreen] = useState(false)
    window.__isFullscreen = isFullscreen
    return (
        <View style={{ flex: 1, flexDirection: 'row' }}>
            {!mobile && (
                <View nativeID="app-sidebar" style={{ width: 200, padding: 16, backgroundColor: '#2f3a4f' }}>
                    <TouchableOpacity nativeID="sidebar-link" onPress={() => {}}>
                        <Text style={{ color: '#ffffff' }}>Seitenleiste</Text>
                    </TouchableOpacity>
                </View>
            )}
            <View
                nativeID="task-dv"
                style={{
                    width: 0,
                    flexGrow: 1,
                    backgroundColor: colors.Surface,
                    paddingHorizontal: mobile ? 16 : CONTENT_MARGIN,
                }}
            >
                <View style={{ flexDirection: 'column', flex: 1 }}>
                    <View nativeID="task-header">
                        <Header
                            projectId={PROJECT_ID}
                            task={task}
                            assistantId="cto"
                            setAssistantId={() => {}}
                            navigation={null}
                            isFullscreen={isFullscreen}
                            setFullscreen={setFullscreen}
                            updateObjectState={() => {}}
                        />
                    </View>
                    <View style={{ flex: 1 }}>
                        {!isFullscreen && (
                            <View nativeID="task-nav" style={mobile ? { marginHorizontal: -16 } : undefined}>
                                <NavigationBar isSecondary tabs={TABS} />
                            </View>
                        )}
                        <TaskChatWorkflowControls projectId={PROJECT_ID} task={task} />
                        <ChatBoard
                            chat={{ id: task.id, type: 'tasks' }}
                            projectId={PROJECT_ID}
                            chatTitle={task.name}
                            assistantId="cto"
                            setAssistantId={() => {}}
                            objectType="tasks"
                            parentObject={task}
                            members={[]}
                            isFullscreen={isFullscreen}
                            setFullscreen={setFullscreen}
                            expandOnInputFocus={expand}
                        />
                    </View>
                </View>
            </View>
        </View>
    )
}

const container = document.getElementById('root')
Promise.resolve()
    .then(() => initFirebase(() => {}))
    .catch(() => {})
    .then(() => {
        createRoot(container).render(
            <Provider store={store}>
                <TaskChatTab />
            </Provider>
        )
        window.__ready = true
    })

const rect = element => {
    if (!element) return null
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height, top: y, bottom: y + height }
}

// The thread scroller: the scrollable element that holds the messages.
const findThreadScroller = () => {
    const first = findMessageNodes()[0]
    let node = first && first.parentElement
    while (node && node !== document.body) {
        if (node.scrollHeight - node.clientHeight > 1 && /(auto|scroll)/.test(getComputedStyle(node).overflowY))
            return node
        node = node.parentElement
    }
    return null
}
const findMessageNodes = () => {
    const nodes = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let text
    // Message bodies render word by word; climb from the first word to the paragraph that holds
    // the whole "Nachricht N: …" line.
    while ((text = walker.nextNode())) {
        if (text.textContent.trim() !== 'Nachricht') continue
        let el = text.parentElement
        while (el && !/^Nachricht \d+:/.test(el.textContent.trim())) el = el.parentElement
        if (el && !nodes.includes(el)) nodes.push(el)
    }
    return nodes
}

let editorIdentity = 0
// What the user sees: where the thread starts, whether the tab bar is there, focus, caret, draft,
// and whether the composer is still the same DOM (never remounted).
window.__layout = () => {
    const scroller = findThreadScroller()
    const editor = document.querySelector('.ql-editor')
    if (editor && !editor.__harnessId) editor.__harnessId = ++editorIdentity
    const active = document.activeElement
    const selection = window.getSelection()
    const distanceFromBottom = scroller ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : null
    return {
        compact: !!window.__isFullscreen,
        navVisible: !!document.getElementById('task-nav'),
        headerHeight: Math.round(rect(document.getElementById('task-header'))?.height || 0),
        threadTop: scroller ? Math.round(scroller.getBoundingClientRect().top) : null,
        threadHeight: scroller ? Math.round(scroller.clientHeight) : null,
        scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
        distanceFromBottom: distanceFromBottom === null ? null : Math.round(distanceFromBottom),
        composerTop: editor ? Math.round(editor.getBoundingClientRect().top) : null,
        editorFocused: !!editor && (active === editor || editor.contains(active)),
        editorId: editor ? editor.__harnessId : null,
        draft: editor ? editor.textContent : null,
        caretOffset:
            selection && selection.anchorNode && editor && editor.contains(selection.anchorNode)
                ? selection.anchorOffset
                : null,
        ready: !!editor && editor.getAttribute('contenteditable') === 'true' && findMessageNodes().length >= 20,
    }
}
window.__setThreadScrollTop = value => {
    const scroller = findThreadScroller()
    if (scroller) scroller.scrollTop = value
}
window.__threadMetrics = () => {
    const scroller = findThreadScroller()
    return scroller
        ? { scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight, scrollTop: scroller.scrollTop }
        : null
}
window.__threadRect = () => rect(findThreadScroller())
window.__rectOfId = id => rect(document.getElementById(id))
window.__editorRect = () => rect(document.querySelector('.ql-editor'))
// The message whose bottom is closest above the composer: the one that must not move.
window.__messageAboveComposer = () => {
    const scroller = findThreadScroller()
    if (!scroller) return null
    const bottom = scroller.getBoundingClientRect().bottom
    const candidates = findMessageNodes()
        .map(el => ({ text: el.textContent.slice(0, 13), box: el.getBoundingClientRect() }))
        .filter(entry => entry.box.bottom <= bottom && entry.box.top >= scroller.getBoundingClientRect().top)
    const last = candidates[candidates.length - 1]
    return last ? { text: last.text, top: Math.round(last.box.top) } : null
}
window.__messageTop = text => {
    const el = findMessageNodes().find(node => node.textContent.startsWith(text))
    return el ? Math.round(el.getBoundingClientRect().top) : null
}
// Records, every animation frame, the layout and the top of a given message, to catch a flicker or
// a jump that a before/after check misses.
window.__startTimeline = text => {
    const samples = []
    let running = true
    const tick = () => {
        if (!running) return
        samples.push({ compact: !!window.__isFullscreen, messageTop: window.__messageTop(text) })
        requestAnimationFrame(tick)
    }
    // One sample now, before the action runs: headless Chromium may not paint again until after it.
    samples.push({ compact: !!window.__isFullscreen, messageTop: window.__messageTop(text) })
    requestAnimationFrame(tick)
    window.__stopTimeline = () => {
        running = false
        return samples
    }
}
