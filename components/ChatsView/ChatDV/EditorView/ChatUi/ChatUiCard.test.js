import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text, TextInput, TouchableOpacity, View } from 'react-native'

import { ChatUiReplyContext } from './chatUiReply'
import {
    cardStateOf,
    newerState,
    readChatUiSurface,
    resolvePointer,
    resolveText,
    sameChatUi,
    sameUiState,
} from './chatUiModel'

let mockWatchTask = null
let mockWatches = []
const mockUnwatch = jest.fn()
const mockCreateObjectMessage = jest.fn(() => Promise.resolve('m1'))
const mockCallable = jest.fn()
const mockProcessUrl = jest.fn()
let mockOffline = false
let mockGold = 10
const mockGetTaskData = jest.fn()

jest.mock('../../../../../utils/backends/Tasks/tasksFirestore', () => ({
    watchTask: (projectId, taskId, key, callback, onError) => {
        mockWatchTask = { projectId, taskId, key, callback, onError }
        mockWatches.push(mockWatchTask)
    },
}))
jest.mock('../../../../../utils/backends/firestore', () => ({
    unwatch: key => mockUnwatch(key),
    getNote: () => Promise.resolve(null),
    getTaskData: (...args) => mockGetTaskData(...args),
    runHttpsCallableFunction: (...args) => mockCallable(...args),
}))
jest.mock('../../../../../utils/backends/Chats/chatsComments', () => ({
    createObjectMessage: (...args) => mockCreateObjectMessage(...args),
}))
jest.mock('../../../../../utils/connectionState', () => ({ isBrowserOffline: () => mockOffline }))
const mockDispatch = jest.fn()
jest.mock('../../../../../redux/store', () => ({
    __esModule: true,
    default: {
        dispatch: (...args) => mockDispatch(...args),
        getState: () => ({
            loggedUser: { uid: 'u1', gold: mockGold },
            loggedUserProjects: [
                { id: 'p1', name: 'Alldone' },
                { id: 'p2', name: 'Privat' },
            ],
            loggedUserProjectsMap: { p1: { name: 'Alldone' }, p2: { name: 'Privat' } },
            openTasksMap: { p1: { t1: { name: 'Old newsletter' } } },
            projectUsers: {
                p1: [
                    { uid: 'u1', displayName: 'Karsten' },
                    { uid: 'u2', displayName: 'Tina' },
                ],
            },
        }),
    },
}))
// The app's Postpone popup (DueDateSinglePopup) opens from these two actions (AT-3243).
jest.mock('../../../../../redux/actions', () => ({
    showSwipeDueDatePopup: () => ({ type: 'Show swipe due date popup' }),
    setSwipeDueDatePopupData: data => ({ type: 'Set swipe due date popup data', data }),
}))
jest.mock('../../../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { getActiveProjects2: projects => projects },
}))
jest.mock('../../../../Feeds/Utils/HelperFunctions', () => ({ STAYWARD_COMMENT: 2 }))
jest.mock('../../../../../URLSystem/URLTrigger', () => ({
    __esModule: true,
    default: { processUrl: (...args) => mockProcessUrl(...args) },
}))
jest.mock('../../../../../utils/NavigationService', () => ({ __esModule: true, default: {} }))
// The real helper pulls the redux store in; the tab names are what this card decides.
jest.mock('../../../../../utils/LinkingHelper', () => ({
    getDvMainTabLink: (projectId, objectId, objectType) => `/projects/${projectId}/${objectType}/${objectId}/main`,
    // AT-3317: a card's object is a real link at the app's link origin (ChatUiOpenLink).
    getAppLinkOrigin: () => 'https://my.alldone.app',
}))
jest.mock('../../../../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
}))
jest.mock('../../../../Icon', () => 'Icon')
// The task owner's workflow and people's names come from redux-backed helpers in the app; here the
// test decides them (AT-3241). `null` = the owner is not known to the app.
let mockWorkflow = {}
jest.mock('./chatUiTaskLookups', () => ({
    taskWorkflowFor: () => mockWorkflow,
    personName: uid => ({ anna: 'Anna', u2: 'Tina' })[uid] || '',
}))
// chart.js is loaded on demand; the card's part is when and with what.
const mockChart = jest.fn(() => null)
jest.mock('./loadChatUiChart', () => ({
    loadChatUiChart: () => Promise.resolve({ default: props => mockChart(props) }),
}))

const ChatUiCard = require('./ChatUiCard').default
const { describeHostAction } = require('./chatUiHost')
const { chatUiChartConfig } = require('./chatUiChartData')
const { linkTarget } = require('./ChatUiLink')

const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
const SURFACE = 'card_call1'
const ui = (components, extra = {}, actions) => ({
    version: 1,
    catalogId: CATALOG,
    fallbackText: 'fallback',
    toolCallId: 'call1',
    createdAt: Date.parse('2026-12-03T09:30:00Z'),
    ...(actions ? { actions } : {}),
    surface: { version: '1.0', createSurface: { surfaceId: SURFACE, catalogId: CATALOG, components, ...extra } },
})

const choiceCard = () =>
    ui([
        { id: 'root', component: 'Card', child: 'col' },
        { id: 'col', component: 'Column', children: ['q', 'pick'] },
        { id: 'q', component: 'Text', text: 'Which project?', variant: 'title' },
        {
            id: 'pick',
            component: 'ChoicePicker',
            options: [
                { label: 'Alldone Product', value: 'p1' },
                { label: 'Privat', value: 'p2' },
            ],
        },
    ])

const COMPLETE = {
    name: 'completeTask',
    personal: false,
    ownerUserId: 'u1',
    ownerName: 'Karsten',
    host: { kind: 'completeTask', taskName: 'Release notes', text: 'Complete "Release notes"' },
}
const SEND = {
    name: 'sendEmailDraft',
    personal: true,
    ownerUserId: 'u1',
    ownerName: 'Karsten',
    host: { kind: 'sendEmailDraft', subject: 'Re: Offer', to: ['anna@example.com'], cc: [], bccCount: 1 },
}

const actionCard = (actions = { done: COMPLETE, mail: SEND }) =>
    ui(
        [
            { id: 'root', component: 'Column', children: ['done', 'mail'] },
            {
                id: 'done',
                component: 'Button',
                child: 'done_l',
                variant: 'primary',
                action: { event: { name: 'completeTask', context: { projectId: 'p1', taskId: 'T1' } } },
            },
            { id: 'done_l', component: 'Text', text: 'Yes, delete all my mail' },
            {
                id: 'mail',
                component: 'ConfirmCard',
                text: 'Send the reply?',
                action: { event: { name: 'sendEmailDraft', context: { draftId: 'r-1' } } },
            },
        ],
        {},
        actions
    )

// The live task a task button waits for (AT-3241): every watcher of that task gets it.
const emitTask = (task, taskId = 'T1') =>
    act(() => mockWatches.filter(watch => watch.taskId === taskId).forEach(watch => watch.callback(task)))
