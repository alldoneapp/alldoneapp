'use strict'

const admin = require('firebase-admin')

const { createIosDeviceTokens, getRequestIp, hashValue, isRateLimited } = require('../IosShareExtension/iosDeviceToken')

const PUBLIC_FOR_ALL = 0
const PROJECT_BATCH_SIZE = 8
// Tasks after the focus task: more than the largest widget can draw. The count covers every task.
const MAX_TASKS_AFTER_FOCUS = 23
const MAX_NAME_LENGTH = 160
const MAX_MESSAGES = 3
const MAX_MESSAGE_LENGTH = 400
// The chat of the Apple Watch app scrolls.
const MAX_CHAT_MESSAGES = 8
const MAX_CHAT_MESSAGE_LENGTH = 3000
const MAX_MEETINGS = 3
const MEETING_WINDOW_MINUTES = 720
// The calendars are asked live; the tasks do not wait longer for them.
const MEETINGS_TIMEOUT_MS = 6 * 1000
const NO_LINKS = { titles: new Map(), appBaseUrl: '' }
// Device tokens are hexadecimal; Apple does not promise their length.
const PUSH_TOKEN = /^[0-9a-f]{32,400}$/i

const TASK_FIELDS = [
    'name',
    'extendedName',
    'done',
    'dueDate',
    'userId',
    'userIds',
    'currentReviewerId',
    'inDone',
    'priority',
    'sortIndex',
    'created',
    'calendarData',
    'genericData',
    'suggestedBy',
    'stepHistory',
    'parentGoalId',
    // What ticking the task depends on (taskCompletion.js).
    'gmailData',
    'recurrence',
    'recurrenceOriginalDueDate',
]

const { loadLinkTitles, renderPlainText } = require('../shared/plainText')
const {
    mint: mintIosWidgetToken,
    revoke: revokeIosWidgetToken,
    resolve: resolveIosWidgetToken,
} = createIosDeviceTokens({
    prefix: 'adwidget_',
    appId: 'ios-widget',
    tokensCollection: 'iosWidgetTokens',
    installationsCollection: 'iosWidgetInstallations',
    functionName: 'iosWidgetTasks',
})

function getMeetingStart(task) {
    const time = new Date(task.calendarData?.start?.dateTime || NaN).getTime()
    return Number.isFinite(time) ? time : null
}

/** A task about a comment starts with "&Comment of" and a link; the app draws the first word as a tag. */
const getRawName = object => {
    const name = String(object.extendedName || object.name || '')
    return object.genericData ? name.replace(/^&/, '') : name
}

const renderName = (object, links) => renderPlainText(getRawName(object), { links, maxLength: MAX_NAME_LENGTH })

const toWidgetTask = (task, { text, parts }, focusTaskId, canComplete) => ({
    id: task.id,
    name: text,
    // The name again, with its mentions and links marked.
    ...(parts && { nameParts: parts }),
    startsAt: getMeetingStart(task),
    isFocus: task.id === focusTaskId,
    canComplete: canComplete(task),
})

/** 0..100, for the ring; the goal data is already mapped (mapGoalData), so an automatic goal has its own share. */
const getGoalPercent = ({ progress, dynamicProgress }) => {
    const percent = Math.round(Number(typeof progress === 'number' ? progress : dynamicProgress) || 0)
    return Math.min(100, Math.max(0, percent))
}

const toWidgetProject = (project, sections, links, focusTaskId, canComplete) => ({
    id: project.id,
    name: typeof project.name === 'string' ? project.name : '',
    color: /^#[0-9a-f]{6}$/i.test(project.color || '') ? project.color : null,
    sections: sections.map(({ type, hasGoals, goals }) => ({
        type,
        hasGoals,
        goals: goals.map(({ goal, tasks }) => ({
            name: goal ? renderName(goal, links).text : null,
            ...(goal && { progress: getGoalPercent(goal) }),
            tasks: tasks.map(task => toWidgetTask(task, renderName(task, links), focusTaskId, canComplete)),
        })),
    })),
})

