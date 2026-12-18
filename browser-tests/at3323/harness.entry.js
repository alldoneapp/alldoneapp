/**
 * AT-3323 browser harness — entry point.
 *
 * Renders the REAL note detailed view body (`Sections`: Header + NavigationBar + NoteEditorContainer
 * + NotesEditorView + EditorToolbar + Quill 2) with the real redux store, next to a stand-in app
 * sidebar. Only the note's local copy and its collaboration socket are fakes (fakes.js); every
 * Firestore/Storage request the real modules make goes to a placeholder project and is aborted by
 * run.js, so nothing leaves the machine.
 *
 * Query string: `?mobile` (phone layout flags), `?tablet`.
 */
import 'setimmediate'
import React from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import Sections from '../../components/NotesView/NotesDV/Sections'
import { DV_TAB_NOTE_EDITOR } from '../../utils/TabNavigationConstants'

const PROJECT_ID = 'proj-1'
const UID = 'user-1'
const params = new URLSearchParams(window.location.search)
const mobile = params.has('mobile')
const tablet = params.has('tablet')

const user = {
    uid: UID,
    displayName: 'Test User',
    email: 't@e.st',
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
    sidebarExpanded: !mobile,
}
const project = {
    id: PROJECT_ID,
    name: 'Proj',
    color: '#0c66ff',
    isShared: false,
    parentTemplateId: null,
    userIds: [UID],
}

store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project,
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [],
})
store.dispatch({ type: 'Set selected nav item', navItem: DV_TAB_NOTE_EDITOR })
store.dispatch({ type: 'Toggle small screen navigation', smallScreenNavigation: mobile })
store.dispatch({ type: 'Toggle small screen', smallScreen: mobile })
store.dispatch({ type: 'Toggle middle screen', isMiddleScreen: mobile || tablet })
store.dispatch({ type: 'Toggle middle screen Note DV', isMiddleScreenNoteDV: mobile || tablet })

const NOW = Date.now()
const note = {
    id: 'note-1',
    title: 'Quarterly planning notes',
    extendedTitle: 'Quarterly planning notes',
    preview: 'Paragraph 1',
    creatorId: UID,
    userId: UID,
    isPrivate: false,
    isPublicFor: [0],
    followersIds: [UID],
    hasStar: '#FFFFFF',
    created: NOW,
    lastEditionDate: NOW,
    lastEditorId: UID,
    views: 0,
    linkedParentNotesIds: [],
    linkedParentTasksIds: [],
    linkedParentContactsIds: [],
    linkedParentProjectsIds: [],
    linkedParentGoalsIds: [],
    linkedParentSkillsIds: [],
    linkedParentAssistantIds: [],
    linkedParentsInTitleIds: {},
    linkedParentsInContentIds: {},
    stickyData: { days: 0, stickyEndDate: 0 },
    assistantId: '',
    parentObject: null,
    isVisibleInFollowedFor: [UID],
    shared: false,
}

function Harness() {
    return (
        <View style={{ flex: 1, flexDirection: 'row' }}>
            {!mobile && (
                <View nativeID="app-sidebar" style={{ width: 200, padding: 16, backgroundColor: '#2f3a4f' }}>
                    <TouchableOpacity nativeID="sidebar-link" onPress={() => {}}>
                        <Text style={{ color: '#ffffff' }}>Sidebar link</Text>
                    </TouchableOpacity>
                </View>
            )}
            <View nativeID="note-dv" style={{ width: 0, flexGrow: 1, paddingHorizontal: mobile ? 16 : 0 }}>
                <Sections projectId={PROJECT_ID} note={note} project={project} navigation={null} />
            </View>
        </View>
    )
}

const container = document.getElementById('root')
initFirebase(() => {})
    .catch(() => {})
    .then(() => {
        createRoot(container).render(
            <Provider store={store}>
                <Harness />
            </Provider>
        )
        window.__ready = true
    })

const rect = element => {
    if (!element) return null
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height, top: y, bottom: y + height }
}

const findCanvasScroller = () => {
    const wrapper = document.getElementById(`${note.id}ParentScroll`)
    if (!wrapper) return null
    const candidates = [wrapper, ...wrapper.querySelectorAll('*')]
    return candidates.find(node => node.scrollHeight - node.clientHeight > 1 && node.clientHeight > 0) || null
}

// What the user sees: where the writing canvas starts and how tall it is, whether the header's
// tag row is there, and what has focus.
window.__layout = () => {
    const scroller = findCanvasScroller()
    const editor = document.querySelector('.ql-editor')
    const active = document.activeElement
    return {
        canvasTop: scroller ? Math.round(scroller.getBoundingClientRect().top) : null,
        canvasHeight: scroller ? Math.round(scroller.clientHeight) : null,
        scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
        editorFocused: !!editor && (active === editor || editor.contains(active)),
        activeTag: active
            ? `${active.tagName.toLowerCase()}${active.className ? '.' + String(active.className).split(' ')[0] : ''}`
            : null,
        ready: !!editor && editor.getAttribute('contenteditable') === 'true' && editor.textContent.length > 100,
    }
}
window.__setCanvasScrollTop = value => {
    const scroller = findCanvasScroller()
    if (scroller) scroller.scrollTop = value
}
window.__rectOf = selector => rect(document.querySelector(selector))
window.__rectOfId = id => rect(document.getElementById(id))
// The rect of a word in the note, to click/tap the text itself.
window.__textPoint = word => {
    const editor = document.querySelector('.ql-editor')
    const scroller = findCanvasScroller()
    const visible = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
        const index = node.textContent.indexOf(word)
        if (index < 0) continue
        const range = document.createRange()
        range.setStart(node, index)
        range.setEnd(node, index + word.length)
        const box = range.getBoundingClientRect()
        if (box.top < Math.max(0, visible.top) + 4 || box.bottom > Math.min(window.innerHeight, visible.bottom) - 4)
            continue
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    }
    return null
}

// Scroll the canvas so the paragraph holding `word` sits in its middle (for fonts that wrap more).
window.__revealText = word => {
    const scroller = findCanvasScroller()
    const block = [...document.querySelectorAll('.ql-editor > *')].find(node => node.textContent.includes(word))
    if (!scroller || !block) return false
    const offset = block.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    scroller.scrollTop += offset - scroller.clientHeight / 2
    return true
}

// Records the canvas top every animation frame, to catch a flicker a before/after check misses.
window.__startTimeline = () => {
    const samples = []
    let running = true
    const tick = () => {
        if (!running) return
        const scroller = findCanvasScroller()
        if (scroller) samples.push(Math.round(scroller.getBoundingClientRect().top))
        requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    window.__stopTimeline = () => {
        running = false
        return samples
    }
}
