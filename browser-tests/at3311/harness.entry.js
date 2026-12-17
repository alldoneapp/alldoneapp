/**
 * AT-3311 harness — the project line of a list view selects its project from anywhere on the line.
 *
 * Mounts the REAL `ProjectHeader` (the coloured "DCDS ▾ • Karsten ▾ … ⋮" line) with the real redux
 * store, once per project as the All projects list draws it (`?list`), or once for the selected
 * project (`selected`). Each line is wrapped in the real `ProjectPostponeSwipe`, as
 * OpenTasksByProject does for the logged user's own tasks. Nothing talks to Firebase: the harness
 * env has no project, and run.js aborts every request that is not to its own server.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { View } from 'react-native'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { switchProject, toggleSmallScreenNavigation } from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import { installEscapeStack } from '../../utils/escapeStack'
import { setLanguage } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'
import { colors } from '../../components/styles/global'
import ProjectHeader from '../../components/TaskListView/Header/ProjectHeader'
import { ALL_PROJECTS_INDEX } from '../../components/SettingsView/ProjectsSettings/ProjectHelper'

initFirebase()

const UID = 'user-1'
const NAMES = [
    ['p-dcds', 'DCDS', '#F5E663'],
    ['p-product', 'Alldone Product', '#E969A8'],
    ['p-private', 'Privat', '#5EC2B7'],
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
    photoURL: '',
    photoURL50: '',
    photoURL300: '',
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
}

let root = null

// What OpenTasksByProject draws: the list of project lines while All projects is selected, or the
// selected project's own line.
const Lines = () => {
    const [selectedIndex, setSelectedIndex] = React.useState(store.getState().selectedProjectIndex)
    React.useEffect(() => store.subscribe(() => setSelectedIndex(store.getState().selectedProjectIndex)), [])
    const shown = selectedIndex === ALL_PROJECTS_INDEX ? projects : projects.filter(p => p.index === selectedIndex)
    return (
        <View style={{ width: '100%', maxWidth: 860 }}>
            {shown.map(project => (
                <View key={project.id} nativeID={`line-${project.id}`} style={{ marginBottom: 28 }}>
                    <ProjectHeader
                        projectIndex={project.index}
                        projectId={project.id}
                        showWorkflowTag={true}
                        showTaskMore={true}
                        allowProjectPostpone={true}
                    />
                </View>
            ))}
        </View>
    )
}

window.__render = ({ language = 'de', mode = 'light', selectedIndex = ALL_PROJECTS_INDEX } = {}) => {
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
    store.dispatch(toggleSmallScreenNavigation(window.innerWidth < 768))
    store.dispatch(switchProject(selectedIndex))
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    root.render(
        <Provider store={store}>
            <View style={{ padding: 24, backgroundColor: colors.Surface, minHeight: '100vh' }}>
                <Lines />
            </View>
        </Provider>
    )
}

window.__selectedIndex = () => store.getState().selectedProjectIndex
window.__selectedProjectId = () => {
    const { selectedProjectIndex, loggedUserProjects } = store.getState()
    return loggedUserProjects[selectedProjectIndex]?.id || null
}

installEscapeStack()
Promise.all([document.fonts.load('16px Roboto-Medium'), document.fonts.load('20px alldone')]).then(() => {
    window.__ready = true
})
