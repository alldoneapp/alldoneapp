'use strict'

// AT-3354: "Plan my day" through its real entry points: an MCP client sending JSON-RPC to the Alldone MCP server, an
// assistant's tool call (executeToolNatively), and the press on the card (runChatCardAction). Below them everything
// is real (proposal, card, daily plan service, undo) on a fake Firestore; only the OAuth identity and the external
// modules are stubbed. All data is made up.

jest.mock('firebase-admin', () => {
    const firestore = jest.fn()
    firestore.FieldValue = { serverTimestamp: jest.fn(() => 'now') }
    return { firestore, app: jest.fn(() => ({ options: { projectId: 'demo-test' } })) }
})
jest.mock('firebase-admin/firestore', () => {
    const { fakeFieldValue } = jest.requireActual('../Tests/fakeFirestore')
    return {
        FieldValue: { ...fakeFieldValue, serverTimestamp: jest.fn(() => 'now'), increment: jest.fn(() => 1) },
        Timestamp: { now: jest.fn(() => 'now') },
    }
})
jest.mock('./auth/cloudOAuth.js', () => ({
    CloudOAuthHandler: jest.fn().mockImplementation(() => ({})),
    CloudSessionManager: jest.fn().mockImplementation(() => ({})),
    UserSessionManager: jest.fn().mockImplementation(() => ({})),
}))
jest.mock('./config/environments.js', () => ({
    getEnvironmentConfig: jest.fn(() => ({ mcpBaseUrl: 'https://my.alldone.app' })),
}))
jest.mock('firebase-functions/params', () => ({
    defineString: jest.fn(() => ({ value: jest.fn(() => '') })),
}))
jest.mock('googleapis', () => ({ google: { calendar: jest.fn() } }))

const admin = require('firebase-admin')
const moment = require('moment-timezone')
const { createFakeFirestore } = require('../Tests/fakeFirestore')
const { runChatCardAction } = require('../Assistant/chatUi/chatUiActionCallable')
const { resetChatUiRolloutCacheForTests } = require('../Assistant/chatUi/chatUiTool')
const { validateChatUi } = require('../Assistant/chatUi/chatUiCatalog')

const ZONE = 'Europe/Berlin'
// A Wednesday morning.
const NOW = moment.tz('2026-12-16 08:00', ZONE).valueOf()
const TODAY = '2026-12-16'
const DUE = NOW - 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000

const task = (name, extra = {}) => ({
    name,
    extendedName: name,
    userId: 'ann',
    userIds: ['ann'],
    currentReviewerId: 'ann',
    creatorId: 'ann',
    done: false,
    inDone: false,
    parentId: null,
    isSubtask: false,
    dueDate: DUE,
    created: DUE - 10 * DAY,
    priority: 'none',
    timesPostponed: 0,
    isPublicFor: [0, 'ann'],
    stepHistory: [-1],
    subtaskIds: [],
    observersIds: [],
    sortIndex: 1,
    ...extra,
})
const predicted = (key, pTriage, extra = {}) => ({
    key,
    prediction: { pTriage, rec: 'postpone', preselect: true, hardLimits: [], ...extra },
})

