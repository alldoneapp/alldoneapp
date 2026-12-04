/**
 * AT-3217 browser harness — entry point.
 *
 * Rebuilds the reported Google Calendar block of one project card with REAL components:
 *   ProjectSection (card surface + border contexts)
 *     TaskHierarchyGroup → GoalItemPresentation (inParentGoal) + calendar TaskItem
 *     TaskHierarchyGroup → GeneralTasksHeader + calendar TaskItem
 * The project body is `?w=<px>` wide (default 466 = the reported screenshot: 932 physical px at
 * 2x). Synthetic data only; no Firebase project, no network (run.js aborts every request that
 * does not go to the local server).
 *
 * The goal mirrors the screenshot: 89% (dynamic) progress, a link in its title, 1 linked task,
 * 30 postpones, "Dynamisch", a reminder date, a milestone date and one assignee avatar.
 */
import 'setimmediate'
import React from 'react'
import { View, Text } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import moment from 'moment'

import store from '../../redux/store'
import { toggleMiddleScreen } from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import { setLanguage } from '../../i18n/TranslationService'
import { PLAN_STATUS_PREMIUM } from '../../components/Premium/PremiumHelper'
import TaskItem from '../../components/TaskListView/TaskItem'
import GoalItemPresentation from '../../components/GoalsView/GoalItemPresentation'
import GeneralTasksHeader from '../../components/TaskListView/OpenTasksView/GeneralTasksHeader'
import ProjectSection, { ProjectSectionBody } from '../../components/TaskListView/ProjectSection'
import { TaskHierarchyGroup } from '../../components/TaskListView/TaskHierarchy'
import GlobalModalsContainerRootView from '../../components/UIComponents/GlobalModalsContainerRootView'
import {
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
import { PROJECT_COLOR_ORANGE } from '../../Themes/Modern/ProjectColors'
import { setColorModePreference } from '../../Themes/colorMode'

const params = new URLSearchParams(window.location.search)
const WIDTH = params.has('w') ? Number(params.get('w')) : 466
const LANGUAGE = params.get('lang') || 'de'
// `?progress=<n>` overrides the goal's progress (number, or `dynamic:<n>`), for the 0% / 100% checks.
const PROGRESS = params.get('progress') || 'dynamic:89'
// `?theme=dark`: the app's dark palette (the Email-badge report is a dark-mode capture).
if (params.get('theme') === 'dark') setColorModePreference('dark')

const PROJECT_ID = 'proj-1'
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
}