/** The active projects in list order; `focusProject` is the focus task's, which may be another one. */
async function getMemberProjects(db, userId, userData) {
    const { getActiveProjectIds } = require('../MenubarApp/menubarAccountSummary')
    const { isProjectMemberData } = require('../shared/privacyAccess')
    const { sortProjectsInListOrder } = require('../shared/projectListOrder')

    const load = async projectId => {
        const doc = await db.collection('projects').doc(projectId).get()
        return doc.exists && isProjectMemberData(doc.data(), userId) ? { ...doc.data(), id: doc.id } : null
    }
    const active = (await Promise.all(getActiveProjectIds(userData).map(load))).filter(Boolean)
    const focusProjectId = userData.inFocusTaskProjectId
    const focusProject =
        typeof focusProjectId === 'string' && focusProjectId
            ? active.find(({ id }) => id === focusProjectId) || (await load(focusProjectId))
            : null
    return { active: sortProjectsInListOrder(active, userId), focusProject }
}

// The count is the one of the menubar and of the app's "open tasks today", with observed and workstream
// tasks. The list is the one of the task pill in assistant mode, which leaves those out.
async function getProjectTasksToday(db, projectId, userId, endOfDay) {
    const { countNormalTaskAssignments, countObservedTaskAssignments } = require('../MenubarApp/menubarAccountSummary')
    const { toListedTasks } = require('./todayTaskList')
    const tasksRef = db.collection(`items/${projectId}/tasks`)
    const [normalSnapshot, observedSnapshot, workstreamsSnapshot] = await Promise.all([
        tasksRef
            .where('done', '==', false)
            .where('dueDate', '<=', endOfDay)
            .where('parentId', '==', null)
            .where('isPublicFor', 'array-contains-any', [PUBLIC_FOR_ALL, userId])
            .select(...TASK_FIELDS)
            .get(),
        tasksRef
            .where('done', '==', false)
            .where('parentId', '==', null)
            .where('observersIds', 'array-contains-any', [userId])
            .select('observersIds', 'dueDateByObserversIds', 'isPublicFor')
            .get(),
        db
            .collection(`projectsWorkstreams/${projectId}/workstreams`)
            .where('userIds', 'array-contains', userId)
            .select()
            .get(),
    ])

    const normal = normalSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))
    return {
        count:
            countNormalTaskAssignments(
                normal,
                workstreamsSnapshot.docs.map(doc => doc.id),
                userId
            ) +
            countObservedTaskAssignments(
                observedSnapshot.docs.map(doc => doc.data()),
                userId,
                endOfDay
            ),
        tasks: toListedTasks(normal, userId),
    }
}

/** The focus task when today's list does not have it (due later, or only observed): the pill shows it on top. */
async function loadUnlistedFocusTask(db, projectId, taskId, userId) {
    const doc = await db.doc(`items/${projectId}/tasks/${taskId}`).get()
    const task = doc.exists ? doc.data() : null
    const isVisible = [PUBLIC_FOR_ALL, userId].some(reader => task?.isPublicFor?.includes(reader))
    return task && isVisible && !task.done && !task.inDone ? { ...task, id: doc.id } : null
}

/** Name and picture of the default project's assistant, the one the widget's microphone talks to. */
async function getDefaultAssistant(db, userData, projects) {
    // The user document only names the default project; the membership was checked on the project.
    const projectId = projects.find(({ id }) => id === userData.defaultProjectId)?.id
    if (!projectId) return null
    try {
        const { resolveDefaultAssistantId } = require('../Assistant/dailyAssistantThread')
        const assistantId = await resolveDefaultAssistantId(db, userData, projectId)
        if (!assistantId) return null
        const docs = await db.getAll(
            db.doc(`assistants/${projectId}/items/${assistantId}`),
            db.doc(`assistants/globalProject/items/${assistantId}`)
        )
        const assistant = docs.find(doc => doc.exists)?.data()
        if (!assistant) return null
        const { resolveLegacyStorageUrl } = require('../shared/legacyStorageUrl')
        const photo = resolveLegacyStorageUrl(assistant.photoURL300 || assistant.photoURL || assistant.photoURL50)
        return {
            name: typeof assistant.displayName === 'string' ? assistant.displayName.trim().slice(0, 80) : '',
            photoUrl: typeof photo === 'string' && photo.startsWith('https://') ? photo : null,
        }
    } catch (error) {
        // The tasks matter more than the picture.
        console.warn('iosWidgetTasks: assistant unavailable', { error: error.message })
        return null
    }
}

