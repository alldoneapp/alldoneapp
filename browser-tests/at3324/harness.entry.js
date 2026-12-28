/**
 * AT-3324 browser harness — the inline task editor's action bar at narrow widths.
 *
 * Renders the REAL add-task line (`NewTaskSection` -> `EditTask`) and a REAL existing task
 * (`TaskItem`, opened into `EditTask` by a click) inside a list column whose width `run.js`
 * controls, with the responsive redux flags derived exactly the way `AppNavigator` derives them
 * (`getResponsiveLayoutState`). `run.js` measures the action bar and every button in it.
 *
 * Query string:
 *   colPad   horizontal padding of the list column on each side (px), default 16
 *   dark     1 = dark theme (as in the report's screenshot)
 * Synthetic data only: no backend is reached (placeholder Firebase config, nothing resolves).
 */
import 'setimmediate'
import React from 'react'
import { View, Text } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import NewTaskSection from '../../components/TaskListView/OpenTasksView/NewTaskSection'
import TaskItem from '../../components/TaskListView/TaskItem'
import { getResponsiveLayoutState } from '../../utils/responsiveLayout'
import { OPEN_STEP, RECURRENCE_NEVER, TASK_ASSIGNEE_USER_TYPE } from '../../components/TaskListView/Utils/TasksHelper'
import { TASK_PRIORITY_NONE } from '../../utils/TaskPriority'
import { ESTIMATION_0_MIN } from '../../utils/EstimationHelper'
import { FEED_PUBLIC_FOR_ALL } from '../../components/Feeds/Utils/FeedsConstants'
import { TASK_EXECUTION_MODE_WORKFLOW } from '../../utils/taskExecutionMode'

const PROJECT_ID = 'proj-1'
const UID = 'user-1'
const params = new URLSearchParams(window.location.search)
const COLUMN_PADDING = Number(params.get('colPad') || 16)

const user = {
    uid: UID,
    displayName: 'Erika Muster',
    email: 'erika@example.test',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: PROJECT_ID,
    activeProjects: [PROJECT_ID],
    inactiveProjects: [],
    projectIds: [PROJECT_ID],
    isAnonymous: false,
}

store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: { id: PROJECT_ID, name: 'Familie', color: '#ff6eb4', isShared: false, parentTemplateId: null },
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [],
})

// Same flags AppNavigator dispatches; it measures its outer View, which sits inside <body>'s
// safe-area padding, so the harness passes the body's content width.
const applyResponsiveFlags = () => {
    const width = document.body.clientWidth
    const state = getResponsiveLayoutState({ width })
    store.dispatch([
        { type: 'Toggle small screen', smallScreen: state.smallScreen },
        { type: 'Toggle middle screen', isMiddleScreen: state.isMiddleScreen },
        { type: 'Toggle small screen navigation', smallScreenNavigation: state.smallScreenNavigation },
    ])
    window.__flags = { width, smallScreen: state.smallScreen, isMiddleScreen: state.isMiddleScreen }
}
applyResponsiveFlags()
window.addEventListener('resize', applyResponsiveFlags)

const NOW = Date.now()
const existingTask = {
    id: 'task-1',
    done: false,
    inDone: false,
    name: 'Spätzle bei Johanna abklären',
    extendedName: 'Spätzle bei Johanna abklären',
    description: '',
    userId: UID,
    userIds: [UID],
    currentReviewerId: UID,
    observersIds: [],
    dueDateByObserversIds: {},
    estimationsByObserverIds: {},
    stepHistory: [OPEN_STEP],
    hasStar: '#FFFFFF',
    priority: TASK_PRIORITY_NONE,
    created: NOW,
    creatorId: UID,
    dueDate: NOW,
    completed: null,
    isPrivate: false,
    isPublicFor: [FEED_PUBLIC_FOR_ALL],
    parentId: null,
    isSubtask: false,
    subtaskIds: [],
    subtaskNames: [],
    recurrence: RECURRENCE_NEVER,
    recurrenceOriginalDueDate: null,
    recurrenceBaseDateOverride: null,
    lastEditorId: UID,
    lastEditionDate: NOW,
    linkBack: '',
    estimations: { [OPEN_STEP]: ESTIMATION_0_MIN },
    comments: [],
    commentsData: null,
    genericData: null,
    sortIndex: 'harness-sort-index',
    linkedParentNotesIds: [],
    linkedParentTasksIds: [],
    linkedParentContactsIds: [],
    linkedParentProjectsIds: [],
    linkedParentGoalsIds: [],
    linkedParentSkillsIds: [],
    linkedParentAssistantIds: [],
    parentDone: false,
    suggestedBy: null,
    parentGoalId: null,
    parentGoalIsPublicFor: null,
    goalSuggestion: null,
    noteId: null,
    containerNotesIds: [],
    calendarData: null,
    gmailData: null,
    timesPostponed: 0,
    timesFollowed: 0,
    timesDoneInExpectedDay: 0,
    timesDone: 0,
    isPremium: false,
    lockKey: '',
    assigneeType: TASK_ASSIGNEE_USER_TYPE,
    executionMode: TASK_EXECUTION_MODE_WORKFLOW,
    assistantId: '',
    autoEstimation: null,
    completedTime: null,
    autoFollowUpManaged: false,
    autoFollowUpType: null,
    autoFollowUpContactId: null,
    autoFollowUpStatusId: null,
}

