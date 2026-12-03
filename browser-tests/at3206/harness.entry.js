/**
 * AT-3206 browser harness — entry point.
 *
 * Mounts REAL task rows (TaskItem → TaskPresentation → TitleContainer/SocialText + TaskTagsContainer
 * → Tags with the real recurrence and task-ID chips) in a column whose width comes from `?w=<px>`,
 * in German (`?lang=de`, default) or English. Synthetic data only; no Firebase project, no network
 * (run.js aborts every request that does not go to the local server).
 *
 * The rows are the cases from the AT-3206 report (tasks inside a goal, German recurrence chip
 * "Jeden Arbeitstag (Mo-Fr)" + task-ID chip) plus links, several chips and an over-long title.
 */
import 'setimmediate'
import React from 'react'
import { View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setLanguage } from '../../i18n/TranslationService'
import { PLAN_STATUS_PREMIUM } from '../../components/Premium/PremiumHelper'
import TaskItem from '../../components/TaskListView/TaskItem'
import GlobalModalsContainerRootView from '../../components/UIComponents/GlobalModalsContainerRootView'
import {
    OPEN_STEP,
    RECURRENCE_EVERY_WORKDAY,
    RECURRENCE_NEVER,
    RECURRENCE_WEEKLY,
    TASK_ASSIGNEE_USER_TYPE,
} from '../../components/TaskListView/Utils/TasksHelper'
import { TASK_PRIORITY_NONE } from '../../utils/TaskPriority'
import { ESTIMATION_0_MIN } from '../../utils/EstimationHelper'
import { FEED_PUBLIC_FOR_ALL } from '../../components/Feeds/Utils/FeedsConstants'
import { TASK_EXECUTION_MODE_WORKFLOW } from '../../utils/taskExecutionMode'

const params = new URLSearchParams(window.location.search)
const WIDTH = params.has('w') ? Number(params.get('w')) : 560
const LANGUAGE = params.get('lang') || 'de'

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
}

setLanguage(LANGUAGE)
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
    parentGoalId: 'goal-1',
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

const workday = { recurrence: RECURRENCE_EVERY_WORKDAY }

export const TASKS = [
    makeTask('short', 'Post update in Forum about MCP update', { humanReadableId: 'JO-3761' }),
    makeTask('fits', 'Check QA', { ...workday, humanReadableId: 'JO-3733' }),
    makeTask('medium-1', 'Check Linear and check QA Staging', { ...workday, humanReadableId: 'JO-3735' }),
    makeTask('medium-2', 'Check Juno Linear QA Staging tickets', { ...workday, humanReadableId: 'JO-3734' }),
    makeTask('long', 'Check the daily routine in Claude Code what happened in the repo', {
        ...workday,
        humanReadableId: 'JO-3728',
    }),
    makeTask('wrap-beside', 'Check the daily routine in Claude Code what happened in the repo today and why', {
        ...workday,
        humanReadableId: 'JO-3729',
    }),
    makeTask('linked-end', 'Read the release notes https://example.com/releases/juno-4-12', {
        ...workday,
        humanReadableId: 'JO-3740',
    }),
    makeTask('linked-mid', 'Check https://example.com/qa/staging and report blockers to Karla', {
        ...workday,
        humanReadableId: 'JO-3741',
    }),
    makeTask('multi', 'Prepare Q1 roadmap review with Karla and the team', {
        recurrence: RECURRENCE_WEEKLY,
        description: 'Agenda in the linked note',
        timesDoneInExpectedDay: 4,
        humanReadableId: 'JO-3750',
    }),
    makeTask('subtask', 'Subtask: check Linear and QA Staging for blockers', {
        ...workday,
        isSubtask: true,
        parentId: 'long',
        humanReadableId: 'JO-3742',
    }),
    makeTask(
        'very-long',
        'Collect every open question from the Juno merchant pilot, group them by owner, decide which ones block the release and write a short summary with links for the leadership weekly so nobody has to read the whole thread again https://example.com/very/long/thread',
        { ...workday, humanReadableId: 'JO-3799' }
    ),
]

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
        <View style={{ flex: 1, padding: 16 }}>
            <GlobalModalsContainerRootView />
            {/* `?w=0` → fluid column (follows the viewport), for the live resize scenario. */}
            <View nativeID="task-column" style={[{ paddingHorizontal: 16 }, WIDTH > 0 ? { width: WIDTH } : null]}>
                {TASKS.map(task => (
                    <TaskLine key={task.id} task={task} />
                ))}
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

// ------------------------------------------------------------------ measurement helpers for run.js

const box = node => {
    const { left, top, right, bottom, width, height } = node.getBoundingClientRect()
    return { left, top, right, bottom, width, height }
}
const intersects = (a, b, tolerance = 1) =>
    a.left < b.right - tolerance &&
    a.right > b.left + tolerance &&
    a.top < b.bottom - tolerance &&
    a.bottom > b.top + tolerance

window.__rowIds = () => TASKS.map(task => task.id)

window.__rowReport = taskId => {
    const line = document.getElementById(`line-${taskId}`)
    // `social_text_<project>_<task>_<isObservedTask>` — the title's end-of-text marker.
    const endMarker = document.querySelector(
        `[id^="social_text_${PROJECT_ID}_${taskId}_"]:not([id$="__text_start"]):not([id^="social_text_container"])`
    )
    const tags = document.getElementById(`social_tags_${PROJECT_ID}_${taskId}`)
    if (!line || !endMarker || !tags) return null

    const content = endMarker.parentElement
    // The visible, clipping title box (SocialText's <Text>, which carries the max height).
    const titleBox = content.parentElement
    const clip = box(titleBox)
    const words = [...content.children].filter(
        node => !node.id && node.getAttribute('data-title-badge-spacer') == null && box(node).width > 0
    )
    const tagChips = [...tags.children].filter(node => box(node).width > 0).map(box)
    const tagsBox = box(tags)

    const wordBoxes = words.map(node => ({ ...box(node), text: node.innerText }))
    const visibleWords = wordBoxes.filter(word => word.top < clip.bottom - 2)
    const hiddenWords = wordBoxes.filter(word => word.top >= clip.bottom - 2)
    const overlaps = visibleWords.filter(word => tagChips.some(chip => intersects(word, chip)))
    // Words and inline link chips on the same line differ by a few px in `top`; a new line is a
    // jump of (almost) a whole line pitch.
    const lineTops = visibleWords
        .map(word => word.top)
        .sort((a, b) => a - b)
        .filter((top, index, tops) => index === 0 || top - tops[index - 1] > 12)

    const links = [...content.querySelectorAll('a')].map(anchor => {
        const r = box(anchor)
        const x = r.left + Math.min(r.width / 2, 20)
        const y = r.top + r.height / 2
        const hit = document.elementFromPoint(x, y)
        return {
            text: anchor.innerText,
            visible: r.bottom <= clip.bottom + 1 && r.width > 0,
            clickable: !!hit && anchor.contains(hit),
            underTag: tagChips.some(chip => intersects(r, chip)),
        }
    })

    return {
        rowHeight: box(line).height,
        titleLines: lineTops.length,
        words: wordBoxes.length,
        hiddenWords: hiddenWords.length,
        overlaps: overlaps.map(word => word.text),
        tags: tagChips.length,
        tagsText: tags.innerText.replace(/\s+/g, ' ').trim(),
        tagsBox,
        titleRight: Math.max(...visibleWords.map(word => word.right)),
        ellipsis: /\.\.\./.test(tags.innerText),
        links,
    }
}