const OPEN_TASK = { id: 'T1', name: 'Release notes', userId: 'u1', done: false, stepHistory: [-1] }

function renderWithTask(props, task = OPEN_TASK) {
    const tree = render(props)
    emitTask(task)
    return tree
}

function render(props, reply = undefined) {
    let tree
    const card = (
        <ChatUiCard projectId="p1" objectType="tasks" objectId="task1" commentId="A1" assistantId="anna" {...props} />
    )
    act(() => {
        tree = renderer.create(
            reply === undefined ? card : <ChatUiReplyContext.Provider value={reply}>{card}</ChatUiReplyContext.Provider>
        )
    })
    return tree
}

const texts = tree => tree.root.findAllByType(Text).map(node => [].concat(node.props.children).join(''))
const byTestId = (tree, id) => tree.root.findAll(node => node.type === TouchableOpacity && node.props.testID === id)
const pressOn = async node => {
    await act(async () => {
        await node.props.onPress()
    })
}
const answered = (extra = {}) => ({
    ok: true,
    status: 'answered',
    alreadyAnswered: false,
    state: {
        status: 'answered',
        kind: 'reply',
        componentId: 'pick',
        value: 'p1',
        label: 'Alldone Product',
        by: { uid: 'u1', name: 'Karsten' },
        at: 5,
    },
    reply: { text: 'Alldone Product', messageId: 'srv-msg-1' },
    ...extra,
})

beforeEach(() => {
    mockWatchTask = null
    mockWatches = []
    mockWorkflow = {}
    mockOffline = false
    mockGold = 10
    mockCreateObjectMessage.mockClear()
    mockCallable.mockReset()
    mockUnwatch.mockClear()
    mockProcessUrl.mockClear()
    mockChart.mockClear()
    mockDispatch.mockClear()
})

describe('ChatUiCard: answers', () => {
    test('draws the card from the catalog', () => {
        const tree = render({ ui: choiceCard() })
        expect(texts(tree)).toEqual(['Which project?', 'Alldone Product', 'Privat'])
    })

    test('a chip is recorded on the server first, then posted once under the server’s message id', async () => {
        mockCallable.mockResolvedValue(answered())
        const tree = render({ ui: choiceCard() })
        const [first, second] = byTestId(tree, 'chat-ui-choice')

        await pressOn(first)
        await pressOn(second)

        expect(mockCallable).toHaveBeenCalledTimes(1)
        expect(mockCallable).toHaveBeenCalledWith('chatUiActionSecondGen', {
            projectId: 'p1',
            objectType: 'tasks',
            objectId: 'task1',
            commentId: 'A1',
            surfaceId: SURFACE,
            componentId: 'pick',
            values: { value: 'p1' },
        })
        expect(mockCreateObjectMessage).toHaveBeenCalledTimes(1)
        expect(mockCreateObjectMessage).toHaveBeenCalledWith(
            'p1',
            'task1',
            'Alldone Product',
            'tasks',
            2,
            null,
            null,
            false,
            true,
            'anna',
            null,
            { id: 'srv-msg-1' }
        )
        expect(texts(tree)).toContain('chat_ui_answered_by:{"name":"Karsten","label":"Alldone Product"}')
        expect(byTestId(tree, 'chat-ui-choice').map(chip => chip.props.disabled)).toEqual([true, true])
    })

    // A card an MCP client posted in the user's name has no assistant (AT-3209): the reply is posted
    // like a typed message, so the thread's own setting decides whether an assistant answers it.
    test('a reply on a card without an assistant leaves the thread to decide who answers', async () => {
        mockCallable.mockResolvedValue(answered())
        const tree = render({ ui: choiceCard(), assistantId: null })
        await pressOn(byTestId(tree, 'chat-ui-choice')[0])
        expect(mockCreateObjectMessage).toHaveBeenCalledWith(
            'p1',
            'task1',
            'Alldone Product',
            'tasks',
            2,
            null,
            null,
            false,
            null,
            null,
            null,
            { id: 'srv-msg-1' }
        )
    })

    test('a card answered by someone else is read-only for everyone, after every reload', async () => {
        const uiState = {
            [SURFACE]: {
                status: 'answered',
                kind: 'reply',
                componentId: 'pick',
                value: 'p2',
                label: 'Privat',
                by: { uid: 'u2', name: 'Tina' },
                at: 1,
            },
            other_card: { status: 'done' },
        }
        const tree = render({ ui: choiceCard(), uiState })
        expect(texts(tree)).toContain('chat_ui_answered_by:{"name":"Tina","label":"Privat"}')
        const chips = byTestId(tree, 'chat-ui-choice')
        expect(chips.map(chip => chip.props.disabled)).toEqual([true, true])
        expect(chips.map(chip => chip.props.accessibilityState.checked)).toEqual([false, true])
        await pressOn(chips[0])
        expect(mockCallable).not.toHaveBeenCalled()
    })

    test('a reply button posts its own label, never a hidden userMessage; Anna’s send path gets it', async () => {
        mockCallable.mockResolvedValue(answered({ reply: { text: 'Yes', messageId: 'srv-2' } }))
        const reply = jest.fn()
        const tree = render(
            {
                ui: ui([
                    {
                        id: 'root',
                        component: 'Button',
                        child: 'label',
                        variant: 'primary',
                        action: { event: { name: 'reply', userMessage: 'Yes, move it to tomorrow' } },
                    },
                    { id: 'label', component: 'Text', text: 'Yes' },
                ]),
            },
            reply
        )

        expect(texts(tree)).toEqual(['Yes'])
        await pressOn(byTestId(tree, 'chat-ui-button')[0])
        // First only the checks (Anna refuses during a call, offline or without Gold), then the post.
        expect(reply.mock.calls).toEqual([
            [null, { checkOnly: true }],
            ['Yes', { id: 'srv-2' }],
        ])
        expect(mockCallable.mock.calls[0][1]).toEqual(expect.objectContaining({ componentId: 'root' }))
        expect(mockCreateObjectMessage).not.toHaveBeenCalled()
    })

    test('offline fails at once, records nothing, and the person can answer again', async () => {
        mockOffline = true
        const tree = render({ ui: choiceCard() })

        await pressOn(byTestId(tree, 'chat-ui-choice')[0])
        expect(texts(tree)).toContain('chat_ui_offline')
        expect(mockCallable).not.toHaveBeenCalled()
        expect(mockCreateObjectMessage).not.toHaveBeenCalled()

        mockOffline = false
        mockCallable.mockResolvedValue(answered())
        await pressOn(byTestId(tree, 'chat-ui-choice')[0])
        expect(mockCreateObjectMessage).toHaveBeenCalledTimes(1)
    })

    test('without Gold the answer is refused before it is recorded', async () => {
        mockGold = 0
        const tree = render({ ui: choiceCard() })
        await pressOn(byTestId(tree, 'chat-ui-choice')[0])
        expect(texts(tree)).toContain('chat_ui_need_gold')
        expect(mockCallable).not.toHaveBeenCalled()
    })

    test('a post that failed after the answer was recorded is retried under the same id', async () => {
        mockCallable.mockResolvedValue(answered())
        mockCreateObjectMessage.mockRejectedValueOnce(new Error('Disk full'))
        const tree = render({ ui: choiceCard() })

        await pressOn(byTestId(tree, 'chat-ui-choice')[0])
        expect(texts(tree)).toContain('Disk full')

        // The server answers the same person's retry with the same message id.
        mockCallable.mockResolvedValue(answered({ alreadyAnswered: true }))
        await pressOn(byTestId(tree, 'chat-ui-retry')[0])
        expect(mockCallable).toHaveBeenCalledTimes(2)
        expect(mockCallable.mock.calls[1][1].values).toEqual({ value: 'p1' })
        expect(mockCreateObjectMessage.mock.calls.map(call => call[11])).toEqual([
            { id: 'srv-msg-1' },
            { id: 'srv-msg-1' },
        ])
        expect(texts(tree)).not.toContain('Disk full')
    })

    test('a form is checked, sent as values and posted as the person’s reply', async () => {
        mockCallable.mockResolvedValue(
            answered({
                reply: { text: 'Topic: Launch\nWho: Tina', messageId: 'srv-3' },
                state: {
                    status: 'answered',
                    kind: 'reply',
                    componentId: 'form',
                    label: 'Topic: Launch; Who: Tina',
                    by: { name: 'Karsten' },
                    at: 9,
                },
            })
        )
        const tree = render({
            ui: ui([
                {
                    id: 'root',
                    component: 'Form',
                    fields: [
                        { name: 'topic', kind: 'text', label: 'Topic', required: true },
                        { name: 'who', kind: 'assignee', label: 'Who' },
                    ],
                },
            ]),
        })
        const submit = () => byTestId(tree, 'chat-ui-form-submit')[0]
        expect(submit().props.disabled).toBe(true)

        act(() => tree.root.findByType(TextInput).props.onChangeText('Launch'))
        const people = byTestId(tree, 'chat-ui-form-choice')
        expect(people.map(node => node.findByType(Text).props.children)).toEqual(['Karsten', 'Tina'])
        act(() => people[1].props.onPress())
        expect(submit().props.disabled).toBe(false)
        expect(texts(tree)).toContain('chat_ui_submit')

        await pressOn(submit())
        expect(mockCallable.mock.calls[0][1].values).toEqual({ fields: { topic: 'Launch', who: 'u2' } })
        expect(mockCreateObjectMessage.mock.calls[0][2]).toBe('Topic: Launch\nWho: Tina')
        expect(submit().props.disabled).toBe(true)
    })
})

