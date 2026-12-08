/**
 * AT-3235 browser harness — the "General tasks" header in context.
 *
 * One project card built from REAL components:
 *   ProjectSection (card surface, border and background contexts)
 *     ProjectHeader (the card's project line; `?ctx=single` adds the selected-project navigation)
 *     TaskHierarchyGroup → GoalItemPresentation (inParentGoal, 0%) + NewTaskSection + TaskItem
 *     TaskHierarchyGroup → <header under test> + NewTaskSection + TaskItems
 * `?ctx=embedded` renders the same groups WITHOUT a project card (the assistant-profile timeline
 * passes `embedded` to ProjectSection, so no card and no project line show the project's name).
 *
 * `?variant=`:
 *   real      the app's GeneralTasksHeader, through the real SwipeableGeneralTasksHeader
 *   a | b | c design mockups, rendered here only (see MOCKUPS below), in the same swipe slot
 * `?w=<px>` project column width, `?theme=dark`, `?lang=de|en`.
 *
 * The "HEUTE • DIENSTAG" band is a stand-in (the real one reads a filtered task store that this
 * harness does not build). Synthetic data only; run.js aborts every request that does not go to
 * the local server.
 */
import 'setimmediate'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { switchProject, toggleMiddleScreen, toggleSmallScreenNavigation } from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import { setLanguage, translate } from '../../i18n/TranslationService'
import { PLAN_STATUS_PREMIUM } from '../../components/Premium/PremiumHelper'
import TaskItem from '../../components/TaskListView/TaskItem'
import GoalItemPresentation from '../../components/GoalsView/GoalItemPresentation'
import NewTaskSection from '../../components/TaskListView/OpenTasksView/NewTaskSection'
import SwipeableGeneralTasksHeader from '../../components/TaskListView/OpenTasksView/SwipeableGeneralTasksHeader'
import ProjectHeader from '../../components/TaskListView/Header/ProjectHeader'
import ProjectSection, { ProjectSectionBody } from '../../components/TaskListView/ProjectSection'
import {
    TaskHierarchyGroup,
    taskHierarchyStyles,
    useProjectSectionBorder,
    useTaskHierarchyBackground,
} from '../../components/TaskListView/TaskHierarchy'
import GlobalModalsContainerRootView from '../../components/UIComponents/GlobalModalsContainerRootView'
import { OPEN_STEP, RECURRENCE_NEVER, TASK_ASSIGNEE_USER_TYPE } from '../../components/TaskListView/Utils/TasksHelper'
import { TASK_PRIORITY_NONE } from '../../utils/TaskPriority'
import { ESTIMATION_0_MIN } from '../../utils/EstimationHelper'
import { FEED_PUBLIC_FOR_ALL } from '../../components/Feeds/Utils/FeedsConstants'
import { TASK_EXECUTION_MODE_WORKFLOW } from '../../utils/taskExecutionMode'
import { GOAL_BOX_BACKGROUND, PROJECT_COLOR_BLUE, PROJECT_COLOR_SYSTEM } from '../../Themes/Modern/ProjectColors'
import { setColorModePreference } from '../../Themes/colorMode'
import globalStyles, { colors } from '../../components/styles/global'
import { taskPresentationLayout } from '../../components/TaskListView/TaskItem/TaskPresentation/TaskPresentationLayout'

const params = new URLSearchParams(window.location.search)
const WIDTH = params.has('w') ? Number(params.get('w')) : 860
const LANGUAGE = params.get('lang') || 'de'
const VARIANT = params.get('variant') || 'real'
const CTX = params.get('ctx') || 'all'
if (params.get('theme') === 'dark') setColorModePreference('dark')

const PROJECT_ID = 'proj-1'
const PROJECT_COLOR = PROJECT_COLOR_BLUE
const UID = 'user-1'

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
    isAnonymous: false,
    language: LANGUAGE,
    premium: { status: PLAN_STATUS_PREMIUM },
    unlockedKeysByGuides: [],
    templateProjectIds: [],
    archivedProjectIds: [],
    guideProjectIds: [],
}

