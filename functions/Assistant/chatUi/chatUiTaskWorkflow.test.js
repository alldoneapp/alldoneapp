// AT-3241: task cards in assistant chats follow the task's workflow. Done never skips a workflow, an
// open task with a workflow is handed to its first step (like ticking it in the app), a task on a
// step gets no Done, and Postpone only on the presser's own review step. Covers the shared rule set
// (functions/shared/taskCardWorkflow.js), the server's check when a card is stored and when it is
// pressed (chatUiActions.js), the cards on tool results (chatUiResultCards.js) and one press end to
// end through the real move code (Tasks/workflowStepMove.js).

const { createFakeFirestore } = require('../../Tests/fakeFirestore')
const { validateChatUi } = require('./chatUiCatalog')
const { createToolCardCollector } = require('./chatUiToolCards')
const { resetChatUiRolloutCacheForTests } = require('./chatUiTool')
const { runChatCardAction } = require('./chatUiActionCallable')
const { prepareChatCardActions, runHostAction, ChatCardActionError } = require('./chatUiActions')
const { attachToolResultCard } = require('./chatUiResultCards')
const { TASK_CARD_POSITIONS, taskCardActionFits, taskCardWorkflowState } = require('../../shared/taskCardWorkflow')
const { DELEGATION_REVIEW_STEP } = require('../../shared/delegatedTaskWorkflow')

const NOW = Date.parse('2026-12-08T19:00:00Z')
const TODAY = Date.parse('2026-12-08T08:00:00Z')
const COMMENT_PATH = 'chatComments/P1/topics/C1/comments/A1'

// Karsten's Alldone Product workflow, as in the task this was reported on.
const WORKFLOW = {
    S1: { description: 'AI: please build', reviewerUid: 'anna', reviewerType: 'assistant', sortIndex: 0 },
    S2: { description: 'Check what AI did', reviewerUid: 'owner', reviewerType: 'user', sortIndex: 1 },
    S3: { description: 'AI: Please merge', reviewerUid: 'anna', reviewerType: 'assistant', sortIndex: 2 },
    S4: { description: 'Review by Tina', reviewerUid: 'other', reviewerType: 'user', sortIndex: 3 },
}

const onStep = (stepId, extra = {}) => ({
    name: `Task on ${stepId}`,
    userId: 'owner',
    dueDate: TODAY,
    stepHistory: [-1, ...Object.keys(WORKFLOW).slice(0, Object.keys(WORKFLOW).indexOf(stepId) + 1)],
    userIds: ['owner', WORKFLOW[stepId].reviewerUid],
    currentReviewerId: WORKFLOW[stepId].reviewerUid,
    ...extra,
})

const seed = (extra = {}) => ({
    'users/owner': {
        displayName: 'Karsten',
        timezone: 'Europe/Berlin',
        language: 'en',
        workflow: { P1: WORKFLOW },
    },
    'users/other': { displayName: 'Tina', timezone: 'Europe/Berlin' },
    'projects/P1': { name: 'Alldone Product', userIds: ['owner', 'other'] },
    'projects/P2': { name: 'Privat', userIds: ['owner'] },
    // P1 has Karsten's workflow; P2 has none.
    'items/P1/tasks/OPEN': { name: 'Assistant follow-ups', userId: 'owner', dueDate: TODAY, stepHistory: [-1] },
    'items/P1/tasks/LEGACY': { name: 'Legacy open', userId: 'owner', dueDate: TODAY, stepHistory: ['Open'] },
    'items/P1/tasks/DIRECT': { name: 'Direct', userId: 'owner', dueDate: TODAY, executionMode: 'direct' },
    'items/P1/tasks/AI': onStep('S1'),
    'items/P1/tasks/REVIEW': onStep('S2'),
    'items/P1/tasks/TINA': onStep('S4'),
    'items/P1/tasks/GONE': { ...onStep('S1'), stepHistory: [-1, 'deleted-step'] },
    'items/P2/tasks/PLAIN': { name: 'Buy milk', userId: 'owner', dueDate: TODAY },
    'assistants/globalProject/items/anna': { displayName: 'Anna' },
    [COMMENT_PATH]: { commentText: 'Done.', fromAssistant: true, creatorId: 'anna' },
    ...extra,
})

