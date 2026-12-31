'use strict'

const { getIosWidgetTasks, mintIosWidgetToken, resolveIosWidgetToken, revokeIosWidgetToken } = require('./iosWidget')
const { createDb } = require('./testFirestore')
const { mintIosShareExtensionToken, resolveIosShareToken } = require('../IosShareExtension/iosShareExtension')

const USER = 'user-1'
const NOW = Date.UTC(2026, 11, 28, 12)
const DAY = 24 * 60 * 60 * 1000

// Meetings are cached for a minute; every test asks for its own.
jest.mock('../MenubarApp/menubarApp', () => ({
    ...jest.requireActual('../MenubarApp/menubarApp'),
    readUpcomingCache: () => null,
    writeUpcomingCache: () => {},
}))

const task = (overrides = {}) => ({
    name: 'Task',
    extendedName: 'Task',
    done: false,
    parentId: null,
    userId: USER,
    currentReviewerId: USER,
    isPublicFor: [0],
    observersIds: [],
    dueDateByObserversIds: {},
    dueDate: NOW,
    sortIndex: 1,
    priority: 'none',
    ...overrides,
})

const userData = {
    projectIds: ['p1', 'p2', 'archived', 'left'],
    archivedProjectIds: ['archived'],
    timezone: 'Europe/Berlin',
}

const createWorkspace = (tasks, user = {}) =>
    createDb({
        [`users/${USER}`]: { ...userData, ...user },
        'projects/p1': { name: 'First', color: '#0C66FF', userIds: [USER], sortIndexByUser: { [USER]: 20 } },
        'projects/p2': { name: 'Second', color: 'var(--x)', userIds: [USER], sortIndexByUser: { [USER]: 10 } },
        'projects/archived': { name: 'Archived', userIds: [USER] },
        // Still listed on the user document, but no longer a member.
        'projects/left': { name: 'Left', userIds: ['someone-else'] },
        ...tasks,
    })

const load = async (db, options = {}, loadMeetings = async () => ({ meetings: [] })) => {
    const { token } = await mintIosWidgetToken(USER, '3EA4AE5E-2B7B-4BC8-86DE-19BA8D72C7D8', { db, now: NOW })
    return getIosWidgetTasks(token, { db, now: NOW, loadMeetings }, options)
}

// [project, [section, [goal or '-', ...task ids]]]
const shape = ({ projects }) =>
    projects.map(({ id, sections }) => [
        id,
        ...sections.map(({ type, goals }) => [
            type,
            ...goals.map(({ name, tasks }) => [name || '-', ...tasks.map(({ id }) => id)]),
        ]),
    ])
const ids = ({ projects }) =>
    projects.flatMap(({ sections }) =>
        sections.flatMap(({ goals }) => goals.flatMap(({ tasks }) => tasks.map(({ id }) => id)))
    )
const goal = (name, date) => ({
    name,
    extendedName: name,
    ownerId: 'ALL_USERS',
    isPublicFor: [0],
    assigneesIds: [USER],
    startingMilestoneDate: date,
    completionMilestoneDate: date,
    progress: 0,
})