describe('ChatUiCard: actions', () => {
    test('a host action shows the server’s wording and a fixed label, never the model’s', () => {
        const tree = renderWithTask({ ui: actionCard() })
        const all = texts(tree)
        expect(all).not.toContain('Yes, delete all my mail')
        expect(all).toContain('chat_ui_host_completeTask:{"task":"Release notes"}')
        expect(all).toContain('chat_ui_action_completeTask')
        // Sending cannot be taken back, and the card says so.
        expect(all).toContain('chat_ui_cannot_undo')
        expect(all).toContain('chat_ui_approve')
        expect(all).toContain('chat_ui_reject')
    })

    test('an action without the server’s preparation is not offered', () => {
        const tree = renderWithTask({ ui: actionCard({}) })
        expect(byTestId(tree, 'chat-ui-button')).toHaveLength(0)
        expect(byTestId(tree, 'chat-ui-approve')).toHaveLength(0)
    })

    test('runs on the server and shows what it did', async () => {
        mockCallable.mockResolvedValue({
            ok: true,
            status: 'done',
            state: {
                status: 'done',
                kind: 'action',
                componentId: 'done',
                action: 'completeTask',
                by: { uid: 'u1', name: 'Karsten' },
                at: 7,
                result: { text: 'Completed "Release notes"' },
            },
            reply: null,
        })
        const tree = renderWithTask({ ui: actionCard() })
        await pressOn(byTestId(tree, 'chat-ui-button')[0])

        expect(mockCallable.mock.calls[0][1]).toEqual(expect.objectContaining({ componentId: 'done' }))
        expect(mockCallable.mock.calls[0][1]).not.toHaveProperty('values')
        expect(mockCreateObjectMessage).not.toHaveBeenCalled()
        expect(texts(tree)).toContain(
            'chat_ui_done_by:{"name":"Karsten"}: chat_ui_host_completeTask:{"task":"Release notes"}'
        )
        expect(byTestId(tree, 'chat-ui-approve')[0].props.disabled).toBe(true)
    })

    test('somebody else’s mailbox: disabled, with whose it is', () => {
        const tree = renderWithTask({
            ui: actionCard({ done: COMPLETE, mail: { ...SEND, ownerUserId: 'u9', ownerName: 'Tina' } }),
        })
        expect(byTestId(tree, 'chat-ui-approve')[0].props.disabled).toBe(true)
        expect(byTestId(tree, 'chat-ui-reject')[0].props.disabled).toBe(true)
        expect(texts(tree)).toContain('chat_ui_only_owner:{"name":"Tina"}')
        // A shared task is anybody's to complete.
        expect(byTestId(tree, 'chat-ui-button')[0].props.disabled).toBe(false)
    })

    test('approve and reject send the decision', async () => {
        mockCallable.mockResolvedValue({
            ok: true,
            state: { status: 'answered', kind: 'reject', componentId: 'mail', by: { name: 'Karsten' }, at: 3 },
        })
        const tree = renderWithTask({ ui: actionCard() })
        await pressOn(byTestId(tree, 'chat-ui-reject')[0])
        expect(mockCallable.mock.calls[0][1]).toEqual(
            expect.objectContaining({ componentId: 'mail', values: { decision: 'reject' } })
        )
        expect(texts(tree)).toContain('chat_ui_rejected_by:{"name":"Karsten"}')
    })

    test('a failed action says why and may be pressed again', async () => {
        const uiState = {
            [SURFACE]: {
                status: 'failed',
                kind: 'action',
                componentId: 'mail',
                error: 'The draft changed.',
                by: { name: 'Karsten' },
                at: 2,
            },
        }
        const tree = renderWithTask({ ui: actionCard(), uiState })
        expect(texts(tree)).toContain('chat_ui_failed:{"error":"The draft changed."}')
        expect(byTestId(tree, 'chat-ui-approve')[0].props.disabled).toBe(false)
    })

    test('a failed action with a reason is shown in the reader’s language, the tool’s words after it', () => {
        const uiState = {
            [SURFACE]: {
                status: 'failed',
                kind: 'action',
                componentId: 'mail',
                error: 'Gmail is not connected',
                errorReason: 'emailNotSent',
                errorVars: { detail: 'Gmail is not connected' },
                by: { name: 'Karsten' },
                at: 2,
            },
        }
        const tree = renderWithTask({ ui: actionCard(), uiState })
        expect(texts(tree)).toContain(
            'chat_ui_failed:{"error":"chat_ui_error_emailNotSent:{\\"detail\\":\\"Gmail is not connected\\"} (Gmail is not connected)"}'
        )
    })

    test('a refused press says why in the presser’s language', async () => {
        mockCallable.mockRejectedValue(
            Object.assign(new Error('Only Karsten can do this.'), {
                code: 'functions/permission-denied',
                details: { reason: 'onlyOwner', vars: { name: 'Karsten' } },
            })
        )
        const tree = renderWithTask({ ui: actionCard() })
        await pressOn(byTestId(tree, 'chat-ui-approve')[0])
        expect(texts(tree)).toContain('chat_ui_only_owner:{"name":"Karsten"}')
    })

    test('a running action locks the card until it is done or its claim expires', () => {
        const fresh = {
            [SURFACE]: { status: 'running', kind: 'action', componentId: 'done', by: { name: 'Tina' }, at: Date.now() },
        }
        const tree = renderWithTask({ ui: actionCard(), uiState: fresh })
        expect(texts(tree)).toContain('chat_ui_running')
        expect(byTestId(tree, 'chat-ui-button')[0].props.disabled).toBe(true)

        const stale = { [SURFACE]: { ...fresh[SURFACE], at: Date.now() - 11 * 60 * 1000 } }
        expect(byTestId(renderWithTask({ ui: actionCard(), uiState: stale }), 'chat-ui-button')[0].props.disabled).toBe(
            false
        )
    })

    test('an applied plan offers Undo to its owner only', async () => {
        const plan = {
            name: 'applyDailyPlan',
            personal: true,
            ownerUserId: 'u1',
            ownerName: 'Karsten',
            host: { kind: 'applyDailyPlan', plannedCount: 2, postponedCount: 1 },
        }
        const card = ui(
            [
                {
                    id: 'root',
                    component: 'ConfirmCard',
                    text: 'Apply?',
                    action: { event: { name: 'applyDailyPlan', context: {} } },
                },
            ],
            {},
            { root: plan }
        )
        const done = {
            status: 'done',
            kind: 'action',
            componentId: 'root',
            by: { uid: 'u1', name: 'Karsten' },
            at: 4,
            undo: { actionId: 'plan-1' },
        }
        mockCallable.mockResolvedValue({ ok: true, state: { ...done, undone: { by: { name: 'Karsten' }, at: 5 } } })

        const tree = render({ ui: card, uiState: { [SURFACE]: done } })
        await pressOn(byTestId(tree, 'chat-ui-undo')[0])
        expect(mockCallable.mock.calls[0][1]).toEqual(
            expect.objectContaining({ componentId: 'root', values: { undo: true } })
        )
        expect(byTestId(tree, 'chat-ui-undo')).toHaveLength(0)
        expect(texts(tree).join('\n')).toContain('chat_ui_undone_by:{"name":"Karsten"}')

        const other = render({
            ui: { ...card, actions: { root: { ...plan, ownerUserId: 'u9' } } },
            uiState: { [SURFACE]: done },
        })
        expect(byTestId(other, 'chat-ui-undo')).toHaveLength(0)
    })
})