const actionDeps = (overrides = {}) => ({
    executeTool: jest.fn(async () => ({ success: true })),
    assertObjectAccess: jest.fn(async () => {}),
    assertProjectAccess: jest.fn(async () => {}),
    moveTaskWorkflowStep: jest.fn(async () => ({ success: true, moved: true, to: { label: 'AI: please build' } })),
    getFeedUser: jest.fn(async () => ({ uid: 'owner', displayName: 'Karsten' })),
    now: () => NOW,
    ...overrides,
})

const uiWith = (name, context) => {
    const result = validateChatUi({
        fallbackText: 'x',
        components: [{ id: 'root', component: 'ConfirmCard', text: 'Do it?', action: { event: { name, context } } }],
    })
    expect(result.errors).toBeUndefined()
    return result.ui
}

const prepare = (db, name, context, requestUserId = 'owner', deps = actionDeps()) =>
    prepareChatCardActions({ db, ui: uiWith(name, context), runtime: { requestUserId }, deps })

const run = (db, name, context, { uid = 'owner', spec = { name }, deps = actionDeps(), conversation } = {}) =>
    runHostAction({ db, uid, name, context, spec, projectId: 'P1', requestKey: 'k', conversation, deps })

const reasonOf = async promise => {
    try {
        await promise
    } catch (error) {
        expect(error).toBeInstanceOf(ChatCardActionError)
        return error.reason
    }
    throw new Error('expected the action to fail')
}