describe('iOS widget backend', () => {
    it('counts and lists what is open today, and nothing else', async () => {
        const db = createWorkspace({
            'items/p1/tasks/today': task(),
            'items/p1/tasks/overdue': task({ dueDate: NOW - 3 * DAY }),
            'items/p1/tasks/tomorrow': task({ dueDate: NOW + DAY }),
            'items/p1/tasks/done': task({ done: true }),
            'items/p1/tasks/subtask': task({ parentId: 'today' }),
            'items/p1/tasks/colleague': task({ userId: 'other', currentReviewerId: 'other' }),
            'items/p1/tasks/private': task({ isPublicFor: ['other'] }),
            'items/archived/tasks/archived': task(),
            'items/left/tasks/left': task(),
        })

        const result = await load(db)

        expect(result.openToday).toBe(2)
        expect(ids(result).sort()).toEqual(['overdue', 'today'])
    })

    it('counts workstream and observed tasks like the app, but lists only the own ones like the task pill', async () => {
        const db = createWorkspace({
            'projectsWorkstreams/p1/workstreams/ws@team': { userIds: [USER] },
            'items/p1/tasks/own': task(),
            'items/p1/tasks/workstream': task({ userId: 'ws@team', currentReviewerId: 'ws@team' }),
            'items/p1/tasks/observed': task({
                userId: 'other',
                currentReviewerId: 'other',
                dueDate: NOW + 9 * DAY,
                observersIds: [USER],
                dueDateByObserversIds: { [USER]: NOW },
            }),
            'items/p1/tasks/observedLater': task({
                userId: 'other',
                currentReviewerId: 'other',
                observersIds: [USER],
                dueDateByObserversIds: { [USER]: NOW + DAY },
            }),
        })

        const result = await load(db)

        expect(result.openToday).toBe(3)
        expect(ids(result)).toEqual(['own'])
    })

    it('groups by project, section and goal in the order of the task list', async () => {
        const db = createWorkspace({
            'goals/p1/items/soon': goal('Soon', NOW + DAY),
            'goals/p1/items/later': goal('Later', NOW + 20 * DAY),
            'goals/p1/items/hidden': { ...goal('Hidden', NOW + DAY), isPublicFor: ['other'] },
            'goalsMilestones/p1/milestonesItems/m1': { date: NOW + DAY, ownerId: 'ALL_USERS' },
            'goalsMilestones/p1/milestonesItems/m2': { date: NOW + 20 * DAY, ownerId: 'ALL_USERS' },
            'items/p1/tasks/general': task({ sortIndex: 9 }),
            'items/p1/tasks/secret': task({ parentGoalId: 'hidden' }),
            'items/p1/tasks/later': task({ parentGoalId: 'later', sortIndex: 8 }),
            'items/p1/tasks/soon': task({ parentGoalId: 'soon', sortIndex: 7 }),
            'items/p1/tasks/soonMust': task({ parentGoalId: 'soon', priority: 'must_do' }),
            'items/p1/tasks/mention': task({ genericData: {} }),
            'items/p2/tasks/meeting': task({ calendarData: { start: { dateTime: '2026-12-28T13:00:00Z' } } }),
            'items/p2/tasks/review': task({ userIds: ['other', USER], stepHistory: [-1, 's1'] }),
        })

        const result = await load(db)

        expect(shape(result)).toEqual([
            [
                'p1',
                ['main', ['Soon', 'soonMust', 'soon'], ['Later', 'later'], ['-', 'general', 'secret']],
                ['mention', ['-', 'mention']],
            ],
            ['p2', ['workflow', ['-', 'review']], ['calendar', ['-', 'meeting']]],
        ])
        expect(result.projects[0].sections.map(({ hasGoals }) => hasGoals)).toEqual([true, false])
        expect(result.projects[1].sections[1].goals[0].tasks[0].startsAt).toBe(Date.UTC(2026, 11, 28, 13))
    })

    it('sends the progress of a goal, and none for general tasks', async () => {
        const db = createWorkspace({
            'goals/p1/items/set': { ...goal('Set', NOW + DAY), progress: 40 },
            'goals/p1/items/automatic': {
                ...goal('Automatic', NOW + DAY),
                progress: 'DYNAMIC_PERCENT',
                dynamicProgress: 66.6,
            },
            'goals/p1/items/new': goal('New', NOW + DAY),
            'goalsMilestones/p1/milestonesItems/m1': { date: NOW + DAY, ownerId: 'ALL_USERS' },
            'items/p1/tasks/a': task({ parentGoalId: 'set' }),
            'items/p1/tasks/b': task({ parentGoalId: 'automatic' }),
            'items/p1/tasks/c': task({ parentGoalId: 'new' }),
            'items/p1/tasks/d': task(),
        })

        const { goals } = (await load(db)).projects[0].sections[0]

        expect(Object.fromEntries(goals.map(({ name, progress }) => [name, progress]))).toEqual({
            Set: 40,
            Automatic: 67,
            New: 0,
            null: undefined,
        })
    })

    it('starts with the focus task and its project, also when it is not due today', async () => {
        const tasks = {
            'items/p1/tasks/first': task(),
            'items/p2/tasks/above': task({ priority: 'must_do' }),
            'items/p2/tasks/focus': task(),
        }
        const user = { inFocusTaskId: 'focus', inFocusTaskProjectId: 'p2' }

        const listed = await load(createWorkspace(tasks, user))
        expect(ids(listed)).toEqual(['focus', 'above', 'first'])
        expect(listed.projects[0].sections[0].goals[0].tasks[0].isFocus).toBe(true)

        const due = { ...tasks, 'items/p2/tasks/focus': task({ dueDate: NOW + 5 * DAY }) }
        const later = await load(createWorkspace(due, user))
        expect(ids(later)).toEqual(['focus', 'above', 'first'])
        expect(later.openToday).toBe(2)

        const hidden = { ...tasks, 'items/p2/tasks/focus': task({ isPublicFor: ['other'] }) }
        expect(ids(await load(createWorkspace(hidden, user)))).toEqual(['above', 'first'])
        // A project the user has left stays closed, whatever the user document says.
        const left = createWorkspace(
            { ...tasks, 'items/left/tasks/foreign': task() },
            { inFocusTaskId: 'foreign', inFocusTaskProjectId: 'left' }
        )
        expect(ids(await load(left))).toEqual(['first', 'above', 'focus'])
    })

    it('names the assistant of the default project, with its picture', async () => {
        const assistants = {
            'assistants/p2/items/anna': {
                displayName: ' Anna ',
                isDefault: true,
                photoURL300: 'https://example.com/anna.png',
            },
            'assistants/left/items/spy': { displayName: 'Spy', isDefault: true },
        }
        const { assistant } = await load(createWorkspace(assistants, { defaultProjectId: 'p2' }))
        expect(assistant).toEqual({ name: 'Anna', photoUrl: 'https://example.com/anna.png' })

        expect((await load(createWorkspace(assistants, { defaultProjectId: 'left' }))).assistant).toBeNull()
        const insecure = {
            'assistants/p2/items/anna': { displayName: 'A', isDefault: true, photoURL: 'http://x/a.png' },
        }
        expect((await load(createWorkspace(insecure, { defaultProjectId: 'p2' }))).assistant.photoUrl).toBeNull()
    })

    describe('the assistant chat', () => {
        const chatId = day => `AnnaChat${day}${USER}`
        const thread = (projectId, day, owner = USER) => ({
            [`users/${USER}/private/annaConversation/threads/${projectId}__${chatId(day)}`]: {
                projectId,
                chatId: chatId(day),
                created: Number(day),
            },
            [`chatObjects/${projectId}/chats/${chatId(day)}`]: {
                annaOwnerId: owner,
                creatorId: owner,
                assistantId: 'anna',
            },
        })
        const comment = (projectId, day, id, data) => ({
            [`chatComments/${projectId}/topics/${chatId(day)}/comments/${id}`]: { creatorId: 'anna', ...data },
        })
        const messages = async (documents, user) =>
            (await load(createWorkspace(documents, { defaultProjectId: 'p1', ...user }))).messages

        it('shows the latest messages as plain text, oldest first', async () => {
            const result = await messages({
                ...thread('p1', '20261228'),
                ...comment('p1', '20261228', 'c1', { created: 1, commentText: 'Too old' }),
                ...comment('p1', '20261228', 'c2', { created: 2, commentText: 'What is next?', creatorId: USER }),
                ...comment('p1', '20261228', 'c3', {
                    created: 3,
                    commentText: '## Plan\n- **Call** [Sam](https://example.com/x)\n- `Ship`',
                }),
                ...comment('p1', '20261228', 'c4', { created: 4, commentText: 'Thinking...', isLoading: true }),
            })
            expect(result).toEqual([
                { id: 'c2', fromAssistant: false, text: 'What is next?', createdAt: 2, pending: false },
                {
                    id: 'c3',
                    fromAssistant: true,
                    text: 'Plan • Call Sam • Ship',
                    parts: [{ text: 'Plan • Call ' }, { text: 'Sam', kind: 'link' }, { text: ' • Ship' }],
                    createdAt: 3,
                    pending: false,
                },
                { id: 'c4', fromAssistant: true, text: '', createdAt: 4, pending: true },
            ])
        })

        it('gives the chat of the watch more messages, their lines and nothing else', async () => {
            const text = `## Plan\n\n\n- **Call** Sam\n- ${'x'.repeat(500)}`
            const comments = Array.from({ length: 10 }, (_, index) =>
                comment('p1', '20261228', `c${index}`, { created: index + 1, commentText: text })
            )
            const db = createWorkspace(Object.assign({ ...thread('p1', '20261228') }, ...comments), {
                defaultProjectId: 'p1',
            })
            const loadMeetings = jest.fn(async () => ({ meetings: [] }))
            const result = await load(db, { chatOnly: true }, loadMeetings)
            expect(Object.keys(result).sort()).toEqual(['assistant', 'generatedAt', 'messages'])
            expect(result.messages).toHaveLength(8)
            expect(result.messages.at(-1)).toMatchObject({ id: 'c9', text: `Plan\n\n• Call Sam\n• ${'x'.repeat(500)}` })
            expect(loadMeetings).not.toHaveBeenCalled()
        })

        it('names the people, files and links of a message, also right after a line break', async () => {
            const url = 'https://my.alldone.app/projects/p1/tasks/linked/chat'
            const db = createWorkspace(
                {
                    ...thread('p1', '20261228'),
                    ...comment('p1', '20261228', 'c1', {
                        created: 1,
                        commentText: `Done:\n@SamM2mVOSjAVPPKweLHill#user-2, see ${url}.`,
                    }),
                    'items/p1/tasks/linked': task({ extendedName: 'Ship it', done: true }),
                },
                { defaultProjectId: 'p1' }
            )
            const [message] = (await load(db, { chatOnly: true })).messages
            expect(message.text).toBe('Done:\n@Sam Hill, see Ship it.')
            expect(message.parts).toEqual([
                { text: 'Done:\n' },
                { text: '@Sam Hill', kind: 'mention' },
                { text: ', see ' },
                { text: 'Ship it', kind: 'link' },
                { text: '.' },
            ])
        })

        it("falls back to the last day with messages, and never leaves the default project's chat", async () => {
            const documents = {
                ...thread('p1', '20261228'),
                ...thread('p1', '20261227'),
                ...comment('p1', '20261227', 'c1', { created: 1, commentText: 'Yesterday' }),
                ...thread('p2', '20261228'),
                ...comment('p2', '20261228', 'c2', { created: 2, commentText: 'Other project' }),
            }
            expect((await messages(documents)).map(({ text }) => text)).toEqual(['Yesterday'])
        })

        it("shows neither someone else's chat nor one of a project the user has left", async () => {
            const foreign = {
                ...thread('p1', '20261228', 'other'),
                ...comment('p1', '20261228', 'c1', { created: 1, commentText: 'Secret' }),
            }
            expect(await messages(foreign)).toEqual([])
            const left = {
                ...thread('left', '20261228'),
                ...comment('left', '20261228', 'c1', { created: 1, commentText: 'Secret' }),
            }
            expect(await messages(left, { defaultProjectId: 'left' })).toEqual([])
        })
    })

    it('limits tasks and count to the chosen projects, but keeps offering all of them', async () => {
        const db = createWorkspace(
            {
                'items/p1/tasks/one': task(),
                'items/p2/tasks/two': task(),
                'items/p2/tasks/focus': task(),
                'items/left/tasks/left': task(),
            },
            { inFocusTaskId: 'focus', inFocusTaskProjectId: 'p2' }
        )
        const options = [
            { id: 'p1', name: 'First' },
            { id: 'p2', name: 'Second' },
        ]
        const work = await load(db, { projectIds: ['p1'] })
        expect(ids(work)).toEqual(['one'])
        expect(work.openToday).toBe(1)
        expect(work.projectOptions).toEqual(options)

        // Choosing a project the user has left opens nothing.
        const left = await load(db, { projectIds: ['left'] })
        expect([left.openToday, ids(left), left.projectOptions]).toEqual([0, [], options])
        expect((await load(db, { projectIds: [] })).openToday).toBe(3)
    })

    it("lists today's next meetings that can be joined", async () => {
        const HOUR = 60 * 60 * 1000
        const meeting = (id, start, end, joinUrl = 'https://meet.example.com/x') => ({
            id,
            title: `Meeting ${id}`,
            startsAt: NOW + start * HOUR,
            endsAt: NOW + end * HOUR,
            joinUrl,
            attendeeEmails: ['someone@example.com'],
        })
        const loadMeetings = async () => ({
            meetings: [
                meeting('over', -2, -1),
                meeting('running', -0.5, 0.5),
                meeting('script', 1, 2, 'javascript:alert(1)'),
                meeting('next', 1, 2),
                // 01:00 of the next day in Berlin
                meeting('tomorrow', 12, 13),
            ],
        })
        const { meetings } = await load(createWorkspace({}), {}, loadMeetings)
        expect(meetings.map(({ title }) => title)).toEqual(['Meeting running', 'Meeting next'])
        // Other people's addresses are not the widget's business.
        expect(Object.keys(meetings[0]).sort()).toEqual(['endsAt', 'id', 'joinUrl', 'startsAt', 'title'])

        const broken = async () => {
            throw new Error('Calendar down')
        }
        const result = await load(createWorkspace({ 'items/p1/tasks/a': task() }), {}, broken)
        expect([result.openToday, result.meetings]).toEqual([1, []])
    })

    it('offers the checkbox only where ticking needs no further answer', async () => {
        const recurring = { recurrence: 'daily', recurrenceOriginalDueDate: null }
        const tasks = {
            plain: task(),
            recurring: task(recurring),
            recurringOverdue: task({ ...recurring, dueDate: NOW - 2 * DAY }),
            recurringPostponed: task({ ...recurring, recurrenceOriginalDueDate: NOW - 2 * DAY }),
            meeting: task({ calendarData: { start: {} } }),
            email: task({ gmailData: { messageId: 'm' } }),
            suggested: task({ suggestedBy: 'other' }),
            review: task({ userIds: ['other', USER], userId: 'other', stepHistory: [-1, 's1'] }),
        }
        const db = createWorkspace(
            Object.fromEntries(Object.entries(tasks).map(([id, data]) => [`items/p1/tasks/${id}`, data]))
        )
        const { projects } = await load(db)
        const listed = projects.flatMap(({ sections }) =>
            sections.flatMap(({ goals }) => goals.flatMap(goal => goal.tasks))
        )
        expect(listed).toHaveLength(8)
        expect(
            listed
                .filter(({ canComplete }) => canComplete)
                .map(({ id }) => id)
                .sort()
        ).toEqual(['plain', 'recurring'])
    })

    it('remembers where the widget takes its pushes, with the token', async () => {
        const db = createWorkspace({})
        const tokens = () => [...db.store].filter(([key]) => key.startsWith('iosWidgetTokens/')).map(([, data]) => data)
        await load(db, { pushToken: 'not a token' })
        expect(tokens()[0].pushToken).toBeUndefined()
        await load(db, { pushToken: 'ab'.repeat(32), pushSandbox: true })
        const active = tokens().filter(({ revoked }) => !revoked)
        expect(active).toHaveLength(1)
        expect(active[0]).toMatchObject({ userId: USER, pushToken: 'ab'.repeat(32), pushSandbox: true })
    })

    it('sends clean names and only valid project colors', async () => {
        const db = createWorkspace({
            'items/p1/tasks/a': task({ extendedName: `Call\n${'x'.repeat(300)}` }),
            'items/p2/tasks/b': task(),
        })

        const { projects } = await load(db)
        const { name } = projects[0].sections[0].goals[0].tasks[0]

        expect(name).toMatch(/^Call x+…$/)
        expect(name).toHaveLength(160)
        expect(projects.map(({ color }) => color)).toEqual(['#0C66FF', null])
    })

    it('caps the list but not the count', async () => {
        const tasks = Object.fromEntries(
            Array.from({ length: 40 }, (_, index) => [`items/p1/tasks/t${index}`, task({ sortIndex: index })])
        )
        const result = await load(createWorkspace(tasks))

        expect(result.openToday).toBe(40)
        expect(ids(result)).toHaveLength(23)
    })

    it('ends the day in the timezone of the user', async () => {
        const db = createWorkspace({ 'items/p1/tasks/a': task({ dueDate: Date.UTC(2026, 11, 28, 23, 30) }) })
        const result = await load(db)

        // 23:30 UTC is already the 29th in Berlin.
        expect(result.openToday).toBe(0)
        expect(result.dayEndsAt).toBe(Date.UTC(2026, 11, 28, 23) - 1)
    })

    it('shows mentions and links in task names as the app does', async () => {
        const url = id => `https://my.alldone.app/projects/p1/tasks/${id}`
        const db = createWorkspace({
            'items/p1/tasks/visible': task({ extendedName: 'Plan', dueDate: NOW + DAY }),
            'items/p1/tasks/secret': task({ extendedName: 'Secret', isPrivate: true, userId: 'x', isPublicFor: ['x'] }),
            'items/p1/tasks/a': task({ extendedName: `Ask @SamM2mVOSjAVPPKweLHill#user-2 about ${url('visible')}?` }),
            'items/p1/tasks/b': task({ extendedName: `Read ${url('secret')}` }),
            'items/p1/tasks/c': task({ extendedName: `&Comment of ${url('visible')}`, genericData: {} }),
            'items/p1/tasks/d': task(),
        })
        const tasks = (await load(db)).projects.flatMap(({ sections }) =>
            sections.flatMap(({ goals }) => goals.flatMap(({ tasks }) => tasks))
        )
        expect(Object.fromEntries(tasks.map(({ id, name }) => [id, name]))).toEqual({
            a: 'Ask @Sam Hill about Plan?',
            b: 'Read my.alldone.app…',
            c: 'Comment of Plan',
            d: 'Task',
        })
        expect(tasks.find(({ id }) => id === 'b').nameParts).toEqual([
            { text: 'Read ' },
            { text: 'my.alldone.app…', kind: 'link' },
        ])
        expect(tasks.find(({ id }) => id === 'd')).not.toHaveProperty('nameParts')
    })

    it('counts the unread messages like the red badge in the app, for widget and watch', async () => {
        const unread = (projectId, id, followed = true) => ({
            [`chatNotifications/${projectId}/${USER}/${id}`]: { chatId: 'chat', followed },
        })
        const db = createWorkspace(
            {
                'projects/guide': { userIds: [USER] },
                ...unread('p1', 'c1'),
                ...unread('p1', 'c2'),
                ...unread('p1', 'grey', false),
                ...unread('guide', 'c3'),
                ...unread('archived', 'c4'),
                ...unread('left', 'c5'),
                [`chatNotifications/p1/other/c6`]: { chatId: 'chat', followed: true },
            },
            { projectIds: ['p1', 'p2', 'guide', 'archived', 'left'], guideProjectIds: ['guide'] }
        )
        expect((await load(db)).unreadMessages).toBe(3)
        expect((await load(db, { tasksOnly: true, projectIds: ['p2'] })).unreadMessages).toBe(3)
        expect((await load(createWorkspace({}))).unreadMessages).toBe(0)
    })

    it('loads only the tasks for the watch', async () => {
        const db = createWorkspace({ 'items/p1/tasks/a': task() })
        const loadMeetings = jest.fn(async () => ({ meetings: [] }))
        const result = await load(db, { tasksOnly: true }, loadMeetings)
        expect(ids(result)).toEqual(['a'])
        expect(result).toMatchObject({ openToday: 1, meetings: [], assistant: null, messages: [] })
        expect(loadMeetings).not.toHaveBeenCalled()
    })

    it('gives the watch a token of its own: revoking it leaves the widget signed in', async () => {
        const db = createWorkspace({})
        const widget = await mintIosWidgetToken(USER, '3EA4AE5E-2B7B-4BC8-86DE-19BA8D72C7D8', { db })
        const watchId = '9C1B7A52-0D0E-4E0A-9B51-6B8F6C0F7A11'
        const watch = await mintIosWidgetToken(USER, watchId, { db })
        await expect(resolveIosWidgetToken(widget.token, { db })).resolves.toMatchObject({ userId: USER })
        await expect(resolveIosWidgetToken(watch.token, { db })).resolves.toMatchObject({ userId: USER })

        await revokeIosWidgetToken(USER, watchId, { db })
        await expect(resolveIosWidgetToken(watch.token, { db })).resolves.toBeNull()
        await expect(resolveIosWidgetToken(widget.token, { db })).resolves.toMatchObject({ userId: USER })
    })

    it('keeps the widget and the share extension apart: neither token opens the other endpoint', async () => {
        const db = createWorkspace({})
        const installationId = '3EA4AE5E-2B7B-4BC8-86DE-19BA8D72C7D8'
        const widget = await mintIosWidgetToken(USER, installationId, { db, projectId: 'alldonealeph' })
        const share = await mintIosShareExtensionToken(USER, installationId, { db })

        expect(widget.endpointUrl).toBe('https://europe-west1-alldonealeph.cloudfunctions.net/iosWidgetTasks')
        await expect(resolveIosShareToken(widget.token, { db })).resolves.toBeNull()
        await expect(resolveIosWidgetToken(share.token, { db })).resolves.toBeNull()
        await expect(resolveIosWidgetToken(widget.token, { db })).resolves.toMatchObject({ userId: USER })
        await expect(getIosWidgetTasks(share.token, { db })).rejects.toMatchObject({ status: 401 })
    })
})