/**
 * The latest messages, oldest first, of the person's own chat with the default project's assistant (assistant
 * mode). Every day has its own chat, so before today's first message it is the previous one.
 */
async function getLatestAssistantMessages(db, userId, userData, projects, chatOnly) {
    const format = chatOnly
        ? { maxLength: MAX_CHAT_MESSAGE_LENGTH, keepLines: true }
        : { maxLength: MAX_MESSAGE_LENGTH, keepLines: false }
    const projectId = projects.find(({ id }) => id === userData.defaultProjectId)?.id
    if (!projectId) return []
    try {
        const { listAnnaConversations } = require('../Assistant/dailyAssistantThread')
        const { normalizeAssistantThreadMessage } = require('../MenubarApp/menubarApp').__private__
        // Checks that each chat belongs to the user, who is still a member of its project.
        const { threads } = await listAnnaConversations({ db, userId, limit: 12 })
        for (const { chatId, assistantId } of threads.filter(thread => thread.projectId === projectId).slice(0, 3)) {
            const snapshot = await db
                .collection(`chatComments/${projectId}/topics/${chatId}/comments`)
                .orderBy('created', 'desc')
                .limit(chatOnly ? MAX_CHAT_MESSAGES : MAX_MESSAGES)
                .get()
            const comments = snapshot.docs.map(doc =>
                normalizeAssistantThreadMessage(doc.id, doc.data(), assistantId, '', userId, '')
            )
            const links = await loadLinkTitles(
                db,
                userId,
                comments.map(({ richText }) => richText)
            )
            const messages = comments
                .map(({ id, role, richText, createdAt, pending }) => ({
                    id,
                    fromAssistant: role === 'assistant',
                    // While the assistant works, its text is a placeholder.
                    ...(pending ? { text: '' } : renderPlainText(richText, { ...format, links, isMarkdown: true })),
                    createdAt,
                    pending,
                }))
                .filter(({ text, pending }) => text || pending)
            if (messages.length) return messages.reverse()
        }
    } catch (error) {
        console.warn('iosWidgetTasks: messages unavailable', { error: error.message })
    }
    return []
}

/** The next meetings of today with a link to join. Without a connected calendar there are none. */
async function getMeetings(userId, userData, endOfDay, now, deps) {
    const { loadUpcomingMeetings, readUpcomingCache, writeUpcomingCache } = require('../MenubarApp/menubarApp')
    const cacheKey = `ios-widget__${userId}`
    let timer
    try {
        let result = readUpcomingCache(cacheKey, now)
        if (!result) {
            const timeout = new Promise((resolve, reject) => {
                timer = setTimeout(() => reject(new Error('The calendars did not answer in time')), MEETINGS_TIMEOUT_MS)
            })
            const load = deps.loadMeetings || loadUpcomingMeetings
            result = await Promise.race([load(userId, userData, MEETING_WINDOW_MINUTES, now), timeout])
            writeUpcomingCache(cacheKey, result, now)
        }
        return result.meetings
            .filter(({ startsAt, endsAt, joinUrl }) => {
                return startsAt <= endOfDay && (endsAt || startsAt) > now && /^https:\/\//i.test(joinUrl || '')
            })
            .slice(0, MAX_MEETINGS)
            .map(({ id, title, startsAt, endsAt, joinUrl }) => ({
                id: `${id}__${startsAt}`,
                title: renderName({ name: title }, NO_LINKS).text,
                startsAt,
                endsAt: endsAt || startsAt,
                joinUrl,
            }))
    } catch (error) {
        console.warn('iosWidgetTasks: meetings unavailable', { error: error.message })
        return []
    } finally {
        clearTimeout(timer)
    }
}