function ExistingTaskLine() {
    const dismissibleRef = React.useRef(null)
    const taskItemRef = React.useRef({ onCheckboxPress: () => {} })
    const [, setInEditMode] = React.useState(false)
    return (
        <View nativeID="existing-task-line">
            <TaskItem
                projectId={PROJECT_ID}
                task={existingTask}
                dismissibleRef={dismissibleRef}
                taskItemRef={taskItemRef}
                subtaskList={[]}
                showSubTaskList={false}
                toggleSubTaskList={() => {}}
                setInEditMode={setInEditMode}
                setShowSubTaskIndicator={() => {}}
                checked={false}
            />
        </View>
    )
}

function Harness() {
    return (
        <View style={{ flex: 1, paddingHorizontal: COLUMN_PADDING, paddingTop: 12 }} nativeID="list-column">
            <Text
                style={{
                    fontSize: 12,
                    letterSpacing: 2,
                    opacity: 0.7,
                    marginBottom: 8,
                    color: 'var(--ad-text-03, #8a94a6)',
                }}
            >
                HEUTE · FREITAG · 2 AUFGABEN
            </Text>
            <View nativeID="new-task-anchor">
                <NewTaskSection
                    projectId={PROJECT_ID}
                    instanceKey="harness"
                    dateIndex={0}
                    hideParentGoalButton={true}
                    expandTasksList={() => {}}
                />
            </View>
            <View style={{ height: 24 }} />
            <ExistingTaskLine />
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

const box = node => {
    const r = node.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
}

/**
 * Geometry of every open editor's action bar: the bar (the row that holds the two button groups),
 * the editor card around it, and every pressable control inside the bar. The bar is found from the
 * DOM (the parent of the element holding the Save/Add button), not from a testID the fix adds, so
 * the same measurement runs against the unfixed build.
 */
// react-native-web renders TouchableOpacity as a focusable div (tabindex) without a role.
const PRESSABLE = '[tabindex], [role="button"], button'
const pressablesIn = root =>
    [...root.querySelectorAll(PRESSABLE)]
        .filter(node => !node.parentElement.closest(PRESSABLE) || !root.contains(node.parentElement.closest(PRESSABLE)))
        .filter(node => {
            const r = node.getBoundingClientRect()
            return r.width > 0 && r.height > 0
        })
        .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)

window.__actionBars = () => {
    const editors = [...document.querySelectorAll('.ql-editor')]
    return editors.map(editor => {
        // Walk up to the EditTask root: the first ancestor with a later child (the action bar)
        // that holds at least three pressable controls and not the editor itself.
        let card = editor
        let bar = null
        while (card && card !== document.body) {
            card = card.parentElement
            const rows = card ? [...card.children] : []
            const candidate = rows.find(row => !row.contains(editor) && pressablesIn(row).length >= 3)
            if (candidate) {
                bar = candidate
                break
            }
        }
        if (!bar) return null
        const buttons = pressablesIn(bar).map(node => ({
            ...box(node),
            label: node.getAttribute('aria-label') || node.textContent.trim(),
        }))
        return {
            card: box(card),
            bar: box(bar),
            barScrollWidth: bar.scrollWidth,
            barClientWidth: bar.clientWidth,
            buttons,
        }
    })
}
