/**
 * AT-3448 browser harness: the flat list with REAL components and synthetic data, no network.
 *
 * ?view=tasks  two project sections of the task board: ProjectHeader strip, goal rows with the ring,
 *              task rows (plain, long, with info, focused, overdue chips, subtask, done by an AI step)
 * ?view=goals  the real MilestonesListByProject for two projects, fed through the store
 * ?screen=phone|middle|desktop, ?theme=dark, ?lang=de|en|es
 */
import 'setimmediate'
import React from 'react'
import { View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import moment from 'moment'

import store from '../../redux/store'
import {
    setGoalsInProject,
    setOpenMilestonesInProject,
    setOpenMilestonesInProjectInTasks,
    setSidebarNumbers,
    switchProject,
    toggleMiddleScreen,
    toggleSmallScreenNavigation,
} from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import { setLanguage } from '../../i18n/TranslationService'
import { PLAN_STATUS_PREMIUM } from '../../components/Premium/PremiumHelper'
import TaskItem from '../../components/TaskListView/TaskItem'
import GoalItemPresentation from '../../components/GoalsView/GoalItemPresentation'
import MilestonesListByProject from '../../components/GoalsView/MilestonesListByProject'
import GeneralTasksHeader from '../../components/TaskListView/OpenTasksView/GeneralTasksHeader'
import ProjectHeader from '../../components/TaskListView/Header/ProjectHeader'
import ProjectSection, { ProjectSectionBody } from '../../components/TaskListView/ProjectSection'
import GlobalModalsContainerRootView from '../../components/UIComponents/GlobalModalsContainerRootView'
import {
    BACKLOG_DATE_NUMERIC,
    OPEN_STEP,
    RECURRENCE_NEVER,
    RECURRENCE_WEEKLY,
    TASK_ASSIGNEE_USER_TYPE,
} from '../../components/TaskListView/Utils/TasksHelper'
import { TASK_PRIORITY_NONE, TASK_PRIORITY_SHOULD_DO } from '../../utils/TaskPriority'
import { ESTIMATION_0_MIN } from '../../utils/EstimationHelper'
import { FEED_PUBLIC_FOR_ALL } from '../../components/Feeds/Utils/FeedsConstants'
import { TASK_EXECUTION_MODE_WORKFLOW } from '../../utils/taskExecutionMode'
import { DYNAMIC_PERCENT } from '../../components/GoalsView/GoalsHelper'
import { PROJECT_COLOR_ORANGE, PROJECT_COLOR_BLUE } from '../../Themes/Modern/ProjectColors'
import { setColorModePreference } from '../../Themes/colorMode'

const params = new URLSearchParams(window.location.search)
const VIEW = params.get('view') || 'tasks'
const SCREEN = params.get('screen') || 'desktop'
// The first project selected instead of "All projects": all milestones and "Someday".
const SELECTED = params.has('selected')
const LANGUAGE = params.get('lang') || 'de'
if (params.get('theme') === 'dark') setColorModePreference('dark')

const UID = 'user-1'
const PROJECTS = [
    { id: 'proj-1', name: 'Alldone App', color: PROJECT_COLOR_BLUE },
    { id: 'proj-2', name: 'Marketing and partner communication', color: PROJECT_COLOR_ORANGE },
]
const FOCUS_ID = 'focus'

const user = {
    uid: UID,
    displayName: 'Test User',
    email: 't@e.st',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: PROJECTS[0].id,
    activeProjects: PROJECTS.map(project => project.id),
    inactiveProjects: [],
    projectIds: PROJECTS.map(project => project.id),
    templateProjectIds: [],
    guideProjectIds: [],
    archivedProjectIds: [],
    isAnonymous: false,
    language: LANGUAGE,
    numberGoalsAllTeams: 5,
    inFocusTaskId: FOCUS_ID,
    premium: { status: PLAN_STATUS_PREMIUM },
    unlockedKeysByGuides: [],
}

setLanguage(LANGUAGE)
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
PROJECTS.forEach(project =>
    store.dispatch({
        type: 'Set project initial data',
        project: {
            ...project,
            isShared: false,
            parentTemplateId: null,
            estimationType: 'TIME',
            userIds: [UID],
            goalMilestonesConfig: { mode: 'linear' },
        },
        users: [user],
        workstreams: [],
        contacts: [],
        assistants: [],
    })
)
store.dispatch([toggleSmallScreenNavigation(SCREEN === 'phone'), toggleMiddleScreen(SCREEN !== 'desktop')])

const NOW = Date.now()
const day = offset => moment().add(offset, 'days').endOf('day').valueOf()
const today = (h, m) => moment().startOf('day').hour(h).minute(m).toISOString()

const makeGoal = (id, name, percent, extra = {}) => ({
    id,
    extendedName: name,
    name,
    ownerId: UID,
    assigneesIds: [UID],
    assigneesCapacity: { [UID]: 'CAPACITY_NONE' },
    assigneesReminderDate: { [UID]: day(0) },
    progress: DYNAMIC_PERCENT,
    dynamicProgress: percent,
    hasStar: '#FFFFFF',
    progressByDoneMilestone: {},
    startingMilestoneDate: day(0),
    completionMilestoneDate: day(0),
    dateByDoneMilestone: {},
    parentDoneMilestoneIds: [],
    timesPostponed: 0,
    description: '',
    isPublicFor: [FEED_PUBLIC_FOR_ALL],
    scheduleMode: 'dynamic',
    commentsData: null,
    noteId: null,
    lockKey: '',
    sortIndexByMilestone: {},
    ...extra,
})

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

const COMMENTS = { lastComment: 'Last comment text', lastCommentType: 'STAYWARD_COMMENT', amount: 5 }
const LONG =
    'Look up the landline number in https://router.example before the call on Monday at 9:30, it should show in https://router.example on the home network when I pick up the kids, and then write down every extension we still need'

const GOALS = {
    'proj-1': [
        makeGoal('goal-a', 'Design improvements for the phone layout', 89),
        makeGoal(
            'goal-b',
            'Do and support AI strategy across all apps https://docs.example/strategy and share it with every team that asks for it',
            35,
            { timesPostponed: 30, sortIndexByMilestone: {} }
        ),
        makeGoal('goal-c', 'Launch', 100),
        makeGoal('goal-d', 'Research the next markets', 0, {
            startingMilestoneDate: BACKLOG_DATE_NUMERIC,
            completionMilestoneDate: BACKLOG_DATE_NUMERIC,
        }),
    ],
    'proj-2': [makeGoal('goal-e', 'Partner newsletter', 50)],
}
const TASKS = {
    'proj-1': {
        'goal-a': [
            makeTask(FOCUS_ID, 'Build the flat list', { humanReadableId: 'AT-12', commentsData: COMMENTS }),
            makeTask('long', LONG, { humanReadableId: 'AT-13', timesPostponed: 25, commentsData: COMMENTS }),
        ],
        'goal-b': [
            makeTask(
                'calendar',
                'Quarterly planning with the merchant success team: review pilot feedback and agree owners',
                {
                    calendarData: {
                        link: 'https://calendar.example.com/event',
                        email: 't@e.st',
                        provider: 'google',
                        start: { dateTime: today(16, 0) },
                        end: { dateTime: today(17, 30) },
                    },
                    estimations: { [OPEN_STEP]: 30 },
                    recurrence: RECURRENCE_WEEKLY,
                    description: 'Agenda',
                    humanReadableId: 'AT-14',
                }
            ),
            makeTask('priority', 'Write the Q1 roadmap summary', {
                priority: TASK_PRIORITY_SHOULD_DO,
                humanReadableId: 'AT-15',
                commentsData: { ...COMMENTS, amount: 1 },
            }),
        ],
    },
    'proj-2': {
        general: [
            makeTask('vm', 'Draft the release notes', {
                workflowAiStatus: { status: 'running' },
                humanReadableId: 'MP-1',
                estimations: { [OPEN_STEP]: 60 },
            }),
            makeTask('bare', 'Call the plumber'),
        ],
    },
}
window.__taskIds = Object.values(TASKS).flatMap(groups => Object.values(groups).flatMap(tasks => tasks.map(t => t.id)))

const milestone = (projectId, date) => ({
    id: `milestone-${projectId}-${date}`,
    extendedName: '',
    date,
    done: false,
    hasStar: '#FFFFFF',
    ownerId: UID,
    assigneesCapacityDates: {},
    created: NOW,
    milestoneType: 'linear',
})
PROJECTS.forEach(({ id }, index) => {
    const milestones = [milestone(id, day(index === 0 ? 0 : -9))]
    store.dispatch([
        setOpenMilestonesInProjectInTasks(id, milestones),
        setOpenMilestonesInProject(id, milestones),
        setGoalsInProject(
            id,
            GOALS[id].map(goal =>
                goal.completionMilestoneDate === BACKLOG_DATE_NUMERIC
                    ? goal
                    : {
                          ...goal,
                          startingMilestoneDate: milestones[0].date,
                          completionMilestoneDate: milestones[0].date,
                      }
            )
        ),
    ])
})
if (SELECTED) store.dispatch(switchProject(0))
store.dispatch(setSidebarNumbers({ 'proj-1': { [UID]: 7 }, 'proj-2': { [UID]: 2 } }))

function TaskLine({ projectId, task }) {
    const dismissibleRef = React.useRef(null)
    const taskItemRef = React.useRef({ onCheckboxPress: () => {} })
    const [, setInEditMode] = React.useState(false)
    return (
        <View nativeID={`line-${task.id}`}>
            <TaskItem
                projectId={projectId}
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

const TaskBoard = () =>
    PROJECTS.map((project, index) => (
        <View key={project.id} nativeID={`section-${project.id}`}>
            <ProjectSection flat projectId={project.id} projectColor={project.color}>
                <ProjectHeader projectIndex={index} projectId={project.id} showTaskMore />
                <ProjectSectionBody>
                    {Object.entries(TASKS[project.id]).map(([goalId, tasks]) => {
                        const goal = GOALS[project.id].find(({ id }) => id === goalId)
                        return (
                            <View key={goalId}>
                                {goal ? (
                                    <View nativeID={`goal-${goalId}`}>
                                        <GoalItemPresentation
                                            goal={goal}
                                            projectId={project.id}
                                            inParentGoal
                                            flat
                                            parentGoaltasks={tasks}
                                            onPress={() => {}}
                                        />
                                    </View>
                                ) : (
                                    <GeneralTasksHeader projectId={project.id} />
                                )}
                                {tasks.map(task => (
                                    <TaskLine key={task.id} projectId={project.id} task={task} />
                                ))}
                            </View>
                        )
                    })}
                </ProjectSectionBody>
            </ProjectSection>
        </View>
    ))

const noop = () => {}
const GoalsBoard = () =>
    PROJECTS.slice(0, SELECTED ? 1 : 2).map((project, index) => (
        <View key={project.id} nativeID={`section-${project.id}`}>
            <MilestonesListByProject
                projectId={project.id}
                projectIndex={index}
                goalsActiveTab={0}
                firstMilestoneId=""
                setDismissibleRefs={noop}
                unsetDismissibleRefs={noop}
                closeEdition={noop}
                openEdition={noop}
                canShowProject
            />
        </View>
    ))

function Harness() {
    // The page's own side padding: 16px on a phone (the strip reaches over it), more elsewhere.
    return (
        <View style={{ width: window.innerWidth, paddingHorizontal: SCREEN === 'phone' ? 16 : 56, paddingBottom: 40 }}>
            <GlobalModalsContainerRootView />
            {VIEW === 'goals' ? <GoalsBoard /> : <TaskBoard />}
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