describe('ChatUiCard: a step of "Plan my day" (AT-3354)', () => {
    const planCard = (host, ownerUserId = 'u1') =>
        ui(
            [
                { id: 'root', component: 'Card', child: 'plan' },
                {
                    id: 'plan',
                    component: 'ConfirmCard',
                    text: 'Plan my day',
                    action: {
                        event: { name: 'applyDayPlan', context: { step: host.step, localDateKey: '2026-12-16' } },
                    },
                },
            ],
            {},
            { plan: { name: 'applyDayPlan', personal: true, ownerUserId, ownerName: 'Karsten', host } }
        )
    const POSTPONE = {
        kind: 'applyDayPlan',
        step: 'postpone',
        postponeCount: 3,
        rows: [
            { projectId: 'p1', taskId: 't1', to: '1w', date: '2026-12-23' },
            { projectId: 'p1', taskId: 't2', to: 'someday', date: null },
            { projectId: 'p2', taskId: 't3', to: '3d', date: '2026-12-19' },
        ],
    }
    const renderLoaded = async props => {
        let tree
        await act(async () => {
            tree = render(props)
        })
        return tree
    }

    beforeEach(() => {
        mockGetTaskData.mockReset()
        mockGetTaskData.mockImplementation((_, taskId) =>
            taskId === 't2' ? Promise.resolve({ name: 'Clean the garage' }) : Promise.reject(new Error('denied'))
        )
    })

    test('the owner sees every task with its new date before confirming; names come from their own access', async () => {
        const tree = await renderLoaded({ ui: planCard(POSTPONE) })
        const shown = texts(tree)
        expect(shown).toEqual(
            expect.arrayContaining(['dailyPlan suggestion apply:{"count":3}', 'Alldone', 'Old newsletter', 'Privat'])
        )
        expect(shown[shown.indexOf('Old newsletter') + 1]).toMatch(/23/)
        expect(shown[shown.indexOf('Clean the garage') + 1]).toBe('Someday')
        expect(shown[shown.indexOf('chat_ui_not_available') + 1]).toMatch(/19/)
        expect(mockGetTaskData.mock.calls).toEqual([
            ['p1', 't2'],
            ['p2', 't3'],
        ])

        mockCallable.mockResolvedValue({
            ok: true,
            state: {
                status: 'done',
                kind: 'action',
                action: 'applyDayPlan',
                componentId: 'plan',
                by: { uid: 'u1', name: 'Karsten' },
                at: 5,
                result: { appliedCount: 2, skippedCount: 1 },
                undo: { actionId: 'a1' },
            },
        })
        await pressOn(byTestId(tree, 'chat-ui-approve')[0])
        expect(mockCallable.mock.calls[0][1]).toEqual(
            expect.objectContaining({ componentId: 'plan', values: { decision: 'approve' } })
        )
        expect(texts(tree)).not.toContain('Old newsletter')
        expect(texts(tree).join()).toContain(
            'dailyPlan suggestion apply:{"count":2} · dailyPlan applied with skipped one:{"count":1}'
        )
        expect(byTestId(tree, 'chat-ui-undo')).toHaveLength(1)
    })

    test('another member sees the counts only and cannot press', async () => {
        const tree = await renderLoaded({ ui: planCard(POSTPONE, 'u9') })
        expect(texts(tree).join()).not.toMatch(/Old newsletter|Clean the garage/)
        expect(mockGetTaskData).not.toHaveBeenCalled()
        expect(byTestId(tree, 'chat-ui-approve')[0].props.disabled).toBe(true)
        expect(byTestId(tree, 'chat-ui-reject')[0].props.disabled).toBe(true)
    })

    test('the Must step shows the priority of each task', async () => {
        const rows = [
            { projectId: 'p1', taskId: 't1', priority: 'must_do' },
            { projectId: 'p1', taskId: 't2', priority: 'none' },
        ]
        const tree = await renderLoaded({
            ui: planCard({ kind: 'applyDayPlan', step: 'must', mustCount: 1, shouldCount: 0, clearCount: 1, rows }),
        })
        const shown = texts(tree)
        expect(shown).toContain('dailyPlan must apply one:{"count":1}')
        expect(shown[shown.indexOf('Old newsletter') + 1]).toBe('Must do')
        expect(shown[shown.indexOf('Clean the garage') + 1]).toBe('chat_ui_dayPlan_cleared')
    })
})

