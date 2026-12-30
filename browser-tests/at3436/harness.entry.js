/**
 * AT-3436 harness — the selected project's line and the "All projects" line start at their left padding
 * on every screen size.
 *
 * Mounts the REAL `ProjectHeader` ("● Alldone Product ▾ • 👤 ▾ … workflow ⋮") with the real redux store in
 * the "Anna on top" sidebar mode, whose lines carry the picker arrows, plus the section card below it as
 * the task board shows it. With `view` it mounts the REAL `AllProjectsLine` instead, with the props and the
 * right-hand actions that view gives it (Notes: none, Chats: archive and mark as read, tasks: the time to
 * work, "Plan my day" and ⋮; Goals and Contacts pass the same props as Notes). Nothing talks to Firebase: the harness env has no project, and run.js aborts
 * every request that is not to its own server.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { View } from 'react-native'
import { Provider, useSelector } from 'react-redux'

import store from '../../redux/store'
import {
    setSelectedSidebarTab,
    setTaskViewToggleSection,
    switchProject,
    toggleSmallScreenNavigation,
} from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import { installEscapeStack } from '../../utils/escapeStack'
import { setLanguage } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'
import { DV_TAB_ROOT_CHATS, DV_TAB_ROOT_NOTES, DV_TAB_ROOT_TASKS } from '../../utils/TabNavigationConstants'
import NavigationService from '../../utils/NavigationService'
import { colors } from '../../components/styles/global'
import ProjectHeader from '../../components/TaskListView/Header/ProjectHeader'
import AllProjectsLine from '../../components/TaskListView/Header/AllProjectsLine/AllProjectsLine'
import ArchiveUnreadEmailsButton from '../../components/ChatsView/ArchiveUnreadEmailsButton'
import UnreadTriageMarkAsRead from '../../components/ChatsView/UnreadTriage/UnreadTriageMarkAsRead'
import {
    UnreadEmailArchiveProvider,
    useRegisterUnreadLinkedEmails,
} from '../../components/ChatsView/unreadEmailArchiveContext'

initFirebase(() => {})

const UID = 'user-1'
const PHOTO =
    'data:image/svg+xml;base64,' +
    btoa(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18"><rect width="18" height="18" fill="#c98b5f"/><circle cx="9" cy="7" r="3.5" fill="#fff"/><path d="M2 18a7 7 0 0 1 14 0z" fill="#fff"/></svg>'
    )
const NAMES = [
    ['p-short', 'DCDS', '#F5E663'],
    ['p-product', 'Alldone Product', '#7F6CF9'],
    ['p-long', 'Internationale Produktentwicklung und Kundenbetreuung für den gesamten europäischen Markt', '#5EC2B7'],
]
const projects = NAMES.map(([id, name, color], index) => ({
    id,
    index,
    name,
    color,
    userIds: [UID],
    globalAssistantIds: [],
    isTemplate: false,
    isGuide: false,
    sortIndexByUser: { [UID]: NAMES.length - index },
}))
const ids = projects.map(project => project.id)
const user = {
    uid: UID,
    displayName: 'Karsten',
    email: 'test@example.test',
    photoURL: PHOTO,
    photoURL50: PHOTO,
    photoURL300: PHOTO,
    defaultProjectId: ids[0],
    projectIds: ids,
    realProjectIds: ids,
    realTemplateProjectIds: [],
    realGuideProjectIds: [],
    realArchivedProjectIds: [],
    realSharedProjectIds: [],
    archivedProjectIds: [],
    templateProjectIds: [],
    guideProjectIds: [],
    isAnonymous: false,
    numberTodayTasks: 10,
    sidebarNavigationMode: 'sectionsTop',
    // A workflow step in every project, so the line carries the workflow button.
    workflow: Object.fromEntries(ids.map(id => [id, { step1: { reviewerUid: UID, description: 'Review' } }])),
}

let root = null
let navigations = []
NavigationService.navigate = (name, params) => navigations.push({ name, projectId: params?.project?.id })

const SelectedLine = () => {
    const [index, setIndex] = React.useState(store.getState().selectedProjectIndex)
    React.useEffect(() => store.subscribe(() => setIndex(store.getState().selectedProjectIndex)), [])
    const project = projects[index]
    return project ? (
        <ProjectHeader
            projectIndex={project.index}
            projectId={project.id}
            showWorkflowTag={true}
            showTaskMore={true}
            showRootSectionNavigation={true}
        />
    ) : null
}

const LINKED_EMAILS = [{ key: 'mail-1', projectId: ids[0], commentId: 'c1' }]
const UnreadEmailPreview = () => {
    useRegisterUnreadLinkedEmails('chat-1', ids[0], LINKED_EMAILS)
    return null
}

// As in TasksSections, the switch of the grouping replaces the board, and this line with it.
const TaskBoardLine = () => {
    const byTime = useSelector(state => !!state.loggedUser.showAllProjectsByTime)
    return <AllProjectsLine key={byTime ? 'time' : 'project'} bottomSpacing={8} showMeetingTime />
}

// The same props and actions as NotesView, ChatsView and OpenTasksViewAllProjects.
const ALL_PROJECTS_VIEWS = {
    notes: {
        tab: DV_TAB_ROOT_NOTES,
        line: () => <AllProjectsLine showActions={false} bottomSpacing={8} />,
    },
    chats: {
        tab: DV_TAB_ROOT_CHATS,
        line: () => (
            <UnreadEmailArchiveProvider>
                <UnreadEmailPreview />
                <AllProjectsLine
                    showActions={false}
                    bottomSpacing={8}
                    customRight={
                        <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
                            <ArchiveUnreadEmailsButton containerStyle={{ marginRight: 8 }} />
                            <UnreadTriageMarkAsRead projectIds={ids} userId={UID} />
                        </View>
                    }
                />
            </UnreadEmailArchiveProvider>
        ),
    },
    tasks: {
        tab: DV_TAB_ROOT_TASKS,
        line: () => <TaskBoardLine />,
    },
    workflow: { tab: DV_TAB_ROOT_TASKS, section: 'Workflow', line: () => <TaskBoardLine /> },
    done: { tab: DV_TAB_ROOT_TASKS, section: 'Done', line: () => <TaskBoardLine /> },
}

const MEETING_VIEW = {
    status: 'ready',
    workingHours: { start: '09:00', end: '18:00', isDefault: false },
    windowMinutes: 540,
    meetingMinutes: 150,
    meetingCount: 3,
    freeMinutes: 90,
    remainingWindowMinutes: 235,
    remainingMeetingMinutes: 145,
    remainingFromMs: new Date().setHours(14, 5, 0, 0),
    workdayPhase: 'during',
    syncStatus: 'synced',
    workBlockCount: 0,
}

// `lineWidth` is the width the task board leaves for the line; `mobile` the app's navigation breakpoint.
window.__render = ({
    language = 'de',
    mode = 'light',
    selectedIndex = 1,
    view = null,
    mobile,
    lineWidth,
    margin = 8,
    byTime = false,
}) => {
    navigations = []
    window.__backendCalls.length = 0
    window.__meetingView = MEETING_VIEW
    window.__planMode = 'none'
    const allProjects = ALL_PROJECTS_VIEWS[view]
    setLanguage(language)
    setColorModePreference(mode)
    store.dispatch({ type: 'Store logged user', loggedUser: { ...user, showAllProjectsByTime: byTime } })
    store.dispatch({ type: 'Store current user', currentUser: user })
    store.dispatch({
        type: 'Set projects initial data',
        projectsArray: projects,
        projectsMap: Object.fromEntries(projects.map(project => [project.id, project])),
        projectUsers: Object.fromEntries(ids.map(id => [id, [user]])),
        projectWorkstreams: Object.fromEntries(ids.map(id => [id, []])),
        projectContacts: Object.fromEntries(ids.map(id => [id, []])),
        projectAssistants: Object.fromEntries(ids.map(id => [id, []])),
    })
    store.dispatch(setSelectedSidebarTab(allProjects ? allProjects.tab : DV_TAB_ROOT_TASKS))
    store.dispatch(setTaskViewToggleSection(allProjects?.section || 'Open'))
    store.dispatch(toggleSmallScreenNavigation(mobile))
    store.dispatch(switchProject(allProjects ? -1 : selectedIndex))
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    root.render(
        <Provider store={store}>
            <View style={{ padding: margin, backgroundColor: colors.Surface, minHeight: '100vh' }}>
                <View nativeID="host" style={{ width: lineWidth }}>
                    {allProjects ? allProjects.line() : <SelectedLine />}
                </View>
            </View>
        </Provider>
    )
}

window.__state = () => ({
    selectedIndex: store.getState().selectedProjectIndex,
    byTime: !!store.getState().loggedUser.showAllProjectsByTime,
    backendCalls: window.__backendCalls,
    navigations,
})

const box = node => {
    if (!node) return null
    const r = node.getBoundingClientRect()
    return { left: r.left, right: r.right, width: r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }
}
const isIcon = node => getComputedStyle(node).fontFamily.includes('alldone')
const scrollOverflow = () => document.documentElement.scrollWidth - window.innerWidth

window.__measureAllProjects = () => {
    const title = document.querySelector('[data-testid="all-projects-line-title"]')
    const actions = document.querySelector('[data-testid="all-projects-line-actions"]')
    const texts = [...title.querySelectorAll('div[dir="auto"]')]
    const [name, ...others] = texts.filter(node => !isIcon(node) && node.textContent)
    return {
        line: box(title.parentElement),
        avatar: box(title.firstElementChild),
        name: box(name),
        nameText: name.textContent,
        truncated: name.scrollWidth > name.clientWidth,
        arrow: box(texts.find(isIcon)),
        otherTexts: others.map(node => node.textContent),
        actions: box(actions),
        buttons: [...actions.querySelectorAll('[aria-label], [role="button"], [tabindex="0"]')].map(node => ({
            label: node.getAttribute('aria-label') || node.textContent,
            ...box(node),
        })),
        scrollOverflow: scrollOverflow(),
    }
}

// The ⋯ menu: its entries from top to bottom, and the two grouping options.
window.__menu = () => {
    const group = document.querySelector('[role="radiogroup"]')
    const title = [...document.querySelectorAll('div[dir="auto"]')].find(node =>
        ['Weitere Optionen', 'More options', 'Más opciones'].includes(node.textContent)
    )
    return {
        open: !!title,
        options: [...(group?.querySelectorAll('[role="radio"]') || [])].map(node => ({
            label: node.getAttribute('aria-label'),
            checked: node.getAttribute('aria-checked') === 'true',
            icons: [...node.querySelectorAll('div[dir="auto"]')].filter(isIcon).length,
            ...box(node),
            onScreen:
                node.getBoundingClientRect().top >= 0 && node.getBoundingClientRect().bottom <= window.innerHeight,
        })),
        items: title
            ? [...title.parentElement.parentElement.querySelectorAll('div[dir="auto"]')]
                  .filter(node => !isIcon(node) && node.textContent.length > 1 && node !== title)
                  .map(node => node.textContent)
            : [],
    }
}

window.__measure = () => {
    const line = document.querySelector('[data-testid="project-line"]')
    const title = line.querySelector('[data-testid="project-and-user-data"]')
    const texts = [...title.querySelectorAll('div[dir="auto"]')]
    const names = projects.map(project => project.name)
    const name = texts.find(node => names.includes(node.textContent))
    const arrows = texts.filter(isIcon)
    const image = title.querySelector('img')
    const actions = title.nextElementSibling
    return {
        line: box(line),
        dot: box(name.previousElementSibling),
        name: box(name),
        truncated: name.scrollWidth > name.clientWidth,
        arrow: box(arrows[0]),
        user: box(image),
        userArrow: box(arrows[1]),
        workflow: box(line.querySelector('[aria-label="Workflow"]')),
        actions: box(actions),
        scrollOverflow: scrollOverflow(),
    }
}

installEscapeStack()
Promise.all([document.fonts.load('16px Roboto-Medium'), document.fonts.load('20px alldone')]).then(() => {
    window.__ready = true
})