beforeEach(() => {
    resetChatUiRolloutCacheForTests()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => jest.restoreAllMocks())

describe('taskCardWorkflowState: where a task stands', () => {
    const state = id => taskCardWorkflowState(seed()[`items/P1/tasks/${id}`], WORKFLOW)

    test('open with a workflow, in either spelling of Open, names the first step', () => {
        const expected = {
            kind: TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW,
            nextStepId: 'S1',
            nextStepLabel: 'AI: please build',
            nextStepIsAi: true,
        }
        expect(state('OPEN')).toEqual(expected)
        expect(state('LEGACY')).toEqual(expected)
        expect(taskCardWorkflowState({ userId: 'owner' }, WORKFLOW)).toEqual(expected)
    })

    test('an assistant step, a person’s step and a step the workflow no longer has', () => {
        expect(state('AI')).toEqual({
            kind: TASK_CARD_POSITIONS.AI_STEP,
            stepId: 'S1',
            stepLabel: 'AI: please build',
            reviewerUid: 'anna',
        })
        expect(state('REVIEW')).toMatchObject({
            kind: TASK_CARD_POSITIONS.HUMAN_STEP,
            stepLabel: 'Check what AI did',
            reviewerUid: 'owner',
        })
        expect(state('GONE')).toMatchObject({ kind: TASK_CARD_POSITIONS.UNKNOWN_STEP })
    })

    test('no workflow, a direct task, a subtask and a done task keep their plain position', () => {
        expect(taskCardWorkflowState({ userId: 'owner', stepHistory: [-1] }, {})).toEqual({ kind: 'open' })
        expect(state('DIRECT')).toEqual({ kind: 'open' })
        expect(taskCardWorkflowState({ ...onStep('S1'), parentId: 'P' }, WORKFLOW)).toEqual({ kind: 'open' })
        expect(taskCardWorkflowState({ ...onStep('S2'), done: true }, WORKFLOW)).toEqual({ kind: 'done' })
        expect(taskCardWorkflowState(null, WORKFLOW)).toBeNull()
    })

    test('a delegated task’s own review step counts as the owner’s step', () => {
        const { withDelegationReviewStep } = require('../../shared/delegatedTaskWorkflow')
        const task = {
            userId: 'owner',
            stepHistory: [-1, 'S1', DELEGATION_REVIEW_STEP],
            taskMetadata: { delegation: { ownerId: 'owner', assistantId: 'anna', requiresReview: true } },
        }
        const workflow = withDelegationReviewStep({ S1: WORKFLOW.S1 }, task)
        expect(taskCardWorkflowState(task, workflow)).toMatchObject({ kind: 'humanStep', reviewerUid: 'owner' })
    })
})

describe('taskCardActionFits: which buttons a card may show', () => {
    const fits = (name, id, viewerUid = 'owner', pinnedStepId = null) =>
        taskCardActionFits(name, taskCardWorkflowState(seed()[`items/P1/tasks/${id}`], WORKFLOW), {
            viewerUid,
            taskOwnerUid: 'owner',
            pinnedStepId,
        })

    test('Done only without a workflow', () => {
        expect(fits('completeTask', 'DIRECT')).toBe(true)
        for (const id of ['OPEN', 'LEGACY', 'AI', 'REVIEW', 'TINA', 'GONE'])
            expect(fits('completeTask', id)).toBe(false)
    })

    test('handing to the first step: open with a workflow, its owner, the step the card names', () => {
        expect(fits('startTaskWorkflow', 'OPEN')).toBe(true)
        expect(fits('startTaskWorkflow', 'OPEN', 'owner', 'S1')).toBe(true)
        expect(fits('startTaskWorkflow', 'OPEN', 'owner', 'S2')).toBe(false)
        expect(fits('startTaskWorkflow', 'OPEN', 'other')).toBe(false)
        expect(fits('startTaskWorkflow', 'DIRECT')).toBe(false)
        expect(fits('startTaskWorkflow', 'AI')).toBe(false)
    })

    test('Postpone on open tasks and on the viewer’s own review step only', () => {
        expect(fits('postponeTask', 'OPEN')).toBe(true)
        expect(fits('postponeTask', 'DIRECT', 'other')).toBe(true)
        expect(fits('postponeTask', 'REVIEW')).toBe(true)
        expect(fits('postponeTask', 'REVIEW', 'other')).toBe(false)
        expect(fits('postponeTask', 'TINA', 'other')).toBe(true)
        expect(fits('postponeTask', 'TINA')).toBe(false)
        expect(fits('postponeTask', 'AI')).toBe(false)
        expect(fits('postponeTask', 'GONE')).toBe(false)
    })

    test('other actions are not task actions', () => {
        expect(taskCardActionFits('sendEmailDraft', null)).toBe(true)
    })
})

describe('prepareChatCardActions: a card never offers Done past a workflow', () => {
    test('completeTask is refused for an open task with a workflow and for a task on a step, with a fix', async () => {
        const db = createFakeFirestore(seed())
        const open = await prepare(db, 'completeTask', { projectId: 'P1', taskId: 'OPEN' })
        expect(open.ok).toBe(false)
        expect(open.errors[0]).toMatch(/goes through a workflow.*startTaskWorkflow.*"AI: please build"/)
        const ai = await prepare(db, 'completeTask', { projectId: 'P1', taskId: 'AI' })
        expect(ai.errors[0]).toMatch(/is at the workflow step "AI: please build"; show it without completeTask/)
        expect((await prepare(db, 'completeTask', { projectId: 'P1', taskId: 'DIRECT' })).ok).toBe(true)
    })

    test('startTaskWorkflow names the first step and pins it; refused without a workflow or for another member', async () => {
        const db = createFakeFirestore(seed())
        const prepared = await prepare(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'OPEN' })
        expect(prepared).toEqual({
            ok: true,
            actions: {
                root: expect.objectContaining({
                    name: 'startTaskWorkflow',
                    personal: false,
                    host: {
                        kind: 'startTaskWorkflow',
                        taskName: 'Assistant follow-ups',
                        stepName: 'AI: please build',
                        stepIsAi: true,
                        text: 'Hand "Assistant follow-ups" to its first workflow step "AI: please build" (not done yet)',
                    },
                    check: { stepId: 'S1' },
                }),
            },
        })
        expect((await prepare(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'DIRECT' })).errors[0]).toMatch(
            /has no workflow; use completeTask/
        )
        expect((await prepare(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'AI' })).ok).toBe(false)
        expect(
            (await prepare(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'OPEN' }, 'other')).errors[0]
        ).toMatch(/only the owner/)
    })

    test('postponeTask: refused on an assistant’s step, allowed on the requester’s own review', async () => {
        const db = createFakeFirestore(seed())
        const context = taskId => ({ projectId: 'P1', taskId, to: 'tomorrow' })
        expect((await prepare(db, 'postponeTask', context('AI'))).ok).toBe(false)
        expect((await prepare(db, 'postponeTask', context('REVIEW'))).ok).toBe(true)
        expect((await prepare(db, 'postponeTask', context('REVIEW'), 'other')).ok).toBe(false)
    })
})