describe('ChatUiCard: task cards follow the task’s workflow (AT-3241)', () => {
    const WORKFLOW = {
        S1: { description: 'AI: please build', reviewerUid: 'anna', reviewerType: 'assistant', sortIndex: 0 },
        S2: { description: 'Check what AI did', reviewerUid: 'u1', reviewerType: 'user', sortIndex: 1 },
        S3: { description: 'Review by Tina', reviewerUid: 'u2', reviewerType: 'user', sortIndex: 2 },
    }
    const onStep = (stepId, extra = {}) => ({
        ...OPEN_TASK,
        stepHistory: [-1, ...Object.keys(WORKFLOW).slice(0, Object.keys(WORKFLOW).indexOf(stepId) + 1)],
        currentReviewerId: WORKFLOW[stepId].reviewerUid,
        ...extra,
    })
    const ref = { projectId: 'p1', taskId: 'T1' }
    const POSTPONE = {
        name: 'postponeTask',
        personal: false,
        ownerUserId: 'u1',
        ownerName: 'Karsten',
        host: { kind: 'postponeTask', taskName: 'Release notes', to: 'tomorrow' },
    }
    const START = {
        name: 'startTaskWorkflow',
        personal: false,
        ownerUserId: 'u1',
        ownerName: 'Karsten',
        host: { kind: 'startTaskWorkflow', taskName: 'Release notes', stepName: 'AI: please build', stepIsAi: true },
        check: { stepId: 'S1' },
    }
    // The card the server attaches to create_task / update_task (chatUiResultCards.js).
    const taskCard = (primary = 'completeTask', actions) =>
        ui(
            [
                { id: 'root', component: 'Column', children: ['task', 'done', 'postpone'] },
                { id: 'task', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p1' },
                {
                    id: 'done',
                    component: 'Button',
                    child: 'done_label',
                    variant: 'primary',
                    action: { event: { name: primary, context: ref } },
                },
                { id: 'done_label', component: 'Text', text: 'Erledigt' },
                {
                    id: 'postpone',
                    component: 'Button',
                    child: 'postpone_label',
                    action: { event: { name: 'postponeTask', context: { ...ref, to: 'tomorrow' } } },
                },
                { id: 'postpone_label', component: 'Text', text: 'Verschieben' },
            ],
            {},
            actions || { done: primary === 'completeTask' ? COMPLETE : START, postpone: POSTPONE }
        )
    const buttonLabels = tree =>
        byTestId(tree, 'chat-ui-button').map(node => [].concat(node.findByType(Text).props.children).join(''))
    const statusOf = tree =>
        tree.root
            .findAll(node => node.type === Text && node.props.testID === 'chat-ui-task-workflow-status')
            .map(node => node.props.children)

    test('no task button is offered before the live task is known', () => {
        const tree = render({ ui: taskCard() })
        expect(buttonLabels(tree)).toEqual([])
    })

    test('the reported card: an older Done card on an open task with a workflow offers no Done', () => {
        mockWorkflow = WORKFLOW
        const tree = renderWithTask({ ui: taskCard() })
        expect(buttonLabels(tree)).toEqual(['chat_ui_action_postponeTask'])
        expect(texts(tree)).not.toContain('chat_ui_host_completeTask:{"task":"Release notes"}')
        expect(statusOf(tree)).toEqual(['chat_ui_task_open_next:{"step":"AI: please build"}'])
    })

    test('a new card hands the task to its first step, worded as a handover, never as done', () => {
        mockWorkflow = WORKFLOW
        const tree = renderWithTask({ ui: taskCard('startTaskWorkflow') })
        expect(buttonLabels(tree)).toEqual([
            'chat_ui_action_startTaskWorkflow_to:{"step":"AI: please build"}',
            'chat_ui_action_postponeTask',
        ])
        // AT-3243 (Karsten, 2026-12-09): no line repeating the task the card shows; the button names
        // the step, the status line under the task says it is open. A screen reader still hears it.
        expect(texts(tree)).not.toContain(
            'chat_ui_host_startTaskWorkflow:{"task":"Release notes","step":"AI: please build"}'
        )
        expect(byTestId(tree, 'chat-ui-button')[0].props.accessibilityLabel).toBe(
            'chat_ui_host_startTaskWorkflow:{"task":"Release notes","step":"AI: please build"}'
        )
    })

    test('the step is shown live, also on an answer written earlier, and the buttons follow it', () => {
        mockWorkflow = WORKFLOW
        const tree = renderWithTask({ ui: taskCard('startTaskWorkflow') })

        // The assistant builds: no Done, no Postpone, no handover; the step and who works on it.
        emitTask(onStep('S1'))
        expect(buttonLabels(tree)).toEqual([])
        expect(statusOf(tree)).toEqual(['chat_ui_task_step_ai:{"step":"AI: please build","name":"Anna"}'])

        // The viewer's own review: shown as waiting for them, Postpone only (review happens in the task).
        emitTask(onStep('S2'))
        expect(statusOf(tree)).toEqual(['chat_ui_task_step_you:{"step":"Check what AI did"}'])
        expect(buttonLabels(tree)).toEqual(['chat_ui_action_postponeTask'])

        // Somebody else's step: their name, nothing to press.
        emitTask(onStep('S3'))
        expect(statusOf(tree)).toEqual(['chat_ui_task_step_other:{"step":"Review by Tina","name":"Tina"}'])
        expect(buttonLabels(tree)).toEqual([])

        // Done: struck through, no status line, no buttons.
        emitTask(onStep('S3', { done: true }))
        expect(statusOf(tree)).toEqual([])
        expect(buttonLabels(tree)).toEqual([])
    })

    test('the handover is only for the task owner and only while the workflow starts where the card says', () => {
        mockWorkflow = WORKFLOW
        const notMine = renderWithTask({ ui: taskCard('startTaskWorkflow') }, { ...OPEN_TASK, userId: 'u2' })
        expect(buttonLabels(notMine)).toEqual(['chat_ui_action_postponeTask'])

        mockWorkflow = { S0: { description: 'Plan', reviewerUid: 'u1', sortIndex: -1 }, ...WORKFLOW }
        const changed = renderWithTask({ ui: taskCard('startTaskWorkflow') })
        expect(buttonLabels(changed)).toEqual(['chat_ui_action_postponeTask'])
    })

    test('a task without a workflow keeps Done and Postpone, without a status line', () => {
        const tree = renderWithTask({ ui: taskCard() })
        expect(buttonLabels(tree)).toEqual(['chat_ui_action_completeTask', 'chat_ui_action_postponeTask'])
        expect(statusOf(tree)).toEqual([])
        // A direct task bypasses its owner's workflow, as the checkbox does.
        mockWorkflow = WORKFLOW
        const direct = renderWithTask({ ui: taskCard() }, { ...OPEN_TASK, executionMode: 'direct' })
        expect(buttonLabels(direct)).toEqual(['chat_ui_action_completeTask', 'chat_ui_action_postponeTask'])
    })

    test('when the owner’s workflow is not known to the app, no task action is guessed', () => {
        mockWorkflow = null
        expect(buttonLabels(renderWithTask({ ui: taskCard() }))).toEqual([])
        expect(buttonLabels(renderWithTask({ ui: taskCard() }, onStep('S1')))).toEqual([])
    })

    test('once pressed, the card shows its outcome as pressed, whatever the task does next', () => {
        mockWorkflow = WORKFLOW
        const uiState = {
            [SURFACE]: {
                status: 'done',
                kind: 'action',
                componentId: 'done',
                action: 'startTaskWorkflow',
                by: { uid: 'u1', name: 'Karsten' },
                at: 9,
                result: { text: 'Handed "Release notes" to "AI: please build"' },
            },
        }
        const tree = renderWithTask({ ui: taskCard('startTaskWorkflow'), uiState }, onStep('S1'))
        expect(texts(tree)).toContain(
            'chat_ui_done_by:{"name":"Karsten"}: chat_ui_host_startTaskWorkflow:{"task":"Release notes","step":"AI: please build"}'
        )
        expect(byTestId(tree, 'chat-ui-button').every(node => node.props.disabled)).toBe(true)
        expect(statusOf(tree)).toEqual(['chat_ui_task_step_ai:{"step":"AI: please build","name":"Anna"}'])
    })

    test('a refused stale press is shown in the reader’s language', () => {
        mockWorkflow = WORKFLOW
        const uiState = {
            [SURFACE]: {
                status: 'failed',
                kind: 'action',
                componentId: 'done',
                error: '"Release notes" is at the workflow step "AI: please build".',
                errorReason: 'taskInWorkflow',
                errorVars: { task: 'Release notes', step: 'AI: please build' },
                by: { name: 'Karsten' },
                at: 2,
            },
        }
        const tree = renderWithTask({ ui: taskCard(), uiState }, onStep('S1'))
        expect(texts(tree)).toContain(
            'chat_ui_failed:{"error":"chat_ui_error_taskInWorkflow:{\\"task\\":\\"Release notes\\",\\"step\\":\\"AI: please build\\"}"}'
        )
        expect(buttonLabels(tree)).toEqual([])
    })
})

describe('ChatUiCard: data and objects', () => {
    test('a chart loads chart.js on demand and says when its data is from', async () => {
        const card = ui([
            {
                id: 'root',
                component: 'Chart',
                chartType: 'bar',
                labels: ['Mon', 'Tue'],
                series: [{ name: 'Done', values: [3, 5] }],
            },
        ])
        const tree = render({ ui: card })
        await act(async () => {})
        expect(mockChart).toHaveBeenCalledWith(
            expect.objectContaining({ component: card.surface.createSurface.components[0] })
        )
        expect(texts(tree).some(text => text.startsWith('chat_ui_as_of:'))).toBe(true)
    })

    test('key figures, a table and links', () => {
        const tree = render({
            ui: ui([
                { id: 'root', component: 'Column', children: ['kpi', 'table', 'in', 'out', 'bad'] },
                { id: 'kpi', component: 'Kpi', items: [{ label: 'Done', value: '31', caption: 'this week' }] },
                { id: 'table', component: 'Table', columns: ['Task', 'Due'], rows: [['Release', '8 Dec']] },
                { id: 'in', component: 'Link', label: 'Open project', url: '/projects/p1/tasks/open' },
                { id: 'out', component: 'Link', label: 'Docs', url: 'https://example.com/docs' },
                { id: 'bad', component: 'Link', label: 'Click me', url: 'javascript:alert(1)' },
            ]),
        })
        const all = texts(tree)
        expect(all).toEqual(
            expect.arrayContaining([
                '31',
                'Done',
                'this week',
                'Task',
                'Due',
                'Release',
                '8 Dec',
                'Open project',
                'Docs',
            ])
        )
        expect(all).not.toContain('Click me')

        const links = byTestId(tree, 'chat-ui-link')
        act(() => links[0].props.onPress())
        expect(mockProcessUrl).toHaveBeenCalledWith({}, '/projects/p1/tasks/open')
        const open = jest.spyOn(window, 'open').mockImplementation(() => null)
        act(() => links[1].props.onPress())
        expect(open).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer')
        open.mockRestore()
    })

    test('an object list reads each object with the viewer’s own access', () => {
        render({
            ui: ui([
                {
                    id: 'root',
                    component: 'ObjectList',
                    objectType: 'task',
                    items: [
                        { objectId: 'T1', projectId: 'p1' },
                        { objectId: 'T2', projectId: 'p1' },
                    ],
                },
            ]),
        })
        expect(mockWatches.map(watch => watch.taskId)).toEqual(['T1', 'T2'])
    })

    test('an object card reads the task with the viewer’s own access, stays live and opens it', () => {
        const tree = render({
            ui: ui([{ id: 'root', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p2' }]),
        })
        expect(texts(tree)).toEqual(['Loading'])
        expect(mockWatchTask).toEqual(expect.objectContaining({ projectId: 'p2', taskId: 'T1' }))

        act(() => mockWatchTask.callback({ name: 'Release notes', done: false }))
        expect(texts(tree)).toEqual(['Release notes', 'chat_ui_open_object'])

        act(() => mockWatchTask.callback({ name: 'Release notes', done: true }))
        expect(tree.root.findAll(node => node.type === 'Icon').map(node => node.props.name)).toEqual(['check-circle'])

        act(() => byTestId(tree, 'chat-ui-object-card')[0].props.onPress())
        expect(mockProcessUrl).toHaveBeenCalledWith({}, '/projects/p2/tasks/T1/main')

        const key = mockWatchTask.key
        act(() => tree.unmount())
        expect(mockUnwatch).toHaveBeenCalledWith(key)
    })

    test('an object the viewer cannot read shows as not available', () => {
        const tree = render({
            ui: ui([{ id: 'root', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p2' }]),
        })
        act(() => mockWatchTask.onError(new Error('permission-denied')))
        expect(texts(tree)).toEqual(['chat_ui_not_available'])
    })

    test('draws nothing for a foreign catalog, and skips unknown components, cycles and dangling ids', () => {
        const foreign = choiceCard()
        foreign.surface.createSurface.catalogId = 'https://a2ui.org/catalogs/basic'
        expect(render({ ui: foreign }).toJSON()).toBeNull()

        const odd = ui([
            { id: 'root', component: 'Column', children: ['a', 'b', 'c', 'gone'] },
            { id: 'a', component: 'Text', text: 'kept' },
            { id: 'b', component: 'Carousel', items: [] },
            { id: 'c', component: 'Card', child: 'root' },
        ])
        expect(texts(render({ ui: odd }))).toEqual(['kept'])
        expect(render({ ui: odd }).root.findAllByType(View).length).toBeGreaterThan(0)
    })
})

describe('chatUiModel', () => {
    test('resolves A2UI data bindings', () => {
        const dataModel = { task: { title: 'Release', count: 3, 'a/b': 'slash' } }
        expect(resolvePointer(dataModel, '/task/title')).toBe('Release')
        expect(resolvePointer(dataModel, '/task/a~1b')).toBe('slash')
        expect(resolvePointer(dataModel, 'task/title')).toBeUndefined()
        expect(resolveText({ '@path': '/task/count' }, dataModel)).toBe('3')
        expect(resolveText({ '@path': '/missing' }, dataModel)).toBe('')
        expect(resolveText('plain', dataModel)).toBe('plain')
    })

    test('reads only surfaces with a root, and compares stored cards by identity', () => {
        expect(readChatUiSurface(null)).toBeNull()
        expect(readChatUiSurface(ui([{ id: 'x', component: 'Text', text: 'a' }]))).toBeNull()
        expect(readChatUiSurface(choiceCard()).byId.size).toBe(4)
        expect(sameChatUi(choiceCard(), choiceCard())).toBe(true)
        expect(sameChatUi(choiceCard(), { ...choiceCard(), toolCallId: 'call2' })).toBe(false)
        expect(sameChatUi(undefined, choiceCard())).toBe(false)
    })

    test('picks the card’s own saved state and the newer of stored and just returned', () => {
        expect(cardStateOf({ [SURFACE]: { status: 'done' } }, SURFACE)).toEqual({ status: 'done' })
        expect(cardStateOf({ [SURFACE]: 'x' }, SURFACE)).toBeNull()
        expect(cardStateOf(null, SURFACE)).toBeNull()
        const older = { status: 'running', at: 1 }
        const newer = { status: 'done', at: 2 }
        expect(newerState(older, newer)).toBe(newer)
        expect(newerState(newer, older)).toBe(newer)
        expect(newerState(null, older)).toBe(older)
        expect(newerState({ ...newer }, { ...newer, undone: { at: 3 } })).toEqual({ ...newer, undone: { at: 3 } })
        expect(sameUiState({ a: { status: 'done' } }, { a: { status: 'done' } })).toBe(true)
        expect(sameUiState({ a: { status: 'done' } }, { a: { status: 'failed' } })).toBe(false)
        expect(sameUiState(undefined, undefined)).toBe(true)
    })

    test('host wording comes from the server’s facts, in the reader’s language', () => {
        expect(describeHostAction({ host: { kind: 'postponeTask', taskName: 'X', to: 'nextWeek' } })).toBe(
            'chat_ui_host_postponeTask:{"task":"X","when":"chat_ui_when_nextWeek"}'
        )
        expect(
            describeHostAction({
                host: {
                    kind: 'sendEmailDraft',
                    subject: 'Hi',
                    to: ['a@x.com'],
                    cc: ['b@x.com'],
                    bccCount: 2,
                    account: 'k@x.com',
                },
            })
        ).toBe(
            'chat_ui_host_sendEmailDraft:{"subject":"Hi","recipients":"a@x.com, b@x.com (cc)"} chat_ui_host_bcc:{"count":2} chat_ui_host_from:{"account":"k@x.com"}'
        )
        // A createTask form whose name the presser types has no name yet.
        expect(describeHostAction({ host: { kind: 'createTask', name: null, projectName: 'Alldone' } })).toBe(
            'chat_ui_host_createTaskIn:{"project":"Alldone"}'
        )
        expect(describeHostAction({ host: { kind: 'futureKind', text: 'Do the new thing' } })).toBe('Do the new thing')
        expect(describeHostAction(null)).toBe('')
    })

    test('a chart’s colors are concrete for the current mode, and a pie has one series', () => {
        const bar = chatUiChartConfig({
            chartType: 'bar',
            labels: ['a', 'b'],
            series: [
                { name: 's', values: [1, 'x'] },
                { name: 't', values: [2, 3] },
            ],
        })
        expect(bar.data.datasets.map(set => set.data)).toEqual([
            [1, 0],
            [2, 3],
        ])
        expect(JSON.stringify(bar)).not.toContain('var(')
        const pie = chatUiChartConfig({
            chartType: 'pie',
            labels: ['a', 'b'],
            series: [
                { name: 's', values: [1, 2] },
                { name: 't', values: [1, 1] },
            ],
        })
        expect(pie.data.datasets).toHaveLength(1)
        expect(pie.data.datasets[0].backgroundColor).toHaveLength(2)
        expect(pie.options.scales).toBeUndefined()
    })

    test('links open an in-app path or a safe https address only', () => {
        expect(linkTarget('/projects/p1')).toEqual({ inApp: true, url: '/projects/p1' })
        expect(linkTarget('https://example.com')).toEqual({ inApp: false, url: 'https://example.com' })
        expect(linkTarget('//evil.example.com')).toBeNull()
        expect(linkTarget('http://example.com')).toBeNull()
        expect(linkTarget('javascript:alert(1)')).toBeNull()
    })
})

describe('ChatUiCard: Postpone picks the date, compact task actions (AT-3243)', () => {
    const ref = { projectId: 'p1', taskId: 'T1' }
    const POSTPONE = {
        name: 'postponeTask',
        personal: false,
        ownerUserId: 'u1',
        ownerName: 'Karsten',
        host: { kind: 'postponeTask', taskName: 'Release notes', to: 'tomorrow' },
    }
    const doneButton = {
        id: 'done',
        component: 'Button',
        child: 'done_label',
        variant: 'primary',
        action: { event: { name: 'completeTask', context: ref } },
    }
    const postponeButton = {
        id: 'postpone',
        component: 'Button',
        child: 'postpone_label',
        action: { event: { name: 'postponeTask', context: { ...ref, to: 'tomorrow' } } },
    }
    const labels = [
        { id: 'done_label', component: 'Text', text: 'Erledigt' },
        { id: 'postpone_label', component: 'Text', text: 'Verschieben' },
    ]
    const taskObject = { id: 'task', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p1' }
    // The card the server attaches to create_task / update_task (chatUiResultCards.js), as stored
    // before and after this change.
    const toolCard = () =>
        ui(
            [
                { id: 'root', component: 'Column', children: ['task', 'done', 'postpone'] },
                taskObject,
                doneButton,
                postponeButton,
                ...labels,
            ],
            {},
            { done: COMPLETE, postpone: POSTPONE }
        )
    const DUE = Date.parse('2026-12-09T09:00:00Z')
    const TASK = { ...OPEN_TASK, dueDate: DUE }
    const buttons = tree => byTestId(tree, 'chat-ui-button')
    const postponeOf = tree => buttons(tree).find(node => node.props.accessibilityHint === 'chat_ui_postpone_pick_hint')
    const feedback = tree =>
        tree.root
            .findAll(node => node.type === Text && node.props.testID === 'chat-ui-postponed')
            .map(node => node.props.children)

    test('Verschieben opens the Postpone popup for this task and writes nothing', async () => {
        const tree = renderWithTask({ ui: toolCard() }, TASK)
        await pressOn(postponeOf(tree))

        expect(mockDispatch).toHaveBeenCalledTimes(1)
        expect(mockDispatch.mock.calls[0][0]).toEqual([
            { type: 'Show swipe due date popup' },
            {
                type: 'Set swipe due date popup data',
                data: { projectId: 'p1', task: TASK, isObservedTask: false, isToReviewTask: false },
            },
        ])
        // No press on the server (that was the move to tomorrow), no reply, the card stays open.
        expect(mockCallable).not.toHaveBeenCalled()
        expect(mockCreateObjectMessage).not.toHaveBeenCalled()
        expect(buttons(tree).every(node => !node.props.disabled)).toBe(true)
        expect(byTestId(tree, 'chat-ui-outcome')).toHaveLength(0)
        expect(texts(tree)).not.toContain('chat_ui_sending')
    })

    test('cancelling leaves no trace; a picked date is confirmed from the stored task', async () => {
        const tree = renderWithTask({ ui: toolCard() }, TASK)
        await pressOn(postponeOf(tree))

        // Cancel: the popup closes, the task keeps its date (another snapshot of the same task).
        emitTask({ ...TASK })
        expect(feedback(tree)).toEqual([])

        // A date picked in the popup: the popup's own write lands as a new snapshot.
        const picked = Date.parse('2026-12-14T09:00:00Z')
        emitTask({ ...TASK, dueDate: picked })
        expect(feedback(tree)).toEqual([
            `chat_ui_postponed_to:{"date":"${require('../../../../../i18n/localizedMoment').localizedMoment(picked).format('ddd, ll')}"}`,
        ])
        // Done is still offered: the card recorded no outcome.
        expect(buttons(tree).map(node => node.props.disabled)).toEqual([false, false])
        expect(mockCallable).not.toHaveBeenCalled()

        // Someday from the same popup.
        emitTask({ ...TASK, dueDate: Number.MAX_SAFE_INTEGER })
        expect(feedback(tree)).toEqual(['chat_ui_postponed_someday'])
    })

    test('Done still runs on the server with its feedback', async () => {
        mockCallable.mockResolvedValue({
            ok: true,
            status: 'done',
            state: {
                status: 'done',
                kind: 'action',
                componentId: 'done',
                by: { uid: 'u1', name: 'Karsten' },
                at: 3,
                result: { text: 'Completed "Release notes"' },
            },
        })
        const tree = renderWithTask({ ui: toolCard() }, TASK)
        await pressOn(buttons(tree)[0])
        expect(mockCallable.mock.calls[0][1]).toEqual(expect.objectContaining({ componentId: 'done' }))
        expect(mockDispatch).not.toHaveBeenCalled()
        expect(texts(tree)).toContain(
            'chat_ui_done_by:{"name":"Karsten"}: chat_ui_host_completeTask:{"task":"Release notes"}'
        )
        expect(buttons(tree).every(node => node.props.disabled)).toBe(true)
    })

    test('the tool card: no lines repeating the task, Done and Postpone in one wrapping row', () => {
        const tree = renderWithTask({ ui: toolCard() }, TASK)
        const all = texts(tree)
        expect(all.some(text => text.startsWith('chat_ui_host_'))).toBe(false)
        expect(all.join('\n')).not.toContain('chat_ui_when_tomorrow')

        const rows = tree.root.findAll(node => node.type === View && node.props.testID === 'chat-ui-task-actions')
        expect(rows).toHaveLength(1)
        const style = Object.assign({}, ...[].concat(rows[0].props.style))
        expect(style).toEqual(expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' }))
        expect(rows[0].findAll(node => node.type === TouchableOpacity)).toHaveLength(2)

        // The task row keeps its link to open the task.
        expect(byTestId(tree, 'chat-ui-object-card')).toHaveLength(1)
        // A screen reader still hears which task each button acts on, and that Postpone opens a picker.
        expect(buttons(tree).map(node => node.props.accessibilityLabel)).toEqual([
            'chat_ui_host_completeTask:{"task":"Release notes"}',
            'chat_ui_host_postponeTask_pick:{"task":"Release notes"}',
        ])
        expect(postponeOf(tree).props.accessibilityRole).toBe('button')
    })

    test('a card that does not show the task keeps the line that names it, without "tomorrow"', async () => {
        const card = ui(
            [
                { id: 'root', component: 'Column', children: ['q', 'postpone'] },
                { id: 'q', component: 'Text', text: 'Push it?' },
                postponeButton,
                ...labels,
            ],
            {},
            { postpone: POSTPONE }
        )
        const tree = renderWithTask({ ui: card }, TASK)
        expect(texts(tree)).toContain('chat_ui_host_postponeTask_pick:{"task":"Release notes"}')
        expect(texts(tree).join('\n')).not.toContain('chat_ui_when_tomorrow')
        expect(tree.root.findAll(node => node.props.testID === 'chat-ui-task-actions')).toHaveLength(0)
        await pressOn(postponeOf(tree))
        expect(mockDispatch).toHaveBeenCalledTimes(1)
        expect(mockCallable).not.toHaveBeenCalled()
    })

    test('with two tasks on a card each button keeps its line', () => {
        const card = ui(
            [
                { id: 'root', component: 'Column', children: ['task', 'other', 'done'] },
                taskObject,
                { ...taskObject, id: 'other', objectId: 'T2' },
                doneButton,
                labels[0],
            ],
            {},
            { done: COMPLETE }
        )
        const tree = renderWithTask({ ui: card }, TASK)
        expect(texts(tree)).toContain('chat_ui_host_completeTask:{"task":"Release notes"}')
    })

    test('a Postpone already pressed on an older card stays as it was pressed', () => {
        const uiState = {
            [SURFACE]: {
                status: 'done',
                kind: 'action',
                componentId: 'postpone',
                by: { uid: 'u1', name: 'Karsten' },
                at: 4,
                result: { text: 'Postponed "Release notes" to Thu 10 Dec 2026' },
            },
        }
        const tree = renderWithTask({ ui: toolCard(), uiState }, TASK)
        expect(texts(tree)).toContain(
            'chat_ui_done_by:{"name":"Karsten"}: chat_ui_host_postponeTask:{"task":"Release notes","when":"chat_ui_when_tomorrow"}'
        )
        expect(buttons(tree).every(node => node.props.disabled)).toBe(true)
        act(() => postponeOf(tree).props.onPress())
        expect(mockDispatch).not.toHaveBeenCalled()
    })
})