const seed = (extra = {}) => ({
    'users/ann': {
        displayName: 'Ann',
        language: 'de',
        timezone: ZONE,
        projectIds: ['p1', 'p2', 'left'],
        defaultProjectId: 'p1',
    },
    'users/bob': { displayName: 'Bob', timezone: ZONE, projectIds: ['p1'], defaultProjectId: 'p1' },
    'projects/p1': { name: 'Launch', active: true, userIds: ['ann', 'bob'] },
    'projects/p2': { name: 'Private', active: true, userIds: ['ann'] },
    // Ann was removed here; her user document still names it.
    'projects/left': { name: 'Left', active: true, userIds: ['bob'] },
    'items/p1/tasks/t90': task('Old newsletter idea'),
    'items/p1/tasks/t65': task('Maybe later'),
    'items/p2/tasks/t85': task('Clean the garage', { timesPostponed: 4 }),
    'items/p1/tasks/key': task('Contract', { priority: 'should_do' }),
    'items/p1/tasks/plain': task('Call the printer'),
    'items/p1/tasks/bobs': task('Bob secret', { userId: 'bob', currentReviewerId: 'bob', isPublicFor: ['bob'] }),
    'items/left/tasks/old': task('Task in a left project'),
    'items/p1/tasks/tomorrow': task('Not today', { dueDate: NOW + DAY }),
    [`users/ann/inboxDays/${TODAY}`]: {
        predictionDays: 20,
        tasks: [
            predicted('p1:t90', 0.9),
            predicted('p1:t65', 0.65),
            predicted('p2:t85', 0.85),
            predicted('p1:key', 0.95),
            predicted('left:old', 0.95),
        ],
    },
    [`users/bob/inboxDays/${TODAY}`]: { predictionDays: 3, tasks: [predicted('p1:bobs', 0.9)] },
    'chatObjects/p1/chats/topic': { title: 'Daily', type: 'topics', isPublicFor: [0], creatorId: 'ann', members: [] },
    'chatObjects/p1/chats/bobsTopic': { title: 'Bob', type: 'topics', isPublicFor: ['bob'], creatorId: 'bob' },
    'assistants/p1/items/anna': { uid: 'anna', displayName: 'Anna', allowedTools: ['get_day_plan'] },
    ...extra,
})