setLanguage(LANGUAGE)
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: {
        id: PROJECT_ID,
        index: 0,
        name: 'Alldone Product',
        color: PROJECT_COLOR,
        isShared: false,
        parentTemplateId: null,
        userIds: [UID],
        goalMilestonesConfig: { mode: 'linear' },
    },
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [],
})
store.dispatch(toggleMiddleScreen(true))
if (WIDTH > 0 && WIDTH < 600) store.dispatch(toggleSmallScreenNavigation(true))
// Single project: the selected project's card; All projects: one card of the list.
if (CTX === 'single') store.dispatch(switchProject(0))

const NOW = Date.now()

const GOAL = {
    id: 'goal-1',
    extendedName:
        'Admin Panel with Top Users by Activity (with Time Filter), Balancing options of XP, Prices // Remove Users who dont have access to their accounts anymore',
    name: 'Admin Panel with Top Users by Activity',
    ownerId: UID,
    assigneesIds: [UID],
    assigneesCapacity: { [UID]: 'CAPACITY_NONE' },
    assigneesReminderDate: { [UID]: NOW },
    progress: 0,
    dynamicProgress: 0,
    hasStar: '#FFFFFF',
    progressByDoneMilestone: {},
    completionMilestoneDate: NOW + 6 * 86400000,
    startingMilestoneDate: NOW - 30 * 86400000,
    dateByDoneMilestone: {},
    parentDoneMilestoneIds: [],
    timesPostponed: 0,
    description: '',
    isPublicFor: [FEED_PUBLIC_FOR_ALL],
    commentsData: null,
    noteId: null,
    lockKey: '',
    sortIndexByMilestone: {},
}

// Mirrors TasksHelper.getNewDefaultTask (the factory itself asks Firestore for a sort index).
const makeTask = (id, name, extra = {}) => ({
    id,
    done: false,
    inDone: false,
    name,
    extendedName: name,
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
    sortIndex: `harness-sort-${id}`,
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
    ...extra,
})

const GOAL_TASKS = [
    makeTask('goal-task', 'Clean up data we may no longer need (e.g. delete inactive test accounts)', {
        parentGoalId: GOAL.id,
        humanReadableId: 'AT-9001',
    }),
]
const GENERAL_TASKS = [
    makeTask('general-1', 'Reduce verbose Cloud Functions logging volume to cut logging costs', {
        humanReadableId: 'AT-9002',
        description: 'Synthetic',
    }),
    makeTask('general-2', 'Move the staging project to a single region', { humanReadableId: 'AT-9003' }),
]
window.__generalTaskIds = GENERAL_TASKS.map(task => task.id)
window.__store = store
window.__projectName = 'Alldone Product'

function TaskLine({ task }) {
    const dismissibleRef = React.useRef(null)
    const taskItemRef = React.useRef({ onCheckboxPress: () => {} })
    const [, setInEditMode] = React.useState(false)
    return (
        <View nativeID={`line-${task.id}`} style={taskPresentationLayout.listContainer}>
            <TaskItem
                projectId={PROJECT_ID}
                task={task}
                dismissibleRef={dismissibleRef}
                taskItemRef={taskItemRef}
                subtaskList={[]}
                showSubTaskList={false}
                toggleSubTaskList={() => {}}
                setInEditMode={setInEditMode}
                setShowSubTaskIndicator={() => {}}
                checked={false}
                inParentGoal={!!task.parentGoalId}
            />
        </View>
    )
}

const generalLabel = () => translate('General tasks')
const projectName = () => store.getState().loggedUserProjectsMap?.[PROJECT_ID]?.name || 'Alldone Product'

// ---- MOCKUPS (design options; rendered here only) ----------------------------------------------

