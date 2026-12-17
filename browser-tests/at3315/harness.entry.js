/**
 * AT-3315 harness — the ONE "time + Plan my day" button in the REAL All projects line.
 *
 * Mounts the real `AllProjectsLine` (avatar, "All projects", grouping toggle, the plan button, the
 * menu) with the real redux store and translations, at a given line width, for one meeting-view
 * scenario and one plan state. The planning dialog and the plan menu behind the button are real
 * too. Synthetic data only; the harness env has no Firebase project and run.js aborts every
 * request that is not to its own server.
 */
import 'setimmediate'
import React from 'react'
import moment from 'moment'
import { createRoot } from 'react-dom/client'
import { View } from 'react-native'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { setOpenTasksMap, toggleSmallScreenNavigation } from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import { installEscapeStack } from '../../utils/escapeStack'
import { setLanguage } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'
import { colors } from '../../components/styles/global'
import AllProjectsLine from '../../components/TaskListView/Header/AllProjectsLine/AllProjectsLine'

initFirebase()

const UID = 'user-1'
const NAMES = [
    ['p-product', 'Alldone Product', '#E969A8'],
    ['p-client', 'Client work', '#F5A623'],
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

// Today's tasks: "a" and "b" are the two planned tasks still open ("Plan 2/5 left"); the rest gives
// the dialog something to propose.
const today = moment().startOf('day').add(8, 'hours').valueOf()
let sortIndex = 100000
const task = (projectId, id, name, fields = {}) => ({
    id,
    projectId,
    name,
    dueDate: today,
    priority: 'none',
    timesPostponed: 0,
    estimations: { [-1]: 30 },
    sortIndex: sortIndex--,
    parentId: null,
    done: false,
    inDone: false,
    isPublicFor: [0],
    userId: UID,
    currentReviewerId: UID,
    ...fields,
})
const TASKS = {
    'p-product': [
        ['a', 'Review MR for AT-3315', { priority: 'must_do', estimations: { [-1]: 45 } }],
        ['b', 'Write release notes', { priority: 'should_do' }],
        ['t3', 'Triage support inbox', { estimations: { [-1]: 60 } }],
        ['t4', 'Fix login flicker', { estimations: { [-1]: 90 }, timesPostponed: 2 }],
        ['t5', 'Update roadmap doc', {}],
    ],
    'p-client': [
        ['c1', 'Workshop agenda', { estimations: { [-1]: 60 } }],
        ['c2', 'Proposal for Werkbank', { priority: 'could_do', estimations: { [-1]: 120 } }],
        ['c3', 'Update CRM', { estimations: { [-1]: 15 } }],
    ],
    'p-private': [
        ['h1', 'Kita forms', {}],
        ['h2', 'Book Bürgeramt appointment', { estimations: { [-1]: 15 } }],
    ],
}

const at = (hours, minutes) => moment().startOf('day').add(hours, 'hours').add(minutes, 'minutes').valueOf()
const HOURS = { start: '09:00', end: '18:00', isDefault: false }
const READY = {
    status: 'ready',
    workingHours: HOURS,
    windowMinutes: 540,
    meetingMinutes: 150,
    meetingCount: 3,
    freeMinutes: 90,
    remainingWindowMinutes: 235,
    remainingMeetingMinutes: 145,
    remainingFromMs: at(14, 5),
    workdayPhase: 'during',
    syncStatus: 'synced',
    workBlockCount: 0,
}
export const VIEWS = {
    ready: READY,
    zero: { ...READY, freeMinutes: 0, remainingMeetingMinutes: 235 },
    after: { ...READY, freeMinutes: 0, remainingWindowMinutes: 0, remainingMeetingMinutes: 0, workdayPhase: 'after' },
    calLoading: { status: 'calendarLoading', workingHours: HOURS, windowMinutes: 540, workdayPhase: 'during' },
    syncing: { ...READY, syncStatus: 'syncing' },
    failed: { ...READY, syncStatus: 'failed' },
    unavailable: { status: 'calendarUnavailable', workingHours: HOURS, windowMinutes: 540 },
    nocal: { status: 'noCalendar', workingHours: { ...HOURS, isDefault: true }, windowMinutes: 540 },
    settingsLoading: { status: 'loading' },
}

let root = null

window.__render = ({
    language = 'de',
    mode = 'light',
    scenario = 'ready',
    plan = 'none',
    lineWidth = null,
    mobile = window.innerWidth < 768,
} = {}) => {
    setLanguage(language)
    setColorModePreference(mode)
    window.__meetingView = VIEWS[scenario]
    window.__planMode = plan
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
    Object.entries(TASKS).forEach(([projectId, list]) =>
        store.dispatch(
            setOpenTasksMap(
                projectId,
                Object.fromEntries(list.map(([id, name, fields]) => [id, task(projectId, id, name, fields)]))
            )
        )
    )
    store.dispatch(toggleSmallScreenNavigation(mobile))
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    root.render(
        <Provider store={store}>
            <View style={{ padding: 16, backgroundColor: colors.Surface, minHeight: '100vh' }}>
                <View nativeID="line" style={lineWidth ? { width: lineWidth } : { width: '100%' }}>
                    <AllProjectsLine showMeetingTime={true} />
                </View>
            </View>
        </Provider>
    )
}

installEscapeStack()
Promise.all([document.fonts.load('16px Roboto-Medium'), document.fonts.load('20px alldone')]).then(() => {
    window.__ready = true
})