describe('runHostAction: an older card is checked against the task as it is now', () => {
    test('Done on a task that entered its workflow after the card was made is refused, nothing written', async () => {
        const db = createFakeFirestore(seed())
        const deps = actionDeps()
        expect(await reasonOf(run(db, 'completeTask', { projectId: 'P1', taskId: 'AI' }, { deps }))).toBe(
            'taskInWorkflow'
        )
        expect(await reasonOf(run(db, 'completeTask', { projectId: 'P1', taskId: 'OPEN' }, { deps }))).toBe(
            'taskHasWorkflow'
        )
        expect(deps.executeTool).not.toHaveBeenCalled()
    })

    test('Done without a workflow still completes through update_task, as before', async () => {
        const db = createFakeFirestore(seed())
        const deps = actionDeps()
        await expect(run(db, 'completeTask', { projectId: 'P1', taskId: 'DIRECT' }, { deps })).resolves.toMatchObject({
            text: 'Completed "Direct"',
        })
        expect(deps.executeTool).toHaveBeenCalledWith(
            'update_task',
            { taskId: 'DIRECT', projectId: 'P1', completed: true },
            'P1',
            null,
            'owner',
            {},
            expect.objectContaining({ sourceChannel: 'chat_card' })
        )
    })

    test('Postpone: the reviewer’s own step moves, an assistant’s or another member’s step does not', async () => {
        const db = createFakeFirestore(seed())
        const deps = actionDeps()
        const context = taskId => ({ projectId: 'P1', taskId, to: 'tomorrow' })
        await expect(run(db, 'postponeTask', context('REVIEW'), { deps })).resolves.toMatchObject({
            dueDate: '2026-12-09',
        })
        expect(await reasonOf(run(db, 'postponeTask', context('AI'), { deps }))).toBe('taskInWorkflow')
        expect(await reasonOf(run(db, 'postponeTask', context('TINA'), { deps }))).toBe('taskNotYourStep')
        expect(deps.executeTool).toHaveBeenCalledTimes(1)
    })

    test('startTaskWorkflow moves through move_task_workflow_step’s code, pinned to Open and the named step', async () => {
        const db = createFakeFirestore(seed())
        const deps = actionDeps()
        const spec = { name: 'startTaskWorkflow', check: { stepId: 'S1' } }
        const conversation = { projectId: 'P1', objectType: 'topics', objectId: 'C1' }
        await expect(
            run(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'OPEN' }, { spec, deps, conversation })
        ).resolves.toEqual({
            text: 'Handed "Assistant follow-ups" to "AI: please build"',
            objectType: 'task',
            projectId: 'P1',
            objectId: 'OPEN',
        })
        expect(deps.moveTaskWorkflowStep).toHaveBeenCalledWith({
            db,
            projectId: 'P1',
            taskId: 'OPEN',
            actorUserId: 'owner',
            to: 'S1',
            expectedStepId: 'open',
            humanTurn: true,
            feedUser: { uid: 'owner', displayName: 'Karsten' },
            fromConversation: conversation,
        })
    })

    test('startTaskWorkflow refuses a moved task, a changed workflow and another member', async () => {
        const db = createFakeFirestore(seed())
        const deps = actionDeps()
        const spec = { name: 'startTaskWorkflow', check: { stepId: 'S1' } }
        expect(await reasonOf(run(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'AI' }, { spec, deps }))).toBe(
            'taskMoved'
        )
        const otherFirst = { name: 'startTaskWorkflow', check: { stepId: 'S0' } }
        expect(
            await reasonOf(
                run(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'OPEN' }, { spec: otherFirst, deps })
            )
        ).toBe('workflowChanged')
        expect(
            await reasonOf(
                run(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'OPEN' }, { uid: 'other', spec, deps })
            )
        ).toBe('onlyTaskOwner')
        expect(deps.moveTaskWorkflowStep).not.toHaveBeenCalled()

        // A move between the check and the write is caught by the move's own pin.
        const raced = actionDeps({
            moveTaskWorkflowStep: jest.fn(async () => ({
                success: false,
                code: 'task_moved',
                message: 'The task has moved since.',
                workflow: { current: { label: 'AI: please build' } },
            })),
        })
        expect(
            await reasonOf(run(db, 'startTaskWorkflow', { projectId: 'P1', taskId: 'OPEN' }, { spec, deps: raced }))
        ).toBe('taskMoved')
    })
})

