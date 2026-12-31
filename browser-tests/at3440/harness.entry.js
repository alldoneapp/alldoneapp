/**
 * AT-3440 harness: a tapped task opens the All projects list at its row and leaves the focus task alone.
 *
 * REAL: the redux store, OpenTasksViewAllProjects with its lazy project loading, MainSection,
 * CalendarSection, the task rows, the task pill with its preview, the widget's launch handler and the
 * scroll to the row. `openTaskInList` below stands in for AnnaShell's `showFocusTask` (AnnaShell.test.js
 * covers that one). Task data is synthetic (handler.js, preview.js); nothing can reach Firebase.
 */
import 'setimmediate'
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ScrollView, View } from 'react-native'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import {
    setSelectedSidebarTab,
    setTaskShownInList,
    switchProject,
    toggleSmallScreenNavigation,
} from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import {
    AMOUNT_TASKS_INDEX,
    CALENDAR_TASK_INDEX,
    MAIN_TASK_INDEX,
    NOT_PARENT_GOAL_INDEX,
    TODAY_DATE,
} from '../../utils/backends/openTasks'
import { setLanguage } from '../../i18n/TranslationService'
import { DV_TAB_ROOT_TASKS } from '../../utils/TabNavigationConstants'
import { followIosWidgetLaunch } from '../../utils/iosWidgetLaunch'
import { registerAnnaHome } from '../../components/Anna/annaHomeBridge'
import { scrollToTaskWhenShown } from '../../components/Anna/annaFocusTaskScroll'
import AnnaFocusTask from '../../components/Anna/AnnaFocusTask'
import TasksHelper from '../../components/TaskListView/Utils/TasksHelper'
import OpenTasksViewAllProjects from '../../components/TaskListView/OpenTasksView/OpenTasksViewAllProjects'
import '../../components/Anna/anna.css'

initFirebase(() => {})
setLanguage('de')

const UID = 'user-1'
const COLORS = ['#7F6CF9', '#5EC2B7', '#F5A623', '#E66B6B', '#4C8BF5', '#9B59B6', '#2ECC71', '#C0C5D0']
// Eight projects; the last one holds the task tapped below, behind its own "show more".
const projects = COLORS.map((color, index) => ({
    id: `p${index + 1}`,
    index,
    name: `Projekt ${index + 1}`,
    color,
    userIds: [UID],
    globalAssistantIds: [],
    isTemplate: false,
    isGuide: false,
    sortIndexByUser: { [UID]: COLORS.length - index },
}))
const ids = projects.map(({ id }) => id)
const params = new URLSearchParams(window.location.search)
const focusTaskId = params.has('noFocus') ? '' : 'p1-1'
const user = {
    uid: UID,
    displayName: 'Test',
    email: 'test@example.test',
    photoURL: '',
    defaultProjectId: 'p1',
    projectIds: ids,
    realProjectIds: ids,
    realTemplateProjectIds: [],
    realGuideProjectIds: [],
    realArchivedProjectIds: [],
    realSharedProjectIds: [],
    archivedProjectIds: [],
    templateProjectIds: [],
    guideProjectIds: [],
    unlockedKeysByGuides: [],
    isAnonymous: false,
    numberTodayTasks: 10,
    workflow: {},
    apisConnected: {},
    inFocusTaskId: focusTaskId,
    inFocusTaskProjectId: focusTaskId && 'p1',
}
const each = action => Object.fromEntries(ids.map(id => [id, action(id)]))
store.dispatch({ type: 'Store logged user', loggedUser: user })
store.dispatch({ type: 'Store current user', currentUser: user })
store.dispatch({
    type: 'Set projects initial data',
    projectsArray: projects,
    projectsMap: Object.fromEntries(projects.map(project => [project.id, project])),
    projectUsers: each(() => [user]),
    projectWorkstreams: each(() => []),
    projectContacts: each(() => []),
    projectAssistants: each(() => []),
})