describe('Plan my day over MCP and for assistants (AT-3354)', () => {
    let AlldoneSimpleMCPServer
    let executeToolNatively
    let db

    const quietTimers = work => {
        const original = global.setTimeout
        global.setTimeout = jest.fn(() => 0)
        try {
            return work()
        } finally {
            global.setTimeout = original
        }
    }

    beforeAll(() => {
        quietTimers(() => {
            ;({ AlldoneSimpleMCPServer } = require('./mcpServerSimple'))
            ;({ executeToolNatively } = require('../Assistant/assistantHelper'))
        })
    })

    const start = extra => {
        db = createFakeFirestore(seed(extra))
        admin.firestore.mockReturnValue(db)
    }

    beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW)
        ;['log', 'warn', 'info', 'error'].forEach(name => jest.spyOn(console, name).mockImplementation(() => {}))
        resetChatUiRolloutCacheForTests()
        start()
    })
    afterEach(() => jest.restoreAllMocks())

    const mcp = (userId = 'ann') => {
        const server = quietTimers(() => new AlldoneSimpleMCPServer())
        server.getAuthenticatedUserForClient = jest.fn().mockResolvedValue(userId)
        server.checkRateLimits = jest.fn().mockResolvedValue({ allowed: true })
        server.getUserProjectList = jest.fn().mockResolvedValue([{ id: 'p1', name: 'Launch' }])
        server.getUserDefaultProject = jest.fn().mockResolvedValue('p1')
        server.isBrowserAgentRequest = jest.fn(() => false)
        server.getMcpClientLabel = jest.fn(() => 'Codex')
        const rpc = async (method, params) => {
            const response = await server.handleSingleJsonRpc(
                { jsonrpc: '2.0', id: 1, method, params },
                { headers: {} }
            )
            if (response.error) throw new Error(response.error.message)
            return response.result
        }
        return {
            listTools: async () => (await rpc('tools/list', {})).tools,
            call: async (name, args = {}) =>
                JSON.parse((await rpc('tools/call', { name, arguments: args })).content[0].text),
        }
    }
    const asAssistant = (name, args = {}, { userId = 'ann', runtime = {} } = {}) =>
        executeToolNatively(
            name,
            args,
            'p1',
            'anna',
            userId,
            {},
            { requestUserId: userId, projectId: 'p1', ...runtime }
        )

    const taskDoc = path => db.docs.get(path)
    const allTasks = () => JSON.stringify([...db.docs.entries()].filter(([path]) => path.startsWith('items/')))
    const cardComment = ({ projectId, chatId, commentId }) =>
        db.docs.get(`chatComments/${projectId}/topics/${chatId}/comments/${commentId}`)
    const press = (posted, uid = 'ann', values = { decision: 'approve' }, now = NOW) => {
        const { ui } = cardComment(posted)
        Date.now.mockReturnValue(now)
        return runChatCardAction({
            db,
            uid,
            now: () => now,
            data: {
                projectId: posted.projectId,
                objectType: 'topics',
                objectId: posted.chatId,
                commentId: posted.commentId,
                surfaceId: ui.surface.createSurface.surfaceId,
                componentId: 'plan',
                values,
            },
        })
    }
    const postCard = async (args = {}) => {
        const posted = await mcp().call('show_day_plan_card', { step: 'postpone', chatId: 'topic', ...args })
        expect(posted).toEqual(expect.objectContaining({ success: true, shown: true }))
        return posted
    }
    const dayOf = path => moment(taskDoc(path).dueDate).tz(ZONE).format('YYYY-MM-DD')

    test('the preview is the dialog’s proposal, for the user’s own Today, and writes nothing', async () => {
        const result = await mcp().call('get_day_plan')

        expect(db.writes.filter(write => !write.path.startsWith('mcp'))).toEqual([])
        expect(result).toEqual(expect.objectContaining({ success: true, date: TODAY, openToday: 5, changed: false }))
        expect(result.postponeStep).toEqual(
            expect.objectContaining({
                status: 'ready',
                measuredDays: 20,
                showFrom: 60,
                tickFrom: 80,
                suggestedCount: 3,
                preselectedCount: 2,
                leftTodayAfter: 3,
            })
        )
        const rows = result.postponeStep.projects.flatMap(project => project.goals.flatMap(goal => goal.tasks))
        expect(rows.map(row => [row.taskId, row.certainty, row.preselected, row.whyNotPreselected])).toEqual(
            expect.arrayContaining([
                ['t90', 90, true, undefined],
                ['t65', 65, false, 'below_tick_from'],
                ['t85', 85, true, undefined],
            ])
        )
        rows.forEach(row => expect(row.date > TODAY || row.to === 'someday').toBe(true))
        // What the postpone step takes off Today is no Must; the Should that is set stays one.
        const planned = [...result.mustStep.must, ...result.mustStep.should].map(row => row.taskId)
        expect(planned).toEqual(expect.arrayContaining(['key', 'plain']))
        expect(planned).not.toContain('t90')
        // Neither a colleague's private task nor a project the user was removed from.
        expect(JSON.stringify(result)).not.toMatch(/Bob secret|bobs|left project/)
    })

    test('goals: a milestone soon is a Must, yesterday’s goal is not preselected, a private goal stays unknown', async () => {
        const goal = (name, extra = {}) => ({
            extendedName: name,
            name,
            ownerId: 'ALL_USERS',
            isPublicFor: [0],
            progress: 50,
            dynamicProgress: 50,
            startingMilestoneDate: NOW - 5 * DAY,
            completionMilestoneDate: NOW + DAY,
            ...extra,
        })
        start({
            'goals/p1/items/g1': goal('Launch goal'),
            'goals/p1/items/g2': goal('Yesterday goal', { completionMilestoneDate: NOW + 60 * DAY }),
            'goals/p1/items/g3': goal('Bob hidden goal', { isPublicFor: ['bob'] }),
            'goalsMilestones/p1/milestonesItems/m1': { done: false, date: NOW + DAY, ownerId: 'ALL_USERS' },
            'goalsMilestones/p1/milestonesItems/m2': { done: false, date: NOW + 60 * DAY, ownerId: 'ALL_USERS' },
            'items/p1/tasks/plain': task('Call the printer', { parentGoalId: 'g1' }),
            'items/p1/tasks/t90': task('Old newsletter idea', { parentGoalId: 'g2' }),
            'items/p1/tasks/t65': task('Maybe later', { parentGoalId: 'g3' }),
            'items/p1/tasks/doneYesterday': task('Done', {
                parentGoalId: 'g2',
                done: true,
                inDone: true,
                completed: NOW - DAY,
                readerIds: ['ann'],
            }),
        })
        const result = await mcp().call('get_day_plan')
        expect(result.mustStep.must).toContainEqual(
            expect.objectContaining({
                taskId: 'plain',
                goal: 'Launch goal',
                reason: 'milestoneAtRisk',
                milestoneDate: '2026-12-17',
            })
        )
        const rows = result.postponeStep.projects.flatMap(project => project.goals.flatMap(group => group.tasks))
        expect(rows.find(row => row.taskId === 't90')).toEqual(
            expect.objectContaining({ preselected: false, whyNotPreselected: 'worked_on_goal_yesterday' })
        )
        expect(JSON.stringify(result)).not.toContain('Bob hidden goal')
    })

    test('assistants and MCP clients get the same answer; the user is never an argument', async () => {
        expect(await asAssistant('get_day_plan')).toEqual(await mcp().call('get_day_plan'))
        const bob = await mcp('bob').call('get_day_plan', { userId: 'ann', requestUserId: 'ann' })
        expect(bob.openToday).toBe(1)
        expect(bob.postponeStep).toEqual(
            expect.objectContaining({ status: 'measuring', measuredDays: 3, projects: [] })
        )
        expect(JSON.stringify(bob)).not.toContain('t90')
    })

    test('thresholds and wrong arguments', async () => {
        const wide = await mcp().call('get_day_plan', { step: 'postpone', tickFrom: 90 })
        expect(wide.postponeStep.preselectedCount).toBe(1)
        expect(wide.mustStep).toBeUndefined()
        for (const args of [{ showFrom: 90, tickFrom: 60 }, { tickFrom: 83 }, { step: 'all' }]) {
            expect(await mcp().call('get_day_plan', args)).toEqual(expect.objectContaining({ success: false }))
        }
    })

    test('MCP lists both tools; the card tool says that it applies nothing', async () => {
        const tools = Object.fromEntries((await mcp().listTools()).map(tool => [tool.name, tool]))
        expect(tools.get_day_plan.annotations.readOnlyHint).toBe(true)
        expect(tools.show_day_plan_card.annotations).toEqual(
            expect.objectContaining({ readOnlyHint: false, destructiveHint: false })
        )
        expect(tools.show_day_plan_card.description).toMatch(/changes no task/)
        expect(Object.keys(tools).filter(name => /apply.*plan/i.test(name))).toEqual([])
    })

    test('posting a card changes no task and stores no task name', async () => {
        const before = allTasks()
        const posted = await postCard()
        expect(allTasks()).toBe(before)
        expect(posted.postponeCount).toBe(2)
        expect(posted.message).toMatch(/Only the user can apply it/)

        const comment = cardComment(posted)
        expect(comment).toEqual(expect.objectContaining({ creatorId: 'ann', fromAssistant: false }))
        expect(comment.commentText).toContain('Aufgaben zum Verschieben: 2')
        expect(comment.ui.author).toEqual(expect.objectContaining({ via: 'mcp', uid: 'ann' }))
        expect(comment.ui.actions.plan).toEqual(expect.objectContaining({ personal: true, ownerUserId: 'ann' }))
        // Bob reads this topic too: neither what Ann postpones in her private project, nor any other name.
        expect(JSON.stringify(comment)).not.toMatch(/garage|newsletter|Private/)
    })

    test('only the owner’s press applies it: exactly the shown tasks and dates, once, and Undo takes it back', async () => {
        const before = allTasks()
        const posted = await postCard({ postpone: [{ projectId: 'p1', taskId: 't65', to: '2027-01-11' }] })
        const { rows } = cardComment(posted).ui.actions.plan.host
        expect(rows).toHaveLength(3)

        await expect(press(posted, 'bob')).rejects.toMatchObject({ reason: 'onlyOwner' })
        await expect(press(posted, 'bob', { decision: 'reject' })).rejects.toMatchObject({ reason: 'onlyOwner' })
        expect(allTasks()).toBe(before)

        const done = await press(posted)
        expect(done.state).toEqual(expect.objectContaining({ status: 'done' }))
        expect(done.state.result).toEqual(expect.objectContaining({ appliedCount: 3, skippedCount: 0 }))
        rows.filter(row => row.date).forEach(row =>
            expect(dayOf(`items/${row.projectId}/tasks/${row.taskId}`)).toBe(row.date)
        )
        expect(dayOf('items/p1/tasks/t65')).toBe('2027-01-11')
        ;['key', 'plain', 'bobs'].forEach(id => expect(taskDoc(`items/p1/tasks/${id}`).dueDate).toBe(DUE))
        // Recorded like a confirmed block of the dialog.
        const records = [...db.docs.keys()].filter(path => path.includes(`inboxDays/${TODAY}/suggestions/`))
        expect(records).toHaveLength(1)
        expect(db.docs.get(records[0]).offered).toHaveLength(3)

        // A second press finds it done.
        const applied = allTasks()
        expect((await press(posted)).alreadyAnswered).toBe(true)
        expect(allTasks()).toBe(applied)

        await press(posted, 'ann', { undo: true })
        ;['p1/tasks/t90', 'p1/tasks/t65', 'p2/tasks/t85'].forEach(path =>
            expect(taskDoc(`items/${path}`)).toEqual(expect.objectContaining({ dueDate: DUE, priority: 'none' }))
        )
    })

    test('Reject changes nothing and closes the card', async () => {
        const before = allTasks()
        const posted = await postCard()
        expect((await press(posted, 'ann', { decision: 'reject' })).state.kind).toBe('reject')
        expect((await press(posted)).alreadyAnswered).toBe(true)
        expect(allTasks()).toBe(before)
    })

    test('a task that changed after the card was made is left alone', async () => {
        const posted = await postCard()
        await db.doc('items/p1/tasks/t90').update({ priority: 'must_do' })
        const { state } = await press(posted)
        expect(state.result).toEqual(expect.objectContaining({ appliedCount: 1, skippedCount: 1 }))
        expect(taskDoc('items/p1/tasks/t90')).toEqual(expect.objectContaining({ dueDate: DUE, priority: 'must_do' }))
        expect(dayOf('items/p2/tasks/t85') > TODAY).toBe(true)
    })

    test('the focus task, a finished and an already moved task are not postponed', async () => {
        const posted = await postCard({ postpone: [{ projectId: 'p1', taskId: 't65' }] })
        await db.doc('users/ann').update({ inFocusTaskId: 't90', inFocusTaskProjectId: 'p1' })
        await db.doc('items/p1/tasks/t65').update({ done: true, inDone: true })
        await db.doc('items/p2/tasks/t85').update({ dueDate: NOW + 5 * DAY })
        const { state } = await press(posted)
        expect(state.result.skippedCount).toBe(3)
        expect(taskDoc('items/p1/tasks/t90').dueDate).toBe(DUE)
        expect(taskDoc('items/p2/tasks/t85').dueDate).toBe(NOW + 5 * DAY)
    })

    test('a card of yesterday cannot be applied', async () => {
        const before = allTasks()
        const posted = await postCard()
        const { state } = await press(posted, 'ann', { decision: 'approve' }, NOW + DAY)
        expect(state).toEqual(expect.objectContaining({ status: 'failed', errorReason: 'planOtherDay' }))
        expect(allTasks()).toBe(before)
    })

    test('Someday is applied as confirmed on the card', async () => {
        const posted = await postCard({
            keep: [{ projectId: 'p2', taskId: 't85' }],
            postpone: [{ projectId: 'p1', taskId: 't90', to: 'someday' }],
        })
        expect(cardComment(posted).ui.actions.plan.host.rows).toEqual([
            { projectId: 'p1', taskId: 't90', to: 'someday', date: null },
        ])
        await press(posted)
        expect(taskDoc('items/p1/tasks/t90').dueDate).toBe(Number.MAX_SAFE_INTEGER)
        expect(taskDoc('items/p2/tasks/t85').dueDate).toBe(DUE)
    })

    test('the Must step sets exactly the shown priorities, and Undo restores them', async () => {
        const posted = await postCard({
            step: 'must',
            must: [{ projectId: 'p1', taskId: 'plain' }],
            clear: [{ projectId: 'p1', taskId: 'key' }],
        })
        const { host } = cardComment(posted).ui.actions.plan
        expect(host.rows).toEqual(
            expect.arrayContaining([
                { projectId: 'p1', taskId: 'plain', priority: 'must_do' },
                { projectId: 'p1', taskId: 'key', priority: 'none' },
            ])
        )
        const { state } = await press(posted)
        expect(state.status).toBe('done')
        host.rows.forEach(row =>
            expect(taskDoc(`items/${row.projectId}/tasks/${row.taskId}`)).toEqual(
                expect.objectContaining({ priority: row.priority, dueDate: DUE })
            )
        )
        await press(posted, 'ann', { undo: true })
        expect(taskDoc('items/p1/tasks/plain').priority).toBe('none')
        expect(taskDoc('items/p1/tasks/key').priority).toBe('should_do')
    })

    describe('a choice confirmed today stands, as in the dialog (AT-3359)', () => {
        const { executeApplyDailyPlan } = require('../Tasks/dailyPlanService')
        const own = [
            ['p1', 't90'],
            ['p1', 't65'],
            ['p2', 't85'],
            ['p1', 'key'],
            ['p1', 'plain'],
        ]
        // What the dialog sends after "Reset all priorities".
        const confirmNothing = requestId =>
            executeApplyDailyPlan({
                actorUserId: 'ann',
                db,
                now: NOW,
                data: {
                    requestId,
                    timezoneOffset: 60,
                    localDateKey: TODAY,
                    mode: 'must',
                    tasks: own.map(([projectId, taskId]) => ({
                        projectId,
                        taskId,
                        isObservedTask: false,
                        decision: 'keep',
                        ...(taskId === 'key' ? { priority: 'none' } : {}),
                    })),
                },
            })
        const planned = result => [...result.mustStep.must, ...result.mustStep.should].map(row => row.taskId)

        test('confirmed without Must and Should: assistants and MCP propose none either, until Undo', async () => {
            await db.doc('items/p1/tasks/t65').update({ priority: 'could_do' })
            const before = await mcp().call('get_day_plan')
            expect(planned(before)).not.toEqual([])
            expect(before.mustStep.confirmedToday).toBeUndefined()

            const { actionId } = await confirmNothing('empty-1')
            expect(taskDoc('items/p1/tasks/key').priority).toBe('none')
            expect(taskDoc('items/p1/tasks/t65').priority).toBe('could_do')
            const after = await mcp().call('get_day_plan')
            expect(after.mustStep).toEqual({ confirmedToday: true, must: [], should: [] })
            expect(await asAssistant('get_day_plan')).toEqual(after)
            // Postponing goes on (what is no Should any more can be suggested too), and there is no Must card to confirm.
            expect(after.postponeStep.suggestedCount).toBe(before.postponeStep.suggestedCount + 1)
            const card = await mcp().call('show_day_plan_card', { step: 'must', chatId: 'topic' })
            expect(card).toEqual(expect.objectContaining({ success: false, reason: 'nothing_to_confirm' }))

            await db.doc(`users/ann/undoActions/${actionId}`).update({ status: 'undone' })
            expect(planned(await mcp().call('get_day_plan'))).not.toEqual([])
        })

        test('a confirmation that changed no task counts too, for its day only', async () => {
            start({ 'items/p1/tasks/key': task('Contract') })
            expect((await confirmNothing('empty-2')).actionId).toBeNull()
            expect((await mcp().call('get_day_plan', { step: 'must' })).mustStep.must).toEqual([])
            Date.now.mockReturnValue(NOW + DAY)
            expect((await mcp().call('get_day_plan', { step: 'must' })).mustStep.must).not.toEqual([])
        })

        test('a Must the user asks for can still be put on a card; its press is the new choice', async () => {
            await confirmNothing('empty-3')
            const posted = await postCard({ step: 'must', must: [{ projectId: 'p1', taskId: 'plain' }] })
            expect(cardComment(posted).ui.actions.plan.host.rows).toEqual([
                { projectId: 'p1', taskId: 'plain', priority: 'must_do' },
            ])
            await press(posted)
            expect(planned(await mcp().call('get_day_plan'))).toEqual(['plain'])
        })
    })

    test('tasks that are not the user’s to plan are refused and nothing is posted', async () => {
        const writes = () => db.writes.filter(write => /^(chat|items)/.test(write.path)).length
        for (const args of [
            { postpone: [{ projectId: 'p1', taskId: 'bobs' }] },
            { postpone: [{ projectId: 'left', taskId: 'old' }] },
            { postpone: [{ projectId: 'p1', taskId: 't90', to: '2026-12-01' }] },
            { postpone: [{ projectId: 'p1', taskId: 't90', to: '2027-02-31' }] },
            { step: 'must', must: [{ projectId: 'p1', taskId: 'bobs' }] },
            {
                keep: [
                    { projectId: 'p1', taskId: 't90' },
                    { projectId: 'p2', taskId: 't85' },
                ],
            },
        ]) {
            const result = await mcp().call('show_day_plan_card', { step: 'postpone', chatId: 'topic', ...args })
            expect(result).toEqual(expect.objectContaining({ success: false, shown: false }))
        }
        // An MCP client has no answer to put a card under, and cannot post into a chat the user cannot read.
        expect((await mcp().call('show_day_plan_card', { step: 'postpone' })).success).toBe(false)
        await mcp()
            .call('show_day_plan_card', { step: 'postpone', chatId: 'bobsTopic' })
            .catch(() => {})
        expect(writes()).toBe(0)
    })

    test('an assistant’s card goes under its answer; in WhatsApp there is none', async () => {
        const cards = []
        const runtime = {
            objectType: 'topics',
            objectId: 'topic',
            assistantCommentId: 'A1',
            assistantId: 'anna',
            currentToolCallId: 'call_1',
            onToolCard: async card => cards.push(card),
        }
        const before = allTasks()
        const shown = await asAssistant('show_day_plan_card', { step: 'postpone' }, { runtime })
        expect(shown).toEqual(expect.objectContaining({ success: true, postponeCount: 2 }))
        expect(cards).toHaveLength(1)
        expect(cards[0]).toEqual(expect.objectContaining({ assistantId: 'anna' }))
        expect(allTasks()).toBe(before)

        await db.doc('chatComments/p1/topics/topic/comments/A1').set({
            commentText: 'Here is my proposal.',
            fromAssistant: true,
            creatorId: 'anna',
            toolCards: cards,
        })
        const surfaceId = cards[0].surface.createSurface.surfaceId
        const { state } = await runChatCardAction({
            db,
            uid: 'ann',
            now: () => NOW,
            data: {
                projectId: 'p1',
                objectType: 'topics',
                objectId: 'topic',
                commentId: 'A1',
                surfaceId,
                componentId: 'plan',
                values: { decision: 'approve' },
            },
        })
        expect(state.result.appliedCount).toBe(2)

        const whatsApp = await asAssistant(
            'show_day_plan_card',
            { step: 'must' },
            { runtime: { ...runtime, channel: 'whatsapp' } }
        )
        expect(whatsApp).toEqual(expect.objectContaining({ success: false, reason: 'not_shown_here' }))
        expect(cards).toHaveLength(1)
    })

    test('no agent can write such a card itself', async () => {
        const forged = {
            fallbackText: 'Plan',
            components: [
                {
                    id: 'root',
                    component: 'ConfirmCard',
                    text: 'OK?',
                    action: { event: { name: 'applyDayPlan', context: { step: 'postpone', localDateKey: TODAY } } },
                },
            ],
        }
        const result = await mcp().call('add_chat_comment', {
            chatId: 'topic',
            comment: 'Look',
            ui: forged,
            dayPlanSelection: { step: 'postpone', localDateKey: TODAY, userId: 'ann', rows: [], check: {} },
        })
        expect(result.success).toBe(false)
        expect(JSON.stringify(result.errors)).toContain('show_day_plan_card')
        // The refusal of an unknown action does not advertise the server's own.
        const { errors } = validateChatUi(
            { ...forged, components: [{ ...forged.components[0], action: { event: { name: 'nope' } } }] },
            { surfaceId: 'card_1' }
        )
        expect(errors.join()).toContain('applyDailyPlan')
        expect(errors.join()).not.toContain('applyDayPlan')
    })
})
