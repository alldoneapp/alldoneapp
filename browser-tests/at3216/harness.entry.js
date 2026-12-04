/**
 * AT-3216 browser harness — entry point (extends the AT-3204 harness).
 *
 * Mounts REAL task rows (TaskItem → TaskPresentation → CheckBoxWrapper → CheckBoxContainer, the
 * real AppPopover / BottomSheet) plus the real MeetingReviewHost (toast + review listeners), with
 * the task writes and the meeting review backend replaced by recorders (see harness.setup.js).
 * Synthetic data only; no Firebase project, no network (run.js aborts every external request).
 *
 * Rows:
 *   task-regular   a plain task                         → no dot, completes directly
 *   cal-open       own, timed, unrated calendar task    → dot, standard completion popup
 *   cal-rated      own calendar task, already rated     → no dot, completes directly
 *   cal-other      someone else's calendar task         → no dot, completes directly
 *   cal-allday     own all-day calendar task            → no dot, completes directly
 *   cal-skipped    own calendar task "skipped" before AT-3216 → dot, answer required
 *   cal-gone       own calendar task answered "didn't happen" → no dot, completes directly
 *
 * Plus the REAL task-detail status picker item "Done" (StatusPickerStepItem) for cal-detail, an
 * entry point outside the row: it must open the meeting dialog (MeetingReviewHost) instead of
 * completing. `?lang=de` renders German.
 */
import 'setimmediate'
import React from 'react'
import { View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { PLAN_STATUS_PREMIUM } from '../../components/Premium/PremiumHelper'
import CustomScrollView from '../../components/UIControls/CustomScrollView'
import TaskItem from '../../components/TaskListView/TaskItem'
import MeetingReviewHost from '../../components/MeetingReview/MeetingReviewHost'
import { getMeetingReviewState } from '../../utils/meetingReview/meetingReviewStore'
import GlobalModalsContainerRootView from '../../components/UIComponents/GlobalModalsContainerRootView'
import { OPEN_STEP, RECURRENCE_NEVER, TASK_ASSIGNEE_USER_TYPE } from '../../components/TaskListView/Utils/TasksHelper'
import { TASK_PRIORITY_NONE } from '../../utils/TaskPriority'
import { ESTIMATION_0_MIN } from '../../utils/EstimationHelper'
import { FEED_PUBLIC_FOR_ALL } from '../../components/Feeds/Utils/FeedsConstants'
import { TASK_EXECUTION_MODE_WORKFLOW } from '../../utils/taskExecutionMode'
import StatusPickerStepItem from '../../components/TaskDetailedView/Properties/StatusPickerStepItem'
import { setLanguage } from '../../i18n/TranslationService'
import { DONE_STEP } from '../../components/TaskListView/Utils/TasksHelper'

const LANGUAGE = new URLSearchParams(window.location.search).get('lang') || 'en'
setLanguage(LANGUAGE)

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
    // SharedHelper.isMember reads this; without it the row renders read-only.
    projectIds: [PROJECT_ID],
    isAnonymous: false,
    // PremiumHelper.checkIsLimitedByXp reads this on every checkbox press.
    premium: { status: PLAN_STATUS_PREMIUM },
    language: LANGUAGE,
}

store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: { id: PROJECT_ID, name: 'Proj', color: '#ffffff', isShared: false, parentTemplateId: null },
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [],
})

const NOW = Date.now()

// Mirrors TasksHelper.getNewDefaultTask (that factory itself cannot be called
// here: it asks Firestore for a sort index).
const makeTask = (id, name) => ({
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
})

const HOUR = 60 * 60 * 1000
const startOfHour = Math.floor(NOW / HOUR) * HOUR
const calendarData = (offsetHours, durationMin, extra = {}) => {
    const startMs = startOfHour + offsetHours * HOUR
    const endMs = startMs + durationMin * 60 * 1000
    return {
        provider: 'google',
        email: 'synthetic@example.test',
        link: '',
        eventId: `evt-${offsetHours}`,
        start: { dateTime: new Date(startMs).toISOString() },
        end: { dateTime: new Date(endMs).toISOString() },
        startMs,
        endMs,
        attendeeCount: 4,
        ...extra,
    }
}