setLanguage(LANGUAGE)
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: {
        id: PROJECT_ID,
        name: 'JTL Software - Project Juno',
        color: PROJECT_COLOR_ORANGE,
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
// The reported pane is Alldone beside the chat: desktop navigation, middle-width content.
store.dispatch(toggleMiddleScreen(true))

const NOW = Date.now()
const today = (h, m) => moment().startOf('day').hour(h).minute(m).toISOString()
const DEC31 = moment('2026-12-31').endOf('day').valueOf()

const [progressKind, progressValue] = PROGRESS.split(':')
const GOAL = {
    id: 'goal-1',
    // `?goal=short`: a title the chips fit beside on a wide column (the unchanged one-row layout).
    extendedName:
        params.get('goal') === 'short'
            ? 'AI strategy'
            : 'Do and support AI strategy across all apps https://jtlgmbh-my.sharepoint.com/personal/strategy',
    name: 'Do and support AI strategy across all apps',
    ownerId: UID,
    assigneesIds: [UID],
    assigneesCapacity: { [UID]: 'CAPACITY_NONE' },
    assigneesReminderDate: { [UID]: DEC31 },
    progress: progressKind === 'dynamic' ? DYNAMIC_PERCENT : Number(progressKind),
    dynamicProgress: progressKind === 'dynamic' ? Number(progressValue) : 0,
    hasStar: '#FFFFFF',
    progressByDoneMilestone: {},
    completionMilestoneDate: DEC31,
    startingMilestoneDate: moment('2026-10-01').valueOf(),
    dateByDoneMilestone: {},
    parentDoneMilestoneIds: [],
    timesPostponed: 30,
    description: '',
    isPublicFor: [FEED_PUBLIC_FOR_ALL],
    scheduleMode: 'dynamic',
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

const calendar = (start, end) => ({
    calendarData: {
        link: 'https://calendar.example.com/event',
        email: 't@e.st',
        provider: 'google',
        start: { dateTime: start },
        end: { dateTime: end },
    },
})
// Enough trailing tags (estimate, recurrence, description, ID) for the row to summarize them.
const tagged = {
    description: 'Agenda',
    humanReadableId: 'JO-1',
    estimations: { [OPEN_STEP]: 30 },
    recurrence: RECURRENCE_WEEKLY,
}

export const GOAL_TASKS = [
    makeTask('cal-long', 'PBM AI Product Strategy: Interim Review II (2/2)', {
        ...calendar(today(14, 0), today(16, 0)),
        ...tagged,
        parentGoalId: GOAL.id,
    }),
]
export const GENERAL_TASKS = [
    makeTask('cal-short', 'MCP Sprint Planning', { ...calendar(today(14, 30), today(15, 0)), ...tagged }),
    makeTask(
        'cal-very-long',
        'Quarterly planning with the merchant success team: review pilot feedback, agree owners and close open questions before the release',
        { ...calendar(today(16, 0), today(17, 30)), ...tagged }
    ),
    // AT-2598 reminder (transcription chip on a calendar task) after the time badge.
    makeTask('cal-reminder', 'Leadership weekly: Juno release status and open merchant pilot questions', {
        ...calendar(today(18, 0), today(18, 30)),
        ...tagged,
        alertEnabled: true,
    }),
    // A non-calendar leading chip (priority) follows the same rule.
    makeTask('priority-long', 'Write the Q1 roadmap summary for the leadership weekly and share it with Karla', {
        ...tagged,
        priority: TASK_PRIORITY_SHOULD_DO,
    }),
]
// AT-3217 follow-up — ordinary tasks (no leading chip) as in the second production screenshot:
// a long title with inline link chips and a trailing ID, and a long plain title with a trailing
// estimate and ID. Synthetic text. Their first line must sit beside the checkbox.
export const PLAIN_TASKS = [
    makeTask(
        'plain-links',
        'Look up the landline number in https://router.example before the call on Monday at 9:30, it should show in https://router.example on the home network when I pick up the kids',
        { humanReadableId: 'FE-1' }
    ),
    makeTask(
        'plain-estimate',
        'Register the new address at the citizen office with the landlord confirmation that is in the kitchen drawer',
        { humanReadableId: 'FE-2', estimations: { [OPEN_STEP]: 5 } }
    ),
    makeTask('plain-short', 'Call the plumber', { humanReadableId: 'FE-3' }),
]
// AT-3217 follow-up 2 — Gmail label follow-up tasks ("Email" badge) as in the Messages
// (Nachrichten) screenshot. The badge flows WITH the words: the first line sits beside it, wrapped
// lines start directly below the badge's left edge. Synthetic text and ids.
const gmail = n => ({
    gmailData: {
        origin: 'gmail_label_follow_up',
        messageId: `msg-${n}`,
        threadId: `thread-${n}`,
        email: 't@e.st',
    },
})
export const EMAIL_TASKS = [
    makeTask(
        'email-long',
        'Reply to the supplier about the revised delivery schedule and confirm which of the three proposed dates works for the warehouse team',
        { ...gmail(1), humanReadableId: 'MS-1', estimations: { [OPEN_STEP]: 15 } }
    ),
    makeTask(
        'email-links',
        'Check the shared offer in https://docs.example/offer and answer the open pricing questions before Friday',
        { ...gmail(2), humanReadableId: 'MS-2' }
    ),
    // Email + priority: both lead the words; wrapped lines start below the FIRST chip (follow-up 3).
    makeTask(
        'email-priority',
        'Send the signed agreement back to the onboarding contact together with the billing details they asked for',
        { ...gmail(3), humanReadableId: 'MS-3', priority: TASK_PRIORITY_SHOULD_DO }
    ),
    makeTask('email-short', 'Thank the team for the update', { ...gmail(4), humanReadableId: 'MS-4' }),
]
// AT-3217 follow-up 3 — the rule for EVERY task row: leading chips (VM status, calendar time,
// priority, Email badge, inbox envelope, reminder) flow with the words; wrapped lines start below
// the first chip's left edge. Combinations, incl. the four-chip worst case for 360 px.
const vmRunning = { workflowAiStatus: { status: 'running' } }
export const COMBO_TASKS = [
    makeTask('vm-long', 'Draft the release notes for the assistant workspace and collect the open review comments', {
        ...vmRunning,
        humanReadableId: 'CB-1',
    }),
    makeTask(
        'vm-priority',
        'Prepare the onboarding checklist for the new merchant pilot and align it with the support playbook',
        { ...vmRunning, priority: TASK_PRIORITY_SHOULD_DO, humanReadableId: 'CB-2' }
    ),
    makeTask('cal-priority', 'Roadmap review with the platform team: agree the scope of the next two sprints', {
        ...calendar(today(9, 0), today(10, 0)),
        ...tagged,
        priority: TASK_PRIORITY_SHOULD_DO,
    }),
    makeTask(
        'email-priority-reminder',
        'Answer the auditor about the missing invoice copies and attach the corrected statement for November',
        { ...gmail(5), priority: TASK_PRIORITY_SHOULD_DO, alertEnabled: true, humanReadableId: 'CB-3' }
    ),
    makeTask(
        'cal-vm-priority-reminder',
        'Steering meeting: decide the pricing for the open beta and the follow-up plan for the pilot customers',
        { ...calendar(today(11, 0), today(12, 0)), ...vmRunning, priority: TASK_PRIORITY_SHOULD_DO, alertEnabled: true }
    ),
    // Inbox-summary email task: the envelope with its unread count (no "Email" label).
    makeTask('inbox-summary', 'New messages from the supplier portal about the delivery schedule and invoices', {
        gmailData: { email: 't@e.st', unreadMails: 3 },
    }),
    makeTask('cal-priority-short', 'Standup', {
        ...calendar(today(8, 30), today(8, 45)),
        priority: TASK_PRIORITY_SHOULD_DO,
    }),
]
window.__taskIds = [...GOAL_TASKS, ...GENERAL_TASKS, ...PLAIN_TASKS, ...EMAIL_TASKS, ...COMBO_TASKS].map(
    task => task.id
)
window.__emailTaskIds = EMAIL_TASKS.map(task => task.id)

function TaskLine({ task }) {
    const dismissibleRef = React.useRef(null)
    const taskItemRef = React.useRef({ onCheckboxPress: () => {} })
    const [, setInEditMode] = React.useState(false)
    return (
        <View nativeID={`line-${task.id}`}>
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

// GoalItemPresentation learns its linked-task count from a Firestore listener; the network is
// cut, so hand it the screenshot's "1" directly.
// The (offline) listener may still answer 0 after mount, so keep the seed for a moment.
const seedGoalRow = row => {
    if (!row) return
    const seed = () => row.state.tasksAmount !== 1 && row.setStateIfMounted({ tasksAmount: 1 })
    seed()
    const timer = setInterval(seed, 50)
    setTimeout(() => clearInterval(timer), 1500)
}

function Harness() {
    return (
        <View style={{ flex: 1, padding: 24 }}>
            <GlobalModalsContainerRootView />
            <View nativeID="project-column" style={WIDTH > 0 ? { width: WIDTH } : { flex: 1 }}>
                <ProjectSection projectId={PROJECT_ID} projectColor={PROJECT_COLOR_ORANGE}>
                    <ProjectSectionBody>
                        <Text style={{ paddingVertical: 12, color: '#8F9AA8' }}>Google Kalender</Text>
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
                            <View style={{ paddingBottom: 8 }}>
                                {GOAL_TASKS.map(task => (
                                    <TaskLine key={task.id} task={task} />
                                ))}
                            </View>
                        </TaskHierarchyGroup>
                        <TaskHierarchyGroup>
                            <View nativeID="general-header">
                                <GeneralTasksHeader projectId={PROJECT_ID} noVerticalMargin />
                            </View>
                            {GENERAL_TASKS.map(task => (
                                <TaskLine key={task.id} task={task} />
                            ))}
                        </TaskHierarchyGroup>
                        <Text style={{ paddingVertical: 12, color: '#8F9AA8' }}>Heute</Text>
                        <View nativeID="plain-tasks">
                            {PLAIN_TASKS.map(task => (
                                <TaskLine key={task.id} task={task} />
                            ))}
                        </View>
                        <Text style={{ paddingVertical: 12, color: '#8F9AA8' }}>Nachrichten</Text>
                        <View nativeID="email-tasks">
                            {EMAIL_TASKS.map(task => (
                                <TaskLine key={task.id} task={task} />
                            ))}
                        </View>
                        <Text style={{ paddingVertical: 12, color: '#8F9AA8' }}>Kombinationen</Text>
                        <View nativeID="combo-tasks">
                            {COMBO_TASKS.map(task => (
                                <TaskLine key={task.id} task={task} />
                            ))}
                        </View>
                    </ProjectSectionBody>
                </ProjectSection>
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