const task = (id, name, extra) => ({ ...TasksHelper.getNewDefaultTask(true), id, name, extendedName: name, ...extra })
const tasksOf = projectId =>
    Array.from({ length: projectId === 'p8' ? 14 : 8 }, (_, index) =>
        task(`${projectId}-${index + 1}`, `Aufgabe ${index + 1} in Projekt ${projectId.slice(1)}`)
    )
const meetings = Array.from({ length: 5 }, (_, index) =>
    task(`meeting-${index + 1}`, `Termin ${index + 1}`, {
        calendarData: {
            email: 'test@example.test',
            start: { dateTime: `2026-12-31T${10 + index}:00:00+01:00` },
            end: { dateTime: `2026-12-31T${10 + index}:30:00+01:00` },
        },
    })
)
window.__loaded = []
window.__days = each(projectId => {
    const day = [TODAY_DATE, 0, 0, [], [], [], [], [], [], [], [], []]
    day[MAIN_TASK_INDEX] = [[NOT_PARENT_GOAL_INDEX, tasksOf(projectId)]]
    if (projectId === 'p8') day[CALENDAR_TASK_INDEX] = [[NOT_PARENT_GOAL_INDEX, meetings]]
    day[AMOUNT_TASKS_INDEX] = projectId === 'p8' ? 19 : 8
    return [day]
})
const lastDay = window.__days.p8[0]
window.__preview = [
    {
        projectId: 'p8',
        sections: [
            {
                type: 'main',
                key: 'main',
                hasGoals: false,
                goals: [{ key: '-', goal: null, tasks: lastDay[MAIN_TASK_INDEX][0][1].slice(11, 13) }],
            },
        ],
    },
]
store.dispatch([
    { type: 'Set task in focus', taskInFocus: focusTaskId ? window.__days.p1[0][MAIN_TASK_INDEX][0][1][0] : null },
    setSelectedSidebarTab(DV_TAB_ROOT_TASKS),
    toggleSmallScreenNavigation(window.innerWidth < 768),
    switchProject(-1),
])

const Harness = () => {
    const board = useRef(null)
    const [listShown, setListShown] = useState(false)
    const openTaskInList = target => {
        store.dispatch(setTaskShownInList(target))
        setListShown(true)
        scrollToTaskWhenShown(board.current, target)
    }
    React.useLayoutEffect(() => registerAnnaHome({ openTaskInList, isAppShown: () => listShown }))
    return (
        <View style={{ height: '100vh' }}>
            <div
                className="anna-shell"
                style={{ padding: 8, height: 56, flexShrink: 0, boxSizing: 'border-box', width: '100%' }}
            >
                <AnnaFocusTask amount={75} onOpen={openTaskInList} onShowAll={() => setListShown(true)} />
            </div>
            <div ref={board} style={{ flex: 1, minHeight: 0, display: 'flex' }}>
                <ScrollView testID="board" style={{ flex: 1 }}>
                    {listShown && <OpenTasksViewAllProjects />}
                </ScrollView>
            </div>
        </View>
    )
}

window.__tapWidgetTask = (projectId, taskId) => followIosWidgetLaunch({ target: 'task', projectId, taskId, ageMs: 50 })
window.__leaveList = () => window.__root.render(null)
window.__state = taskId => {
    const { loggedUser, optimisticFocusActive, taskShownInList } = store.getState()
    const pane = document.querySelector('[data-testid="board"]').getBoundingClientRect()
    const row = document.querySelector(`[data-anna-object-id="${taskId}"]`)?.getBoundingClientRect()
    const shown = [...document.querySelectorAll('[data-anna-object-type="task"]')].map(n => n.dataset.annaObjectId)
    return {
        focus: loggedUser.inFocusTaskId,
        optimisticFocusActive,
        taskShownInList,
        first: shown[0],
        lastProject: shown.filter(id => id.startsWith('p8-') || id.startsWith('meeting-')),
        offCentre: row ? Math.round((row.top + row.bottom) / 2 - (pane.top + pane.bottom) / 2) : null,
        visible: !!row && row.top >= pane.top && row.bottom <= pane.bottom,
    }
}
window.__root = createRoot(document.getElementById('root'))
window.__root.render(
    <Provider store={store}>
        <Harness />
    </Provider>
)