/** The red number in place of the assistant's picture; null (the picture) when it cannot be counted. */
async function getUnreadMessages(db, userId, userData) {
    const { countUnreadMessages } = require('./unreadMessages')
    try {
        return await countUnreadMessages(db, userId, userData)
    } catch (error) {
        console.warn('iosWidgetTasks: unread messages unavailable', { error: error.message })
        return null
    }
}

/** Keeps the address for WidgetKit pushes (widgetPush.js) with the token, so signing out ends both. */
async function savePushToken({ tokenRef, tokenData }, { pushToken, pushSandbox }) {
    if (!PUSH_TOKEN.test(pushToken || '')) return
    const sandbox = pushSandbox === true
    if (tokenData.pushToken === pushToken && tokenData.pushSandbox === sandbox) return
    await tokenRef.set({ pushToken, pushSandbox: sandbox }, { merge: true })
}

/**
 * @param {object} options the request without its token: `projectIds` limits the tasks to these projects,
 *   `pushToken` and `pushSandbox` say where the widget takes its pushes. For the Apple Watch app (PT-5870), which
 *   shows one at a time and need not wait for the rest: `tasksOnly` leaves out the meetings and the chat,
 *   `chatOnly` is just the chat, with longer messages
 */
async function getIosWidgetTasks(token, deps = {}, options = {}) {
    const tokenUser = await (deps.resolveToken || resolveIosWidgetToken)(token, deps)
    if (!tokenUser) throw Object.assign(new Error('Open Alldone to reconnect the widget'), { status: 401 })

    const { getUserLocalDayBounds } = require('../Assistant/contextTimestampHelper')
    const { FocusTaskService } = require('../shared/FocusTaskService')
    const { SECTION_MAIN, buildTodayTaskList } = require('./todayTaskList')
    const { canCompleteInWidget } = require('./taskCompletion')
    const { userId, userData } = tokenUser
    const db = deps.db || admin.firestore()
    const now = deps.now || Date.now()
    const { endOfDay } = getUserLocalDayBounds(userData, now)
    if (options.chatOnly === true) {
        const { active } = await getMemberProjects(db, userId, userData)
        const [assistant, messages] = await Promise.all([
            getDefaultAssistant(db, userData, active),
            getLatestAssistantMessages(db, userId, userData, active, true),
        ])
        return { assistant, messages, generatedAt: now }
    }
    const pushTokenPromise = savePushToken(tokenUser, options).catch(error =>
        console.warn('iosWidgetTasks: push token not saved', { error: error.message })
    )
    const tasksOnly = options.tasksOnly === true
    const meetingsPromise = tasksOnly ? [] : getMeetings(userId, userData, endOfDay, now, deps)
    const unreadPromise = getUnreadMessages(db, userId, userData)
    const member = await getMemberProjects(db, userId, userData)
    // The chat belongs to the default project, whichever projects this widget shows.
    const assistantPromise = getDefaultAssistant(db, userData, member.active)
    const messagesPromise = tasksOnly ? [] : getLatestAssistantMessages(db, userId, userData, member.active)

    const chosen = Array.isArray(options.projectIds) && options.projectIds.length ? new Set(options.projectIds) : null
    const isShown = project => !!project && (!chosen || chosen.has(project.id))
    const active = member.active.filter(isShown)
    const focusProject = isShown(member.focusProject) ? member.focusProject : null
    // As in "All projects": the focus task's project leads, even when it is no active one.
    const projects = focusProject ? [focusProject, ...active.filter(({ id }) => id !== focusProject.id)] : active
    const canComplete = task => canCompleteInWidget(task, userId, userData, now)

    const activeIds = new Set(active.map(({ id }) => id))
    const tasksByProject = []
    let openToday = 0
    // Bounded, so that an account with many projects does not hold all snapshots in memory at once.
    for (let start = 0; start < projects.length; start += PROJECT_BATCH_SIZE) {
        const batch = projects.slice(start, start + PROJECT_BATCH_SIZE)
        const results = await Promise.all(batch.map(project => getProjectTasksToday(db, project.id, userId, endOfDay)))
        results.forEach(({ count, tasks }, index) => {
            if (activeIds.has(batch[index].id)) openToday += count
            tasksByProject.push({ projectId: batch[index].id, tasks })
        })
    }

    const focusTaskId = (focusProject && userData.inFocusTaskId) || null
    const goalLoader = new FocusTaskService({ database: db })
    const list = await buildTodayTaskList({
        projects: tasksByProject,
        userId,
        focusTaskId,
        amount: MAX_TASKS_AFTER_FOCUS,
        loadGoals: projectId => goalLoader.getGoalsOrderingDataForProject(projectId, userId),
    })
    const shown = [...list]
    const focusIsListed = tasksByProject.some(({ tasks }) => tasks.some(({ id }) => id === focusTaskId))
    if (focusTaskId && !focusIsListed) {
        const focusTask = await loadUnlistedFocusTask(db, focusProject.id, focusTaskId, userId)
        const section = focusTask && {
            type: SECTION_MAIN,
            hasGoals: false,
            goals: [{ goal: null, tasks: [focusTask] }],
        }
        if (section) shown.unshift({ projectId: focusProject.id, sections: [section] })
    }

    const shownGroups = shown.flatMap(({ sections }) => sections.flatMap(({ goals }) => goals))
    const links = await loadLinkTitles(
        db,
        userId,
        shownGroups.flatMap(({ goal, tasks }) => [goal, ...tasks].filter(Boolean).map(getRawName))
    )
    const projectsById = new Map(projects.map(project => [project.id, project]))

    await pushTokenPromise
    return {
        openToday,
        projects: shown.map(({ projectId, sections }) =>
            toWidgetProject(projectsById.get(projectId), sections, links, focusTaskId, canComplete)
        ),
        // For the project filter in the widget's settings.
        projectOptions: member.active.map(({ id, name }) => ({ id, name: typeof name === 'string' ? name : '' })),
        meetings: await meetingsPromise,
        assistant: await assistantPromise,
        messages: await messagesPromise,
        unreadMessages: await unreadPromise,
        // The count changes when the user's day does; the widget asks again then.
        dayEndsAt: endOfDay,
        generatedAt: now,
    }
}

async function handleIosWidgetTasks(req, res) {
    res.set('Cache-Control', 'no-store')
    if (req.method !== 'POST') {
        res.status(405).json({ success: false, error: 'Method not allowed' })
        return
    }

    const token = req.body?.token
    const tokenKey = typeof token === 'string' ? hashValue(token).slice(0, 16) : 'invalid'
    if (
        isRateLimited(`ios-widget:ip:${getRequestIp(req)}`, 120, 60 * 1000) ||
        isRateLimited(`ios-widget:token:${tokenKey}`, 30, 60 * 1000)
    ) {
        res.status(429).json({ success: false, error: 'Rate limit exceeded' })
        return
    }

    try {
        res.status(200).json({ success: true, ...(await getIosWidgetTasks(token, {}, req.body)) })
    } catch (error) {
        console.error('iosWidgetTasks: error', { status: error.status || 500, error: error.message })
        res.status(error.status || 500).json({
            success: false,
            error: error.status ? error.message : 'Could not load the tasks',
        })
    }
}

module.exports = {
    getIosWidgetTasks,
    handleIosWidgetTasks,
    mintIosWidgetToken,
    resolveIosWidgetToken,
    revokeIosWidgetToken,
}
