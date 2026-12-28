import React, { useSyncExternalStore } from 'react'
import { ScrollView } from 'react-native'
import { createRoot } from 'react-dom/client'

import AnnaShell from '../../components/Anna/AnnaShell'
import SidebarAnnaButton from '../../components/SidebarMenu/SectionsTop/SidebarAnnaButton'
import { configureLastUnreadRedirect, runWithLastUnreadRedirect } from '../../components/ChatsView/lastUnreadRedirect'
import ProjectHelper from '../../components/SettingsView/ProjectsSettings/ProjectHelper'
import { ALL_TAB } from '../../components/Feeds/Utils/FeedsConstants'
import { restoreAnnaLayout, setAnnaLayout } from '../../utils/annaMode'
import { DV_TAB_ROOT_CHATS, DV_TAB_ROOT_TASKS } from '../../utils/TabNavigationConstants'
import alldoneFont from '../../assets/fonts/alldone.ttf'

// The REAL AnnaShell, bridge, redirect and redux actions; the Chats and Tasks screens below only show
// the few store fields those actions write, and "Mark as read" clears them as the listener would.
const params = new URLSearchParams(window.location.search)
const user = {
    uid: 'demo',
    homeMode: params.get('homeMode') || null,
    archivedProjectIds: [],
    templateProjectIds: [],
}
ProjectHelper.getTypeOfProject = () => 'active'
const projects = [
    { id: 'p1', index: 0, name: 'Launch', color: '#0c66ff' },
    { id: 'p2', index: 1, name: 'Family', color: '#2fb46c' },
]
const TASKS = { route: DV_TAB_ROOT_TASKS, selectedSidebarTab: DV_TAB_ROOT_TASKS }
const CHATS = { route: DV_TAB_ROOT_CHATS, selectedSidebarTab: DV_TAB_ROOT_CHATS }

let state = {
    ...TASKS,
    selectedProjectIndex: -1,
    taskViewToggleIndex: 0,
    taskViewToggleSection: 'Open',
    currentUser: user,
    loggedUser: user,
    loggedUserProjects: projects,
    chatsActiveTab: ALL_TAB,
    chatsUnreadOnly: true,
    projectChatNotifications: {
        p1: { totalFollowed: 1, totalUnfollowed: 0 },
        p2: { totalFollowed: 1, totalUnfollowed: 0 },
    },
}
const listeners = new Set()
const update = patch => {
    state = { ...state, ...patch }
    listeners.forEach(listener => listener())
}
const reduce = action => {
    switch (action.type) {
        case 'Switch project':
            return { selectedProjectIndex: action.index }
        case 'Store current user':
            return { currentUser: action.currentUser }
        case 'Set selected sidebar tab':
            return { selectedSidebarTab: action.tab, route: action.tab }
        case 'Set task view toggle index':
            return { taskViewToggleIndex: action.taskViewToggleIndex }
        case 'Set task view toggle section':
            return { taskViewToggleSection: action.taskViewToggleSection }
        case 'Set chats active tab':
            return { chatsActiveTab: action.chatsActiveTab }
        case 'Set chats unread only':
            return { chatsUnreadOnly: action.unreadOnly }
        case 'Navigate to all projects tasks':
            return { ...TASKS, selectedProjectIndex: -1, ...action.options }
        default:
            return {}
    }
}
const store = {
    getState: () => state,
    subscribe: listener => {
        listeners.add(listener)
        return () => listeners.delete(listener)
    },
    dispatch: actions => update(Object.assign({}, ...[actions].flat().map(reduce))),
}
restoreAnnaLayout()
configureLastUnreadRedirect(store)

const clear = id =>
    update({
        projectChatNotifications: {
            ...state.projectChatNotifications,
            [id]: { totalFollowed: 0, totalUnfollowed: 0 },
        },
    })
window.__fixture = {
    // Visit a task list, then Chats: the way the last task list is remembered.
    openChatsFrom: ({ index = -1, section = 'Open' } = {}, chatsIndex = -1) => {
        update({ ...TASKS, selectedProjectIndex: index, taskViewToggleSection: section })
        update({ ...CHATS, selectedProjectIndex: chatsIndex, chatsActiveTab: ALL_TAB, chatsUnreadOnly: true })
    },
    setLayout: setAnnaLayout,
    finishSlowClear: null,
}
const markAsRead = id =>
    runWithLastUnreadRedirect([id], () => {
        if (!params.has('slow')) return clear(id)
        return new Promise(resolve => {
            window.__fixture.finishSlowClear = () => {
                clear(id)
                resolve()
            }
        })
    })

const text = { font: '15px Arial', color: '#334155' }
const pageTitle = screen => {
    const project = projects[state.selectedProjectIndex]
    return `${screen} · ${project ? project.name : 'All Projects'}`
}
function Screen() {
    useSyncExternalStore(store.subscribe, store.getState)
    if (state.route === DV_TAB_ROOT_TASKS)
        return (
            <div data-testid="tasks" style={text}>
                <h1 style={{ font: '24px Arial' }}>{pageTitle('Tasks')}</h1>
                <p style={{ color: '#0c66ff' }}>{state.taskViewToggleSection}</p>
                {['Prepare the release notes', 'Answer the partner', 'Plan the week'].map(name => (
                    <p key={name} style={{ borderBottom: '1px solid #edf0f4', padding: '10px 0' }}>
                        ○ &nbsp; {name}
                    </p>
                ))}
            </div>
        )
    const shown = projects.filter(({ index }) => [-1, index].includes(state.selectedProjectIndex))
    const unread = ({ id }) => {
        const { totalFollowed, totalUnfollowed } = state.projectChatNotifications[id]
        return totalFollowed + totalUnfollowed
    }
    return (
        <div data-testid="chats" style={text}>
            <h1 style={{ font: '24px Arial' }}>{pageTitle('Chats')}</h1>
            <p style={{ color: '#0c66ff' }}>Unread</p>
            {shown.filter(unread).map(({ id, name, color }) => (
                <div key={id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 0' }}>
                    <span style={{ width: 10, height: 10, borderRadius: 5, background: color }} />
                    <span style={{ flex: 1 }}>
                        {name}: {unread({ id })} unread message
                    </span>
                    <button data-testid={`read-${id}`} onClick={() => markAsRead(id)}>
                        Mark as read
                    </button>
                </div>
            ))}
        </div>
    )
}

createRoot(document.getElementById('root')).render(
    <>
        <style>{`@font-face { font-family: alldone; src: url("${alldoneFont}") format("truetype"); }`}</style>
        <AnnaShell routeId="fixture-chats">
            <div style={{ width: 200, paddingTop: 80 }}>
                <SidebarAnnaButton />
            </div>
            <ScrollView
                style={{ flex: 1, minWidth: 0, backgroundColor: 'white' }}
                contentContainerStyle={{ padding: 32 }}
            >
                <Screen />
            </ScrollView>
        </AnnaShell>
    </>
)
