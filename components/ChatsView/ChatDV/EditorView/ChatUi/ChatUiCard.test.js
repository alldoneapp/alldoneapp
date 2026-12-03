import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text, TouchableOpacity } from 'react-native'

import { ChatUiReplyContext } from './chatUiReply'
import { readChatUiSurface, resolvePointer, resolveText, sameChatUi } from './chatUiModel'

let mockWatchTask = null
const mockUnwatch = jest.fn()
const mockCreateObjectMessage = jest.fn(() => Promise.resolve())
const mockProcessUrl = jest.fn()
let mockOffline = false
let mockGold = 10

jest.mock('../../../../../utils/backends/Tasks/tasksFirestore', () => ({
    watchTask: (projectId, taskId, key, callback, onError) => {
        mockWatchTask = { projectId, taskId, key, callback, onError }
    },
}))
jest.mock('../../../../../utils/backends/firestore', () => ({
    unwatch: key => mockUnwatch(key),
    getNote: () => Promise.resolve(null),
}))
jest.mock('../../../../../utils/backends/Chats/chatsComments', () => ({
    createObjectMessage: (...args) => mockCreateObjectMessage(...args),
}))
jest.mock('../../../../../utils/connectionState', () => ({ isBrowserOffline: () => mockOffline }))
jest.mock('../../../../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => ({ loggedUser: { uid: 'u1', gold: mockGold } }) },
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
}))
jest.mock('../../../../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
}))
jest.mock('../../../../Icon', () => 'Icon')

const ChatUiCard = require('./ChatUiCard').default

const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
const ui = (components, extra = {}) => ({
    version: 1,
    catalogId: CATALOG,
    fallbackText: 'fallback',
    toolCallId: 'call1',
    createdAt: 1,
    surface: { version: '1.0', createSurface: { surfaceId: 'card_call1', catalogId: CATALOG, components, ...extra } },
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

function render(props, reply = undefined) {
    let tree
    const card = <ChatUiCard projectId="p1" objectType="tasks" objectId="task1" assistantId="anna" {...props} />
    act(() => {
        tree = renderer.create(
            reply === undefined ? card : <ChatUiReplyContext.Provider value={reply}>{card}</ChatUiReplyContext.Provider>
        )
    })
    return tree
}

const texts = tree => tree.root.findAllByType(Text).map(node => [].concat(node.props.children).join(''))
const byTestId = (tree, id) => tree.root.findAll(node => node.type === TouchableOpacity && node.props.testID === id)

beforeEach(() => {
    mockWatchTask = null
    mockOffline = false
    mockGold = 10
    mockCreateObjectMessage.mockClear()
    mockUnwatch.mockClear()
    mockProcessUrl.mockClear()
})

describe('ChatUiCard', () => {
    test('draws the card from the catalog', () => {
        const tree = render({ ui: choiceCard() })
        expect(texts(tree)).toEqual(['Which project?', 'Alldone Product', 'Privat'])
    })

    test('a chip posts its label as the person’s own message to the card’s assistant, once', async () => {
        const tree = render({ ui: choiceCard() })
        const [first, second] = byTestId(tree, 'chat-ui-choice')

        await act(async () => {
            first.props.onPress()
        })
        await act(async () => {
            second.props.onPress()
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
            'anna'
        )
        expect(texts(tree)).toContain('chat_ui_sent')
        expect(byTestId(tree, 'chat-ui-choice')[1].props.disabled).toBe(true)
    })

    test('a button posts its userMessage; a surface with its own send path gets it instead', async () => {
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
        await act(async () => {
            byTestId(tree, 'chat-ui-button')[0].props.onPress()
        })
        expect(reply).toHaveBeenCalledWith('Yes, move it to tomorrow')
        expect(mockCreateObjectMessage).not.toHaveBeenCalled()
    })

    test('says why an answer did not go out, and lets the person answer again', async () => {
        mockOffline = true
        const tree = render({ ui: choiceCard() })

        await act(async () => {
            byTestId(tree, 'chat-ui-choice')[0].props.onPress()
        })
        expect(texts(tree)).toContain('chat_ui_offline')
        expect(mockCreateObjectMessage).not.toHaveBeenCalled()

        mockOffline = false
        await act(async () => {
            byTestId(tree, 'chat-ui-choice')[0].props.onPress()
        })
        expect(mockCreateObjectMessage).toHaveBeenCalledTimes(1)
    })

    test('without Gold the answer is refused before anything is posted', async () => {
        mockGold = 0
        const tree = render({ ui: choiceCard() })
        await act(async () => {
            byTestId(tree, 'chat-ui-choice')[0].props.onPress()
        })
        expect(texts(tree)).toContain('chat_ui_need_gold')
        expect(mockCreateObjectMessage).not.toHaveBeenCalled()
    })

    test('an object card reads the task with the viewer’s own access, stays live and opens it', () => {
        const tree = render({
            ui: ui([{ id: 'root', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p2' }]),
        })
        expect(texts(tree)).toEqual(['Loading'])
        expect(mockWatchTask).toEqual(expect.objectContaining({ projectId: 'p2', taskId: 'T1' }))

        act(() => mockWatchTask.callback({ name: 'Release notes', done: false }))
        expect(texts(tree)).toEqual(['Release notes', 'Open'])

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
            { id: 'b', component: 'Chart', series: [] },
            { id: 'c', component: 'Card', child: 'root' },
        ])
        expect(texts(render({ ui: odd }))).toEqual(['kept'])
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
})
