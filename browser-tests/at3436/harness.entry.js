/**
 * AT-3436 harness — the selected project's line starts at its left padding on every screen size.
 *
 * Mounts the REAL `ProjectHeader` ("● Alldone Product ▾ • 👤 ▾ … workflow ⋮") with the real redux store in
 * the "Anna on top" sidebar mode, whose lines carry the picker arrows, plus the section card below it as
 * the task board shows it. Nothing talks to Firebase: the harness env has no project, and run.js aborts
 * every request that is not to its own server.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { View } from 'react-native'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { setSelectedSidebarTab, switchProject, toggleSmallScreenNavigation } from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import { installEscapeStack } from '../../utils/escapeStack'
import { setLanguage } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'
import { DV_TAB_ROOT_TASKS } from '../../utils/TabNavigationConstants'
import NavigationService from '../../utils/NavigationService'
import { colors } from '../../components/styles/global'
import ProjectHeader from '../../components/TaskListView/Header/ProjectHeader'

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

// `lineWidth` is the width the task board leaves for the line; `mobile` the app's navigation breakpoint.
window.__render = ({ language = 'de', mode = 'light', selectedIndex = 1, mobile, lineWidth, margin = 8 }) => {
    navigations = []
    setLanguage(language)
    setColorModePreference(mode)
    store.dispatch({ type: 'Store logged user', loggedUser: user })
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
    store.dispatch(setSelectedSidebarTab(DV_TAB_ROOT_TASKS))
    store.dispatch(toggleSmallScreenNavigation(mobile))
    store.dispatch(switchProject(selectedIndex))
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    root.render(
        <Provider store={store}>
            <View style={{ padding: margin, backgroundColor: colors.Surface, minHeight: '100vh' }}>
                <View nativeID="host" style={{ width: lineWidth }}>
                    <SelectedLine />
                </View>
            </View>
        </Provider>
    )
}

window.__state = () => ({ selectedIndex: store.getState().selectedProjectIndex, navigations })

window.__measure = () => {
    const line = document.querySelector('[data-testid="project-line"]')
    const title = line.querySelector('[data-testid="project-and-user-data"]')
    const box = node => {
        if (!node) return null
        const r = node.getBoundingClientRect()
        return { left: r.left, right: r.right, width: r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }
    }
    const texts = [...title.querySelectorAll('div[dir="auto"]')]
    const isIcon = node => getComputedStyle(node).fontFamily.includes('alldone')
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
        scrollOverflow: document.documentElement.scrollWidth - window.innerWidth,
    }
}

installEscapeStack()
Promise.all([document.fonts.load('16px Roboto-Medium'), document.fonts.load('20px alldone')]).then(() => {
    window.__ready = true
})