describe('attachToolResultCard: the buttons follow the task’s workflow', () => {
    const makeRun = (db, extra = {}) => ({
        projectId: 'P1',
        requestUserId: 'owner',
        objectType: 'topics',
        objectId: 'C1',
        assistantId: 'anna',
        assistantCommentId: 'A1',
        currentToolCallId: 'call_1',
        language: 'de',
        onToolCard: createToolCardCollector(update => db.doc(COMMENT_PATH).update(update)),
        ...extra,
    })
    const attach = async (taskId, projectId = 'P1', extra) => {
        const db = createFakeFirestore(seed())
        const result = await attachToolResultCard({
            db,
            runtime: makeRun(db, extra),
            toolName: 'create_task',
            result: { success: true, taskId, projectId, task: { id: taskId } },
            deps: { now: () => NOW, actionDeps: actionDeps() },
        })
        const [card] = (await db.doc(COMMENT_PATH).get()).data().toolCards || []
        return { result, card, db }
    }
    const buttonsOf = card =>
        card.surface.createSurface.components
            .filter(component => component.component === 'Button')
            .map(component => component.action.event.name)

    test('the reported case: an open task in a project with a workflow gets no Done, but its first step', async () => {
        const { card, result } = await attach('OPEN')
        expect(buttonsOf(card)).toEqual(['startTaskWorkflow', 'postponeTask'])
        expect(card.actions.done).toMatchObject({
            name: 'startTaskWorkflow',
            host: { kind: 'startTaskWorkflow', stepName: 'AI: please build' },
            check: { stepId: 'S1' },
        })
        expect(card.surface.createSurface.components.find(component => component.id === 'done_label').text).toBe(
            'Workflow starten'
        )
        expect(result.cardShown).toMatch(/Hand to “AI: please build” \(starts its workflow, does not complete it\)/)
        expect(result.cardShown).not.toMatch(/\bDone\b/)
    })

    test('a task on an assistant’s step gets the task only', async () => {
        const { card, result } = await attach('AI')
        expect(buttonsOf(card)).toEqual([])
        expect(card.actions).toBeUndefined()
        expect(result.cardShown).toBe(
            'This task is already shown as a card under your answer; do not call show_ui for it.'
        )
    })

    test('the requester’s own review step gets Postpone only; another member’s step nothing', async () => {
        expect(buttonsOf((await attach('REVIEW')).card)).toEqual(['postponeTask'])
        expect(buttonsOf((await attach('TINA')).card)).toEqual([])
    })

    test('without a workflow nothing changes: Done and Postpone', async () => {
        expect(buttonsOf((await attach('PLAIN', 'P2')).card)).toEqual(['completeTask', 'postponeTask'])
        expect(buttonsOf((await attach('DIRECT')).card)).toEqual(['completeTask', 'postponeTask'])
    })

    test('end to end: pressing the card hands the task to “AI: please build” and does not complete it', async () => {
        const { db } = await attach('OPEN')
        const { moveTaskWorkflowStep } = require('../../Tasks/workflowStepMove')
        const response = await runChatCardAction({
            db,
            uid: 'owner',
            data: {
                projectId: 'P1',
                objectType: 'topics',
                objectId: 'C1',
                commentId: 'A1',
                surfaceId: 'tool_call_1',
                componentId: 'done',
            },
            deps: {
                assertObjectAccess: jest.fn(async () => {}),
                runHostAction: args =>
                    runHostAction({
                        ...args,
                        deps: actionDeps({
                            moveTaskWorkflowStep: options => moveTaskWorkflowStep({ ...options, now: () => NOW }),
                        }),
                    }),
            },
            now: () => NOW,
        })
        expect(response).toMatchObject({
            ok: true,
            status: 'done',
            state: { result: { text: 'Handed "Assistant follow-ups" to "AI: please build"' } },
        })
        const task = (await db.doc('items/P1/tasks/OPEN').get()).data()
        expect(task).toMatchObject({
            done: false,
            stepHistory: [-1, 'S1'],
            userIds: ['owner', 'anna'],
            currentReviewerId: 'anna',
            workflowStepMove: expect.objectContaining({
                stepId: 'S1',
                actorUserId: 'owner',
                fromConversation: { projectId: 'P1', objectType: 'topics', objectId: 'C1' },
            }),
        })

        // The same card pressed again after a failure-free run is locked (first press wins).
        const again = await runChatCardAction({
            db,
            uid: 'owner',
            data: {
                projectId: 'P1',
                objectType: 'topics',
                objectId: 'C1',
                commentId: 'A1',
                surfaceId: 'tool_call_1',
                componentId: 'done',
            },
            deps: { assertObjectAccess: jest.fn(async () => {}), runHostAction: jest.fn() },
            now: () => NOW,
        })
        expect(again).toMatchObject({ alreadyAnswered: true })
    })
})