// Option A — lightweight section label + subtle divider. No row frame, no goal inset.
function MockA() {
    const border = useProjectSectionBorder()
    const surface = useTaskHierarchyBackground()
    return (
        <View testID="general-tasks-header" style={[mock.aRow, { backgroundColor: surface }]}>
            <Text style={mock.aText} numberOfLines={1}>
                {generalLabel()}
            </Text>
            <View style={[mock.aDivider, border && { backgroundColor: border }]} />
        </View>
    )
}

// Option B — compact labeled band: small label + secondary project name on a tinted strip.
function MockB() {
    const border = useProjectSectionBorder()
    const tint = PROJECT_COLOR_SYSTEM[PROJECT_COLOR].PROJECT_ITEM_SECTION_HEADER
    return (
        <View
            testID="general-tasks-header"
            style={[mock.bRow, { backgroundColor: tint }, border && { borderBottomColor: border }]}
        >
            <Text style={mock.bText} numberOfLines={1}>
                <Text style={mock.bLabel}>{generalLabel()}</Text>
                <Text style={mock.bProject}>{`  ·  ${projectName()}`}</Text>
            </Text>
        </View>
    )
}

// Option C — the pre-AT-3217 treatment, copied from git (05e6b90bf8^ GeneralTasksHeader.js):
// goal-row geometry, tinted 61px progress column with an empty 52x32 box.
function MockC() {
    const border = useProjectSectionBorder()
    const surface = useTaskHierarchyBackground()
    const barColor = PROJECT_COLOR_SYSTEM[PROJECT_COLOR].PROJECT_GOAL_BAR
    const boxBorder = PROJECT_COLOR_SYSTEM[PROJECT_COLOR].PROJECT_GOAL_BOX_BORDER
    return (
        <View testID="general-tasks-header" style={[mock.cRow, { borderColor: barColor, backgroundColor: surface }]}>
            <View style={[mock.cBlockContainer, { backgroundColor: barColor }]}>
                <View style={[mock.cBlock, { borderColor: boxBorder }]} />
            </View>
            <Text style={mock.cText} numberOfLines={1}>
                {generalLabel()}: {projectName()}
            </Text>
            <View
                pointerEvents="none"
                style={[taskHierarchyStyles.goalRowOutline, border && { borderColor: border }]}
            />
        </View>
    )
}

const mock = StyleSheet.create({
    aRow: { minHeight: 36, justifyContent: 'flex-end', paddingHorizontal: 8, paddingTop: 8 },
    aText: { ...globalStyles.subtitle2, color: colors.Text02, minWidth: 0 },
    aDivider: { height: 1, marginTop: 5, backgroundColor: '#DDE4EB' },
    bRow: {
        minHeight: 32,
        justifyContent: 'center',
        paddingHorizontal: 8,
        borderTopLeftRadius: 7,
        borderTopRightRadius: 7,
        borderBottomWidth: 1,
        borderBottomColor: '#DDE4EB',
        marginBottom: 4,
    },
    bText: { ...globalStyles.caption2, color: colors.Text03, minWidth: 0 },
    bLabel: { ...globalStyles.caption1, color: colors.Text02 },
    bProject: { ...globalStyles.caption2, color: colors.Text03 },
    cRow: {
        minHeight: 40,
        paddingRight: 4,
        alignItems: 'stretch',
        borderWidth: 1,
        borderTopLeftRadius: 7,
        borderTopRightRadius: 7,
        borderRadius: 4,
        flexDirection: 'row',
        width: '100%',
    },
    cBlockContainer: {
        alignSelf: 'stretch',
        alignItems: 'flex-start',
        borderRadius: 4,
        borderTopLeftRadius: 7,
        flexDirection: 'row',
        paddingLeft: 4,
        paddingRight: 5,
        paddingTop: 3,
    },
    cBlock: { width: 52, height: 32, borderRadius: 4, borderWidth: 2, backgroundColor: GOAL_BOX_BACKGROUND },
    cText: { ...globalStyles.body1, color: colors.Text01, marginLeft: 7, flex: 1, minWidth: 0, alignSelf: 'center' },
})