const TASKS = [
    makeTask('task-regular', 'Regular task alpha'),
    { ...makeTask('cal-open', 'Juno - Daily Standups'), calendarData: calendarData(-2, 30) },
    { ...makeTask('cal-skipped', 'Weekly Sync Produkt'), calendarData: calendarData(-4, 60) },
    { ...makeTask('cal-gone', 'Kundentermin Müller'), calendarData: calendarData(-5, 45) },
    { ...makeTask('cal-rated', 'Daily - Juno Blocker'), calendarData: calendarData(-1, 10) },
    {
        ...makeTask('cal-other', 'Colleague meeting'),
        userId: 'user-2',
        userIds: ['user-2'],
        currentReviewerId: 'user-2',
        calendarData: calendarData(-3, 60),
    },
    {
        ...makeTask('cal-allday', 'Offsite day'),
        calendarData: {
            provider: 'google',
            email: 'synthetic@example.test',
            link: '',
            eventId: 'evt-allday',
            start: { date: new Date(startOfHour).toISOString().slice(0, 10) },
            end: { date: new Date(startOfHour + 24 * HOUR).toISOString().slice(0, 10) },
            isAllDay: true,
        },
    },
]

// cal-rated already has a private rating (read by the fake review listener).
window.__seedReviews = {
    'cal-rated': { taskId: 'cal-rated', reviewStatus: 'rated', usefulness: 'worthwhile', category: 'work' },
    'cal-skipped': { taskId: 'cal-skipped', reviewStatus: 'skipped' },
    'cal-gone': { taskId: 'cal-gone', reviewStatus: 'did_not_happen' },
}
const DETAIL_TASK = { ...makeTask('cal-detail', 'Steering Committee'), calendarData: calendarData(-6, 60) }
window.__calls = []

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
            />
        </View>
    )
}

function Harness() {
    return (
        <View style={{ flex: 1 }}>
            <GlobalModalsContainerRootView />
            <MeetingReviewHost />
            <View nativeID="empty-space" style={{ height: 320 }} />
            <View nativeID="detail-done" style={{ width: 240, backgroundColor: '#0d1b4d', padding: 8 }}>
                <StatusPickerStepItem
                    projectId={PROJECT_ID}
                    task={DETAIL_TASK}
                    done
                    step={[DONE_STEP, {}]}
                    selected={false}
                    hidePopover={() => window.__calls.push({ name: 'hidePopover', args: {} })}
                    onPress={() => window.__calls.push({ name: 'statusPickerOnPress', args: {} })}
                />
            </View>
            <CustomScrollView nativeID="main-scroller">
                <View>
                    {TASKS.map(task => (
                        <TaskLine key={task.id} task={task} />
                    ))}
                    <View style={{ height: 400 }} nativeID="filler" />
                </View>
            </CustomScrollView>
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

const rect = element => {
    if (!element) return null
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height, top: y, bottom: y + height, left: x, right: x + width }
}

// The checkbox of a row: the first focusable press target (TouchableOpacity) in the row that
// contains the 24px checkbox square.
const checkboxTarget = taskId => {
    const line = document.getElementById(`line-${taskId}`)
    if (!line) return null
    return [...line.querySelectorAll('[tabindex], [role="button"]')].find(node => {
        const box = node.getBoundingClientRect()
        return box.width > 0 && box.width <= 40 && box.height > 0 && box.height <= 40
    })
}

window.__checkboxRect = taskId => rect(checkboxTarget(taskId))

// ActionPopupIndicator: a 10x10 absolutely positioned box at the checkbox's top-right corner.
window.__hasDot = taskId => {
    const target = checkboxTarget(taskId)
    if (!target) return null
    return [...target.querySelectorAll('div')].some(node => {
        const style = window.getComputedStyle(node)
        const box = node.getBoundingClientRect()
        return style.position === 'absolute' && Math.round(box.width) === 10 && Math.round(box.height) === 10
    })
}

window.__popover = () => {
    const nodes = [...document.querySelectorAll('.react-tiny-popover-container')]
    return nodes.map(node => ({ ...rect(node), text: node.innerText.slice(0, 200) }))
}

window.__sheet = () => {
    const sheet = document.querySelector('[data-testid="bottom-sheet"]')
    return sheet ? { ...rect(sheet), text: sheet.innerText.slice(0, 2000) } : null
}

window.__meetingSheet = () => {
    const node = document.querySelector('[data-testid="meeting-review-sheet"]')
    return node ? { ...rect(node), text: node.innerText.slice(0, 2000) } : null
}

window.__toast = () => {
    const node = document.querySelector('[data-testid="meeting-review-toast"]')
    return node ? node.innerText : null
}

window.__testIdRect = id => rect(document.querySelector(`[data-testid="${id}"]`))

window.__meetingReviewState = () => {
    const { uid, reviews, queue, toast } = getMeetingReviewState()
    return { uid, reviews, queue: queue.length, toast: toast && toast.text }
}