const MOCKUPS = { a: MockA, b: MockB, c: MockC }

function GeneralHeaderUnderTest() {
    if (VARIANT === 'real') {
        return (
            <SwipeableGeneralTasksHeader
                projectId={PROJECT_ID}
                taskList={GENERAL_TASKS}
                dateIndex={0}
                instanceKey="harness"
            />
        )
    }
    const Mock = MOCKUPS[VARIANT]
    return <Mock />
}

// GoalItemPresentation learns its linked-task count from a Firestore listener; the network is cut.
const seedGoalRow = row => {
    if (!row) return
    const seed = () => row.state.tasksAmount !== 1 && row.setStateIfMounted({ tasksAmount: 1 })
    seed()
    const timer = setInterval(seed, 50)
    setTimeout(() => clearInterval(timer), 1500)
}

// Stand-in for OpenTasksDateHeader (same overline style, Grey100 band, project accent tint).
function DateBand() {
    const tint = PROJECT_COLOR_SYSTEM[PROJECT_COLOR].PROJECT_ITEM_SECTION_HEADER
    return (
        <View style={{ paddingTop: 8, paddingBottom: 8 }}>
            <View style={{ height: 24, borderRadius: 4, justifyContent: 'center', backgroundColor: tint }}>
                <Text style={[globalStyles.overline, { color: colors.Text02, paddingLeft: 20 }]}>
                    {LANGUAGE === 'de' ? 'HEUTE • DIENSTAG • 3 AUFGABEN' : 'TODAY • TUESDAY • 3 TASKS'}
                </Text>
            </View>
        </View>
    )
}

function Groups() {
    return (
        <>
            <DateBand />
            <TaskHierarchyGroup style={{ marginBottom: 32 }}>
                <View nativeID="goal-header">
                    <GoalItemPresentation
                        ref={seedGoalRow}
                        goal={GOAL}
                        projectId={PROJECT_ID}
                        inParentGoal
                        parentGoaltasks={GOAL_TASKS}
                        onPress={() => {}}
                    />
                </View>
                <NewTaskSection projectId={PROJECT_ID} originalParentGoal={GOAL} instanceKey="harness" dateIndex={0} />
                {GOAL_TASKS.map(task => (
                    <TaskLine key={task.id} task={task} />
                ))}
            </TaskHierarchyGroup>
            <TaskHierarchyGroup>
                <View nativeID="general-header">
                    <GeneralHeaderUnderTest />
                </View>
                <View nativeID="general-add-task">
                    <NewTaskSection
                        projectId={PROJECT_ID}
                        originalParentGoal={null}
                        instanceKey="harness"
                        dateIndex={0}
                    />
                </View>
                {GENERAL_TASKS.map(task => (
                    <TaskLine key={task.id} task={task} />
                ))}
            </TaskHierarchyGroup>
        </>
    )
}

function Harness() {
    return (
        <View style={{ flex: 1, padding: 24, backgroundColor: colors.Surface }}>
            <GlobalModalsContainerRootView />
            <View nativeID="project-column" style={WIDTH > 0 ? { width: WIDTH } : { flex: 1 }}>
                {CTX === 'embedded' ? (
                    <View style={{ paddingHorizontal: 8 }}>
                        <Groups />
                    </View>
                ) : (
                    <ProjectSection projectId={PROJECT_ID} projectColor={PROJECT_COLOR} selected={CTX === 'single'}>
                        <ProjectHeader
                            projectIndex={0}
                            projectId={PROJECT_ID}
                            showWorkflowTag
                            showTaskMore
                            showRootSectionNavigation={CTX === 'single'}
                        />
                        <ProjectSectionBody>
                            <Groups />
                        </ProjectSectionBody>
                    </ProjectSection>
                )}
            </View>
        </View>
    )
}

initFirebase(() => {})
    .catch(() => {})
    .then(() => {
        createRoot(document.getElementById('root')).render(
            <Provider store={store}>
                <Harness />
            </Provider>
        )
        window.__ready = true
    })
